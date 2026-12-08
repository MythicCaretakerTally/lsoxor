import { ComposeError } from 'dsh-invest-executor';
import type {
  ComposeExecutor, Executor, PendingExecutorEvent, PumpAuthorize, RecoveryOrder,
  ComposeErrorCode, OrderForm, OrderFormPreview, OrderFormPreviewRequest, ScriptPort, SubscriptionPort,
} from 'dsh-invest-executor';
import type { ClockSchedule, ClockTimers } from 'dsh-invest-executor-clock';
import type {
  ApprovalGate, BarAggregate, InboundBar, MarketObservationPort, MarketSeries, RiskGate,
} from 'dsh-invest-executor-loop';
import type {
  ExecutorSessionHandle,
  ExecutorSessionState,
} from 'dsh-invest-executor-session';
import type {
  ExecutorEvent,
  ExecutorSessionHeader,
} from 'dsh-invest-executor-session-format';
import { PersistenceError, type ExecutorSessionPersistence } from 'dsh-invest-executor-session-persistence';
import { projectExecutorSession } from 'dsh-invest-executor-session-projection';
import { randomUUID } from 'node:crypto';
import { describeError } from '../../shared/errors.ts';
import { canonicalTimeframe } from '../../shared/market/time.ts';
import { createSessionCompose } from './executor-session-compose.ts';
import {
  decideFire, foldTriggers, marketWatchFires, normalizePineParams,
  type TriggerDefinition, type TriggerFire, type TriggerFireResult, type TriggerOutcome, type TriggerPort,
} from './executor-session-triggers.ts';
import {
  DEFAULT_SESSION_SCRIPT_PLOT, DEFAULT_SESSION_SCRIPT_TIMEFRAME,
  SESSION_SCRIPT_MAX_COUNT, checkScriptInput, foldScripts, scriptDigest, scriptMetaOf, seedScriptEvent,
  type SeedSessionScript,
} from './executor-session-scripts.ts';
import { buildExecutorSessionHeader } from './executor-session-header.ts';
import { createExecutorSessionService } from './executor-session-service.ts';
import {
  ExecutorRecoveryError,
  createExecutorSessionRuntime,
  type ExecutorSessionSchedulerStatus,
} from './executor-session-runtime.ts';

/**
 * 一个根（一份持久化根）上的 会话编排：把 service（日志与锁）、compose（执行器与动作）
 * 与 runtime（clock + loop）合成宿主真正需要的那几个动作。
 *
 * 三层的边界不能互相借：
 *
 * - **service 是唯一写入口**。宿主的 created/started 由它盖 seq/at；loop 的事件经
 *   compose.append 转给它，宿主绝不自己算号。
 * - **compose 只在 attach 时构建**。`buildExecutors` 会真的去连账户/开订阅，为一条已经
 *   stopped 的日志建执行器等于凭空制造没人 stop 的资源。句柄换过（close 之后重新 open）
 *   就重建：旧 compose 的 append 闭包绑在已关闭的旧句柄上，复用只会写失败。
 * - **装配是异步的**。执行器可能要先去交易所读账户，所以 `buildExecutors` 返回 promise；
 *   create/open 会 await 它，而 `composeOf(id)` 只是缓存的同步读，不会触发构建。
 * - **调度由宿主提供**。header 不存 `clock.schedule`，`scheduleOf` 返回 undefined 的
 *   实现在 attach 时硬失败（runtime 不猜默认周期）。
 * - **读侧只读日志**。`read`/`list`/`inspect` 直接走 persistence：不打开句柄、不占写者，
 *   所以另一个进程持锁时列表照样能读；代价是每次都要把日志读一遍（折叠状态本来就需要）。
 */
/** 一次审批裁决的通知内容。 */
export interface ApprovalDecision {
  readonly approvalId: string;
  readonly actionId?: string;
  readonly outcome: 'approved' | 'rejected';
  readonly by?: string;
}

/** `approval/decided` → 通知内容；形状不对就当没有。actionId 在 refs 上。 */
function approvalDecisionOf(data: unknown, refs: unknown): ApprovalDecision | undefined {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return undefined;
  const row = data as Record<string, unknown>;
  const approvalId = typeof row['approvalId'] === 'string' ? row['approvalId'] : undefined;
  const outcome = row['outcome'] === 'approved' ? 'approved' as const : row['outcome'] === 'rejected' ? 'rejected' as const : undefined;
  if (approvalId === undefined || outcome === undefined) return undefined;
  const action = refs !== null && typeof refs === 'object' && !Array.isArray(refs)
    ? (refs as Record<string, unknown>)['action']
    : undefined;
  return {
    approvalId,
    outcome,
    ...(typeof action === 'string' ? { actionId: action } : {}),
    ...(typeof row['by'] === 'string' ? { by: row['by'] } : {}),
  };
}

export interface ExecutorSessionHostOptions {
  readonly persistence: ExecutorSessionPersistence;
  /**
   * 每个会话的执行器由宿主装配；header 是唯一输入（账户/模式/标的都在里面）。
   *
   * 第二个参数是该会话的写入口（`(event) => service.append(handle, event)`）：真实执行器
   * 要自己写 order/fill/book，而宿主不能替它们编 seq，所以把 append 交给装配方而不是
   * 让它在外面另开一条写链。装配可以是异步的 —— live/testnet 账户要去交易所读一次。
   */
  readonly buildExecutors: (
    header: ExecutorSessionHeader,
    append: (event: PendingExecutorEvent) => Promise<void>,
  ) => readonly Executor[] | Promise<readonly Executor[]>;
  /**
   * 按会话构造订阅端口；缺席 = 没有订阅能力（fail closed）。
   * 用工厂而不是一份共享端口：投递要回写到发起订阅的那条日志。
   */
  readonly subscriptions?: (executorSessionId: string) => SubscriptionPort;
  /** 一个会话的时钟周期；返回 undefined 时 attach 会以硬错误拒绝。 */
  readonly scheduleOf: (header: ExecutorSessionHeader) => ClockSchedule | undefined;
  /**
   * 写脚本时的编译校验；缺席 = 不校验。引擎来自 `investIndicatorEngines`，
   * 这里只拿结果，不 import Pine 实现。
   */
  readonly validateScript?: (input: {
    readonly body: string;
    readonly plot: string;
  }) => Promise<
    | { readonly ok: true }
    | { readonly ok: false; readonly code: 'script-error' | 'script-no-output'; readonly message: string }
  >;
  readonly market?: MarketObservationPort;
  readonly series?: (handle: ExecutorSessionHandle) => readonly MarketSeries[];
  readonly authorize?: PumpAuthorize;
  readonly risk?: RiskGate;
  readonly approval?: ApprovalGate;
  /**
   * stop 的终局对账：拿同一个句柄与 append 写 reconcile/*。不要在实现里 `host.open`
   * 或 `reconcileOf`——那会把刚停掉的循环重新 arm 起来。
   */
  readonly finalReconcile?: (
    handle: ExecutorSessionHandle,
    append: (event: PendingExecutorEvent) => Promise<void>,
  ) => Promise<void> | void;
  /**
   * running 恢复时的强制对账；runtime 在 recovered/closer/tick 之后、arm 之前调用。
   * 抛错会被折成 `session/failed`，不留下一个永远 running 的会话。
   */
  readonly beforeArm?: (
    handle: ExecutorSessionHandle,
    compose: ComposeExecutor,
  ) => Promise<void> | void;
  /**
   * 一次 trigger/fired 的投递；返回 closed 的 outcome。缺席 = held（不投递）。
   * 该回调不得再写 trigger 事件：closed 由宿主在回调之后写。
   */
  readonly onTriggerFired?: (
    handle: ExecutorSessionHandle,
    fire: TriggerFire,
    definition: TriggerDefinition,
  ) => Promise<TriggerOutcome> | TriggerOutcome;
  /**
   * 一次审批裁决之后的通知；缺席 = 不通知。
   *
   * 裁决只落在日志里，agent 靠它才知道「批了还是拒了」。
   */
  readonly onApprovalDecided?: (
    handle: ExecutorSessionHandle,
    decision: ApprovalDecision,
  ) => void;
  /** 注入恢复端口；缺席 = 不恢复（不猜 agent inbox 的形状）。 */
  readonly injections?: (executorSessionId: string) => {
    recover(input: {
      readonly events: readonly ExecutorEvent[];
      readonly append: (event: PendingExecutorEvent) => Promise<void>;
    }): Promise<number>;
  };
  /** order 状态未知时的对账；按会话分派（同一宿主可能同时驱动多条会话）。 */
  readonly onUnknown?: (executorSessionId: string) => Promise<void> | void;
  /** loop 起来之后通知外部（行情订阅用它拿 header/持仓）。 */
  readonly onAttach?: (handle: ExecutorSessionHandle) => void;
  /** loop 停掉之后回收外部订阅。 */
  readonly onDetach?: (executorSessionId: string) => void;
  /**
   * 会话创建并 attach 之后的后台动作。
   *
   * 实盘会话用它立刻对一次账：交易详情页的账户/持仓只读 `book/snapshot`，
   * 而默认调度要到第一拍（5 分钟）才写，新会话的头几分钟只能显示空账户。
   */
  readonly onCreated?: (handle: ExecutorSessionHandle) => void;
  readonly timers?: ClockTimers;
  /** service 的 `at` 与 clock 的 `now` 共用同一个时钟，测试靠它钉住时间戳。 */
  readonly now?: () => number;
  /**
   * 列表里遇到读不出来的会话时的诊断口。传 `ctx.logger.warn` 即可；缺席时静默跳过
   * （列表是展示面，坏一条不能把整页压空）。
   */
  readonly warn?: (message: string) => void;
}

