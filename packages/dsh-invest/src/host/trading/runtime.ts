/**
 * 工作区交易运行时：账户/策略存储 + 每个 Executor Session 的目录、journal、订单门、组合视图。
 *
 * 与 agent session 同进程运行；没有子进程、ctx.jobs 或 IPC。同一个工作区根只有
 * 一个 runtime，因此 Executor Session journal 只有一个写者。
 *
 * @module dsh-invest/host/trading/runtime
 */

import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import {
  parseAccount,
  parseStrategy,
  parseExecutorSession,
  slugOf,
  type OrderIntent,
  type Strategy,
  type ExecutorSessionExecution,
  type OpenOrderView,
  type BookPosition,
  type PortfolioFill,
  type PortfolioView,
  buildAccountPortfolio,
  buildStrategyPortfolio,
  bookFromFills,
  type RiskRuleConfig,
  type RiskApprovalRequest,
  DEFAULT_RISK_RULE_CONFIG,
  type AccountState,
  type PriceObservation,
  type TradingAccount,
  type ExecutorSession,
  type AccountSummary,
  type HoldingView,
  type PaperAccountSpec,
  type StrategyFiles,
  type NavPoint,
  type Allocation,
  checkAllocations,
  type NavFill,
  type NavMark,
  navSeries,
  type RestingOrder,
  instrumentKeyOf,
  instrumentLabelOf,
  orderEntryTypeOf,
} from '../../shared/trading/index.ts';
import { describeError } from '../../shared/errors.ts';
import type { EgressFetch, EgressResponse } from '../feed/egress.ts';
import type { OrderInstrumentRef } from '../../shared/trading/types.ts';
import { probeEgressIp, type EgressProbe } from './egress.ts';
import { createAdmissionGate, type WakeupSink } from './admission.ts';
import { createApprovalQueue, type ApprovalQueue } from './approval-queue.ts';
import type { CollectionStore } from './collection-store.ts';
import { createTradingStores, type TradingStores } from './trading-stores.ts';
import { createExecutorRegistry, type ExecutorRegistry, type TradingExecutor } from './executors.ts';
import { executorIdentityOf } from './executor-host.ts';
import { createFileStore, type FileStore } from './file-store.ts';
import { replayFills } from './fill-replay.ts';
import { createExecutorSessionJournal, type ExecutorSessionJournal } from './journal.ts';
import { reduceOrderState, type OrderRecord } from './order-state.ts';
import type { ApprovalOutcome } from './order-gate.ts';
import { createTriggerEngine } from './triggers.ts';
import { createProtectiveOrderStore } from './protective.ts';
import { createFullAccessRule, createHumanApprovalRule, createRiskRuleRegistry, type RiskRuleRegistry } from './risk.ts';
import type { CredentialTarget, CredentialValues } from './credentials.ts';
import { ensureStrategyDocument, readStrategyDocument, strategyDirectory, strategyPath, writeStrategyDocument, type StrategyDocument } from './strategy-document.ts';
import {
  readSignalScript,
  removeSignalScript,
  writeSignalScript,
  type StrategySignalScript,
  type WriteSignalScriptInput,
} from './signal-script.ts';
import { listStrategyFiles } from './strategy-files.ts';

/**
 * 建 Executor Session 的输入。
 *
 * `execution` 是唯一的执行目标来源：回测自带 `initialCash`，实盘类带 `accountId`。
 * 不存在「账户 + 模式 + 种类」三个可以互相矛盾的平行字段。
 */
/** 下单输入（runtime 补 account/executorSession）。 */
export interface PlaceInput {
  readonly executorSessionId: string;
  readonly intent: OrderIntent;
  /** HTTP/UI 队列已经给出的审批结论；有值时规则不再问。 */
  readonly approval?: ApprovalOutcome;
  /** agent 回合内由规则调用的审批入口。 */
  readonly approve?: (request: RiskApprovalRequest) => Promise<ApprovalOutcome>;
  readonly dryRun?: boolean;
  readonly killSwitch?: boolean;
}

/** 运行时。 */
export interface TradingRuntime {
  /** 工作区绝对根;动作把策略文件路径拼成 agent 能直接读的绝对路径。 */
  readonly workspaceRoot: string;
  readonly accounts: CollectionStore<TradingAccount>;
  readonly strategies: CollectionStore<Strategy>;
  /** 归因表（M—N）：一笔持仓拆给多个策略。不进 portfolioViews。 */
  readonly allocations: CollectionStore<Allocation>;
  readonly executors: ExecutorRegistry;
  createAccount(account: TradingAccount, baseRevision: number, credentials?: CredentialValues): Promise<{ value: TradingAccount; revision: number }>;
  createStrategy(strategy: Strategy, baseRevision: number): Promise<{ value: Strategy; revision: number }>;
  readStrategyDocument(strategyId: string): Promise<StrategyDocument>;
  writeStrategyDocument(strategyId: string, markdown: string): Promise<StrategyDocument>;
  /** 策略目录的真实清单(详情页文件表)。 */
  listStrategyFiles(strategyId: string): Promise<StrategyFiles>;
  /** 读策略的信号脚本(`signal.pine`);没有脚本时 undefined。 */
  readSignalScript(strategyId: string): Promise<StrategySignalScript | undefined>;
  /** 写策略的信号脚本与配置。 */
  writeSignalScript(strategyId: string, input: WriteSignalScriptInput): Promise<StrategySignalScript>;
  /** 删掉策略的信号脚本;返回是否真的删掉了。 */
  removeSignalScript(strategyId: string): Promise<boolean>;
  readonly riskRules: RiskRuleRegistry;
  readonly approvals: ApprovalQueue;
  /** 释放运行时持有的资源。 */
  dispose(): void;
  updateAccount(accountId: string, patch: Partial<TradingAccount>, credentials?: CredentialValues): Promise<{ value: TradingAccount; revision: number }>;
  removeAccount(accountId: string): Promise<{ revision: number }>;
  /** 当前出口 IP(IPv4 / IPv6 各一次);走与交易请求相同的代理设置。 */
  egressIp(): Promise<EgressProbe | undefined>;
  /** 删除一个还没有 Executor Session 的策略;rollback 用,也防止把 Executor Session 变成孤儿。 */
  removeStrategy(strategyId: string, baseRevision: number): Promise<{ revision: number }>;
  testAccount(accountId: string): Promise<{ ok: true; state: AccountState } | { ok: false; code: string; message: string }>;
  attachStrategy(strategyId: string, sessionId: string): Promise<{ value: Strategy; revision: number }>;
  detachStrategy(strategyId: string): Promise<{ value: Strategy; revision: number }>;
  positions(accountId: string): readonly import('../../shared/trading/types.ts').HoldingView[];
  accountPositions(accountId: string): Promise<readonly HoldingView[]>;
  /** 投资组合（派生视图）：account 切片 + strategy 切片。 */
  portfolioViews(): Promise<{ readonly portfolios: readonly PortfolioView[]; readonly failures: readonly { readonly id: string; readonly message: string }[] }>;
  /** 组合视图的变更信号（成交 / 账户 / 策略）；返回退订。 */
  watchChanges(listener: () => void): () => void;
  /**
   * 策略切片的 NAV/PnL 序列（由成交 + mark 观测派生，不读组合表）。
   *
   * 只支持 strategy 切片:account 切片的净值需要场地权益的历史快照,今天没有;
   * 拿我方成交冒充账户净值会把外部活动算丢。
   */
  strategyNav(strategyId: string, options?: { readonly from?: number; readonly to?: number; readonly maxPoints?: number }): Promise<{ readonly strategyId: string; readonly points: readonly NavPoint[] }>;
  /** 整表替换归因；校验账户/策略存在与份额之和。 */
  replaceAllocations(items: readonly Allocation[], baseRevision: number): Promise<{ readonly items: readonly Allocation[]; readonly revision: number }>;
  /**
   * 账户聚合。带 `executorSessionId` 时 PnL 以那条 Executor Session 的初始资金为基线;不带时只按账户
   * 自己配置的起始现金算,读不到就报 `startingEquity` 缺失而不是编一个 10_000。
   */
  accountSummary(accountId: string, executorSessionId?: string): Promise<AccountSummary>;
  /** 账户的执行器 id;行情订阅需要它区分 spot / futures。 */
  accountExecutor(accountId: string): Promise<string | undefined>;
}

/** 构造参数。 */
interface PaperConditional {
  readonly executorSessionId: string;
  readonly clientOrderId: string;
  readonly accountId: string;
  readonly instrument: OrderInstrumentRef;
  readonly intent: OrderIntent;
  extreme?: number;
  activated?: boolean;
}

/** 执行会话投影里组合/NAV 要用的那几块。 */
export interface ExecutorProjection {
  readonly executorSessionId: string;
  readonly strategyId?: string;
  readonly createdAt: number;
  readonly accounts: readonly {
    readonly accountId: string;
    readonly executorId: string;
    readonly mode: string;
    readonly venue: string;
    readonly equity?: string | null;
    readonly initialCash?: number;
  }[];
  readonly positions: readonly {
    readonly accountId: string;
    readonly instrument: OrderInstrumentRef;
    readonly qty: string;
    readonly avg: string;
    readonly mark?: string;
    readonly notional?: string;
    readonly liquidationPrice?: string;
    readonly leverage?: number;
    readonly marginMode?: 'cross' | 'isolated';
  }[];
  readonly fills: readonly {
    readonly accountId: string;
    readonly instrument?: OrderInstrumentRef;
    readonly side?: 'buy' | 'sell';
    readonly qty: string;
    readonly price: string;
    readonly fee?: string;
    readonly time?: number;
  }[];
}

export interface TradingRuntimeOptions {
  readonly root: string;
  readonly now?: () => number;
  /** 延迟读 agents 服务；没有时信号只落盘、不唤醒。 */
  readonly wakeup?: () => WakeupSink | undefined;
  /** 共享执行器注册表；缺省时每个 runtime 自己建一个（测试/单工作区）。 */
  readonly executors?: ExecutorRegistry;
  /** 共享的账户/策略/归因表；缺省时按 root 现建一份（测试/单运行时）。 */
  readonly stores?: TradingStores;
  /** host 侧账户采样间隔（毫秒）；缺省 60_000。0 或负数表示不采样（测试用）。 */
  readonly sampleIntervalMs?: number;
  /** 执行会话投影；组合、NAV 与账户持仓从它派生。 */
  readonly executorSessions?: () => Promise<readonly ExecutorProjection[]>;
  /** 共享风控规则注册表；缺省时每个 runtime 自己建一个并注入内置规则。 */
  readonly riskRules?: RiskRuleRegistry;
  /** 出口 IP 探测用的出站面；缺省全局 `fetch`(测试可注入,生产由宿主按代理设置给)。 */
  readonly egress?: () => Promise<EgressFetch>;
  /**
   * NAV 的 mark 来源:按标的给一串 `{ at, price }`。
   *
   * 由装配侧接到行情落盘缓存(见 `host/feed/bars-cache.ts`);不注入时 NAV 只剩
   * 成交点 —— 那是**诚实的降级**,而不是拿某个假价格把曲线补齐。
   */
  readonly marks?: (instrument: import('../../shared/trading/types.ts').OrderInstrumentRef) => Promise<readonly { at: number; price: number }[]>;
  /**
   * 执行器工厂实例化失败的原因。`snapshotOf` 用它把 `executor-missing` 变成
   * 可读的失败说明,而不是静默回落到 paper。
   */
  readonly executorFailure?: (executorId: string) => string | undefined;
  /**
   * 单账户快照的等待上限(毫秒);缺省 8000。
   *
   * 交易所/代理把一次读挂住时,不设上限会让整帧(以及资产页那只转圈的刷新按钮)
   * 一直等下去。超时的账户记一条 failure,同帧的其他账户照常出数。
   */
  readonly snapshotTimeoutMs?: number;
  /** 诊断出口(读 mark 失败等旁路故障);缺省静默。 */
  readonly warn?: (message: string) => void;
}

