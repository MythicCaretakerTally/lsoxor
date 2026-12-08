// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * executor session 的读取面：读日志 → 投影 + view → wire。
 *
 * 本包只读 header 与事件，不 append、不落盘；`submit` 也只经 Bridge。
 * 进程内按 `id + lastSeq` 缓存重放结果，日志一变就重读。
 */
import type { ActionCall } from 'dsh-invest-executor';
import type { BridgeResult, ExecutorBridge } from 'dsh-invest-executor-bridge';
import type { ExecutorEvent } from 'dsh-invest-executor-session-format';
import { projectExecutorSession } from 'dsh-invest-executor-session-projection';
import {
  ExecutorApiError,
  createExecutorSessionView,
  type ActionListingWithCapabilities,
  type ActivityEventView,
  type ExecutorEventPage,
  type ExecutorEventRequest,
  type ExecutorEventView,
  type ExecutorHistoryWindow,
  type ExecutorReconcileReport,
  type ExecutorSessionCreateInput,
  type ExecutorSessionSummaryView,
  type ExecutorSessionView,
} from './view.ts';
import {
  HISTORY_MAX_EVENTS,
  HISTORY_MIN_EVENTS,
  selectHistoryPage,
  type ExecutorHistoryPage,
  type ExecutorHistoryRequest,
  type SelectedHistoryPage,
} from './history.ts';
import { chatBaselineOf } from './chat-baseline.ts';
import type { ExecutorChatBaseline, ExecutorJournalFrame, ExecutorProjectionsBaseline } from './journal.ts';
import type { ExecutorProjectionPort, ExecutorSessionRecord, ExecutorSessionSource } from './source.ts';
import {
  PROJECTION_STATE_VERSION,
  checkpointStateOf,
  checkpointStateOfRecord,
  foldCheckpoint,
  headerDigest,
  type ProjectionCheckpointState,
} from './checkpoint.ts';

export type ExecutorViewEvent =
  | { readonly seq: number; readonly type: 'view/replace'; readonly view: ExecutorSessionView }
  | { readonly seq: number; readonly type: 'view/patch'; readonly patch: Partial<ExecutorSessionView> };

export interface ExecutorSessionApi {
  snapshot(executorSessionId: string, request?: ExecutorHistoryRequest): Promise<ExecutorSessionView>;
  history(executorSessionId: string, request: ExecutorHistoryRequest): Promise<ExecutorHistoryPage>;
  /** 诊断面：读原始事件（已脱敏），按 type 与 seq 收窄。 */
  events?(executorSessionId: string, request?: ExecutorEventRequest): Promise<ExecutorEventPage>;
  submit(executorSessionId: string, call: ActionCall): Promise<BridgeResult>;
  eventStream(executorSessionId: string, fromSeq?: number): AsyncIterable<ExecutorViewEvent>;
  journal(executorSessionId: string, fromSeq?: number): AsyncIterable<ExecutorJournalFrame>;
  /** 集合面；缺省表示这个部署不提供列表/创建。 */
  list?(): Promise<readonly ExecutorSessionSummaryView[]>;
  create?(input: ExecutorSessionCreateInput): Promise<ExecutorSessionView>;
  createBacktest?(input: import('./view.ts').ExecutorBacktestCreateInput): Promise<ExecutorSessionView>;
  stop?(executorSessionId: string): Promise<boolean>;
  reconcile?(executorSessionId: string): Promise<ExecutorReconcileReport>;
  link?(executorSessionId: string, agentSessionId: string): Promise<boolean>;
  /** 省略 agentSessionId = 解除全部；给一个不存在的 id 返回 false。 */
  unlink?(executorSessionId: string, agentSessionId?: string): Promise<boolean>;
}