/** `list()` 的一行；摘要来自 persistence.list，state 从日志折叠。 */
export interface ExecutorSessionListEntry {
  readonly sessionId: string;
  readonly createdAt: number;
  readonly lastSeq: number;
  readonly state: ExecutorSessionState;
}

/** `inspect()` 的单会话投影；`updatedAt` 是最后一条事件的 `at`，空日志没有。 */
export interface ExecutorSessionInspection {
  readonly header: ExecutorSessionHeader;
  readonly state: ExecutorSessionState;
  readonly lastSeq: number;
  readonly updatedAt?: number;
  readonly title?: string;
  readonly strategyId?: string;
  readonly mode?: 'paper' | 'live' | 'testnet' | 'backtest';
  readonly riskMode?: string;
  /** 仍然打开着的 agent session（出生名单经 link 事件修正后）。 */
  readonly agents: readonly string[];
}

/** `restoreRunning` 的单条结果；state 只描述这次恢复，不改日志状态。 */
export interface ExecutorSessionRestoreResult {
  readonly sessionId: string;
  readonly state: 'recovered' | 'skipped' | 'failed';
  readonly error?: string;
}

function riskModeOf(header: ExecutorSessionHeader): string | undefined {
  const value = header.policies['risk']?.value;
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const mode = (value as Record<string, unknown>)['mode'];
  return typeof mode === 'string' ? mode : undefined;
}

/** agent 的回声：不带正文，只记 agent 自己确认的区间与决定。 */
export interface ExecutorAgentTurnInput {
  readonly agentSessionId: string;
  readonly seqFrom: number;
  readonly seqTo: number;
  readonly decision: 'act' | 'hold' | 'ask';
  readonly toolCalls?: readonly string[];
  readonly digest?: string;
}

export interface WebhookTriggerInput {
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly body?: unknown;
}

/** 新建会话时的初始脚本（策略种子）。 */
export interface ExecutorSessionCreateInit {
  readonly scripts?: readonly SeedSessionScript[];
}

export interface ExecutorSessionHostTerminalOptions {
  readonly title?: string;
  readonly events?: readonly PendingExecutorEvent[];
  readonly by?: string;
}

export interface ExecutorSessionHost {
  /** 新建即运行：日志先写 created/started，再武装循环。 */
  create(
    header: ExecutorSessionHeader,
    by: string,
    init?: ExecutorSessionCreateInit,
  ): Promise<ExecutorSessionHandle>;
  /**
   * 建一条直接落终态的会话（回测结果）：created/started → title → 调用方事件 → stopped。
   * 不需要驱动 loop，但 header 仍要有合法调度，否则 create 会拒绝。
   */
  createTerminal(
    header: ExecutorSessionHeader,
    options: ExecutorSessionHostTerminalOptions,
  ): Promise<ExecutorSessionHandle>;
  /** 打开已有会话；缺席返回 undefined，日志里仍是 running 才会接管。 */
  open(executorSessionId: string): Promise<ExecutorSessionHandle | undefined>;
  /**
   * 后台恢复一条 running 的会话。
   *
   * 读侧（页面/快照/历史）只读日志，不拿 attach 当读的门：交易所对账可能要几十秒，
   * 把它塞进 GET 会让首屏一直停在骨架上。同一会话只启动一次；失败只 warn。
   */
  resume(executorSessionId: string): void;
  /** 先停循环再写终态，让 scheduler/stopped 排在 session/stopped 之前。 */
  stop(executorSessionId: string, reason?: string): Promise<boolean>;
  link(executorSessionId: string, agentSessionId: string): Promise<boolean>;
  unlink(executorSessionId: string, agentSessionId?: string): Promise<boolean>;
  listAgents(executorSessionId: string): Promise<readonly string[]>;
  /** 读整份 日志（只读，不占写者）；会话不存在时把 not-found 原样抛给调用方。 */
  read(executorSessionId: string): Promise<readonly ExecutorEvent[]>;
  /** 列表页投影：最新的在前；读不出来的会话跳过并 warn，不拖垮整张列表。 */
  list(): Promise<readonly ExecutorSessionListEntry[]>;
  /**
   * 启动恢复：只接管日志里仍是 running 的会话；stopped/failed/created 记 skipped。
   * 锁被占（duplicate）也记 skipped，其它错误记 failed（会话侧已写 session/failed）。
   */
  restoreRunning(): Promise<readonly ExecutorSessionRestoreResult[]>;
  /** 单会话投影；没有 header（不存在或只剩目录）就是 undefined，不是空投影。 */
  inspect(executorSessionId: string): Promise<ExecutorSessionInspection | undefined>;