/** 单账户快照的缺省等待上限。 */
const DEFAULT_SNAPSHOT_TIMEOUT_MS = 8_000;

/**
 * 超过时限就放弃等待。
 *
 * 底层请求仍会跑完(它有自己的 15 秒上限),这一帧不再等它。
 * @param work - 待等待的读。
 * @param ms - 时限;`<= 0` 表示不限。
 * @returns 读的结果。
 */
function withDeadline<T>(work: Promise<T>, ms: number): Promise<T> {
  if (ms <= 0) return work;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    const label = ms >= 1000 ? `${Math.round(ms / 1000)} 秒` : `${ms} 毫秒`;
    timer = setTimeout(() => { reject(new Error(`读取账户快照超时（${label}）`)); }, ms);
  });
  return Promise.race([work, deadline]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

/** Executor Session 的 resume 元信息 + paper 的当前状态。 */
function checkpointOf(executorSession: ExecutorSession, lastSeq: Record<string, number>, state?: Record<string, unknown>): Record<string, unknown> {
  return {
    schemaVersion: 1,
    executorSessionId: executorSession.id,
    slug: executorSession.slug,
    name: executorSession.name,
    strategyId: executorSession.strategyId,
    execution: executorSession.execution,
    sessionId: executorSession.sessionId,
    status: executorSession.status,
    riskRuleId: executorSession.riskRuleId,
    riskRuleConfigSnapshot: executorSession.riskRuleConfigSnapshot,
    provenance: executorSession.provenance,
    killSwitch: executorSession.killSwitch === true,
    createdAt: executorSession.createdAt,
    startedAt: executorSession.startedAt,
    stoppedAt: executorSession.stoppedAt,
    ...(state === undefined ? {} : { state }),
    lastSeq,
  };
}

/** 有限数才算有值;`0` 是真实值,不能当缺失。 */

/**
 * 结构化标的的运行时守卫。
 *
 * 类型上已经是 `InstrumentRef`，但旧检查点/旧事件里可能还留着展示串；
 * 组合视图宁可跳过这一条，也不能让一条旧数据把整个 portfolio 读炸。
 */
function structuredInstrumentOf(value: unknown): OrderInstrumentRef | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const row = value as Record<string, unknown>;
  const ticker = typeof row['ticker'] === 'string' ? row['ticker'] : '';
  if (ticker.trim() === '') return undefined;
  return {
    venue: typeof row['venue'] === 'string' ? row['venue'] : '',
    ticker,
    ...(typeof row['market'] === 'string' && row['market'] !== '' ? { market: row['market'] } : {}),
  };
}

/** FillView → 组合成交；数字或标的解析失败就丢掉这一条。 */
function projectionFillOf(
  fill: ExecutorProjection['fills'][number],
): PortfolioFill | undefined {
  const instrument = structuredInstrumentOf(fill.instrument);
  if (instrument === undefined || fill.side === undefined) return undefined;
  const qty = Number(fill.qty);
  const price = Number(fill.price);
  if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price <= 0) return undefined;
  const fee = fill.fee === undefined ? 0 : Number(fill.fee);
  return {
    instrument,
    side: fill.side,
    qty,
    price,
    fee: Number.isFinite(fee) ? fee : 0,
  };
}

/** 执行器报的结构化标的缺场所时补上账户场所。 */
function withVenue<T extends OrderInstrumentRef>(instrument: T, venue: string | undefined): T {
  return instrument.venue.trim() === '' && venue !== undefined && venue.trim() !== ''
    ? { ...instrument, venue: venue.trim() }
    : instrument;
}

/**
 * 策略被另一个会话挂着。
 *
 * 为什么不抛裸 `Error('strategy-in-use')`:代理只保留**封闭集合里的码**,裸错误会被
 * 折成 `script-error` —— agent 读到的就成了「运行时炸了,按消息里的位置修」,而事实
 * 是「这条策略属于别的会话,要么回到那个会话,要么先问人能不能接管」。消息文本本身
 * 不写指引(那是动作层的事,它知道会话还活不活);这里只带事实:谁占着。
 */
export class StrategyInUseError extends Error {
  readonly code = 'strategy-in-use';

  /**
   * @param attachedSessionId - 现在挂着这条策略的会话。
   */
  constructor(readonly attachedSessionId: string) {
    super(`strategy-in-use: attached to session ${attachedSessionId}`);
    this.name = 'StrategyInUseError';
  }
}

/**
 * 造一个交易运行时。
 * @param options - 根目录与时钟。
 * @returns 运行时。
 */