export interface ExecutorApiOptions {
  readonly bridge: ExecutorBridge;
  readonly sessions: ExecutorSessionSource;
  readonly now?: () => number;
  /** 打开后持续轮询新事件；缺省 false（一次性回放，测试与只读导出用）。 */
  readonly live?: boolean;
  /** live 模式的轮询间隔。 */
  readonly pollMs?: number;
  /** 执行器 id → 自带的市场身份；视图投影时现取，不落盘。 */
  readonly executorMarketTypeOf?: (executorId: string) => string | undefined;
  /** 执行器 id → 行情 venue；header 里缺 venue 的旧会话靠它补身份。 */
  readonly executorVenueOf?: (executorId: string) => string | undefined;
  /** 执行器 id → 记账币；给没有 book 快照的账户兜底 currency。 */
  readonly executorSettleCurrencyOf?: (executorId: string) => string | undefined;
  /** 投影检查点；缺席时每次冷折（测试/只读导出）。 */
  readonly projection?: ExecutorProjectionPort;
}

const DEFAULT_POLL_MS = 500;

/**
 * activity 的展示白名单。`args` / `data` / `value` / `definition` / `evidence` /
 * `local` / `venue` 这类不透明载荷一律不上 wire —— `action/call` 的 args 可以带凭据。
 */
const ACTIVITY_KEYS = [
  'actionId', 'name', 'actor', 'admission', 'status', 'verdict', 'reason', 'rationale',
  'policyId', 'policyVersion', 'dueAt', 'deadline',
  'executorId', 'accountId', 'mode', 'instrument', 'qty', 'price', 'notional', 'fee', 'avg', 'filledQty',
  'clientOrderId', 'orderId', 'venueOrderId', 'fillId', 'source', 'requestId', 'latencyMs',
  'code', 'retryable', 'text', 'message', 'title', 'cause', 'decision',
  'agentSessionId', 'agentSeq', 'cycleId', 'triggerId', 'fireId', 'watchId', 'driftId',
  'injectionId', 'subscriptionId', 'approvalId', 'reconcileId', 'messageId', 'occurrenceKey',
  'kind', 'severity', 'scope', 'outcome', 'by', 'latched', 'ok', 'side', 'orderType', 'reduceOnly',
  'version', 'revision', 'round', 'method', 'error', 'digest', 'previousOwner',
  'from', 'to', 'gapMs', 'lateMs', 'scheduledAt', 'expectedAt', 'lastTickAt', 'nextAt',
  'coalescedCount', 'pendingCount', 'barCount', 'evaluated', 'fired',
  'driftCount', 'resolvedBy', 'outstanding', 'truncatedToSeq', 'coversThroughSeq',
  'currency', 'equity', 'cash',
  'scriptId', 'timeframe', 'plot', 'chars', 'origin',
] as const;

/** 动作参数里允许进 activity 的标量；刻意不整包透传 args（可能带 provider 私有字段）。 */
const ACTIVITY_ARG_KEYS = [
  'instrument', 'side', 'type', 'qty', 'price', 'referencePrice', 'stopPrice',
  'clientOrderId', 'timeInForce',
] as const;

/** 只保留列出的标量键；一个都没命中就不上 wire。 */
function nestedScalars(value: unknown, keys: readonly string[]): Record<string, string | number | boolean> | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const source = value as Record<string, unknown>;
  const out: Record<string, string | number | boolean> = {};
  for (const key of keys) {
    const entry = source[key];
    if (typeof entry === 'string' || typeof entry === 'number' || typeof entry === 'boolean') out[key] = entry;
  }
  return Object.keys(out).length === 0 ? undefined : out;
}