  /**
   * 读执行器按「账户 + 标的」产出的下单表单。
   *
   * 没有挂着的执行器（恢复在途）/会话不存在时抛 `not-found`，账户不存在时抛
   * `account-not-found`；执行器不提供表单时返回 null。
   */
  orderForm(
    executorSessionId: string,
    input: { readonly accountId: string; readonly ticker: string },
  ): Promise<OrderForm | null>;
  /** 只算不下：转发给会话里挂着的执行器；没有 previewOrder 时返回 null。 */
  previewOrder(
    executorSessionId: string,
    request: OrderFormPreviewRequest,
  ): Promise<OrderFormPreview | null>;
  /** 当前仍挂着 clock+loop 的会话 id；runtime 没接住的会话不在里面。 */
  activeIds(): readonly string[];
  /** 每条已 attach 会话的调度读数（下次时点、上次 tick、状态）。 */
  schedulerStatuses(): readonly ExecutorSessionSchedulerStatus[];
  /** agent 处理完一段注入后的回执；agent 未打开时返回 false。 */
  recordAgentTurn(executorSessionId: string, input: ExecutorAgentTurnInput): Promise<boolean>;
  /** 运行期策略变更；返回写入的 version（同 policyId 递增）。 */
  setPolicy(
    executorSessionId: string,
    policyId: string,
    value: unknown,
    by: string,
  ): Promise<number | undefined>;
  /** 换策略脚本：revision 必须大于当前值；成功返回 true。 */
  reviseStrategy(executorSessionId: string, revision: number, digest: string): Promise<boolean>;
  /** 清掉一条已经 raised 的错误；没有对应的未清错误时返回 false。 */
  clearError(
    executorSessionId: string,
    input: { readonly code: string; readonly scope: string; readonly retryable: boolean; readonly message: string },
  ): Promise<boolean>;
  /** external.webhook 的入口：dedupeHeader 优先，其次 body.occurrenceKey。 */
  fireWebhook(
    executorSessionId: string,
    triggerId: string,
    input: WebhookTriggerInput,
  ): Promise<TriggerFireResult>;
  /** 一次世界事件：准入后写 fired，投递，再写 closed；重复 fireId 不写第二条。 */
  fireTrigger(
    executorSessionId: string,
    input: { readonly triggerId: string; readonly occurrenceKey: string; readonly evidence?: Readonly<Record<string, unknown>> },
  ): Promise<TriggerFireResult>;
  /** 换脚本/改基线：generation +1，下一次 fireId 换新号。 */
  rebaseTrigger(executorSessionId: string, triggerId: string, reason: string): Promise<boolean>;
  /**
   * 请求一次 `manual` tick。没 attach（未知 id、终态、已 stop）时返回 false ——
   * 调用方不需要先问 `size`，这个返回值就是「这次唤醒有没有落到循环上」的答案。
   */
  wake(executorSessionId: string): boolean;
  /** 对已 attach 的会话立刻跑一次 beforeArm 对账；未 attach 或没有对账端口时返回 false。 */
  reconcile(executorSessionId: string): Promise<boolean>;
  /** 订阅会话 append（提示流）；不校验存在性，返回幂等 disposer。 */
  watchAppend(executorSessionId: string, listener: (event: ExecutorEvent) => void): () => void;
  /** 订阅本工作区全部会话的 append（组合视图）；返回幂等 disposer。 */
  watchAppendAll(listener: (executorSessionId: string, event: ExecutorEvent) => void): () => void;
  /** 投一根 live bar 进会话的 loop；同 wake，没 attach 时 false。 */
  onBar(executorSessionId: string, bar: InboundBar): boolean;
  /** 当前持有 clock+loop 的会话数（测试与诊断用，不是「打开过多少条」）。 */
  readonly size: number;
  /** 释放循环、compose 与句柄/锁；不写 session 终态（那是 stop 的事）。 */
  close(executorSessionId: string): Promise<void>;
  /** 插件卸载/重挂：停掉全部循环、关掉全部 compose，再释放 service 的句柄与锁。 */
  dispose(): Promise<void>;
  /** 当前缓存的 compose；没 attach 过（或装配还没结算）的会话是 undefined。 */
  composeOf(executorSessionId: string): ComposeExecutor | undefined;
}

interface CachedCompose {
  /** compose 的 append 闭包绑在这个句柄上，所以句柄身份就是缓存的有效期。 */
  readonly handle: ExecutorSessionHandle;
  readonly compose: ComposeExecutor;
}

/** 在途装配：并发的 attach 必须共用同一个 promise，否则会建出两份执行器与两条写链。 */
interface PendingCompose {
  readonly handle: ExecutorSessionHandle;
  readonly promise: Promise<ComposeExecutor>;
}