export function createTradingRuntime(options: TradingRuntimeOptions): TradingRuntime {
  const now = options.now ?? (() => Date.now());
  const snapshotTimeoutMs = options.snapshotTimeoutMs ?? DEFAULT_SNAPSHOT_TIMEOUT_MS;
  const root = options.root;
  const store: FileStore = createFileStore({ root });
  const { accounts, strategies, allocations } = options.stores ?? createTradingStores({ root });
  /*
   * 待审批属于某条 Executor Session，`approvals.json` 落在那个 Executor Session 的目录里；队列本身仍是
   * 工作区级的（inbox 要跨 Executor Session 列出「现在有什么等人处理」）。
   */
  const approvals = createApprovalQueue({
    now,
    onEvent: (event) => {
      /*
       * 审批事件是队列同步回调；落盘是旁路，失败不能反过来影响审批本身。
       * 测试/宿主退出时 Executor Session 目录可能已经被删，这里必须吞掉，否则就是一个
       * unhandled rejection。
       */
      void saveApprovals(event.executorSessionId).catch(() => undefined);
    },
  });

  async function saveApprovals(executorSessionId: string): Promise<void> {
    const executorSession = executorSessions.get(executorSessionId);
    if (executorSession === undefined) return;
    const entries = approvals.snapshot().filter((entry) => entry.executorSessionId === executorSessionId);
    await store.replace(`${pathOf(executorSession)}/approvals.json`, `${JSON.stringify({ schemaVersion: 1, entries }, null, 2)}\n`);
  }
  const riskRules = options.riskRules ?? createRiskRuleRegistry();
  const warn = options.warn ?? (() => { /* 没有诊断出口时静默 */ });

  /** 通知组合订阅者；单个监听器抛错不阻断写路径。 */
  function notifyPortfolioChange(): void {
    for (const listener of [...portfolioListeners]) {
      try {
        listener();
      } catch (error) {
        warn(`组合变更通知失败:${describeError(error)}`);
      }
    }
  }

  // 先收窄:`strategyNav` 的同名形参(options = 区间/降采样选项)会遮住构造参数。
  const marksSource = options.marks;
  const executorFailureOf = options.executorFailure;
  if (!riskRules.list().some((rule) => rule.id === 'full-access')) riskRules.register(createFullAccessRule());
  if (!riskRules.list().some((rule) => rule.id === 'human-approval')) riskRules.register(createHumanApprovalRule());
  const executors = options.executors ?? createExecutorRegistry();
  /*
   * 核心**不注册任何兜底执行器**：paper 也必须由 provider 的执行器工厂注册。
   * 没有 provider 执行器时，这个市场就是没有模拟盘，而不是拿现货数学冒充。
   */
  const triggers = createTriggerEngine();
  const protective = createProtectiveOrderStore();
  /*
   * 只留**当前** mark(权益、持仓估值、保护单要它);历史观测不再在这里落盘 ——
   * 它属于行情缓存(SQLite 行存),NAV 从那里取。
   */
  const marks = new Map<string, number>();
  const killSwitches = new Set<string>();
  /** 组合视图的变更监听；账户/策略写入与成交 append 都在这里汇合。 */
  const portfolioListeners = new Set<() => void>();
  const executorSessions = new Map<string, ExecutorSession>();
  /**
   * 账本归执行器持有的 paper Executor Session → 执行器。
   *
   * 核心只在两件事上用它：`save` 时把执行器的 `readState` 写进 checkpoint，
   * 恢复时把 checkpoint 的状态交回 `restoreState`。核心不解释状态内容。
   */
  const paperExecutors = new Map<string, TradingExecutor>();
  const journals = new Map<string, ExecutorSessionJournal>();
  /** paper 条件单：价格 tick 由宿主本地触发，paper 执行器只负责最终成交。 */
  const paperConditionals = new Map<string, Map<string, PaperConditional>>();
  const PAPER_CONDITIONAL_TYPES: ReadonlySet<string> = new Set(['stop-limit', 'stop-market', 'take-profit-limit', 'take-profit-market', 'trailing-stop']);
  const paths = new Map<string, string>();
  /*
   * 已预留、还没落盘的 slug(按 strategyId 分组)。`createExecutorSessionWith` 在第一个 await
   * 之前就把 slug 订下来:只查 `executorSessions` 的话,两个并发请求会都读到"还没有这个执行会话",
   * 随后用同一个目录互相覆盖。
   */
  const pendingSlugs = new Map<string, Set<string>>();

  /**
   * 同步预留一个 slug;返回释放函数(失败路径也必须调)。
   * @param strategyId - Strategy id。
   * @param slug - 本次要用的 Executor Session slug。
   * @returns 释放预留。
   */
  function reserveSlug(strategyId: string, slug: string): () => void {
    let pending = pendingSlugs.get(strategyId);
    if (pending === undefined) {
      pending = new Set();
      pendingSlugs.set(strategyId, pending);
    }
    if (pending.has(slug)) throw new Error('slug-taken');
    pending.add(slug);
    return () => {
      pending.delete(slug);
      if (pending.size === 0) pendingSlugs.delete(strategyId);
    };
  }


  function sameInstrument(left: OrderInstrumentRef, right: OrderInstrumentRef): boolean {
    return instrumentKeyOf(left) === instrumentKeyOf(right);
  }

  /*
   * Executor Session 目录在**策略目录之下**(输入 54):`strategies/<slug>/sessions/<executorSession>`。不是与
   * `strategies/` 平级的 `sessions/<strategy>/<executorSession>` —— 页面上的路径字符串都按这一条。
   */
  function sessionDirOf(strategySlug: string, executorSessionSlug: string): string {
    return `strategies/${strategySlug}/sessions/${executorSessionSlug}`;
  }

  function pathOf(executorSession: ExecutorSession): string {
    /*
     * strategyId 就是 slug(见 createStrategy 的约定);兜底只在 paths 丢失时用,
     * 例如恢复半途失败。真值仍然优先读 paths。
     */
    return paths.get(executorSession.id) ?? sessionDirOf(executorSession.strategyId, executorSession.slug);
  }

  function journalOf(executorSession: ExecutorSession): ExecutorSessionJournal {
    const existing = journals.get(executorSession.id);
    if (existing !== undefined) return existing;
    const journal = createExecutorSessionJournal({
      store,
      executorSessionId: executorSession.id,
      dir: pathOf(executorSession),
      now,
      ...(executorSession.execution.kind === 'backtest' ? {} : { accountId: accountIdOf(executorSession) }),
    });
    journals.set(executorSession.id, journal);
    return journal;
  }

  function replace(executorSession: ExecutorSession, status: ExecutorSession['status'], extra: Partial<ExecutorSession> = {}): ExecutorSession {
    return { ...executorSession, status, ...extra };
  }

  async function save(executorSession: ExecutorSession, lastSeq?: Record<string, number>): Promise<void> {
    const journal = journalOf(executorSession);
    const seqs = lastSeq ?? {
      events: await journal.lastSeq('events'),
      transactions: await journal.lastSeq('transactions'),
      positions: await journal.lastSeq('positions'),
    };
    await journal.replaceSnapshot('checkpoint.json', checkpointOf(executorSession, seqs, paperStateOf(executorSession)));
  }

  let protectiveSave: Promise<void> = Promise.resolve();

  /** 串行写**一条 Executor Session** 的保护单快照；文件在该 Executor Session 自己的目录里。 */
  function saveProtective(executorSessionId: string): Promise<void> {
    const executorSession = executorSessions.get(executorSessionId);
    if (executorSession === undefined) return protectiveSave;
    const orders = protective.list(executorSessionId);
    protectiveSave = protectiveSave.catch(() => undefined).then(() => store.replace(
      `${pathOf(executorSession)}/protective-orders.json`,
      `${JSON.stringify({ schemaVersion: 1, orders }, null, 2)}\n`,
    ));
    return protectiveSave;
  }

  /**
   * 一张成交把某标的的持仓打成 0 之后,撤掉这条 Executor Session 在该标的上还挂着的保护单。
   *
   * 不撤的代价不是"留下一个没人用的对象":下一次开仓时那条旧止盈/止损还在,价格
   * 一碰就会把**新**仓位平掉。这次它撞上的是空仓(reduce-only-no-position),只是
   * 时机凑巧 —— 如果它在新仓建立之后触发,就是一次毫无理由的平仓。
   *
   * 读不到持仓时**不撤**:撤错保护单比多留一条更危险。
   */
  async function cancelProtectivesWhenFlat(
    executorSession: ExecutorSession,
    account: TradingAccount,
    instrument: OrderInstrumentRef,
  ): Promise<void> {
    let held: number;
    try {
      const positions = await positionsOfAccount(account);
      held = positions
        .filter((position) => sameInstrument(position.instrument, instrument))
        .reduce((sum, position) => sum + Math.abs(position.qty), 0);
    } catch (error) {
      warn(`检查保护单时读持仓失败(${instrumentLabelOf(instrument)}):${String(error)}`);
      return;
    }
    if (held > 0) return;
    const stale = protective.list().filter((order) => order.executorSessionId === executorSession.id
      && order.status === 'armed'
      && sameInstrument(order.instrument, instrument));
    if (stale.length === 0) return;
    for (const order of stale) {
      protective.cancel(order.id);
    }
    await saveProtective(executorSession.id);
  }

  /** 读 result.json 里已经定下来的初始资金;旧/坏文件返回 undefined。 */
  async function recordedStartingEquity(executorSession: ExecutorSession): Promise<number | undefined> {
    try {
      const snapshot = await journalOf(executorSession).readSnapshot('result.json');
      const metrics = typeof snapshot === 'object' && snapshot !== null && !Array.isArray(snapshot)
        ? (snapshot as Record<string, unknown>)['metrics']
        : undefined;
      const value = typeof metrics === 'object' && metrics !== null && !Array.isArray(metrics)
        ? (metrics as Record<string, unknown>)['startingEquity']
        : undefined;
      return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * 这条 Executor Session 的初始资金。
   *
   * - paper:账户上配置的起始现金(没有就沿用 10_000 的纸面默认值);
   * - testnet/live:**启动时账户里真实有的权益**;读不到才退回账户配置的 balance;
   * - backtest:用户在启动器里填的 `initialCash`。
   *
   * 这里刻意不读 `account.balance ?? 10_000` 一把梭:live 账户没有纸面余额,
   * 那样算出来的 PnL 会以凭空出现的 10_000 为基线。
   */
  async function startingEquityFor(executorSession: ExecutorSession, account: TradingAccount): Promise<number> {
    if (executorSession.execution.kind === 'backtest') return executorSession.execution.initialCash;
    if (executorSession.execution.kind === 'paper') {
      const spec = paperAccountsOfExecutorSession(executorSession).find((item) => item.accountId === account.id);
      if (spec !== undefined) return spec.initialCash;
      return account.balance !== undefined && Number.isFinite(account.balance) && account.balance >= 0
        ? account.balance
        : 10_000;
    }
    try {
      const snapshot = await snapshotOf(account);
      const positionsValue = snapshot.positions.reduce((sum, position) => sum + position.notional, 0);
      const equity = snapshot.equity ?? snapshot.cash + positionsValue;
      if (Number.isFinite(equity) && equity >= 0) return equity;
    } catch {
      // 真实权益读不到时退回账户配置值;两者都没有就明说 0,不编 10_000。
    }
    return account.balance !== undefined && Number.isFinite(account.balance) && account.balance >= 0
      ? account.balance
      : 0;
  }

  /** Executor Session 级初始资金：多市场 paper 是所有子账户起始现金之和。 */
  async function executorSessionStartingEquity(executorSession: ExecutorSession, account: TradingAccount): Promise<number> {
    if (executorSession.execution.kind === 'paper') {
      const specs = paperAccountsOfExecutorSession(executorSession);
      if (specs.length > 0) return specs.reduce((sum, spec) => sum + spec.initialCash, 0);
    }
    return await startingEquityFor(executorSession, account);
  }

  async function refreshResult(executorSession: ExecutorSession, account: TradingAccount): Promise<void> {
    const journal = journalOf(executorSession);
    const transactions = await journal.read('transactions');
    const fills = transactions.records.filter((record) => record.type === 'fill');
    // 页签计数读 metrics:journal 只取最近 20 条,不能拿窗口长度冒充总数。
    const orders = transactions.records.filter((record) => record.type === 'intent').length;
    const fees = fills.reduce((sum, record) => {
      const fill = record['fill'] as Record<string, unknown> | undefined;
      return sum + (typeof fill?.['feeNotional'] === 'number' ? fill['feeNotional'] : 0);
    }, 0);
    const sessionAccounts = executorSession.execution.kind === 'paper' ? await accountsOfExecutorSession(executorSession) : [account];
    const snapshots = await Promise.all((sessionAccounts.length > 0 ? sessionAccounts : [account]).map((current) => snapshotOf(current, executorSession)));
    const cash = snapshots.reduce((sum, snapshot) => sum + snapshot.cash, 0);
    const cost = snapshots.reduce((sum, snapshot) => sum + snapshot.positions.reduce((inner, position) => inner + Math.abs(position.notional), 0), 0);
    // 期货/永续的仓位是敞口:权益由执行器给,不能拿现货口径相加。
    const equity = snapshots.reduce((sum, snapshot) => sum + (snapshot.equity ?? snapshot.cash + snapshot.positions.reduce((inner, position) => inner + position.notional, 0)), 0);
    const positions = new Map<string, HoldingView>();
    for (const snapshot of snapshots) {
      for (const position of snapshot.positions) {
        const key = instrumentKeyOf(position.instrument);
        const existing = positions.get(key);
        if (existing === undefined) {
          positions.set(key, { ...position });
          continue;
        }
        const qty = existing.qty + position.qty;
        const notional = existing.notional + position.notional;
        positions.set(key, {
          instrument: position.instrument,
          qty,
          avgPrice: qty === 0 ? existing.avgPrice : (Math.abs(existing.qty) * existing.avgPrice + Math.abs(position.qty) * position.avgPrice) / (Math.abs(existing.qty) + Math.abs(position.qty)),
          markPrice: position.markPrice,
          notional,
          ...(existing.leverage === undefined && position.leverage === undefined ? {} : { leverage: Math.max(existing.leverage ?? 1, position.leverage ?? 1) }),
        });
      }
    }
    const accountSnapshot = { cash, positions: [...positions.values()], equity };
    const stats = await accountStats(account, executorSession);
    /*
     * 初始资金在创建/启动时已经定下来。这里重读它而不是每次重算 —— 账户在 Executor Session
     * 期间可能入金/出金,重算会让同一个 PnL 的基线随时间漂移。
     */
    const startingEquity = await recordedStartingEquity(executorSession) ?? await executorSessionStartingEquity(executorSession, account);
    const pnl = equity - startingEquity;
    await journal.replaceSnapshot('result.json', {
      schemaVersion: 1, executorSessionId: executorSession.id, asOf: now(), lastTransactionSeq: transactions.lastSeq,
      data: { providerId: executorSession.provenance?.providerId, from: executorSession.createdAt, to: now() },
      metrics: {
        startingEquity, equity, pnl,
        returnPct: startingEquity === 0 ? 0 : (pnl / startingEquity) * 100,
        maxDrawdownPct: stats.drawdownPct, trades: fills.length,
        orders,
        winRate: stats.wins + stats.losses === 0 ? 0 : (stats.wins / (stats.wins + stats.losses)) * 100,
        fees,
        exposurePct: equity === 0 ? 0 : (cost / equity) * 100,
      },
    });
    /*
     * position.csv 是持仓历史:每次采样写一行每个持仓 + 一行 Cash,不写聚合权益。
     * 曲线读的时候用 cash + 数量 × 当时价格恢复,所以权益不是另一份会漂移的事实。
     */
    await journal.snapshotPositions({
      at: now(),
      cash,
      equity,
      positions: accountSnapshot.positions,
    });
    /*
     * checkpoint 的 state 跟着这次采样走：现金/持仓是当前事实，markPrice 是刚用过
     * 的价格。行情 tick 只更新这一块，不动 transaction.csv / position.csv 的历史。
     */
    if (executorSession.execution.kind === 'paper') await save(executorSession);
  }

  interface FillRow {
    readonly instrument: OrderInstrumentRef;
    readonly side: 'buy' | 'sell';
    readonly qty: number;
    readonly price: number;
    readonly notional: number;
    readonly at: number;
  }

  interface AccountStats {
    readonly drawdownPct: number;
    readonly consecutiveLosses: number;
    readonly filledNotional: number;
    readonly acceptedOrders: number;
    readonly pnl: number;
    readonly wins: number;
    readonly losses: number;
  }

  interface AccountSnapshot {
    readonly cash: number;
    readonly positions: readonly HoldingView[];
    /** 衍生品账户的权益;缺省时按 `cash + Σ notional` 汇总(现货口径)。 */
    readonly equity?: number;
  }

  /** provider 的凭据地址：受管账户与它派生自的连接共用一把钥匙。 */
  function credentialTargetOf(account: TradingAccount): CredentialTarget {
    return {
      id: account.id,
      mode: account.mode,
      ...(account.connectionId === undefined ? {} : { connectionId: account.connectionId }),
    };
  }

  /**
   * 把一次写入委托给执行器的凭据面。
   *
   * 核心不存密钥：`executor.credentials` 是 provider 唯一读写自己凭据的地方。
   * 执行器没有声明它时跳过 —— 交易所派生账户的密钥已经由连接适配器保存，
   * 手工账户的执行器如果真的需要 Key，会在下一次 probe/place 时明确报缺凭据，
   * 而不是在保存时静默吞掉一个「成功」。
   */
  async function writeAccountCredentials(account: TradingAccount, values: CredentialValues | undefined): Promise<void> {
    if (values === undefined || Object.keys(values).length === 0) return;
    const executor = executors.get(account.executorId);
    if (executor?.credentials === undefined) return;
    await executor.credentials.write(credentialTargetOf(account), values);
  }

  /**
   * 账户快照。
   *
   * 传入 `explicit` 时读那条 Executor Session 的 paper 账本（`refreshResult` 用），否则读账户
   * 当前账本（活动 Executor Session，全部停止时是最近一条）。没有任何 Executor Session 的 paper 账户就是
   * 「起始资金 + 空仓」。
   */
  async function snapshotOf(account: TradingAccount, explicit?: ExecutorSession): Promise<AccountSnapshot> {
    const executor = executors.get(account.executorId);
    /*
     * 执行器自己按 Executor Session 记账时（paper），点名了哪条 Executor Session 就问它哪一条：
     * `snapshot` 只答「账户当前状态」，拿它去填历史 Executor Session 的 result.json 会把另一条
     * Executor Session 的权益写进这一条。没有点名时按账户当前 Executor Session 问 —— 这与 `paperExecutorSessionOf` 的
     * 口径一致，也避免「新 Executor Session 还没下过单，风控读到上一条 Executor Session 的权益」。
     */
    const paperExecutorSession = explicit?.execution.kind === 'paper'
      ? explicit
      : account.mode === 'paper' ? paperExecutorSessionOf(account.id) : undefined;
    if (executor?.snapshotExecutorSession !== undefined && paperExecutorSession !== undefined) {
      return await executor.snapshotExecutorSession(account, paperExecutorSession.id);
    }
    if (executor?.snapshot !== undefined) return await executor.snapshot(account);
    /*
     * paper 用本地账本是对的;testnet/live 缺执行器时**绝不能**回落到 paper ——
     * 那会用 10_000 的纸面默认值冒充真实权益,而界面上看不出任何异常。
     * 失败必须抛出去,让账户页 / 组合 / 风控都停在「读不到」而不是「看起来正常」。
     */
    if (executor === undefined) {
      const reason = executorFailureOf?.(account.executorId);
      throw new Error(reason === undefined ? 'executor-missing' : `executor-missing: ${reason}`);
    }
    throw new Error(`snapshot-unavailable: executor ${account.executorId} has no snapshot`);
  }

  async function positionsOfAccount(account: TradingAccount): Promise<readonly HoldingView[]> {
    return (await snapshotOf(account)).positions;
  }

  async function accountStats(account: TradingAccount, executorSession?: ExecutorSession): Promise<AccountStats> {
    const start = new Date(now());
    start.setUTCHours(0, 0, 0, 0);
    const since = start.getTime();
    const fills: FillRow[] = [];
    let filledNotional = 0;
    let acceptedOrders = 0;
    for (const executorSession of executorSessions.values()) {
      // 回测成交不是账户事实:算进当日成交额/订单数会白白吃掉 live 的风控额度,
      // 算进持仓更会让 paper 账户凭空多出一笔仓位。回测也没有账户,自然不进这里。
      if (!accountIdsOf(executorSession).includes(account.id)) continue;
      const transactions = await journalOf(executorSession).read('transactions');
      for (const record of transactions.records) {
        const at = typeof record['at'] === 'number' ? record['at'] : 0;
        if (record['type'] === 'intent' && at >= since && (record['intent'] as Record<string, unknown> | undefined)?.['accountId'] === account.id) acceptedOrders += 1;
        if (record['type'] !== 'fill') continue;
        const fill = record['fill'] as Record<string, unknown> | undefined;
        if (fill === undefined || (fill['side'] !== 'buy' && fill['side'] !== 'sell')) continue;
        if (fill['accountId'] !== account.id) continue;
        if (typeof fill['instrument'] !== 'object' || fill['instrument'] === null
          || typeof fill['qty'] !== 'number' || typeof fill['price'] !== 'number' || typeof fill['notional'] !== 'number') continue;
        const instrument = fill['instrument'] as { venue?: unknown; ticker?: unknown; market?: unknown };
        if (typeof instrument.venue !== 'string' || typeof instrument.ticker !== 'string') continue;
        const row: FillRow = {
          instrument: { venue: instrument.venue, ticker: instrument.ticker, ...(typeof instrument.market === 'string' ? { market: instrument.market } : {}) },
          side: fill['side'],
          qty: fill['qty'],
          price: fill['price'],
          notional: fill['notional'],
          at,
        };
        fills.push(row);
        if (at >= since) filledNotional += row.notional;
      }
    }
    fills.sort((a, b) => a.at - b.at);
    /*
     * 重放的初始资金**必须**是真实起始权益，不能用 `account.balance ?? 10_000`。
     *
     * live 账户在 accounts.json 里没有 `balance` 字段（只有 leverage / marginMode），
     * 所以那个 fallback 会给出纸面 10,000。于是 `maxDrawdownPct` 的基数是 10,000：
     * 2026-11-05 实测该账户真实本金约 12 USDT，全程亏 −2.07 = **−17%**，
     * 而按 10,000 算只有 **−0.02%** —— 这道门差 1000 倍，永远不可能触发。
     *
     * 与第 712 行那条注释同一个坑：作者在 `refreshResult` 修了，这里漏了。
     */
    const initialCash = executorSession !== undefined && executorSession.execution.kind === 'paper'
      ? await startingEquityFor(executorSession, account)
      : executorSession === undefined ? (account.balance ?? 10_000) : await recordedStartingEquity(executorSession) ?? (account.balance ?? 10_000);
    const replay = replayFills(fills, initialCash, since, marks);
    return {
      drawdownPct: replay.drawdownPct,
      consecutiveLosses: replay.consecutiveLosses,
      filledNotional,
      acceptedOrders,
      pnl: replay.pnl,
      wins: replay.wins,
      losses: replay.losses,
    };
  }

  /**
   * 这个 Executor Session 生效的规则配置:创建时冻结的快照;旧数据没有快照时用默认配置。
   * 硬上限只在规则配置里，不再从账户合并。
   * @param executorSession - Executor Session(带创建时的快照)。
   * @returns 规则配置。
   */
  function riskConfigOf(executorSession: ExecutorSession): RiskRuleConfig {
    return executorSession.riskRuleConfigSnapshot ?? DEFAULT_RISK_RULE_CONFIG;
  }

  /** 本地订单记录 → 挂单表一行。 */
  function viewOfRecord(record: OrderRecord): OpenOrderView {
    const order = record.resting;
    return {
      clientOrderId: record.clientOrderId,
      ...(record.instrument === undefined ? {} : { instrument: record.instrument }),
      ...(record.side === undefined ? {} : { side: record.side }),
      ...(record.qty === 0 ? {} : { qty: record.qty }),
      ...(order === undefined ? {} : { price: order.price }),
      filledQty: record.filledQty,
      status: record.status === 'resting' || record.status === 'intent' ? 'open'
        : record.status === 'resolved' ? 'canceled' : record.status,
      ...(record.venueOrderId === undefined ? {} : { venueOrderId: record.venueOrderId }),
    };
  }

  /** 交易所的挂单行 → 同一个视图；字段拼写按现货/永续的常见形状宽松读取。 */
  function venueOrderViewOf(raw: unknown): OpenOrderView | undefined {
    const row = typeof raw === 'object' && raw !== null ? raw as Record<string, unknown> : {};
    const clientOrderId = typeof row['clientOrderId'] === 'string'
      ? row['clientOrderId']
      : typeof row['id'] === 'string' ? row['id'] : undefined;
    if (clientOrderId === undefined || clientOrderId === '') return undefined;
    const numeric = (key: string): number | undefined => {
      const value = row[key];
      if (typeof value === 'number' && Number.isFinite(value)) return value;
      if (typeof value === 'string' && value.trim() !== '') {
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : undefined;
      }
      return undefined;
    };
    const side = row['side'] === 'buy' || row['side'] === 'BUY' ? 'buy'
      : row['side'] === 'sell' || row['side'] === 'SELL' ? 'sell' : undefined;
    const qty = numeric('origQty') ?? numeric('qty');
    const price = numeric('price');
    const filledQty = numeric('executedQty') ?? numeric('filledQty') ?? 0;
    const venueOrderId = row['orderId'];
    const instrument = row['instrument'];
    const instrumentRef = typeof instrument === 'object' && instrument !== null
      ? instrument as { venue?: unknown; ticker?: unknown; market?: unknown }
      : undefined;
    return {
      clientOrderId,
      ...(side === undefined ? {} : { side }),
      ...(instrumentRef === undefined || typeof instrumentRef.venue !== 'string' || typeof instrumentRef.ticker !== 'string'
        ? {}
        : { instrument: { venue: instrumentRef.venue, ticker: instrumentRef.ticker, ...(typeof instrumentRef.market === 'string' ? { market: instrumentRef.market } : {}) } }),
      ...(qty === undefined ? {} : { qty }),
      ...(price === undefined ? {} : { price }),
      filledQty,
      status: 'venue',
      ...(typeof venueOrderId === 'string' ? { venueOrderId } : typeof venueOrderId === 'number' ? { venueOrderId: String(venueOrderId) } : {}),
    };
  }

  /** 与交易所同步一张挂单；只把**增量**写成 `fill`。 */
  async function syncRecord(executorSession: ExecutorSession, record: OrderRecord): Promise<{ view: OpenOrderView; queried: boolean }> {
    const order = record.resting;
    if (order === undefined) throw new Error('order-not-resting');
    const accountId = order.accountId ?? accountIdOf(executorSession);
    if (accountId === undefined) throw new Error('session-backtest');
    const account = await accountById(accountId);
    if (account === undefined) throw new Error('account-not-found');
    const executor = executors.get(account.executorId);
    if (executor?.orderStatus === undefined) return { view: viewOfRecord(record), queried: false };
    const status = await executor.orderStatus(account, order);
    const journal = journalOf(executorSession);
    const deltaQty = status.filledQty - record.filledQty;
    const deltaNotional = status.filledNotional - record.filledNotional;
    if (deltaQty > 0) {
      if (deltaNotional <= 0) throw new Error('order-fill-unpriced');
      const feeDelta = status.feeNotional === undefined ? 0 : status.feeNotional - record.feeNotional;
      await journal.append('transactions', {
        type: 'fill',
        fill: {
          clientOrderId: record.clientOrderId,
          ...(status.venueOrderId === undefined ? {} : { venueOrderId: status.venueOrderId }),
          accountId: account.id,
          instrument: order.instrument,
          side: order.side,
          qty: deltaQty,
          price: status.incrementalPrice ?? deltaNotional / deltaQty,
          notional: deltaNotional,
          ...(feeDelta > 0 ? { feeNotional: feeDelta } : {}),
          at: now(),
        },
      });
    }
    const filledQty = Math.max(record.filledQty, status.filledQty);
    /*
     * 交易所可能还报 PARTIALLY_FILLED，但数量已经到齐 —— 以数量为准，否则本地永远
     * 停在 partial，下一次同步会以为还有余额。
     */
    const terminal = record.qty > 0 && filledQty >= record.qty ? 'filled' : status.status;
    if (terminal === 'filled' || terminal === 'canceled' || terminal === 'expired' || terminal === 'rejected') {
      await journal.append('transactions', { type: 'order-closed', clientOrderId: record.clientOrderId, resolution: terminal });
      /*
       * 保护单成交/失效后，**本地那条保护单记录也要跟着走**。
       *
       * 2026-11-05 05:48 实测：CL 的交易所侧止损成交、仓位平掉、
       * `trade.open_orders` 也空了 —— 而 `protective.list` 仍然报 "armed"。
       * 那张单在交易所上早就不存在了。**本地看不出来的不一致，正是 11-01 那个
       * 幽灵挂单的同一类问题**，只是这次发生在保护单上。
       *
       * 判据用 clientOrderId：保护单下单时把这个 id 同时用作本地与交易所的
       * 委托编号（见 `venueClientOrderId`），所以能一对一找到。
       */
      for (const order of protective.list(executorSession.id)) {
        if (order.clientOrderId !== record.clientOrderId) continue;
        if (order.status !== 'armed' && order.status !== 'triggered') continue;
        // 保护单的状态集合只有 armed / triggered / cancelled / failed —— 成交记作 triggered。
        protective.mark(order.id, terminal === 'filled' ? 'triggered' : 'cancelled', {});
      }
      await saveProtective(executorSession.id);
    }
    return {
      queried: true,
      view: {
        clientOrderId: record.clientOrderId,
        instrument: order.instrument,
        side: order.side,
        qty: record.qty,
        price: order.price,
        filledQty,
        status: terminal,
        ...(status.venueOrderId === undefined ? {} : { venueOrderId: status.venueOrderId }),
      },
    };
  }

  /**
   * 交易所是否**明确**答"这张单不存在"。
   *
   * 只认 `-2013`（Order does not exist）与它的原话。**不要**把网络错误、
   * 限流、`-1021` 时间戳、认证失败算进来 —— 那些是"没问到"，不是"没有"。
   */
  /** paper Executor Session 的账户列表。 */
  function paperAccountsOfExecutorSession(executorSession: ExecutorSession): readonly PaperAccountSpec[] {
    return executorSession.execution.kind === 'paper' ? executorSession.execution.accounts : [];
  }

  /** 实盘类 Executor Session 的主账户 id；多市场 paper 取第一个。 */
  function accountIdOf(executorSession: ExecutorSession): string | undefined {
    if (executorSession.execution.kind === 'backtest') return undefined;
    if (executorSession.execution.kind === 'paper') {
      return executorSession.execution.accounts[0]?.accountId;
    }
    return executorSession.execution.accountId;
  }

  function accountIdsOf(executorSession: ExecutorSession): readonly string[] {
    if (executorSession.execution.kind === 'backtest') return [];
    if (executorSession.execution.kind === 'paper') return executorSession.execution.accounts.map((account) => account.accountId);
    return [executorSession.execution.accountId];
  }

  /**
   * paper Executor Session 自带账户：执行器、起始资金、杠杆随 Executor Session 落盘，**不写 accounts.json**。
   * 多市场时每个 spec 一本账。
   */
  function paperAccountOfSpec(executorSession: ExecutorSession, spec: PaperAccountSpec): TradingAccount {
    return {
      id: spec.accountId,
      label: spec.label ?? executorSession.name,
      executorId: spec.executorId,
      mode: 'paper',
      balance: spec.initialCash,
      defaultRiskRuleId: executorSession.riskRuleId,
      createdAt: executorSession.createdAt,
      updatedAt: executorSession.createdAt,
      ...(spec.leverage === undefined ? {} : { leverage: spec.leverage }),
    };
  }

  function paperAccountOfExecutorSession(executorSession: ExecutorSession, accountId?: string): TradingAccount | undefined {
    const specs = paperAccountsOfExecutorSession(executorSession);
    const spec = accountId === undefined ? specs[0] : specs.find((item) => item.accountId === accountId);
    return spec === undefined ? undefined : paperAccountOfSpec(executorSession, spec);
  }

  async function accountById(accountId: string): Promise<TradingAccount | undefined> {
    for (const executorSession of executorSessions.values()) {
      const synthesized = paperAccountOfExecutorSession(executorSession, accountId);
      if (synthesized !== undefined) return synthesized;
    }
    return (await accounts.read()).items.find((item) => item.id === accountId);
  }

  /** 一条 Executor Session 的全部当前账户（paper 多本账；实盘只有一本）。 */
  async function accountsOfExecutorSession(executorSession: ExecutorSession): Promise<readonly TradingAccount[]> {
    if (executorSession.execution.kind === 'backtest') return [];
    if (executorSession.execution.kind === 'paper') {
      return paperAccountsOfExecutorSession(executorSession).map((spec) => paperAccountOfSpec(executorSession, spec));
    }
    const account = await accountById(executorSession.execution.accountId);
    return account === undefined ? [] : [account];
  }

  /**
   * 一个 paper 账户的「当前账本」：优先未停止的 Executor Session，都停了就用最近创建的那条。
   *
   * paper 账本按 Executor Session 存，而账户页/组合读的是账户现状。同一账户一次只能有一条
   * 未停止的 Executor Session（`session-active` 约束），它就是活动账本；全部停止后仍显示最后一条，
   * 是为了让「停掉之后还持着仓」在删账户/看组合时依然可见。
   */
  function paperExecutorSessionOf(accountId: string): ExecutorSession | undefined {
    let latest: ExecutorSession | undefined;
    for (const executorSession of executorSessions.values()) {
      if (executorSession.execution.kind !== 'paper') continue;
      if (!accountIdsOf(executorSession).includes(accountId)) continue;
      if (executorSession.status !== 'stopped') return executorSession;
      if (latest === undefined || executorSession.createdAt > latest.createdAt) latest = executorSession;
    }
    return latest;
  }

  /**
   * paper 账户的账本是否由执行器自己持有。
   *
   * 实现 `snapshot` 的 paper 执行器（插件提供的模拟盘）把现金/持仓/资金费留在
   * 自己那边；核心那张按 Executor Session 记的内存纸面账只服务没有执行器状态的旧路径。
   * 两者并存会让 checkpoint 里出现一份和账户页不一致的「另一本账」。
   */
  function paperExecutorOf(account: TradingAccount | undefined): TradingExecutor | undefined {
    if (account === undefined || account.mode !== 'paper') return undefined;
    const executor = executors.get(account.executorId);
    return executor?.readState !== undefined || executor?.snapshot !== undefined ? executor : undefined;
  }

  /**
   * paper Executor Session 的当前状态，写进 checkpoint.json。
   *
   * `state` 是**现在**（现金 / 持仓 / 总市值 / 权益），CSV 里是**历史**。markPrice
   * 取最近一次行情观测；没有观测时退回开仓均价 —— 重启后账户页不必先等行情才能
   * 画出持仓。非 paper Executor Session 返回 undefined：外部账户的状态只能问交易所。
   */
  function paperStateOf(executorSession: ExecutorSession): Record<string, unknown> | undefined {
    /*
     * 账本归执行器持有时，核心只负责把它的不透明状态写进 Executor Session 目录的
     * checkpoint.json —— 现金/持仓/资金费游标都在执行器算，核心不解释。
     */
    const specs = paperAccountsOfExecutorSession(executorSession);
    if (specs.length > 0) {
      const accounts: Array<{ accountId: string; state: Record<string, unknown> }> = [];
      for (const spec of specs) {
        const owner = paperExecutors.get(spec.accountId);
        const state = owner?.readState?.(executorSession.id);
        if (state === undefined) continue;
        const record = typeof state === 'object' && state !== null && !Array.isArray(state)
          ? state as Record<string, unknown>
          : { value: state };
        accounts.push({ accountId: spec.accountId, state: record });
      }
      if (accounts.length > 0) return { accounts, asOf: now() };
    }
    return undefined;
  }

  /**
   * 建一条 Executor Session 的公共落盘路径：实体 + journal 目录 + README + result.json + checkpoint。
   *
   * 执行目标是 tagged union：回测没有账户、不占执行器，所以它可以在任何实盘 Executor Session
   * 运行期间再跑；paper/testnet/live 要求账户存在，且同一账户一次只能有一条未停止
   * 的 Executor Session（单账本约束，见 18 §8，不是领域规则）。
   */
  function paperConditionalTriggered(state: PaperConditional, price: number): boolean {
    const intent = state.intent;
    if (intent.trailingStop !== undefined) {
      const activation = intent.trailingStop.activationPrice;
      if (activation !== undefined && state.activated !== true) {
        const reaches = intent.side === 'sell' ? price >= activation : price <= activation;
        if (!reaches) return false;
        state.activated = true;
      }
      const extreme = state.extreme;
      if (extreme === undefined) return false;
      if (intent.side === 'sell') {
        state.extreme = Math.max(extreme, price);
        return price <= state.extreme * (1 - intent.trailingStop.percent / 100);
      }
      state.extreme = Math.min(extreme, price);
      return price >= state.extreme * (1 + intent.trailingStop.percent / 100);
    }
    const trigger = intent.stopPrice;
    if (trigger === undefined) return false;
    const takeProfit = intent.stopKind === 'take-profit';
    return intent.side === 'buy'
      ? (takeProfit ? price <= trigger : price >= trigger)
      : (takeProfit ? price >= trigger : price <= trigger);
  }

  function paperConditionalMap(executorSessionId: string): Map<string, PaperConditional> {
    let map = paperConditionals.get(executorSessionId);
    if (map === undefined) {
      map = new Map();
      paperConditionals.set(executorSessionId, map);
    }
    return map;
  }

  /** paper 条件单在 gate/executor 适配器里的受理形状；不成交，只登记触发。 */
  function paperConditionalResting(intent: OrderIntent, account: TradingAccount): RestingOrder | undefined {
    if (account.mode !== 'paper') return undefined;
    const entryType = orderEntryTypeOf(intent);
    if (!PAPER_CONDITIONAL_TYPES.has(entryType)) return undefined;
    const resting: RestingOrder = {
      resting: true,
      clientOrderId: intent.clientOrderId,
      accountId: intent.accountId,
      instrument: intent.instrument,
      side: intent.side,
      type: intent.type,
      entryType: entryType as RestingOrder['entryType'],
      qty: intent.qty,
      price: intent.type === 'limit' ? intent.limitPrice : (intent.stopPrice ?? (intent.trailingStop?.activationPrice ?? intent.referencePrice)),
      ...(intent.stopPrice === undefined ? {} : { triggerPrice: intent.stopPrice }),
      ...(intent.timeInForce === undefined ? {} : { timeInForce: intent.timeInForce }),
      ...(intent.postOnly === true ? { postOnly: true } : {}),
      ...(intent.trailingStop === undefined ? {} : { trailingStop: intent.trailingStop }),
      filledQty: 0,
      createdAt: now(),
    };
    paperConditionalMap(intent.executorSessionId).set(intent.clientOrderId, {
      executorSessionId: intent.executorSessionId,
      clientOrderId: intent.clientOrderId,
      accountId: intent.accountId,
      instrument: intent.instrument,
      intent,
      ...(intent.trailingStop === undefined ? {} : {
        extreme: intent.trailingStop.activationPrice ?? (intent.type === 'market' ? intent.referencePrice : undefined),
        activated: intent.trailingStop.activationPrice === undefined,
      }),
    });
    return resting;
  }

  function paperConditionalCancel(executorSessionId: string, clientOrderId: string): boolean {
    const map = paperConditionals.get(executorSessionId);
    return map?.delete(clientOrderId) === true;
  }

  /** 重启后从 journal 的 open 条件单恢复触发表。 */
  async function hydratePaperConditionals(executorSession: ExecutorSession): Promise<void> {
    if (executorSession.execution.kind !== 'paper') return;
    const records = reduceOrderState((await journalOf(executorSession).read('transactions')).records);
    const map = paperConditionalMap(executorSession.id);
    for (const record of records.values()) {
      if (record.status !== 'resting' && record.status !== 'partial') continue;
      const order = record.resting;
      if (order?.entryType === undefined || !PAPER_CONDITIONAL_TYPES.has(order.entryType)) continue;
      const intent = record.intent;
      if (intent === undefined || intent.type === undefined) continue;
      map.set(record.clientOrderId, {
        executorSessionId: executorSession.id,
        clientOrderId: record.clientOrderId,
        accountId: record.accountId ?? intent.accountId,
        instrument: record.instrument ?? intent.instrument,
        intent,
        extreme: intent.trailingStop === undefined
          ? undefined
          : (intent.trailingStop.activationPrice ?? (intent.type === 'market' ? intent.referencePrice : undefined)),
        activated: intent.trailingStop?.activationPrice === undefined ? true : false,
      });
    }
  }

  /** 行情 tick 驱动 paper 条件单；成交仍由 provider 的 paper 执行器落账。 */
  async function triggerPaperConditionals(input: PriceObservation): Promise<void> {
    for (const [executorSessionId, map] of paperConditionals) {
      const executorSession = executorSessions.get(executorSessionId);
      if (executorSession === undefined || executorSession.status !== 'running') continue;
      for (const state of [...map.values()]) {
        if (!sameInstrument(state.instrument, input.instrument)) continue;
        if (!paperConditionalTriggered(state, input.price)) continue;
        map.delete(state.clientOrderId);
        const account = await accountById(state.accountId);
        const executor = account === undefined ? undefined : executors.get(account.executorId);
        if (account === undefined || executor === undefined) continue;
        if (killSwitches.has(executorSession.id) || executorSession.killSwitch === true) {
          await journalOf(executorSession).append('transactions', {
            type: 'order-closed', clientOrderId: state.clientOrderId, resolution: 'rejected',
          });
          continue;
        }
        const intent = state.intent;
        const plain: OrderIntent = intent.type === 'limit'
          ? {
            clientOrderId: intent.clientOrderId, executorSessionId: intent.executorSessionId, accountId: intent.accountId,
            instrument: intent.instrument,
            side: intent.side, qty: intent.qty, basis: intent.basis,
            type: 'limit', limitPrice: intent.limitPrice,
            ...(intent.reduceOnly === true ? { reduceOnly: true } : {}),
            ...(intent.leverage === undefined ? {} : { leverage: intent.leverage }),
          }
          : {
            clientOrderId: intent.clientOrderId, executorSessionId: intent.executorSessionId, accountId: intent.accountId,
            instrument: intent.instrument,
            side: intent.side, qty: intent.qty, basis: intent.basis,
            type: 'market', referencePrice: input.price,
            ...(intent.reduceOnly === true ? { reduceOnly: true } : {}),
            ...(intent.leverage === undefined ? {} : { leverage: intent.leverage }),
          };
        try {
          const raw = await executor.place(plain, account);
          const row = typeof raw === 'object' && raw !== null ? raw as Record<string, unknown> : {};
          if (row['resting'] === true) throw new Error('paper-conditional-not-filled');
          const qty = typeof row['qty'] === 'number' && Number.isFinite(row['qty']) ? row['qty'] : 0;
          const price = typeof row['price'] === 'number' && Number.isFinite(row['price']) ? row['price'] : 0;
          if (qty <= 0 || price <= 0) throw new Error('paper-conditional-not-filled');
          const at = input.at ?? now();
          const venueOrderId = typeof row['venueOrderId'] === 'string' ? row['venueOrderId'] : undefined;
          await journalOf(executorSession).append('transactions', {
            type: 'fill',
            fill: {
              clientOrderId: state.clientOrderId,
              accountId: account.id,
              instrument: intent.instrument,
              side: intent.side,
              qty,
              price,
              notional: typeof row['notional'] === 'number' ? row['notional'] : qty * price,
              ...(typeof row['feeNotional'] === 'number' ? { feeNotional: row['feeNotional'] } : {}),
              ...(venueOrderId === undefined ? {} : { venueOrderId }),
              at,
            },
          });
          // 新会话页读 JSONL 事件，而不是 legacy transactions；两边都写，避免挂单一直停在 ack。
          await journalOf(executorSession).append('events', {
            v: 2, type: 'order/filled',
            data: {
              clientOrderId: state.clientOrderId,
              orderId: venueOrderId ?? state.clientOrderId,
              ...(venueOrderId === undefined ? {} : { venueOrderId }),
              executorId: account.executorId,
              accountId: account.id,
              mode: 'paper',
              qty,
              price,
              filledQty: qty,
              instrument: intent.instrument,
              side: intent.side,
              orderType: orderEntryTypeOf(intent),
            },
          });
          await journalOf(executorSession).append('events', {
            v: 2, type: 'fill/fill',
            data: {
              fillId: `${state.clientOrderId}:${String(at)}`,
              orderId: venueOrderId ?? state.clientOrderId,
              executorId: account.executorId,
              accountId: account.id,
              mode: 'paper',
              qty,
              price,
              fee: typeof row['feeNotional'] === 'number' ? row['feeNotional'] : 0,
              source: 'session',
            },
          });
          await save(executorSession);
        } catch {
          await journalOf(executorSession).append('transactions', {
            type: 'order-closed', clientOrderId: state.clientOrderId, resolution: 'rejected',
          });
          await save(executorSession);
        }
      }
    }
  }

  return {
    workspaceRoot: root,
    accounts,
    strategies,
    allocations,
    executors,

    async createAccount(account, baseRevision, credentials) {
      const result = await accounts.create(account, baseRevision);
      if (credentials !== undefined) {
        await writeAccountCredentials(result.value, credentials);
      }
      notifyPortfolioChange();
      return result;
    },

    async createStrategy(strategy, baseRevision) {
      // 不允许把一条永远启动不了的规则引用落盘;插件可能在之后被卸载,
      // 那是 createExecutorSession/startExecutorSession 的第二次校验要回答的问题。
      if (strategy.riskRuleId !== undefined && !riskRules.list().some((rule) => rule.id === strategy.riskRuleId)) {
        throw new Error('risk-rule-missing');
      }
      const result = await strategies.create(strategy, baseRevision);
      try {
        await ensureStrategyDocument(store, result.value);
      } catch (error) {
        /*
         * 实体已经落盘,但策略目录建不出来(磁盘只读、路径被占成目录…)。此时调用方
         * 拿不到 created 的 revision,没法自己回滚,所以补偿必须发生在 host 里:
         * 删掉刚建的 Strategy,再把原始错误抛回去。补偿失败也不掩盖原始错误。
         */
        try {
          await strategies.remove(strategy.id, result.revision);
        } catch {
          // 已被并发删除/变成 stale:原始错误才是调用方需要看到的那个。
        }
        throw error;
      }
      notifyPortfolioChange();
      return result;
    },
    riskRules,
    approvals,

    async removeStrategy(strategyId, baseRevision) {
      const snapshot = await strategies.read();
      const current = snapshot.items.find((item) => item.id === strategyId);
      if (current === undefined) throw new Error('strategy-not-found');
      // 与 collection store 同序:先报 stale,再报「还有 Executor Session」这种语义冲突。
      if (snapshot.revision !== baseRevision) throw new Error('stale-revision');
      for (const executorSession of executorSessions.values()) {
        if (executorSession.strategyId === strategyId) throw new Error('strategy-has-sessions');
      }
      const result = await strategies.remove(strategyId, baseRevision);
      /*
       * 创建 Strategy 时 ensureStrategyDocument 已经落了一份默认文档。实体删掉了
       * 却把文件留着,下一次同 slug 创建就会读到上一份正文。删文件失败不回滚删除:
       * 实体已经不在,报错只会让调用方以为删除失败。
       */
      for (const path of [strategyPath(current), `${strategyDirectory(current)}/signal.pine`, `${strategyDirectory(current)}/signal.json`]) {
        try {
          await store.remove(path);
        } catch {
          // 目录/文件可能还不存在;这里不阻止实体删除。
        }
      }
      notifyPortfolioChange();
      return result;
    },

    async readStrategyDocument(strategyId) {
      const snapshot = await strategies.read();
      const strategy = snapshot.items.find((item) => item.id === strategyId);
      if (strategy === undefined) throw new Error('strategy-not-found');
      return readStrategyDocument(store, strategy);
    },

    async writeStrategyDocument(strategyId, markdown) {
      const snapshot = await strategies.read();
      const strategy = snapshot.items.find((item) => item.id === strategyId);
      if (strategy === undefined) throw new Error('strategy-not-found');
      return writeStrategyDocument(store, strategy, markdown);
    },

    async listStrategyFiles(strategyId) {
      const snapshot = await strategies.read();
      const strategy = snapshot.items.find((item) => item.id === strategyId);
      if (strategy === undefined) throw new Error('strategy-not-found');
      const listing = await listStrategyFiles(store, strategy);
      return { ...listing, absolutePath: resolve(root, listing.path) };
    },

    async readSignalScript(strategyId) {
      const snapshot = await strategies.read();
      const strategy = snapshot.items.find((item) => item.id === strategyId);
      if (strategy === undefined) throw new Error('strategy-not-found');
      return readSignalScript(store, strategy);
    },

    async writeSignalScript(strategyId, input) {
      const snapshot = await strategies.read();
      const strategy = snapshot.items.find((item) => item.id === strategyId);
      if (strategy === undefined) throw new Error('strategy-not-found');
      return await writeSignalScript(store, strategy, input);
    },

    async removeSignalScript(strategyId) {
      const snapshot = await strategies.read();
      const strategy = snapshot.items.find((item) => item.id === strategyId);
      if (strategy === undefined) throw new Error('strategy-not-found');
      return removeSignalScript(store, strategy);
    },

    async updateAccount(accountId, patch, credentials) {
      const snapshot = await accounts.read();
      const current = await accountById(accountId);
      if (current === undefined) throw new Error('account-not-found');
      /*
       * paper 账户只由 Executor Session 创建时生成：普通账户不能改成 paper，也不能挂 paper
       * 执行器（那会造出一个「全局 paper 账户」）；per-Executor Session 账户也不允许被外部
       * 编辑——它属于那条 Executor Session，改了会让 checkpoint 与账户对不上。
       */
      if (current.mode === 'paper' && current.id.startsWith('paper:')) throw new Error('paper-account-internal');
      const wantsPaper = patch.mode === 'paper'
        || (typeof patch.executorId === 'string' && patch.executorId.startsWith('paper:'));
      if (wantsPaper) throw new Error('paper-account-removed');
      const parsed = parseAccount({ ...current, ...patch });
      if (!parsed.ok) throw new Error(`bad-args: ${parsed.message}`);
      const result = await accounts.update(accountId, patch, snapshot.revision);
      if (credentials !== undefined) {
        await writeAccountCredentials(result.value, credentials);
      }
      notifyPortfolioChange();
      return result;
    },

    async testAccount(accountId) {
      const snapshot = await accounts.read();
      const current = snapshot.items.find((item) => item.id === accountId);
      if (current === undefined) return { ok: false, code: 'account-not-found', message: 'account missing' };
      const executor = executors.get(current.executorId);
      if (executor === undefined) return { ok: false, code: 'executor-missing', message: `executor ${current.executorId} is not registered` };
      if (!executor.modes.includes(current.mode)) return { ok: false, code: 'mode-unsupported', message: `executor ${current.executorId} does not support ${current.mode}` };
      if (executor.probe === undefined) return { ok: false, code: 'probe-unsupported', message: `executor ${current.executorId} has no probe` };
      try {
        const result = await executor.probe(current);
        await accounts.update(accountId, { state: result.state }, snapshot.revision);
        // degrade/read-only 的原因要跟结果一起回界面,否则用户只看到状态词。
        return { ok: true, state: result.state, ...(result.message === undefined ? {} : { message: result.message }) };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { ok: false, code: 'probe-failed', message };
      }
    },

    async removeAccount(accountId) {
      const snapshot = await accounts.read();
      const current = await accountById(accountId);
      if (current === undefined) throw new Error('account-not-found');
      // per-Executor Session 纸面账户是 Executor Session 的一部分：删账户会把它名下的 Executor Session 变成孤儿。
      if (current.mode === 'paper' && current.id.startsWith('paper:')) throw new Error('paper-account-internal');
      if ([...executorSessions.values()].some((executorSession) => accountIdOf(executorSession) === accountId && executorSession.status !== 'stopped')) {
        throw new Error('session-active');
      }
      let openPositions: readonly HoldingView[] = [];
      try {
        openPositions = await positionsOfAccount(current);
      } catch {
        /*
         * 密钥坏了/交易所不可达时也不能把账户锁死在本地:用户需要能删掉一个
         * 配错的账户。删除只影响本地配置,交易所仓位不会消失。
         */
      }
      if (openPositions.length > 0) throw new Error('position-open');
      const result = await accounts.remove(accountId, snapshot.revision);
      /*
       * 受管账户与它派生自的连接共用一条凭据记录：单删一张卡不能把连接还在用的
       * Key 删掉（连接移除时由适配器统一删）。手工账户才是「删账户 = 删凭据」。
       */
      if (current.connectionId === undefined) {
        try {
          await executors.get(current.executorId)?.credentials?.remove(credentialTargetOf(current));
        } catch (error) {
          // 账户已经从本地删掉；凭据删不掉只该留一行可读的告警，不能把账号「删一半」。
          warn(`删除账户 ${accountId} 的凭据失败:${String(error)}`);
        }
      }
      /*
       * 只清内存里的 paper 账本；Executor Session 目录里的 checkpoint 与 CSV 是历史，不跟着
       * 账户删。账户可以重建，但一次已发生的 Executor Session 不该被抹掉。
       */
      notifyPortfolioChange();
      return result;
    },

    async egressIp() {
      const fetchImpl: EgressFetch = options.egress === undefined
        ? (url, init) => fetch(url, init) as unknown as Promise<EgressResponse>
        : await options.egress();
      return await probeEgressIp(fetchImpl);
    },

    async attachStrategy(strategyId, sessionId) {
      const snapshot = await strategies.read();
      const current = snapshot.items.find((item) => item.id === strategyId);
      if (current === undefined) throw new Error('strategy-not-found');
      if (current.attachedSessionId !== undefined && current.attachedSessionId !== sessionId) {
        throw new StrategyInUseError(current.attachedSessionId);
      }
      const parsed = parseStrategy({ ...current, attachedSessionId: sessionId });
      if (!parsed.ok) throw new Error(`bad-args: ${parsed.message}`);
      return await strategies.update(strategyId, { attachedSessionId: sessionId }, snapshot.revision);
    },

    async detachStrategy(strategyId) {
      const snapshot = await strategies.read();
      const current = snapshot.items.find((item) => item.id === strategyId);
      if (current === undefined) throw new Error('strategy-not-found');
      return await strategies.update(strategyId, { attachedSessionId: undefined }, snapshot.revision);
    },

    positions(accountId) {
      const executorSession = paperExecutorSessionOf(accountId);
      if (executorSession === undefined) return [];
      const owner = paperExecutors.get(accountId);
      if (owner?.readState !== undefined) {
        const state = owner.readState(executorSession.id);
        const positions = typeof state === 'object' && state !== null && Array.isArray((state as { positions?: unknown }).positions)
          ? (state as { positions: Array<Record<string, unknown>> }).positions
          : [];
        return positions.flatMap((position) => {
          const instrument = position['instrument'];
          const qty = position['qty'];
          const avgPrice = position['avgPrice'];
          if (typeof instrument !== 'object' || instrument === null || typeof qty !== 'number' || typeof avgPrice !== 'number') return [];
          const row = instrument as { venue?: unknown; ticker?: unknown; market?: unknown };
          if (typeof row.venue !== 'string' || typeof row.ticker !== 'string') return [];
          const markPrice = typeof position['markPrice'] === 'number' ? position['markPrice'] : avgPrice;
          const notional = typeof position['notional'] === 'number' ? position['notional'] : qty * markPrice;
          return [{ instrument: { venue: row.venue, ticker: row.ticker, ...(typeof row.market === 'string' ? { market: row.market } : {}) }, qty, avgPrice, markPrice, notional }];
        });
      }
      return [];
    },

    async portfolioViews() {
      const at = now();
      const [accountsSnapshot, strategiesSnapshot] = await Promise.all([accounts.read(), strategies.read()]);
      const failures: Array<{ id: string; message: string }> = [];
      const priceMap = new Map(marks);
      const projections = await options.executorSessions?.() ?? [];
      const byAccount = new Map<string, PortfolioFill[]>();
      const byStrategy = new Map<string, PortfolioFill[]>();
      /** 执行会话的账本（含对账采纳的 venue 快照），按账户；对账的「本地」以它为准。 */
      const sessionBooks = new Map<string, Map<string, BookPosition>>();
      /** 成交标的 → 场所；策略切片逐标的带 venue，不靠 id 前缀。 */
      const venueByInstrument = new Map<string, string>();
      for (const projection of projections) {
        const venueByAccount = new Map(projection.accounts.map((entry) => [entry.accountId, entry.venue]));
        for (const raw of projection.fills) {
          const venue = venueByAccount.get(raw.accountId);
          const fill = projectionFillOf(raw);
          if (fill === undefined) continue;
          if (venue !== undefined && venue.trim() !== '') venueByInstrument.set(instrumentKeyOf(fill.instrument), venue.trim());
          const accountFills = byAccount.get(raw.accountId) ?? [];
          accountFills.push(fill);
          byAccount.set(raw.accountId, accountFills);
          if (projection.strategyId !== undefined) {
            const strategyFills = byStrategy.get(projection.strategyId) ?? [];
            strategyFills.push(fill);
            byStrategy.set(projection.strategyId, strategyFills);
          }
        }
        for (const raw of projection.positions) {
          const qty = Number(raw.qty);
          if (!Number.isFinite(qty) || qty === 0) continue;
          const avg = Number(raw.avg);
          const parsed = structuredInstrumentOf(raw.instrument);
          if (parsed === undefined) continue;
          const instrument = withVenue(parsed, venueByAccount.get(raw.accountId));
          const book = sessionBooks.get(raw.accountId) ?? new Map<string, BookPosition>();
          book.set(instrumentKeyOf(instrument), { qty, avgPrice: Number.isFinite(avg) ? avg : 0, instrument });
          sessionBooks.set(raw.accountId, book);
        }
      }
      /*
       * 各账户快照并发读：一个交易所慢,只花它自己的时间,不把别的账户叠在后面。
       * 每账户另有独立时限,挂住的读记一条 failure 后照常出帧。
       */
      const reads = await Promise.all(accountsSnapshot.items.map(async (account) => {
        // paper 账户是 Executor Session 的内部账，不作为可管理的账户切片出现在组合里。
        if (account.mode === 'paper') return undefined;
        try {
          return { account, snapshot: await withDeadline(snapshotOf(account), snapshotTimeoutMs) } as const;
        } catch (error) {
          return { account, error } as const;
        }
      }));
      const accountViews: PortfolioView[] = [];
      for (const read of reads) {
        if (read === undefined) continue;
        const { account } = read;
        if ('error' in read) {
          failures.push({ id: `acct:${account.id}`, message: describeError(read.error) });
          continue;
        }
        const snapshot = read.snapshot;
        /*
         * provider 的持仓卡按 (pluginId, kind) 选型；这两段与执行会话 header 里的
         * 身份同源，不能由浏览器从 executorId 再拆一遍。
         */
        const identity = executorIdentityOf(executors, account.executorId);
        // 场所快照的持仓同样可能不带场所;补上它,组合视图的 id 才可被行情/图表直接用。
        const qualifiedPositions = snapshot.positions.map((position) => ({
          ...position,
          instrument: withVenue(position.instrument, identity?.venue),
        }));
        for (const position of qualifiedPositions) priceMap.set(instrumentKeyOf(position.instrument), position.markPrice);
        const { book, realizedPnl } = bookFromFills(byAccount.get(account.id) ?? []);
        // 现货口径的权益 = 现金 + Σ 名义；衍生品由执行器给 equity，不能相加。
        const positionsValue = qualifiedPositions.reduce((sum, position) => sum + position.notional, 0);
        const trading = executors.get(account.executorId);
        const executor = identity === undefined ? undefined : {
          executorId: account.executorId,
          pluginId: identity.venue,
          kind: identity.kind,
          venue: identity.venue,
          mode: account.mode,
          ...(trading?.marketType === undefined ? {} : { marketType: trading.marketType }),
          ...(trading?.settleCurrency === undefined ? {} : { currency: trading.settleCurrency }),
        };
        accountViews.push(buildAccountPortfolio({
          accountId: account.id,
          label: account.label,
          asOf: at,
          cash: snapshot.cash,
          equity: snapshot.equity ?? snapshot.cash + positionsValue,
          positions: qualifiedPositions,
          realizedPnl,
          /*
           * 场所快照 vs 我方账本：差额显式给出来，不取其一。本地一侧优先用执行
           * 会话的账本 —— 只按成交重放，对账采纳过的外部仓位会被当成「本地没有」。
           */
          ours: sessionBooks.get(account.id) ?? book,
          ...(executor === undefined ? {} : { executor }),
          ...(identity === undefined ? {} : { venue: identity.venue }),
        }));
      }
      const strategyViews = strategiesSnapshot.items.map((strategy) => buildStrategyPortfolio({
        strategyId: strategy.id,
        label: strategy.name,
        asOf: at,
        fills: byStrategy.get(strategy.id) ?? [],
        marks: priceMap,
        venues: venueByInstrument,
      }));
      const portfolios = [...accountViews, ...strategyViews].sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
      return { portfolios, failures };
    },

    watchChanges(listener) {
      portfolioListeners.add(listener);
      return () => { portfolioListeners.delete(listener); };
    },

    async replaceAllocations(items, baseRevision) {
      const [accountsSnapshot, strategiesSnapshot] = await Promise.all([accounts.read(), strategies.read()]);
      const checked = checkAllocations(items, {
        accountIds: accountsSnapshot.items.map((item) => item.id),
        strategyIds: strategiesSnapshot.items.map((item) => item.id),
      });
      if (!checked.ok) throw new Error(checked.message);
      return await allocations.replaceAll(checked.allocations, baseRevision);
    },

    async strategyNav(strategyId, navOptions = {}) {
      const strategiesSnapshot = await strategies.read();
      if (!strategiesSnapshot.items.some((item) => item.id === strategyId)) throw new Error('strategy-not-found');
      const fills: NavFill[] = [];
      const projections = await options.executorSessions?.() ?? [];
      for (const projection of projections) {
        if (projection.strategyId !== strategyId) continue;
        for (const raw of projection.fills) {
          const fill = projectionFillOf(raw);
          if (fill === undefined || raw.time === undefined || !Number.isFinite(raw.time)) continue;
          fills.push({ ...fill, at: raw.time });
        }
      }
      /*
       * mark 来自行情落盘缓存(按标的的一组收盘价),不是这里落盘的观测流水:
       * 历史在 `.dsh/invest/cache/bars.sqlite` 里,和 K 线是同一份事实。
       *
       * 读失败只让这一段曲线缺席(NAV 仍有成交点);**不折成空数据**去冒充
       * "这段时间没有行情" —— 那会让曲线看起来像价格原地不动。
       */
      const marks: NavMark[] = [];
      const source = marksSource;
      if (source !== undefined) {
        const instruments = new Map(fills.map((fill) => [instrumentKeyOf(fill.instrument), fill.instrument]));
        for (const [key, instrument] of instruments) {
          let points: readonly { at: number; price: number }[] = [];
          try {
            points = await source(instrument);
          } catch (error) {
            warn(`读 ${key} 的 mark 失败:${String(error)}`);
            continue;
          }
          for (const point of points) {
            if (!Number.isFinite(point.at) || !Number.isFinite(point.price) || point.price <= 0) continue;
            marks.push({ at: point.at, instrument, price: point.price });
          }
        }
      }
      return { strategyId, points: navSeries(fills, marks, navOptions) };
    },


    async accountExecutor(accountId) {
      return (await accountById(accountId))?.executorId;
    },

    async accountSummary(accountId, executorSessionId) {
      const projections = await options.executorSessions?.() ?? [];
      const latest = projections
        .filter((projection) => projection.accounts.some((entry) => entry.accountId === accountId))
        .filter((projection) => executorSessionId === undefined || projection.executorSessionId === executorSessionId)
        .sort((left, right) => right.createdAt - left.createdAt)[0];
      if (latest !== undefined) {
        const entry = latest.accounts.find((item) => item.accountId === accountId)!;
        const positions = latest.positions.filter((position) => position.accountId === accountId);
        const positionsValue = positions.reduce((sum, position) => {
          const qty = Number(position.qty);
          const mark = position.mark === undefined ? Number(position.avg) : Number(position.mark);
          const notional = position.notional === undefined ? qty * mark : Number(position.notional);
          return sum + (Number.isFinite(notional) ? notional : 0);
        }, 0);
        const equity = entry.equity === undefined || entry.equity === null ? positionsValue : Number(entry.equity);
        const startingEquity = entry.initialCash;
        return {
          cash: equity - positionsValue,
          positionsValue,
          equity: Number.isFinite(equity) ? equity : positionsValue,
          pnl: startingEquity === undefined ? 0 : (Number.isFinite(equity) ? equity : positionsValue) - startingEquity,
          dayPnl: 0,
          ...(startingEquity === undefined ? {} : { startingEquity }),
        };
      }
      const account = await accountById(accountId);
      if (account === undefined) throw new Error('account-not-found');
      // 指定了 Executor Session 就看那条 Executor Session 的账本；paper 的现金/持仓按 Executor Session 存。
      const executorSession = executorSessionId === undefined ? undefined : executorSessions.get(executorSessionId);
      /*
       * 现金/持仓/权益只从组合构建器取一份:账户汇总与 `/portfolios` 各算一次的话,
       * 迟早会出现「页头权益」与「组合权益」对不上,而没人能说哪个对。
       */
      const accountSnapshot = await snapshotOf(account, executorSession?.execution.kind === 'paper' ? executorSession : undefined);
      const positionsValue = accountSnapshot.positions.reduce((sum, position) => sum + position.notional, 0);
      // 期货/永续的仓位是敞口:权益由执行器给,不能拿现货口径相加。
      const equity = accountSnapshot.equity ?? accountSnapshot.cash + positionsValue;
      const view = buildAccountPortfolio({
        accountId: account.id,
        label: account.label,
        asOf: now(),
        cash: accountSnapshot.cash,
        equity,
        positions: accountSnapshot.positions,
        realizedPnl: 0,
      });
      // 与风控同源:有 executorSession 就用它冻结的初始资金,没有才退回账户配置。
      const stats = await accountStats(account, executorSession);
      /*
       * 带 executorSessionId 时用那条 Executor Session 冻结的初始资金做 PnL 基线;不带时只有账户自己配置的
       * 起始现金可作基线。两者都没有就不编 10_000 —— live 账户的真实权益就是它的
       * 当前权益,PnL 只能报 0,`startingEquity` 留空让界面画 `—`。
       */
      let startingEquity = executorSession === undefined
        ? undefined
        : executorSession.execution.kind === 'paper'
          ? await startingEquityFor(executorSession, account)
          : accountIdOf(executorSession) !== account.id
            ? undefined
            : await recordedStartingEquity(executorSession);
      if (startingEquity === undefined) {
        startingEquity = account.balance !== undefined && Number.isFinite(account.balance) && account.balance >= 0
          ? account.balance
          : account.mode === 'paper' ? 10_000 : undefined;
      }
      const renderedEquity = view.equity ?? equity;
      const baseline = startingEquity ?? renderedEquity;
      return {
        cash: view.cash ?? 0,
        positionsValue,
        equity: renderedEquity,
        pnl: renderedEquity - baseline,
        dayPnl: stats.pnl,
        ...(startingEquity === undefined ? {} : { startingEquity }),
      };
    },

    async accountPositions(accountId) {
      const projections = await options.executorSessions?.() ?? [];
      const latest = projections
        .filter((projection) => projection.accounts.some((entry) => entry.accountId === accountId))
        .sort((left, right) => right.createdAt - left.createdAt)[0];
      if (latest !== undefined) {
        return latest.positions
          .filter((position) => position.accountId === accountId)
          .map((position) => {
            const qty = Number(position.qty);
            const avgPrice = Number(position.avg);
            const markPrice = position.mark === undefined ? avgPrice : Number(position.mark);
            const notional = position.notional === undefined ? qty * markPrice : Number(position.notional);
            const liquidationPrice = position.liquidationPrice === undefined ? undefined : Number(position.liquidationPrice);
            return {
              instrument: position.instrument,
              qty,
              avgPrice,
              markPrice: Number.isFinite(markPrice) ? markPrice : avgPrice,
              notional: Number.isFinite(notional) ? notional : 0,
              ...(liquidationPrice === undefined || !Number.isFinite(liquidationPrice) ? {} : { liquidationPrice }),
              ...(position.leverage === undefined ? {} : { leverage: position.leverage }),
              ...(position.marginMode === undefined ? {} : { marginMode: position.marginMode }),
            };
          });
      }
      const account = await accountById(accountId);
      if (account === undefined) throw new Error('account-not-found');
      return await positionsOfAccount(account);
    },

    dispose() {},
  };
}