function activityData(data: unknown): unknown {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return {};
  const source = data as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of ACTIVITY_KEYS) {
    const value = source[key];
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') out[key] = value;
  }
  /*
   * action/call 的标的、方向、数量、价格在 args 里；对话的决策/操作者卡要用它们，
   * 而 journal 的 args 是完整对象。只把交易面上要展示的标量放行，整包透传会把
   * provider 私有字段也带出去。
   */
  /*
   * action/result 的失败原因在 `data.error` 里。它不是调用参数（不会带凭据），
   * 只放行三个可读字段，免得 agent 只能去翻会话事件才知道为什么被拒。
   */
  const result = source['data'];
  if (result !== null && typeof result === 'object' && !Array.isArray(result)) {
    const row = result as Record<string, unknown>;
    for (const key of ['error', 'code', 'message'] as const) {
      if (typeof row[key] === 'string') out[key] = row[key];
    }
  }
  const args = source['args'];
  if (args !== null && typeof args === 'object' && !Array.isArray(args)) {
    const row = args as Record<string, unknown>;
    for (const key of ACTIVITY_ARG_KEYS) {
      const value = row[key];
      if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') out[key] = value;
    }
    if (row['reduceOnly'] === true) out['reduceOnly'] = true;
  }
  /*
   * cycle/start 的触发信息在 `stimulus` 里；聊天轮次头靠它显示「定时 tick / 行情推送」。
   * 只放行展示需要的字段，不透传整个对象。
   */
  const stimulus = source['stimulus'];
  if (stimulus !== null && typeof stimulus === 'object' && !Array.isArray(stimulus)) {
    const row = stimulus as Record<string, unknown>;
    out['stimulus'] = {
      ...(typeof row['kind'] === 'string' ? { kind: row['kind'] } : {}),
      ...(typeof row['cause'] === 'string' ? { cause: row['cause'] } : {}),
      ...(typeof row['tickSeq'] === 'number' ? { tickSeq: row['tickSeq'] } : {}),
      ...(typeof row['scheduledAt'] === 'number' ? { scheduledAt: row['scheduledAt'] } : {}),
    };
  }
  /*
   * 调度定义与账本余额同样是展示事实：时钟行要说清 every / cron，
   * 账户快照行要说清币种与权益。只放行展示字段，不透传整个对象。
   */
  const schedule = nestedScalars(source['schedule'], ['kind', 'everyMs', 'expression', 'timeZone', 'rrule']);
  if (schedule !== undefined) out['schedule'] = schedule;
  const balances = nestedScalars(source['balances'], ['currency', 'cash', 'equity', 'availableCash', 'buyingPower', 'frozenCash', 'margin', 'maintenanceMargin', 'unrealizedPnl', 'realizedPnl', 'dayPnl', 'riskRatio']);
  if (balances !== undefined) out['balances'] = balances;
  /* 订单意图的结构化标的（venue/ticker/market）原样保留；字符串形态不再被认。 */
  const instrument = source['instrument'];
  if (instrument !== null && typeof instrument === 'object' && !Array.isArray(instrument)) {
    const row = instrument as Record<string, unknown>;
    const venue = typeof row['venue'] === 'string' ? row['venue'] : undefined;
    const ticker = typeof row['ticker'] === 'string' ? row['ticker'] : undefined;
    if (venue !== undefined && ticker !== undefined) {
      out['instrument'] = {
        venue,
        ticker,
        ...(typeof row['market'] === 'string' ? { market: row['market'] } : {}),
      };
    }
  }
  const target = source['target'];
  if (target !== null && typeof target === 'object' && !Array.isArray(target)) {
    const row = target as Record<string, unknown>;
    out['target'] = {
      ...(row['kind'] === 'compose' || row['kind'] === 'executor' ? { kind: row['kind'] } : {}),
      ...(typeof row['executorId'] === 'string' ? { executorId: row['executorId'] } : {}),
      ...(typeof row['accountId'] === 'string' ? { accountId: row['accountId'] } : {}),
    };
  }
  return out;
}

function activityOf(event: ExecutorEvent): ActivityEventView {
  return { seq: event.seq, time: event.at, type: event.type, data: activityData(event.data) };
}

function historyWindow(page: SelectedHistoryPage): ExecutorHistoryWindow {
  return {
    firstSeq: page.firstSeq,
    hasMore: page.hasMore,
    totalEvents: page.totalEvents,
    loadedEvents: page.events.length,
  };
}

function projectionsOf(view: ExecutorSessionView): ExecutorProjectionsBaseline {
  const { activity: _activity, history: _history, turns: _turns, ...rest } = view;
  return rest;
}