export function createExecutorSessionHost(
  options: ExecutorSessionHostOptions,
): ExecutorSessionHost {
  const composes = new Map<string, CachedCompose>();
  const building = new Map<string, PendingCompose>();
  /** 已开始的 stop：并发调用只允许一条去写终态，其余等它结算后返回 false。 */
  const stopping = new Map<string, Promise<boolean>>();
  /**
   * 已 attach 且 log 为 running 的会话。只能由宿主维护：service 不暴露句柄表，
   * 而 runtime 的 entries 也不对外列 id。create/open 加了之后 stop/close 必须摘掉，
   * 否则对账定时器会一直扫到一条已经停掉的会话。
   */
  const active = new Set<string>();
  /** 后台 resume 的在途 promise；同一会话只接一次，失败后清掉以便下次读重试。 */
  const resuming = new Map<string, Promise<void>>();
  /** 同一次 attach 的恢复只跑一次；并发的 open/resume 共用同一个 promise。 */
  const recovering = new Map<string, Promise<void>>();
  /** 同一会话的 fire/rebase 串行，避免两次 fire 读到同一份旧状态。 */
  const triggerChains = new Map<string, Promise<void>>();
  /** market.watch 的跨 bar 基线；按会话分开，重启后第一次 tick 只播种。 */
  const watchCloses = new Map<string, Map<string, number>>();
  /**
   * 私有推送（`Executor.watch`）触发的同步。推送只是「可能有变化」，真正的
   * 事实仍然从 `syncOrders` / `snapshot` 拉；抖动用一次计时器合并，避免一串
   * 成交推送打满交易所限流。
   */
  interface AccountWatch {
    readonly stops: (() => void)[];
    timer?: ReturnType<typeof setTimeout>;
    running: boolean;
    /** 收到推送、还没同步的账户；只刷新来源账户，不连带同会话的其它账户。 */
    pending: Set<string>;
    closed: boolean;
  }
  const accountWatches = new Map<string, AccountWatch>();
  const WATCH_SYNC_DEBOUNCE_MS = 250;
  const warn = options.warn ?? (() => undefined);
  const service = createExecutorSessionService({
    persistence: options.persistence,
    ...(options.now === undefined ? {} : { now: options.now }),
    onListenerError: (error) => warn(`[dsh-invest] append listener failed:${describeError(error)}`),
  });

  /**
   * 关掉并删除一个缓存。收尾不允许盖掉调用方正在处理的那个错误（stop 的结果、create 的
   * 接线错误），所以 executor.close 的失败只能吞掉。
   *
   * 在途装配要先结算：否则它会在缓存被删之后再把 compose 放回来，那台执行器就再没人关。
   */
  async function dropCompose(executorSessionId: string): Promise<void> {
    const pending = building.get(executorSessionId);
    if (pending !== undefined) await pending.promise.catch(() => undefined);
    const cached = composes.get(executorSessionId);
    if (cached === undefined) return;
    composes.delete(executorSessionId);
    await cached.compose.close().catch(() => undefined);
  }

  /**
   * 按需构建并缓存 compose。缓存命中要求**同一个句柄**：close 之后重新 open 会拿到新句柄，
   * 旧 compose 不能再复用。
   *
   * 装配可以是异步的（`buildExecutors` 可能要去交易所读账户），所以这里返回 promise：
   * create/open 都会 await 它，再接 runtime。并发 attach 共用同一个在途 promise。
   */
  function buildCompose(handle: ExecutorSessionHandle): Promise<ComposeExecutor> {
    const cached = composes.get(handle.id);
    if (cached !== undefined) {
      if (cached.handle === handle) return Promise.resolve(cached.compose);
      composes.delete(handle.id);
      void cached.compose.close().catch(() => undefined);
    }
    const pending = building.get(handle.id);
    if (pending !== undefined && pending.handle === handle) return pending.promise;
    const append = (event: PendingExecutorEvent): Promise<void> => {
      const written = service.append(handle, event);
      if (event.type !== 'approval/decided') return written;
      const decision = approvalDecisionOf(event.data, event.refs);
      if (decision === undefined) return written;
      return written.then(() => { options.onApprovalDecided?.(handle, decision); });
    };
    const readEvents = async (): Promise<readonly ExecutorEvent[]> => {
      const events: ExecutorEvent[] = [];
      for await (const event of handle.events()) events.push(event);
      return events;
    };
    /** 会话脚本存储：读整份日志 fold，写走同一条 append 链。 */
    const scriptPort: ScriptPort = {
      async write(input) {
        const events = await readEvents();
        const scripts = foldScripts(events);
        const scriptId = input.scriptId ?? `scr_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
        const existing = scripts.get(scriptId);
        if (existing === undefined && scripts.size >= SESSION_SCRIPT_MAX_COUNT) {
          throw new ComposeError('too-many-scripts', `最多 ${String(SESSION_SCRIPT_MAX_COUNT)} 段脚本`);
        }
        const rawTimeframe = input.timeframe ?? existing?.timeframe ?? DEFAULT_SESSION_SCRIPT_TIMEFRAME;
        const timeframe = canonicalTimeframe(rawTimeframe);
        if (timeframe === undefined) {
          throw new ComposeError('bad-timeframe', 'timeframe 不是合法的契约周期');
        }
        const plot = input.plot ?? existing?.plot ?? DEFAULT_SESSION_SCRIPT_PLOT;
        const title = input.title ?? existing?.title;
        const problem = checkScriptInput({
          scriptId,
          body: input.source,
          ...(title === undefined ? {} : { title }),
          timeframe,
          plot,
        });
        if (problem !== undefined) {
          const code = (problem.includes(':') ? problem.slice(0, problem.indexOf(':')) : problem) as ComposeErrorCode;
          throw new ComposeError(code, problem);
        }
        if (options.validateScript !== undefined) {
          const checked = await options.validateScript({ body: input.source, plot });
          if (!checked.ok) throw new ComposeError(checked.code, checked.message);
        }
        const revision = (existing?.revision ?? 0) + 1;
        const digest = scriptDigest(input.source, timeframe, plot);
        const origin = input.actor === 'human' ? 'human' : 'agent';
        await append({
          v: 2,
          type: 'script/written',
          data: {
            scriptId,
            revision,
            ...(title === undefined ? {} : { title }),
            body: input.source,
            timeframe,
            plot,
            digest,
            chars: input.source.length,
            origin,
            ...(input.indicatorId === undefined ? {} : { indicatorId: input.indicatorId }),
          },
        });
        return {
          scriptId,
          ...(title === undefined ? {} : { title }),
          revision,
          digest,
          timeframe,
          plot,
          chars: input.source.length,
          origin,
          ...(input.indicatorId === undefined ? {} : { indicatorId: input.indicatorId }),
          updatedAt: options.now?.() ?? Date.now(),
        };
      },
      async list() {
        return [...foldScripts(await readEvents()).values()]
          .map(scriptMetaOf)
          .sort((left, right) => right.updatedAt - left.updatedAt || left.scriptId.localeCompare(right.scriptId));
      },
      async get(scriptId) {
        const script = foldScripts(await readEvents()).get(scriptId);
        return script === undefined ? undefined : { meta: scriptMetaOf(script), source: script.body };
      },
      async remove(scriptId) {
        const events = await readEvents();
        const scripts = foldScripts(events);
        if (!scripts.has(scriptId)) throw new ComposeError('script-missing', scriptId);
        const inUse = [...foldTriggers(events).values()]
          .filter((state) => !state.closed && state.armed
            && state.definition?.kind === 'market.pine'
            && state.definition.params['scriptId'] === scriptId)
          .map((state) => state.triggerId);
        if (inUse.length > 0) throw new ComposeError('script-in-use', inUse.join(','));
        await append({ v: 2, type: 'script/removed', data: { scriptId } });
        return { removed: true };
      },
    };
    const triggerPort: TriggerPort = {
      async define(input) {
        const events = await readEvents();
        const states = foldTriggers(events);
        const triggerId = input.triggerId ?? `trg_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
        if (states.has(triggerId)) throw new ComposeError('duplicate-trigger', triggerId);
        let params = input.params;
        if (input.kind === 'market.pine') {
          const scriptId = input.params['scriptId'];
          if (typeof scriptId !== 'string' || scriptId === '') {
            throw new ComposeError('bad-args', 'market.pine requires scriptId');
          }
          const script = foldScripts(events).get(scriptId);
          if (script === undefined) throw new ComposeError('script-missing', scriptId);
          const normalized = normalizePineParams(input.params, script);
          if (!normalized.ok) throw new ComposeError(normalized.code, normalized.message);
          params = { ...normalized.params };
        } else if (input.kind === 'market.watch') {
          const rawTimeframe = input.params['timeframe'];
          if (rawTimeframe !== undefined) {
            if (typeof rawTimeframe !== 'string' || rawTimeframe === '') {
              throw new ComposeError('bad-args', 'market.watch timeframe must be a non-empty string');
            }
            const timeframe = canonicalTimeframe(rawTimeframe);
            if (timeframe === undefined) throw new ComposeError('bad-timeframe', `timeframe 不是合法的契约周期:${rawTimeframe}`);
            params = { ...input.params, timeframe };
          }
        }
        await append({
          v: 2, type: 'trigger/defined',
          data: { triggerId, definition: { kind: input.kind, params } },
        });
        return { triggerId };
      },
      async arm(triggerId) {
        const events = await readEvents();
        const state = foldTriggers(events).get(triggerId);
        if (state === undefined || state.closed || state.armed) return false;
        if (state.definition?.kind === 'market.pine') {
          const scriptId = state.definition.params['scriptId'];
          if (typeof scriptId !== 'string' || !foldScripts(events).has(scriptId)) {
            throw new ComposeError('script-missing', typeof scriptId === 'string' ? scriptId : '');
          }
        }
        await append({ v: 2, type: 'trigger/armed', data: { triggerId } });
        return true;
      },
      async disarm(triggerId) {
        const state = foldTriggers(await readEvents()).get(triggerId);
        if (state === undefined || state.closed || !state.armed) return false;
        await append({ v: 2, type: 'trigger/disarmed', data: { triggerId } });
        return true;
      },
    };
    const promise = (async (): Promise<ComposeExecutor> => {
      const executors = await options.buildExecutors(handle.header, append);
      /*
       * 接入即公布一次账户快照。paper 的账本只在执行器手里，不主动报的话，持仓页要
       * 等到第一次下单或下一拍 tick 才有事实 —— 新会话看起来像「执行器不回报持仓」。
       *
       * 只对 paper 做：live/testnet 的 book 是「上次同步时交易所的样子」，接入时先写
       * 一帧会把停机期间的外部变动吸收成已知状态，随后的对账就看不到 drift 了。
       * 失败只吞掉（市场/凭据不可用时本来就没快照），不能因此拒绝接入。
       */
      for (const executor of executors) {
        if (executor.prime === undefined || executor.account.mode !== 'paper') continue;
        await executor.prime().catch(() => undefined);
      }
      const compose = createSessionCompose({
        executors,
        ...(options.subscriptions === undefined
          ? {}
          : { subscriptions: options.subscriptions(handle.id) }),
        triggers: triggerPort,
        scripts: scriptPort,
        append,
      });
      composes.set(handle.id, { handle, compose });
      return compose;
    })();
    const entry: PendingCompose = { handle, promise };
    building.set(handle.id, entry);
    return promise.finally(() => {
      if (building.get(handle.id) === entry) building.delete(handle.id);
    });
  }

  const runtime = createExecutorSessionRuntime({
    composeOf: buildCompose,
    // 日志的调度不是出生事实：宿主按 header 决定，runtime 只负责「没有就拒绝」。
    scheduleOf: (handle) => options.scheduleOf(handle.header),
    ...(options.market === undefined ? {} : { market: options.market }),
    ...(options.series === undefined ? {} : { series: options.series }),
    ...(options.authorize === undefined ? {} : { authorize: options.authorize }),
    ...(options.risk === undefined ? {} : { risk: options.risk }),
    ...(options.approval === undefined ? {} : { approval: options.approval }),
    ...(options.onUnknown === undefined ? {} : { onUnknown: options.onUnknown }),
    onAttach: (handle: ExecutorSessionHandle) => {
      try {
        attachAccountWatches(handle);
      } catch (error) {
        warn(`[dsh-invest] account watch attach failed for ${handle.id}:${describeError(error)}`);
      }
      options.onAttach?.(handle);
    },
    onDetach: (executorSessionId: string) => {
      detachAccountWatches(executorSessionId);
      options.onDetach?.(executorSessionId);
    },
    ...(options.beforeArm === undefined ? {} : { beforeArm: async (handle: ExecutorSessionHandle, compose: ComposeExecutor) => { await options.beforeArm!(handle, compose); } }),
    evaluateTriggers: (handle: ExecutorSessionHandle, input: { at: number; tickSeq: number; bars: readonly BarAggregate[] }) => evaluateTick(handle, input),
    ...(options.timers === undefined ? {} : { timers: options.timers }),
    ...(options.now === undefined ? {} : { now: options.now }),
  });

  /** `create` 的唯一实现；active 只在这里加入。 */
  async function createSession(
    header: ExecutorSessionHeader,
    by: string,
    init?: ExecutorSessionCreateInit,
  ): Promise<ExecutorSessionHandle> {
    const handle = await service.create(header);
    try {
      // 先写两条生命周期事件，再建 compose 与循环。反过来会让 attach 抢在 created/started
      // 之前落盘，也让「建不起来」的会话被误以为已经跑起来了。
      await service.append(handle, { v: 2, type: 'session/created', data: { by } });
      /*
       * 策略种子写在 created/started 之间：它是出生事实，attach 时求值器已经能读到；
       * 写失败不让建会话失败——一条没有初始脚本的会话仍然可用，agent 可以自己写。
       */
      for (const seed of init?.scripts ?? []) {
        try {
          await service.append(handle, seedScriptEvent(seed));
        } catch (error) {
          warn(`[dsh-invest] seed script failed for ${handle.id}/${seed.scriptId}:${describeError(error)}`);
        }
      }
      await service.append(handle, { v: 2, type: 'session/started', data: { by } });
      // 装配可能要去交易所读一次账户；await 之后 runtime.created 才一定拿到现成的 compose，
      // 失败也就落在「已 started 但没跑起来」这条可被下一次 open 接管的日志状态上。
      await buildCompose(handle);
      await runtime.created(handle);
      active.add(handle.id);
      options.onCreated?.(handle);
      return handle;
    } catch (error) {
      // 已经落盘的 started 是日志事实，不补写 stopped（那会伪造一次用户停止）；把本进程
      // 握着的循环/compose/句柄放掉，失败原样抛给调用方，日志仍可被下一次 open 接管。
      active.delete(handle.id);
      await runtime.release(handle.id).catch(() => undefined);
      await dropCompose(handle.id);
      await service.close(handle.id).catch(() => undefined);
      throw error;
    }
  }

  /** `list()` 的唯一实现。 */
  async function listEntries(): Promise<readonly ExecutorSessionListEntry[]> {
    const summaries = await options.persistence.list();
    const entries: ExecutorSessionListEntry[] = [];
    for (const summary of summaries) {
      try {
        // header 是「这条会话还能被描述」的判据（inspect 也以它为准），createdAt 也取它的。
        const header = await options.persistence.readHeader(summary.sessionId);
        if (header === undefined) {
          warn(`[dsh-invest] 跳过没有 header 的执行会话 ${summary.sessionId}`);
          continue;
        }
        entries.push({
          sessionId: summary.sessionId,
          createdAt: header.createdAt,
          lastSeq: summary.lastSeq,
          state: summary.state,
        });
      } catch (error) {
        // 一条坏日志不该让整张列表消失：跳过它，把原因交给调用方注入的 warn。
        warn(`[dsh-invest] 跳过不可读的执行会话 ${summary.sessionId}:${describeError(error)}`);
      }
    }
    // 列表页要「最近的在上」；同刻按 id 定序，避免两次调用顺序漂移。
    return entries.sort((left, right) => right.createdAt - left.createdAt
      || left.sessionId.localeCompare(right.sessionId));
  }

  async function createTerminalSession(
    header: ExecutorSessionHeader,
    terminal: ExecutorSessionHostTerminalOptions,
  ): Promise<ExecutorSessionHandle> {
    const handle = await createSession(header, terminal.by ?? 'human');
    const compose = composes.get(handle.id)?.compose;
    if (compose === undefined) throw new Error(`executor session ${handle.id} has no compose after create`);
    await compose.append({
      v: 2,
      type: 'title/title',
      data: { title: terminal.title ?? header.sessionId },
    });
    for (const event of terminal.events ?? []) await compose.append(event);
    await host.stop(handle.id, 'backtest');
    return handle;
  }

  const OPEN_ORDER = new Set(['intent', 'ack', 'partial']);

  /**
   * 本地已经记过的累计成交额/手续费（按 clientOrderId）。
   *
   * 订单投影只有 `filledQty`；成交额与手续费在成交行上。不汇总它们，周期同步
   * 会把整笔成交额/手续费再写一遍。
   */
  function cumulativeFillsOf(snapshot: ReturnType<typeof projectExecutorSession>): Map<string, { notional: number; fee: number }> {
    const totals = new Map<string, { notional: number; fee: number }>();
    for (const fill of Object.values(snapshot.fills)) {
      const clientOrderId = fill.clientOrderId;
      if (clientOrderId === undefined) continue;
      const current = totals.get(clientOrderId) ?? { notional: 0, fee: 0 };
      current.notional += fill.qty * fill.price;
      current.fee += fill.fee ?? 0;
      totals.set(clientOrderId, current);
    }
    return totals;
  }

  /** 某个账户还开着的订单 → 恢复/同步所需的增量事实。 */
  function recoveryOrdersOf(
    snapshot: ReturnType<typeof projectExecutorSession>,
    account: ExecutorSessionHeader['accounts'][number],
  ): readonly RecoveryOrder[] {
    const totals = cumulativeFillsOf(snapshot);
    return Object.values(snapshot.orders)
      .filter((order) => OPEN_ORDER.has(order.status)
        && order.executorId === account.executorId
        && order.accountId === account.accountId)
      .map((order) => ({
        clientOrderId: order.clientOrderId,
        ...(order.qty === undefined ? {} : { qty: order.qty }),
        ...(order.price === undefined ? {} : { price: order.price }),
        ...(order.filledQty === undefined ? {} : { filledQty: order.filledQty }),
        ...(order.instrument === undefined ? {} : { instrument: order.instrument }),
        ...(order.side === undefined ? {} : { side: order.side }),
        ...(order.venueOrderId === undefined ? {} : { venueOrderId: order.venueOrderId }),
        ...(totals.has(order.clientOrderId) ? { filledNotional: totals.get(order.clientOrderId)!.notional } : {}),
        ...(totals.has(order.clientOrderId) ? { feeNotional: totals.get(order.clientOrderId)!.fee } : {}),
      }));
  }

  /** 私有推送的一批事件落成一次拉取：挂单增量 + 账户快照。只同步来源账户。 */
  async function syncFromPush(handle: ExecutorSessionHandle, accountIds?: readonly string[]): Promise<void> {
    const compose = composes.get(handle.id)?.compose;
    if (compose === undefined) return;
    const events: ExecutorEvent[] = [];
    try {
      for await (const event of handle.events()) events.push(event);
    } catch (error) {
      warn(`[dsh-invest] push sync could not read ${handle.id}:${describeError(error)}`);
      return;
    }
    const snapshot = projectExecutorSession(events);
    const knownOrderIds = Object.keys(snapshot.orders);
    for (const account of handle.header.accounts) {
      if (accountIds !== undefined && !accountIds.includes(account.accountId)) continue;
      const executor = compose.executorOf({
        kind: 'executor', executorId: account.executorId, accountId: account.accountId,
      });
      if (executor === undefined) continue;
      try {
        if (executor.syncOrders !== undefined) {
          await executor.syncOrders({ orders: recoveryOrdersOf(snapshot, account), knownOrderIds });
        }
      } catch (error) {
        warn(`[dsh-invest] push order sync failed for ${handle.id}/${account.accountId}:${describeError(error)}`);
      }
      try {
        await executor.prime?.();
      } catch (error) {
        warn(`[dsh-invest] push snapshot failed for ${handle.id}/${account.accountId}:${describeError(error)}`);
      }
    }
  }

  function runAccountWatch(handle: ExecutorSessionHandle, state: AccountWatch): void {
    if (state.closed) return;
    state.timer = undefined;
    state.running = true;
    const accounts = [...state.pending];
    state.pending.clear();
    void syncFromPush(handle, accounts).catch((error: unknown) => {
      warn(`[dsh-invest] push sync failed for ${handle.id}:${describeError(error)}`);
    }).finally(() => {
      state.running = false;
      if (!state.closed && state.pending.size > 0) scheduleAccountWatch(handle, state);
    });
  }

  function scheduleAccountWatch(handle: ExecutorSessionHandle, state: AccountWatch, accountId?: string): void {
    if (state.closed) return;
    if (accountId !== undefined) state.pending.add(accountId);
    if (state.running || state.timer !== undefined || state.pending.size === 0) return;
    state.timer = setTimeout(() => runAccountWatch(handle, state), WATCH_SYNC_DEBOUNCE_MS);
    (state.timer as { unref?: () => void }).unref?.();
  }

  /**
   * 账户私有推送只在有 watch 的执行器上存在。订阅在 attach 之后、detach 时退订；
   * 推送里解析出的只是「去看一眼」，绝不会把推送本身写成成交。
   */
  function attachAccountWatches(handle: ExecutorSessionHandle): void {
    if (accountWatches.has(handle.id)) return;
    const compose = composes.get(handle.id)?.compose;
    if (compose === undefined) return;
    const state: AccountWatch = { stops: [], running: false, pending: new Set(), closed: false };
    for (const account of handle.header.accounts) {
      const executor = compose.executorOf({
        kind: 'executor', executorId: account.executorId, accountId: account.accountId,
      });
      if (executor?.watch === undefined) continue;
      try {
        state.stops.push(executor.watch(() => scheduleAccountWatch(handle, state, account.accountId)));
      } catch (error) {
        warn(`[dsh-invest] account watch failed to start for ${handle.id}/${account.accountId}:${describeError(error)}`);
      }
    }
    if (state.stops.length > 0) accountWatches.set(handle.id, state);
  }

  function detachAccountWatches(executorSessionId: string): void {
    const state = accountWatches.get(executorSessionId);
    if (state === undefined) return;
    accountWatches.delete(executorSessionId);
    state.closed = true;
    if (state.timer !== undefined) clearTimeout(state.timer);
    state.timer = undefined;
    for (const stop of state.stops) {
      try {
        stop();
      } catch (error) {
        warn(`[dsh-invest] account watch stop failed for ${executorSessionId}:${describeError(error)}`);
      }
    }
  }

  /**
   * attach 之后的恢复：先收口注入，再按 clientOrderId 回查订单。只补事实，不重发单。
   * 失败只 warn：恢复是尽力而为，不能因为一个 agent 不在线就让会话打不开。
   */
  async function recoverSession(handle: ExecutorSessionHandle): Promise<void> {
    const events: ExecutorEvent[] = [];
    for await (const event of handle.events()) events.push(event);
    const snapshot = projectExecutorSession(events);
    const injections = options.injections?.(handle.id);
    const unresolved = snapshot.injects.filter((entry) => entry.status === 'prepared' || entry.status === 'sent');
    if (injections !== undefined && unresolved.length > 0) {
      await injections.recover({ events, append: (event) => service.append(handle, event) });
    }
    const compose = composes.get(handle.id)?.compose;
    if (compose === undefined) return;
    for (const account of handle.header.accounts) {
      const orders = recoveryOrdersOf(snapshot, account);
      if (orders.length === 0) continue;
      const executor = compose.executorOf({
        kind: 'executor', executorId: account.executorId, accountId: account.accountId,
      });
      try {
        await executor?.recover?.({ orders });
      } catch (error) {
        warn(`[dsh-invest] order recovery failed for ${handle.id}:${describeError(error)}`);
      }
    }
    /*
     * 订阅表是投影，投递却依赖进程内的 mux 引用：重启后日志说「还订阅着」，
     * broker 里一条都没有。按投影里 open 的行重开，并沿用日志里的 subscriptionId，
     * 后续 inject/subscriptionId 与 unsubscribe 才对得上。
     */
    await restoreSubscriptions(handle, snapshot);
  }

  /** attach 之后的恢复只做一次；`open` 被并发调用时不能重复注入/回查订单。 */
  function recoverOnce(handle: ExecutorSessionHandle): Promise<void> {
    const existing = recovering.get(handle.id);
    if (existing !== undefined) return existing;
    const run = recoverSession(handle).catch((error: unknown) => {
      warn(`[dsh-invest] session recovery failed for ${handle.id}:${describeError(error)}`);
    }).finally(() => {
      if (recovering.get(handle.id) === run) recovering.delete(handle.id);
    });
    recovering.set(handle.id, run);
    return run;
  }

  async function restoreSubscriptions(
    handle: ExecutorSessionHandle,
    snapshot: ReturnType<typeof projectExecutorSession>,
  ): Promise<void> {
    const port = options.subscriptions?.(handle.id);
    if (port === undefined) return;
    for (const subscription of snapshot.subscriptions) {
      if (subscription.status !== 'open' || subscription.subscriptionId === undefined) continue;
      try {
        await port.open({
          agentSessionId: subscription.agentSessionId,
          kind: subscription.kind,
          key: subscription.key,
          subscriptionId: subscription.subscriptionId,
        });
      } catch (error) {
        // 一条订阅恢复失败不该挡住整条会话：后面的帧再失败会走 inject/failed。
        warn(`[dsh-invest] subscription restore failed for ${handle.id}/${subscription.subscriptionId}:${describeError(error)}`);
      }
    }
  }

  /**
   * tick 内的 trigger 求值：market.watch 的 price-cross 只在穿过 level 的那根 bar
   * 上 fire；没有跨 tick 基线时只播种。firing 仍走 host.fireTrigger（准入/closed 一致）。
   */
  async function evaluateTick(
    handle: ExecutorSessionHandle,
    input: { readonly at: number; readonly tickSeq: number; readonly bars: readonly BarAggregate[] },
  ): Promise<void> {
    let events: readonly ExecutorEvent[] | undefined;
    /*
     * paper 的挂单只能靠这里收敛：执行器没有自己的时钟，核心也不在别的路径上查
     * 订单状态。只在 paper 账户上做 —— live/testnet 的 `orderStatus` 是一次真实
     * 网络请求，每个 tick 轮询会把交易所限速打穿。空 tick 也要跑：没有新 bar
     * 不等于没有需要收口的挂单。
     */
    const compose = composes.get(handle.id)?.compose;
    const paperAccounts = handle.header.accounts.filter((account) => account.mode === 'paper');
    if (compose !== undefined && paperAccounts.length > 0) {
      const loaded: ExecutorEvent[] = [];
      for await (const event of handle.events()) loaded.push(event);
      events = loaded;
      const snapshot = projectExecutorSession(loaded);
      for (const account of paperAccounts) {
        const orders = recoveryOrdersOf(snapshot, account);
        const executor = compose.executorOf({
          kind: 'executor', executorId: account.executorId, accountId: account.accountId,
        });
        if (executor?.syncOrders === undefined) continue;
        try {
          // 即使没有 open order 也要推进：持仓期间强平检查只能靠这一条。
          await executor.syncOrders({ orders, knownOrderIds: Object.keys(snapshot.orders) });
        } catch (error) {
          warn(`[dsh-invest] paper order sync failed for ${handle.id}:${describeError(error)}`);
        }
      }
    }
    if (input.bars.length === 0) return;
    if (events === undefined) {
      const loaded: ExecutorEvent[] = [];
      for await (const event of handle.events()) loaded.push(event);
      events = loaded;
    }
    const states = foldTriggers(events).values();
    let previous = watchCloses.get(handle.id);
    if (previous === undefined) {
      previous = new Map();
      watchCloses.set(handle.id, previous);
    }
    const fires = marketWatchFires(
      states,
      input.bars.map((bar) => ({
        venue: bar.venue, instrument: bar.instrument, timeframe: bar.timeframe,
        close: bar.last, toTime: bar.toTime,
      })),
      previous,
    );
    for (const fire of fires) {
      await host.fireTrigger(handle.id, {
        triggerId: fire.triggerId,
        occurrenceKey: fire.occurrenceKey,
        evidence: fire.evidence,
      }).catch((error: unknown) => {
        warn(`[dsh-invest] watch trigger failed for ${handle.id}:${describeError(error)}`);
      });
    }
  }


  async function executorOfSessionAccount(executorSessionId: string, accountId: string): Promise<Executor> {
    const header = await options.persistence.readHeader(executorSessionId);
    if (header === undefined) throw new Error('not-found');
    const account = header.accounts.find((entry) => entry.accountId === accountId);
    if (account === undefined) throw new Error('account-not-found');
    const executor = composes.get(executorSessionId)?.compose.executorOf({
      kind: 'executor', executorId: account.executorId, accountId: account.accountId,
    });
    if (executor === undefined) throw new Error('not-found');
    return executor;
  }

  const host: ExecutorSessionHost = {
    create: createSession,
    createTerminal: createTerminalSession,

    async open(executorSessionId) {
      const handle = await service.open(executorSessionId);
      if (handle === undefined) return undefined;
      try {
        // runtime 只在日志仍是 running 时 attach；stopped/failed 的会话不建 compose。
        await runtime.opened(handle);
        // opened 对 created/终态是 no-op，只有 running 的句柄才是真正接住了循环。
        if (handle.state === 'running') {
          await recoverOnce(handle);
          active.add(handle.id);
        }
        return handle;
      } catch (error) {
        active.delete(handle.id);
        // 只有「恢复流程自己失败」才把 running 收成 failed；锁被占等接线错误不动日志。
        if (error instanceof ExecutorRecoveryError && handle.state === 'running') {
          await service.append(handle, {
            v: 2,
            type: 'session/failed',
            data: {
              code: 'recovery-failed',
              by: 'host',
              reason: error.message.slice(0, 200),
            },
          }).catch(() => undefined);
        }
        await runtime.release(handle.id).catch(() => undefined);
        await dropCompose(handle.id);
        await service.close(handle.id).catch(() => undefined);
        throw error;
      }
    },

    resume(executorSessionId) {
      if (active.has(executorSessionId) || resuming.has(executorSessionId)) return;
      const run = host.open(executorSessionId).then(() => undefined).catch((error: unknown) => {
        warn(`[dsh-invest] executor session resume failed for ${executorSessionId}:${describeError(error)}`);
      }).finally(() => {
        if (resuming.get(executorSessionId) === run) resuming.delete(executorSessionId);
      });
      resuming.set(executorSessionId, run);
    },

    async recordAgentTurn(executorSessionId, input) {
      const handle = await service.open(executorSessionId);
      if (handle === undefined) return false;
      const agents = await service.listAgents(executorSessionId);
      if (!agents.includes(input.agentSessionId)) return false;
      await service.append(handle, {
        v: 2, type: 'agent/turn',
        data: {
          agentSessionId: input.agentSessionId,
          seqFrom: input.seqFrom,
          seqTo: input.seqTo,
          decision: input.decision,
          ...(input.toolCalls === undefined ? {} : { toolCalls: input.toolCalls }),
          ...(input.digest === undefined ? {} : { digest: input.digest }),
        },
      });
      return true;
    },

    async setPolicy(executorSessionId, policyId, value, by) {
      const handle = await service.open(executorSessionId);
      if (handle === undefined || policyId === '' || by === '') return undefined;
      const events: ExecutorEvent[] = [];
      for await (const event of handle.events()) events.push(event);
      let version = 1;
      for (const event of events) {
        if (event.type !== 'policy/set') continue;
        const data = event.data;
        if (data === null || typeof data !== 'object' || Array.isArray(data)) continue;
        const row = data as Record<string, unknown>;
        if (row['policyId'] !== policyId) continue;
        const current = row['version'];
        if (typeof current === 'number' && Number.isSafeInteger(current)) version = Math.max(version, current + 1);
      }
      await service.append(handle, {
        v: 2, type: 'policy/set',
        data: { policyId, version, value, by },
      });
      return version;
    },

    async reviseStrategy(executorSessionId, revision, digest) {
      const handle = await service.open(executorSessionId);
      if (handle === undefined || !Number.isSafeInteger(revision) || revision <= 0 || digest === '') return false;
      const events: ExecutorEvent[] = [];
      for await (const event of handle.events()) events.push(event);
      let current = handle.header.strategy?.revision ?? 0;
      for (const event of events) {
        if (event.type !== 'strategy/revision') continue;
        const data = event.data;
        if (data === null || typeof data !== 'object' || Array.isArray(data)) continue;
        const value = (data as Record<string, unknown>)['revision'];
        if (typeof value === 'number' && Number.isSafeInteger(value)) current = Math.max(current, value);
      }
      if (revision <= current) return false;
      await service.append(handle, { v: 2, type: 'strategy/revision', data: { revision, digest } });
      return true;
    },

    async clearError(executorSessionId, input) {
      const handle = await service.open(executorSessionId);
      if (handle === undefined) return false;
      const events: ExecutorEvent[] = [];
      for await (const event of handle.events()) events.push(event);
      const key = `${input.code}\u0000${input.scope}`;
      let open = false;
      for (const event of events) {
        if (event.type !== 'error/raised' && event.type !== 'error/cleared') continue;
        const data = event.data;
        if (data === null || typeof data !== 'object' || Array.isArray(data)) continue;
        const row = data as Record<string, unknown>;
        if (`${String(row['code'])}\u0000${String(row['scope'])}` !== key) continue;
        open = event.type === 'error/raised';
      }
      if (!open) return false;
      await service.append(handle, {
        v: 2, type: 'error/cleared',
        data: {
          code: input.code, scope: input.scope,
          retryable: input.retryable, message: input.message.slice(0, 200),
        },
      });
      return true;
    },

    async fireWebhook(executorSessionId, triggerId, input) {
      const handle = await service.open(executorSessionId);
      if (handle === undefined) return { fired: false, reason: 'unknown-session' };
      const events: ExecutorEvent[] = [];
      for await (const event of handle.events()) events.push(event);
      const state = foldTriggers(events).get(triggerId);
      if (state === undefined || state.definition === undefined) {
        await service.append(handle, { v: 2, type: 'trigger/rejected', data: { reason: 'unknown-trigger' } });
        return { fired: false, reason: 'unknown-trigger' };
      }
      const dedupeHeader = state.definition.params['dedupeHeader'];
      const headerOf = (name: string): string | undefined => {
        const value = input.headers[name] ?? input.headers[name.toLowerCase()];
        const first = Array.isArray(value) ? value[0] : value;
        return typeof first === 'string' && first !== '' ? first : undefined;
      };
      const body = input.body;
      const bodyKey = body !== null && typeof body === 'object' && !Array.isArray(body)
        ? (body as { occurrenceKey?: unknown }).occurrenceKey
        : undefined;
      const occurrenceKey = typeof dedupeHeader === 'string' && dedupeHeader !== ''
        ? headerOf(dedupeHeader)
        : typeof bodyKey === 'string' && bodyKey !== ''
          ? bodyKey
          : undefined;
      if (occurrenceKey === undefined) {
        await service.append(handle, {
          v: 2, type: 'trigger/rejected',
          data: { reason: typeof dedupeHeader === 'string' && dedupeHeader !== '' ? 'missing-dedupe-header' : 'missing-occurrence-key' },
        });
        return { fired: false, reason: 'missing-occurrence-key' };
      }
      return host.fireTrigger(executorSessionId, {
        triggerId,
        occurrenceKey: occurrenceKey.slice(0, 200),
        evidence: { source: 'webhook' },
      });
    },

    async fireTrigger(executorSessionId, input) {
      const run = async (): Promise<TriggerFireResult> => {
        const handle = await service.open(executorSessionId);
        if (handle === undefined) return { fired: false, reason: 'unknown-session' };
        const events: ExecutorEvent[] = [];
        for await (const event of handle.events()) events.push(event);
        const at = options.now?.() ?? Date.now();
        const state = foldTriggers(events).get(input.triggerId);
        const decision = decideFire(state, { triggerId: input.triggerId, occurrenceKey: input.occurrenceKey, at });
        if (decision.kind === 'rejected') {
          await service.append(handle, { v: 2, type: 'trigger/rejected', data: { reason: decision.reason } });
          return { fired: false, reason: decision.reason };
        }
        if (decision.kind === 'suppressed') {
          await service.append(handle, {
            v: 2, type: 'trigger/suppressed',
            data: { triggerId: input.triggerId, reason: decision.reason },
          });
          return { fired: false, reason: decision.reason };
        }
        if (decision.kind === 'duplicate') return { fired: false, fireId: decision.fireId, reason: 'duplicate-fire' };

        await service.append(handle, {
          v: 2, type: 'trigger/fired',
          data: {
            triggerId: decision.fire.triggerId,
            fireId: decision.fire.fireId,
            occurrenceKey: decision.fire.occurrenceKey,
            ...(input.evidence === undefined ? {} : { evidence: input.evidence }),
          },
        });
        let outcome: TriggerOutcome = 'held';
        try {
          outcome = options.onTriggerFired === undefined
            ? 'held'
            : await options.onTriggerFired(
              handle,
              input.evidence === undefined ? decision.fire : { ...decision.fire, evidence: input.evidence },
              state!.definition!,
            );
        } catch (error) {
          warn(`[dsh-invest] trigger delivery failed for ${executorSessionId}:${describeError(error)}`);
          outcome = 'held';
        }
        await service.append(handle, {
          v: 2, type: 'trigger/closed',
          data: { triggerId: decision.fire.triggerId, outcome },
        });
        return { fired: true, fireId: decision.fire.fireId, outcome };
      };
      const previous = triggerChains.get(executorSessionId) ?? Promise.resolve();
      const current = previous.then(run, run);
      const tail = current.then(() => undefined, () => undefined);
      triggerChains.set(executorSessionId, tail);
      try {
        return await current;
      } finally {
        if (triggerChains.get(executorSessionId) === tail) triggerChains.delete(executorSessionId);
      }
    },

    async rebaseTrigger(executorSessionId, triggerId, reason) {
      const run = async (): Promise<boolean> => {
        const handle = await service.open(executorSessionId);
        if (handle === undefined) return false;
        const events: ExecutorEvent[] = [];
        for await (const event of handle.events()) events.push(event);
        const state = foldTriggers(events).get(triggerId);
        if (state === undefined || state.closed) return false;
        await service.append(handle, {
          v: 2, type: 'trigger/rebased',
          data: { triggerId, reason: reason.slice(0, 200) },
        });
        return true;
      };
      const previous = triggerChains.get(executorSessionId) ?? Promise.resolve();
      const current = previous.then(run, run);
      const tail = current.then(() => undefined, () => undefined);
      triggerChains.set(executorSessionId, tail);
      try {
        return await current;
      } finally {
        if (triggerChains.get(executorSessionId) === tail) triggerChains.delete(executorSessionId);
      }
    },

    async stop(executorSessionId, reason = 'user') {
      // 第二次并发 stop 不排队写第二条终态：等第一条结算后直接告诉调用方「没停到东西」。
      const inFlight = stopping.get(executorSessionId);
      if (inFlight !== undefined) {
        await inFlight.catch(() => undefined);
        return false;
      }
      const run = (async (): Promise<boolean> => {
        // release 会补 scheduler/stopped（经 compose 落盘），必须排在 session/stopped 之前。
        try {
          await runtime.release(executorSessionId);
          // release 之后循环已经不在；即使后面的 service.stop 失败，对账也不该再扫它。
          active.delete(executorSessionId);
          const handle = await service.open(executorSessionId);
          const compose = composes.get(executorSessionId)?.compose;
          if (handle !== undefined && compose !== undefined) {
            // 撤单必须在终态之前：session/stopped 之后不再有订单意图。
            for (const account of handle.header.accounts) {
              const executor = compose.executorOf({
                kind: 'executor', executorId: account.executorId, accountId: account.accountId,
              });
              try {
                await executor?.drain?.();
              } catch (error) {
                warn(`[dsh-invest] drain failed for ${executorSessionId}:${describeError(error)}`);
              }
            }
            try {
              await options.finalReconcile?.(handle, (event) => service.append(handle, event));
            } catch (error) {
              warn(`[dsh-invest] final reconcile failed for ${executorSessionId}:${describeError(error)}`);
            }
          }
          return await service.stop(executorSessionId, reason);
        } finally {
          // release/stop 谁先失败都要关执行器，否则 compose 与它的连接会一直留着。
          await dropCompose(executorSessionId);
        }
      })();
      stopping.set(executorSessionId, run);
      try {
        return await run;
      } finally {
        if (stopping.get(executorSessionId) === run) stopping.delete(executorSessionId);
      }
    },

    // 唤醒与 bar 都直接问 runtime：只有它知道这条会话此刻还有没有活着的 loop。
    // 宿主这一层不缓存「正在跑」的判断，否则 stop 之后它会先看到过期答案。
    wake: (executorSessionId) => runtime.wake(executorSessionId),
    reconcile: async (executorSessionId) => {
      if (options.beforeArm === undefined || !active.has(executorSessionId)) return false;
      const cached = composes.get(executorSessionId);
      if (cached === undefined) return false;
      await options.beforeArm(cached.handle, cached.compose);
      return true;
    },
    watchAppend: (executorSessionId, listener) => service.watchAppend(executorSessionId, listener),
    watchAppendAll: (listener) => service.watchAppendAll(listener),
    onBar: (executorSessionId, bar) => runtime.onBar(executorSessionId, bar),
    get size() { return runtime.size; },
    activeIds: () => [...active],
    schedulerStatuses: () => runtime.schedulerStatuses(),

    link: (executorSessionId, agentSessionId) => service.link(executorSessionId, agentSessionId),
    unlink: (executorSessionId, agentSessionId) => service.unlink(executorSessionId, agentSessionId),
    listAgents: (executorSessionId) => service.listAgents(executorSessionId),

    read: (executorSessionId) => options.persistence.read(executorSessionId),

    list: listEntries,

    async restoreRunning() {
      const entries = await listEntries();
      const results: ExecutorSessionRestoreResult[] = [];
      for (const entry of entries) {
        if (entry.state !== 'running') {
          results.push({ sessionId: entry.sessionId, state: 'skipped' });
          continue;
        }
        try {
          const opened = await host.open(entry.sessionId);
          results.push({ sessionId: entry.sessionId, state: opened === undefined ? 'skipped' : 'recovered' });
        } catch (error) {
          if (error instanceof PersistenceError && error.code === 'duplicate') {
            results.push({ sessionId: entry.sessionId, state: 'skipped', error: 'locked' });
          } else {
            results.push({
              sessionId: entry.sessionId,
              state: 'failed',
              error: error instanceof Error ? error.message : String(error),
            });
          }
        }
      }
      return results;
    },

    async inspect(executorSessionId) {
      const header = await options.persistence.readHeader(executorSessionId);
      if (header === undefined) return undefined;
      const stat = await options.persistence.stat(executorSessionId);
      const riskMode = riskModeOf(header);
      return {
        header,
        state: stat.state,
        lastSeq: stat.lastSeq,
        ...(stat.updatedAt === undefined ? {} : { updatedAt: stat.updatedAt }),
        ...(stat.title === undefined ? {} : { title: stat.title }),
        ...(header.strategy === undefined ? {} : { strategyId: header.strategy.strategyId }),
        ...(header.accounts[0]?.mode === undefined ? {} : { mode: header.accounts[0].mode }),
        ...(riskMode === undefined ? {} : { riskMode }),
        agents: stat.agents,
      };
    },


    async orderForm(executorSessionId, input) {
      const executor = await executorOfSessionAccount(executorSessionId, input.accountId);
      if (executor.orderForm === undefined) return null;
      return (await executor.orderForm({ ticker: input.ticker })) ?? null;
    },

    async previewOrder(executorSessionId, request) {
      const executor = await executorOfSessionAccount(executorSessionId, request.accountId);
      if (executor.previewOrder === undefined) return null;
      return (await executor.previewOrder(request)) ?? null;
    },
    async close(executorSessionId) {
      // 在途 stop 会自己写终态并关 compose；先等它，免得重复收尾。
      await (stopping.get(executorSessionId) ?? Promise.resolve()).catch(() => undefined);
      // 先停循环、再关执行器、最后才释放句柄与锁。
      try {
        await runtime.release(executorSessionId);
        // release 成功即循环已停；留一条已分离的 id 只会让 activeIds 说谎。
        active.delete(executorSessionId);
      } finally {
        await dropCompose(executorSessionId);
        await service.close(executorSessionId);
      }
    },

    async dispose() {
      // 每条会话独立收尾：一条失败不该让其余会话继续握着 clock 与锁。
      await Promise.allSettled([...stopping.values()]);
      // 在途装配也算一条要收尾的会话：它结算后会往缓存里放 compose，漏掉就没人关那台执行器。
      await Promise.allSettled([...new Set([...composes.keys(), ...building.keys()])].map(async (executorSessionId) => {
        await runtime.release(executorSessionId);
        await dropCompose(executorSessionId);
      }));
      active.clear();
      await service.dispose();
    },

    composeOf: (executorSessionId) => composes.get(executorSessionId)?.compose,
  };
  return host;
}