/** 缓存 view 的审批倒计时要按当前时刻重算，否则会停在第一次 fold 的时刻。 */
function refreshTimedFields(view: ExecutorSessionView, now: number): ExecutorSessionView {
  if (view.approvals.length === 0) return view;
  return {
    ...view,
    approvals: view.approvals.map((approval) => ({
      ...approval,
      remainingMs: approval.outcome === undefined && approval.deadline !== undefined
        ? Math.max(0, approval.deadline - now)
        : 0,
    })),
  };
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

interface SessionReplay {
  readonly lastSeq: number;
  readonly state: ProjectionCheckpointState;
  /** 检查点之后的尾部；没有检查点时为整份日志。 */
  readonly events: readonly ExecutorEvent[];
  view?: ExecutorSessionView;
  viewActionsKey?: string;
  /** 最近一次落盘的检查点 seq；没有落盘时 0。 */
  checkpointedAt: number;
}

const MAX_SESSION_REPLAYS = 64;

/** 只带顶层变化的 section；深度比较用 JSON，view 是纯数据。 */
function patchOf(previous: ExecutorSessionView, next: ExecutorSessionView): Partial<ExecutorSessionView> {
  const patch: Record<string, unknown> = {};
  for (const key of Object.keys(next) as Array<keyof ExecutorSessionView>) {
    if (JSON.stringify(previous[key]) === JSON.stringify(next[key])) continue;
    patch[key] = next[key];
  }
  return patch as Partial<ExecutorSessionView>;
}

/**
 * 动作目录的轻量签名。
 *
 * 只在接入状态变化（order.place 出现/消失）时变，不比较整份 schema；
 * `listActions` 在 compose 还没接上时返回空数组，那是这个签名最常发生的跳变。
 */
function actionsSignatureOf(bridge: ExecutorBridge): string {
  try {
    return bridge.listActions()
      .map((action) => `${action.actionId}\u0000${String(action.available ?? true)}`)
      .join('\u0001');
  } catch {
    return '';
  }
}

const CHECKPOINT_EVERY = 200;

function readRange(
  record: ExecutorSessionRecord,
  fromSeq: number,
  toSeq?: number,
): Promise<ExecutorEvent[]> {
  const work = async (): Promise<ExecutorEvent[]> => {
    const events: ExecutorEvent[] = [];
    for await (const event of record.events({
      fromSeq,
      ...(toSeq === undefined ? {} : { toSeq }),
    })) {
      if (event.seq < fromSeq) continue;
      if (toSeq !== undefined && event.seq > toSeq) continue;
      events.push(event);
    }
    return events;
  };
  return work();
}

/** 诊断事件里绝不放行的键：与凭据/令牌同处的字段。 */
const EVENT_SECRET_KEY = /^(api[-_]?key|api[-_]?secret|secret|password|passphrase|token|authorization|cookie)$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** 递归脱敏：秘密键置空、Bearer 串抹掉、数组截断；深度/宽度都有上限。 */
function redactEventValue(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[truncated]';
  if (typeof value === 'string') {
    return /Bearer\s+\S+/iu.test(value) ? value.replace(/Bearer\s+\S+/giu, 'Bearer ***') : value;
  }
  if (Array.isArray(value)) return value.slice(0, 50).map((entry) => redactEventValue(entry, depth + 1));
  if (!isRecord(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    out[key] = EVENT_SECRET_KEY.test(key) ? '***' : redactEventValue(entry, depth + 1);
  }
  return out;
}

/**
 * `action/call.args` 永远不进诊断面：创建 live 账户时它可能带密钥。
 * 其余字段按文件里的同一套秘密键脱敏；`action/result.data` 里的 error 会保留。
 */
function eventDataViewOf(event: ExecutorEvent): unknown {
  if (!isRecord(event.data)) return redactEventValue(event.data);
  if (event.type === 'action/call') {
    const { args: _args, ...rest } = event.data;
    return redactEventValue(rest);
  }
  return redactEventValue(event.data);
}

function eventTypeMatches(type: string, filters: readonly string[] | undefined): boolean {
  if (filters === undefined || filters.length === 0) return true;
  return filters.some((filter) => filter.endsWith('*') ? type.startsWith(filter.slice(0, -1)) : type === filter);
}

/** 没有 `lastSeq` 的 source：末尾 seq 只能读一遍日志拿。 */
async function lastSeqOf(record: ExecutorSessionRecord): Promise<number | undefined> {
  let last = 0;
  for await (const event of record.events({})) last = Math.max(last, event.seq);
  return last === 0 ? undefined : last;
}

function eventLimit(value: unknown): number {
  const parsed = typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : 50;
  return Math.min(Math.max(parsed, 1), 200);
}

export function createExecutorSessionApi(options: ExecutorApiOptions): ExecutorSessionApi {
  const now = options.now ?? Date.now;
  const replays = new Map<string, SessionReplay>();

  const baselineStateOf = (state: ProjectionCheckpointState): {
    turns: ProjectionCheckpointState['turns'];
    actions: ReadonlyMap<string, import('./action-facts.ts').ActionFact>;
    orders: ProjectionCheckpointState['snapshot']['orders'];
    approvals: ProjectionCheckpointState['snapshot']['approvals'];
    eventTimes: ProjectionCheckpointState['eventTimes'];
  } => ({
    turns: state.turns,
    actions: new Map(state.actions.map((action) => [action.actionId, action])),
    orders: state.snapshot.orders,
    approvals: state.snapshot.approvals,
    eventTimes: state.eventTimes,
  });

  const writeCheckpoint = async (
    record: ExecutorSessionRecord,
    state: ProjectionCheckpointState,
    asOfSeq: number,
  ): Promise<void> => {
    const port = options.projection;
    if (port === undefined) return;
    await port.write({
      sessionId: record.id,
      asOfSeq,
      kind: 'full',
      stateVersion: PROJECTION_STATE_VERSION,
      headerDigest: headerDigest(record.header),
      payload: state,
      chatBaseline: chatBaselineOf(baselineStateOf(state), asOfSeq),
    }).catch(() => undefined);
  };

  const replayOf = async (record: ExecutorSessionRecord): Promise<SessionReplay> => {
    const lastSeq = await record.lastSeq?.();
    const cached = replays.get(record.id);
    if (cached !== undefined && lastSeq !== undefined && cached.lastSeq === lastSeq) {
      replays.delete(record.id);
      replays.set(record.id, cached);
      return cached;
    }
    if (cached !== undefined && lastSeq !== undefined && cached.lastSeq < lastSeq) {
      const delta = await readRange(record, cached.lastSeq + 1, lastSeq);
      if (delta.length > 0) {
        const state = foldCheckpoint(cached.state, delta, { purpose: record.header.purpose });
        const entry: SessionReplay = {
          lastSeq,
          state,
          events: delta,
          checkpointedAt: cached.checkpointedAt,
        };
        if (lastSeq - entry.checkpointedAt >= CHECKPOINT_EVERY) {
          await writeCheckpoint(record, state, lastSeq);
          entry.checkpointedAt = lastSeq;
        }
        replays.set(record.id, entry);
        return entry;
      }
    }
    const digest = headerDigest(record.header);
    const saved = await options.projection?.read(record.id).catch(() => undefined);
    const savedState = saved === undefined || saved.headerDigest !== digest || saved.stateVersion !== PROJECTION_STATE_VERSION
      ? undefined
      : checkpointStateOfRecord(saved.payload);
    let state: ProjectionCheckpointState;
    let events: readonly ExecutorEvent[];
    if (saved !== undefined && savedState !== undefined && saved.asOfSeq <= (lastSeq ?? saved.asOfSeq)) {
      events = await readRange(record, saved.asOfSeq + 1, lastSeq);
      state = foldCheckpoint(savedState, events, { purpose: record.header.purpose });
    } else {
      events = await readRange(record, 0, lastSeq);
      state = checkpointStateOf(events, { purpose: record.header.purpose, agents: record.header.agents });
    }
    const resolvedLast = Math.max(lastSeq ?? 0, state.snapshot.asOfSeq);
    const entry: SessionReplay = {
      lastSeq: resolvedLast,
      state,
      events,
      checkpointedAt: saved?.asOfSeq ?? 0,
    };
    if (lastSeq !== undefined) {
      if (resolvedLast - entry.checkpointedAt >= CHECKPOINT_EVERY) {
        await writeCheckpoint(record, state, resolvedLast);
        entry.checkpointedAt = resolvedLast;
      }
      replays.set(record.id, entry);
      while (replays.size > MAX_SESSION_REPLAYS) {
        const oldest = replays.keys().next().value;
        if (oldest === undefined) break;
        replays.delete(oldest);
      }
    }
    return entry;
  };

  const baseViewOf = (record: ExecutorSessionRecord, replay: SessionReplay): ExecutorSessionView => {
    const actions = options.bridge.listActions() as readonly ActionListingWithCapabilities[];
    const actionsKey = JSON.stringify(actions);
    if (replay.view === undefined || replay.viewActionsKey !== actionsKey) {
      replay.view = createExecutorSessionView({
        executorSessionId: record.id,
        header: record.header,
        snapshot: replay.state.snapshot,
        eventTimes: new Map(Object.entries(replay.state.eventTimes).map(([seq, at]) => [Number(seq), at])),
        actionFacts: new Map(replay.state.actions.map((action) => [action.actionId, action])),
        scheduler: replay.state.scheduler,
        actions,
        now: now(),
        turns: replay.state.turns,
        ...(options.executorMarketTypeOf === undefined ? {} : { executorMarketTypeOf: options.executorMarketTypeOf }),
        ...(options.executorVenueOf === undefined ? {} : { executorVenueOf: options.executorVenueOf }),
        ...(options.executorSettleCurrencyOf === undefined ? {} : { executorSettleCurrencyOf: options.executorSettleCurrencyOf }),
      });
      replay.viewActionsKey = actionsKey;
    }
    return replay.view;
  };

  const windowViewOf = (
    record: ExecutorSessionRecord,
    replay: SessionReplay,
    page: SelectedHistoryPage,
  ): ExecutorSessionView => ({
    ...structuredClone(refreshTimedFields(baseViewOf(record, replay), now())),
    activity: page.events.map(activityOf),
    history: historyWindow(page),
  });

  /** 一页：只读这个窗口，不读整份日志。 */
  const pageOf = async (
    record: ExecutorSessionRecord,
    lastSeq: number,
    request?: ExecutorHistoryRequest,
  ): Promise<SelectedHistoryPage> => {
    const beforeSeq = request?.beforeSeq ?? lastSeq + 1;
    const throughSeq = request?.throughSeq ?? Math.max(0, beforeSeq - 1);
    const maxEvents = Math.max(1, request?.maxEvents ?? HISTORY_MAX_EVENTS);
    const fromSeq = Math.max(1, throughSeq - maxEvents - HISTORY_MIN_EVENTS + 1);
    const window = await readRange(record, fromSeq, throughSeq);
    const page = selectHistoryPage(window, {
      ...(request ?? {}),
      beforeSeq,
      throughSeq,
    });
    return {
      ...page,
      totalEvents: lastSeq,
      hasMore: page.firstSeq > 1,
    };
  };

  const baselineAt = async (
    record: ExecutorSessionRecord,
    replay: SessionReplay,
    asOfSeq: number,
  ): Promise<ExecutorChatBaseline> => {
    if (asOfSeq >= replay.lastSeq) return chatBaselineOf(baselineStateOf(replay.state), asOfSeq);
    const saved = await options.projection?.readAt(record.id, asOfSeq).catch(() => undefined);
    const savedState = saved === undefined
      || saved.headerDigest !== headerDigest(record.header)
      || saved.stateVersion !== PROJECTION_STATE_VERSION
      ? undefined
      : checkpointStateOfRecord(saved.payload);
    if (saved !== undefined && savedState !== undefined) {
      const tail = await readRange(record, saved.asOfSeq + 1, asOfSeq);
      const state = foldCheckpoint(savedState, tail, { purpose: record.header.purpose });
      return chatBaselineOf(baselineStateOf(state), asOfSeq);
    }
    const prefix = await readRange(record, 0, asOfSeq);
    return chatBaselineOf(baselineStateOf(checkpointStateOf(prefix, { purpose: record.header.purpose, agents: record.header.agents })), asOfSeq);
  };

  return {
    async snapshot(executorSessionId, request) {
      const record = await options.sessions.get(executorSessionId);
      if (record === undefined) throw new ExecutorApiError('not-found', executorSessionId);
      const replay = await replayOf(record);
      const page = await pageOf(record, replay.lastSeq, request);
      return windowViewOf(record, replay, page);
    },

    async history(executorSessionId, request): Promise<ExecutorHistoryPage> {
      const record = await options.sessions.get(executorSessionId);
      if (record === undefined) throw new ExecutorApiError('not-found', executorSessionId);
      const replay = await replayOf(record);
      const page = await pageOf(record, replay.lastSeq, request);
      return {
        ...historyWindow(page),
        asOfSeq: page.asOfSeq,
        activity: page.events.map(activityOf),
        chatBaseline: await baselineAt(record, replay, page.asOfSeq),
      };
    },

    async events(executorSessionId, request = {}): Promise<ExecutorEventPage> {
      const record = await options.sessions.get(executorSessionId);
      if (record === undefined) throw new ExecutorApiError('not-found', executorSessionId);
      const asOfSeq = (await record.lastSeq?.()) ?? (await lastSeqOf(record));
      const limit = eventLimit(request.limit);
      const hasTypes = request.types !== undefined && request.types.length > 0;
      const toSeq = request.toSeq === undefined ? asOfSeq : request.toSeq;
      if (toSeq !== undefined && (!Number.isSafeInteger(toSeq) || toSeq < 0)) {
        throw new ExecutorApiError('bad-to-seq', String(toSeq));
      }
      if (request.fromSeq !== undefined && (!Number.isSafeInteger(request.fromSeq) || request.fromSeq < 0)) {
        throw new ExecutorApiError('bad-from-seq', String(request.fromSeq));
      }
      const viewOf = (event: ExecutorEvent): ExecutorEventView => ({
        seq: event.seq,
        type: event.type,
        time: event.at,
        ...(request.includeData === false ? {} : { data: eventDataViewOf(event) }),
      });
      const matches = (event: ExecutorEvent): boolean => eventTypeMatches(event.type, request.types);
      const collected: ExecutorEventView[] = [];
      /*
       * 显式给 fromSeq = 只读这一段。否则从尾往前扫：无 type 过滤只读尾页；
       * 有 type 过滤时向后翻页直到凑够 limit（上限 2000 条），
       * 这样 “error/*” 能找到几小时前的错误，而不是只看尾部 200 条。
       */
      if (request.fromSeq !== undefined) {
        const fromSeq = request.fromSeq;
        for await (const event of record.events({
          fromSeq,
          ...(toSeq === undefined ? {} : { toSeq }),
          limit: Math.max(limit, toSeq === undefined ? limit : toSeq - fromSeq + 1),
        })) {
          if (event.seq < fromSeq) continue;
          if (toSeq !== undefined && event.seq > toSeq) continue;
          if (!matches(event)) continue;
          collected.push(viewOf(event));
        }
      } else {
        let cursor = toSeq;
        let remaining = 2000;
        while (cursor !== undefined && cursor >= 1 && remaining > 0 && collected.length < limit) {
          const page = Math.min(hasTypes ? 500 : limit, remaining);
          const from = Math.max(1, cursor - page + 1);
          const rows: ExecutorEventView[] = [];
          for await (const event of record.events({ fromSeq: from, toSeq: cursor, limit: page })) {
            if (event.seq < from || event.seq > cursor) continue;
            if (!matches(event)) continue;
            rows.push(viewOf(event));
          }
          collected.unshift(...rows);
          remaining -= (cursor - from + 1);
          if (from <= 1) break;
          cursor = from - 1;
        }
      }
      const tail = collected.slice(-limit);
      return {
        executorSessionId,
        asOfSeq: asOfSeq ?? tail.at(-1)?.seq ?? 0,
        firstSeq: tail[0]?.seq ?? 0,
        lastSeq: tail.at(-1)?.seq ?? 0,
        events: tail,
      };
    },

    async submit(_executorSessionId, call): Promise<BridgeResult> {
      return options.bridge.submit(call);
    },

    async *journal(executorSessionId, fromSeq = 1) {
      if (!Number.isSafeInteger(fromSeq) || fromSeq < 0) throw new ExecutorApiError('bad-from-seq', String(fromSeq));
      const record = await options.sessions.get(executorSessionId);
      if (record === undefined) throw new ExecutorApiError('not-found', executorSessionId);
      const replay = await replayOf(record);
      const tail = await pageOf(record, replay.lastSeq);
      let cursor = tail.events.at(-1)?.seq ?? 0;
      const view = windowViewOf(record, replay, tail);
      yield {
        type: 'opened',
        cursor,
        entries: tail.events.map(activityOf),
        hasMore: tail.hasMore,
        projections: projectionsOf(view),
        chatBaseline: chatBaselineOf(baselineStateOf(replay.state), replay.lastSeq),
      };
      if (options.live !== true) return;
      const pollMs = options.pollMs ?? DEFAULT_POLL_MS;
      for (;;) {
        await sleep(pollMs);
        let next: SessionReplay;
        try {
          next = await replayOf(record);
        } catch {
          continue;
        }
        for (const event of next.events) {
          if (event.seq <= cursor) continue;
          cursor = event.seq;
          yield { type: 'entry', entry: activityOf(event) };
        }
      }
    },

    async *eventStream(executorSessionId, fromSeq = 1) {
      if (!Number.isSafeInteger(fromSeq) || fromSeq < 0) {
        throw new ExecutorApiError('bad-from-seq', String(fromSeq));
      }
      const record = await options.sessions.get(executorSessionId);
      if (record === undefined) throw new ExecutorApiError('not-found', executorSessionId);
      let replay = await replayOf(record);
      let page = await pageOf(record, replay.lastSeq);
      let view = windowViewOf(record, replay, page);
      /*
       * 动作目录是视图的一部分，却不来自日志：会话恢复（attach）完成后 order.place
       * 才出现。只按 lastSeq 推进的话，这一变化要等到下一拍事件才推给页面 —— 用户
       * 在此期间看到的是「这个执行器还没有开放下单」。所以单独盯一份轻量签名。
       * 必须在首帧之前取：首帧与订阅建立之间的变化不能被吞掉。
       */
      let actionsSignature = actionsSignatureOf(options.bridge);
      yield { seq: replay.lastSeq, type: 'view/replace', view };
      if (options.live !== true) return;
      const pollMs = options.pollMs ?? DEFAULT_POLL_MS;
      for (;;) {
        await sleep(pollMs);
        let next: SessionReplay;
        try {
          next = await replayOf(record);
        } catch {
          continue;
        }
        if (next === replay) {
          const signature = actionsSignatureOf(options.bridge);
          if (signature === actionsSignature) continue;
          actionsSignature = signature;
        } else {
          replay = next;
          page = await pageOf(record, replay.lastSeq);
          actionsSignature = actionsSignatureOf(options.bridge);
        }
        const nextView = windowViewOf(record, replay, page);
        const patch = patchOf(view, nextView);
        view = nextView;
        const keys = Object.keys(patch);
        if (keys.length === 0) continue;
        if (keys.length > 8) {
          yield { seq: replay.lastSeq, type: 'view/replace', view: nextView };
        } else {
          yield { seq: replay.lastSeq, type: 'view/patch', patch };
        }
      }
    },
  };
}
