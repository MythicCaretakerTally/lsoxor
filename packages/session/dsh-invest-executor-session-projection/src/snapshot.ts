/**
 * 日志 → `ExecutorSessionSnapshot` 的冷 fold。
 *
 * 只消费一等事件；`plugin:` 记录与无关组被忽略（历史日志里会有别组事件）。
 * 每一行派生对象都记自己的 `asOfSeq`，跨事件合并一律「后到的事件只覆盖它自己带的字段」，
 * 这样截断到任意前缀重放都得到同一个结果。
 *
 * @module dsh-invest-executor-session-projection/snapshot
 */

import type { ExecutorEvent } from 'dsh-invest-executor-session-format';
import { advanceExecutorSessionState, reduceExecutorSessionState } from 'dsh-invest-executor-session';
import type {
  Attention,
  Approval,
  Book,
  ExecutorSessionSnapshot,
  Fill,
  InjectSource,
  Connectivity,
  Inject,
  InstrumentRef,
  Order,
  Reconcile,
  Subscription,
} from './types.ts';

const ORDER_STATUSES = [
  'intent', 'ack', 'partial', 'filled', 'canceled', 'rejected', 'unknown', 'adopted',
] as const;
const MODES = ['paper', 'live', 'testnet', 'backtest'] as const;
const ORDER_KINDS = ['standard', 'protective', 'liquidation'] as const;
const ORDER_SIDES = ['buy', 'sell'] as const;
const ORDER_TYPES = ['market', 'limit', 'stop-limit', 'stop-market', 'take-profit-limit', 'take-profit-market', 'trailing-stop', 'notional', 'bracket', 'oco', 'oto'] as const;
const ORDER_SOURCES = ['session', 'external', 'reconciled'] as const;
const RECONCILE_DECISIONS = ['adopt', 'ignore', 'halt', 'escalate'] as const;

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
type OrderFields = Omit<Order, 'clientOrderId' | 'status' | 'asOfSeq'>;
type FillFields = Omit<Fill, 'fillId' | 'orderId' | 'qty' | 'price' | 'source' | 'asOfSeq'>;
type ReconcileFields = Omit<Reconcile, 'driftId' | 'status' | 'decision' | 'policyId' | 'asOfSeq'>;

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function number(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function count(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T | undefined {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : undefined;
}

function counts(value: unknown): readonly number[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const values: number[] = [];
  for (const entry of value) {
    const parsed = count(entry);
    if (parsed === undefined) return undefined;
    values.push(parsed);
  }
  return values;
}

/** 事件里的结构化身份；不是对象或缺 ticker 就当没带（旧展示串不解析）。 */
function instrumentOf(value: unknown): InstrumentRef | undefined {
  const row = record(value);
  const ticker = row === undefined ? undefined : text(row['ticker']);
  if (row === undefined || ticker === undefined) return undefined;
  const venue = text(row['venue']) ?? '';
  const market = text(row['market']);
  return { venue, ticker, ...(market === undefined ? {} : { market }) };
}

function orderFields(data: Record<string, unknown>): Mutable<OrderFields> {
  const patch: Mutable<OrderFields> = {};
  const executorId = text(data['executorId']);
  if (executorId !== undefined) patch.executorId = executorId;
  const accountId = text(data['accountId']);
  if (accountId !== undefined) patch.accountId = accountId;
  const orderId = text(data['orderId']);
  if (orderId !== undefined) patch.orderId = orderId;
  const venueOrderId = text(data['venueOrderId']);
  if (venueOrderId !== undefined) patch.venueOrderId = venueOrderId;
  const instrument = instrumentOf(data['instrument']);
  if (instrument !== undefined) patch.instrument = instrument;
  const mode = oneOf(data['mode'], MODES);
  if (mode !== undefined) patch.mode = mode;
  const kind = oneOf(data['kind'], ORDER_KINDS);
  if (kind !== undefined) patch.kind = kind;
  const side = oneOf(data['side'], ORDER_SIDES);
  if (side !== undefined) patch.side = side;
  const orderType = oneOf(data['orderType'], ORDER_TYPES);
  if (orderType !== undefined) patch.orderType = orderType;
  const source = oneOf(data['source'], ORDER_SOURCES);
  if (source !== undefined) patch.source = source;
  const qty = number(data['qty']);
  if (qty !== undefined) patch.qty = qty;
  const price = number(data['price']);
  if (price !== undefined) patch.price = price;
  const leverage = number(data['leverage']);
  if (leverage !== undefined) patch.leverage = leverage;
  const filledQty = number(data['filledQty']);
  if (filledQty !== undefined) patch.filledQty = filledQty;
  if (typeof data['reduceOnly'] === 'boolean') patch.reduceOnly = data['reduceOnly'];
  const previousQty = number(data['previousQty']);
  if (previousQty !== undefined) patch.previousQty = previousQty;
  const previousPrice = number(data['previousPrice']);
  if (previousPrice !== undefined) patch.previousPrice = previousPrice;
  return patch;
}

function fillFields(data: Record<string, unknown>): Mutable<FillFields> {
  const patch: Mutable<FillFields> = {};
  const notional = number(data['notional']);
  if (notional !== undefined && notional > 0) patch.notional = notional;
  const fee = number(data['fee']);
  if (fee !== undefined) patch.fee = fee;
  const executorId = text(data['executorId']);
  if (executorId !== undefined) patch.executorId = executorId;
  const accountId = text(data['accountId']);
  if (accountId !== undefined) patch.accountId = accountId;
  const mode = oneOf(data['mode'], MODES);
  if (mode !== undefined) patch.mode = mode;
  // 执行器写在成交上的身份：组合视图要按标的归集，靠订单反查会漏掉没有订单行的成交。
  const instrument = instrumentOf(data['instrument']);
  if (instrument !== undefined) patch.instrument = instrument;
  const clientOrderId = text(data['clientOrderId']);
  if (clientOrderId !== undefined) patch.clientOrderId = clientOrderId;
  const side = oneOf(data['side'], ORDER_SIDES);
  if (side !== undefined) patch.side = side;
  return patch;
}

function reconcileFields(data: Record<string, unknown>): Mutable<ReconcileFields> {
  const patch: Mutable<ReconcileFields> = {};
  const executorId = text(data['executorId']);
  if (executorId !== undefined) patch.executorId = executorId;
  const accountId = text(data['accountId']);
  if (accountId !== undefined) patch.accountId = accountId;
  const driftClass = text(data['class']);
  if (driftClass !== undefined) patch.class = driftClass;
  const field = text(data['field']);
  if (field !== undefined) patch.field = field;
  if (data['local'] !== undefined) patch.local = data['local'];
  if (data['venue'] !== undefined) patch.venue = data['venue'];
  const instrument = instrumentOf(data['instrument']);
  if (instrument !== undefined) patch.instrument = instrument;
  const severity = text(data['severity']);
  if (severity !== undefined) patch.severity = severity;
  return patch;
}

function injectSource(value: unknown): InjectSource | undefined {
  const data = record(value);
  if (data === undefined) return undefined;
  const kind = text(data['kind']);
  const key = text(data['key']);
  if (kind === undefined || key === undefined) return undefined;
  const at = count(data['at']);
  return { kind, key, ...(at === undefined ? {} : { at }) };
}

/** 投影的可选输入。 */
export interface ProjectExecutorSessionOptions {
  /**
   * header 的出生名单（`header.agents`）。
   *
   * header 是事件之外的唯一事实来源，投影拿不到它；不给就只能从 link 事件折。
   * 给的时候按 spec §10.2 的语义：**出生名单算作已连接**，之后由
   * `link/agent-opened|closed` 覆盖（closed 会把它删掉）。
   */
  readonly agents?: readonly string[];
  /** 从检查点恢复的投影；只折它 asOfSeq 之后的事件。 */
  readonly initial?: ExecutorSessionSnapshot;
}

/** 一次有序投影；`state` 由 状态机折叠，非法转换直接抛 `SessionLifecycleError`。 */
export function projectExecutorSession(
  events: readonly ExecutorEvent[],
  options: ProjectExecutorSessionOptions = {},
): ExecutorSessionSnapshot {
  const initial = options.initial;
  const state = initial === undefined
    ? reduceExecutorSessionState(events)
    : advanceExecutorSessionState(initial.state, events);

  let title: string | undefined = initial?.title;
  const agents: string[] = [...new Set(options.agents ?? initial?.agents ?? [])];

  const subscriptions: Subscription[] = initial === undefined ? [] : [...initial.subscriptions];
  const subscriptionByAction = new Map<string, number>();
  for (let index = 0; index < subscriptions.length; index += 1) {
    subscriptionByAction.set(subscriptions[index]!.actionId, index);
  }

  const approvals: Approval[] = initial === undefined ? [] : [...initial.approvals];
  const approvalIndex = new Map<string, number>();
  for (let index = 0; index < approvals.length; index += 1) {
    approvalIndex.set(approvals[index]!.approvalId, index);
  }

  const reconcile: Reconcile[] = initial === undefined ? [] : [...initial.reconcile];
  const reconcileIndex = new Map<string, number>();
  for (let index = 0; index < reconcile.length; index += 1) {
    reconcileIndex.set(reconcile[index]!.driftId, index);
  }

  const orders = new Map<string, Order>(Object.entries(initial?.orders ?? {}));
  const fills = new Map<string, Fill>(Object.entries(initial?.fills ?? {}));
  let book: Book | undefined = initial?.book;
  /** 每个账户各自的最后一帧；`book` 只是其中最后写入的一条，读侧要按账户取。 */
  const books = new Map<string, Book>(Object.entries(initial?.books ?? {}));
  const accountConfigs = new Map<string, import('./types.ts').AccountConfig>(Object.entries(initial?.accountConfigs ?? {}));

  const injects: Inject[] = initial === undefined ? [] : [...initial.injects];
  const injectIndex = new Map<string, number>();
  for (let index = 0; index < injects.length; index += 1) {
    injectIndex.set(injects[index]!.injectionId, index);
  }

  const closeSubscriptions = (
    match: (subscription: Subscription) => boolean,
    at: number,
    seq: number,
  ): void => {
    for (let index = 0; index < subscriptions.length; index += 1) {
      const subscription = subscriptions[index]!;
      if (subscription.status === 'closed' || !match(subscription)) continue;
      subscriptions[index] = { ...subscription, status: 'closed', closedAt: at, asOfSeq: seq };
    }
  };

  /**
   * subscribe 的失败结果要整行撤回：pending 行没有 `subscriptionId`，留着就永远等不到
   * accepted。已 open 的行不动 —— 那是订阅成功之后的生命周期。
   */
  const dropPending = (actionId: string): void => {
    const index = subscriptionByAction.get(actionId);
    if (index === undefined) return;
    if (subscriptions[index]!.status !== 'pending') return;
    subscriptions.splice(index, 1);
    subscriptionByAction.delete(actionId);
    // splice 之后后面的行整体前移，actionId → 行号 的表必须重建。
    for (let position = 0; position < subscriptions.length; position += 1) {
      subscriptionByAction.set(subscriptions[position]!.actionId, position);
    }
  };

  for (const event of events) {
    const data = record(event.data);

    if (event.type === 'title/title') {
      const value = data === undefined ? undefined : text(data['title']);
      if (value !== undefined) title = value;
      continue;
    }

    if (event.type === 'link/agent-opened' || event.type === 'link/agent-closed') {
      const agentSessionId = data === undefined ? undefined : text(data['agentSessionId']);
      if (agentSessionId === undefined) continue;
      const index = agents.indexOf(agentSessionId);
      if (event.type === 'link/agent-opened') {
        if (index < 0) agents.push(agentSessionId);
      } else {
        if (index >= 0) agents.splice(index, 1);
        closeSubscriptions((subscription) => subscription.agentSessionId === agentSessionId, event.at, event.seq);
      }
      continue;
    }

    if (event.type === 'session/stopped' || event.type === 'session/failed') {
      closeSubscriptions(() => true, event.at, event.seq);
      continue;
    }

    if (event.type === 'action/call' || event.type === 'action/result' || event.type === 'action/rejected') {
      if (data === undefined) continue;
      const actionId = text(data['actionId']);
      if (actionId === undefined) continue;
      if (event.type === 'action/rejected') {
        dropPending(actionId);
        continue;
      }
      if (event.type === 'action/call') {
        const name = text(data['name']);
        const agentSessionId = text(data['agentSessionId']);
        const args = record(data['args']);
        if (name === 'subscribe') {
          const kind = args === undefined ? undefined : text(args['kind']);
          const key = args === undefined ? undefined : args['key'];
          if (
            agentSessionId !== undefined
            && kind !== undefined
            && key !== undefined
            && !subscriptionByAction.has(actionId)
          ) {
            subscriptionByAction.set(actionId, subscriptions.length);
            subscriptions.push({
              actionId,
              agentSessionId,
              kind,
              key,
              status: 'pending',
              requestedAt: event.at,
              asOfSeq: event.seq,
            });
          }
          continue;
        }
        if (name === 'unsubscribe') {
          const subscriptionId = args === undefined ? undefined : text(args['subscriptionId']);
          if (subscriptionId === undefined) continue;
          closeSubscriptions(
            (subscription) => subscription.subscriptionId === subscriptionId,
            event.at,
            event.seq,
          );
          continue;
        }
        continue;
      }
      const status = data['status'];
      if (status === 'rejected' || status === 'unknown') {
        dropPending(actionId);
        continue;
      }
      if (status !== 'accepted') continue;
      const index = subscriptionByAction.get(actionId);
      const result = record(data['data']);
      const subscriptionId = result === undefined ? undefined : text(result['subscriptionId']);
      if (index === undefined || subscriptionId === undefined) continue;
      const subscription = subscriptions[index]!;
      if (subscription.status !== 'pending') continue;
      subscriptions[index] = {
        ...subscription,
        subscriptionId,
        status: 'open',
        openedAt: event.at,
        asOfSeq: event.seq,
      };
      continue;
    }

    if (event.type === 'approval/request') {
      if (data === undefined) continue;
      const approvalId = text(data['approvalId']);
      const actionId = text(data['actionId']);
      const policyId = text(data['policyId']);
      const dueAt = number(data['dueAt']);
      if (approvalId === undefined || actionId === undefined || policyId === undefined || dueAt === undefined) continue;
      const approval: Approval = {
        approvalId,
        actionId,
        policyId,
        dueAt,
        status: 'pending',
        requestedAt: event.at,
        asOfSeq: event.seq,
      };
      const index = approvalIndex.get(approvalId);
      if (index === undefined) {
        approvalIndex.set(approvalId, approvals.length);
        approvals.push(approval);
      } else {
        approvals[index] = approval;
      }
      continue;
    }

    if (event.type === 'approval/decided' || event.type === 'approval/withdrawn') {
      if (data === undefined) continue;
      const approvalId = text(data['approvalId']);
      const index = approvalId === undefined ? undefined : approvalIndex.get(approvalId);
      if (index === undefined) continue;
      const approval = approvals[index]!;
      const by = text(data['by']);
      const reason = text(data['reason']);
      const policyVersion = count(data['policyVersion']);
      const outcome = oneOf(data['outcome'], ['approved', 'rejected'] as const);
      const status = event.type === 'approval/withdrawn'
        ? 'withdrawn'
        : outcome ?? 'rejected';
      approvals[index] = {
        ...approval,
        status,
        ...(outcome === undefined ? {} : { outcome }),
        ...(by === undefined ? {} : { by }),
        ...(reason === undefined ? {} : { reason }),
        ...(policyVersion === undefined ? {} : { policyVersion }),
        closedAt: event.at,
        asOfSeq: event.seq,
      };
      continue;
    }

    if (event.type === 'reconcile/drift') {
      if (data === undefined) continue;
      const driftId = text(data['driftId']);
      const decision = oneOf(data['decision'], RECONCILE_DECISIONS);
      const policyId = text(data['policyId']);
      if (driftId === undefined || decision === undefined || policyId === undefined) continue;
      const drift: Reconcile = {
        driftId,
        status: 'drift',
        decision,
        policyId,
        ...reconcileFields(data),
        at: event.at,
        asOfSeq: event.seq,
      };
      const index = reconcileIndex.get(driftId);
      if (index === undefined) {
        reconcileIndex.set(driftId, reconcile.length);
        reconcile.push(drift);
      } else {
        reconcile[index] = drift;
      }
      continue;
    }

    if (event.type === 'reconcile/resolved') {
      if (data === undefined) continue;
      const driftId = text(data['driftId']);
      const index = driftId === undefined ? undefined : reconcileIndex.get(driftId);
      if (index === undefined) continue;
      const drift = reconcile[index]!;
      const decision = oneOf(data['decision'], RECONCILE_DECISIONS) ?? drift.decision;
      const policyId = text(data['policyId']) ?? drift.policyId;
      const resolvedBy = text(data['by']);
      const resultingSeqs = counts(data['resultingSeqs']);
      const outstanding = typeof data['outstanding'] === 'boolean' ? data['outstanding'] : undefined;
      reconcile[index] = {
        ...drift,
        status: 'resolved',
        decision,
        policyId,
        ...(resolvedBy === undefined ? {} : { resolvedBy }),
        ...(resultingSeqs === undefined ? {} : { resultingSeqs }),
        ...(outstanding === undefined ? {} : { outstanding }),
        asOfSeq: event.seq,
      };
      continue;
    }

    if (event.type.startsWith('order/')) {
      if (data === undefined) continue;
      const clientOrderId = text(data['clientOrderId']);
      const status = oneOf(data['status'], ORDER_STATUSES);
      if (clientOrderId === undefined || status === undefined) continue;
      const previous = orders.get(clientOrderId);
      // unknown 是「等后续事实来收口」的锁定态；里只有 adopted 能把它关掉。
      if (previous?.status === 'unknown' && event.type !== 'order/adopted') continue;
      orders.set(clientOrderId, {
        ...previous,
        ...orderFields(data),
        clientOrderId,
        status,
        asOfSeq: event.seq,
      });
      continue;
    }

    if (event.type === 'fill/fill') {
      if (data === undefined) continue;
      const fillId = text(data['fillId']);
      const orderId = text(data['orderId']);
      const qty = number(data['qty']);
      const price = number(data['price']);
      const source = oneOf(data['source'], ORDER_SOURCES);
      if (fillId === undefined || orderId === undefined || qty === undefined || price === undefined || source === undefined) continue;
      fills.set(fillId, {
        fillId,
        orderId,
        qty,
        price,
        source,
        ...fillFields(data),
        asOfSeq: event.seq,
      });
      continue;
    }

    if (event.type === 'book/snapshot') {
      if (data === undefined) continue;
      const executorId = text(data['executorId']);
      const accountId = text(data['accountId']);
      const at = number(data['at']);
      if (executorId === undefined || accountId === undefined || data['source'] !== 'venue') continue;
      book = {
        executorId,
        accountId,
        source: 'venue',
        ...(data['positions'] === undefined ? {} : { positions: data['positions'] }),
        ...(data['balances'] === undefined ? {} : { balances: data['balances'] }),
        ...(at === undefined ? {} : { at }),
        asOfSeq: event.seq,
      };
      books.set(accountId, book);
      continue;
    }

    if (event.type === 'account/config') {
      if (data === undefined) continue;
      const accountId = text(data['accountId']);
      if (accountId === undefined) continue;
      const marginMode = oneOf(data['marginMode'], ['cross', 'isolated'] as const);
      const positionMode = oneOf(data['positionMode'], ['one-way', 'hedge'] as const);
      const previous = accountConfigs.get(accountId);
      accountConfigs.set(accountId, {
        ...previous,
        ...(marginMode === undefined ? {} : { marginMode }),
        ...(positionMode === undefined ? {} : { positionMode }),
        asOfSeq: event.seq,
      });
      continue;
    }

    if (event.type === 'inject/prepared') {
      if (data === undefined) continue;
      const injectionId = text(data['injectionId']);
      const subscriptionId = text(data['subscriptionId']);
      const agentSessionId = text(data['agentSessionId']);
      const messageId = text(data['messageId']);
      const digest = text(data['digest']);
      const body = text(data['text']);
      const source = injectSource(data['source']);
      if (
        injectionId === undefined
        || subscriptionId === undefined
        || agentSessionId === undefined
        || messageId === undefined
        || digest === undefined
        || body === undefined
        || source === undefined
      ) continue;
      const inject: Inject = {
        injectionId,
        subscriptionId,
        agentSessionId,
        source,
        messageId,
        digest,
        text: body,
        status: 'prepared',
        preparedAt: event.at,
        asOfSeq: event.seq,
      };
      const index = injectIndex.get(injectionId);
      if (index === undefined) {
        injectIndex.set(injectionId, injects.length);
        injects.push(inject);
      } else {
        injects[index] = inject;
      }
      continue;
    }

    if (
      event.type === 'inject/sent'
      || event.type === 'inject/delivered'
      || event.type === 'inject/failed'
    ) {
      if (data === undefined) continue;
      const injectionId = text(data['injectionId']);
      const index = injectionId === undefined ? undefined : injectIndex.get(injectionId);
      if (index === undefined) continue;
      const inject = injects[index]!;
      const agentSeq = count(data['agentSeq']);
      const reason = text(data['reason']);
      const status = event.type === 'inject/sent'
        ? 'sent'
        : event.type === 'inject/delivered'
          ? 'delivered'
          : 'failed';
      injects[index] = {
        ...inject,
        status,
        ...(agentSeq === undefined ? {} : { agentSeq }),
        ...(reason === undefined ? {} : { reason }),
        asOfSeq: event.seq,
      };
      continue;
    }
  }

  const attention: Attention[] = [];
  for (const approval of approvals) {
    if (approval.status !== 'pending') continue;
    attention.push({ kind: 'approval', id: approval.approvalId, since: approval.requestedAt, actionId: approval.actionId });
  }
  for (const drift of reconcile) {
    if (drift.status !== 'drift' && drift.outstanding !== true) continue;
    attention.push({ kind: 'drift', id: drift.driftId, since: drift.at ?? 0 });
  }
  for (const inject of injects) {
    if (inject.status !== 'failed') continue;
    attention.push({ kind: 'inject', id: inject.injectionId, since: inject.preparedAt });
  }
  attention.sort((left, right) => left.since - right.since || left.id.localeCompare(right.id));
  const connectivity = connectivityOf(events, initial?.connectivity);

  return {
    asOfSeq: events.at(-1)?.seq ?? initial?.asOfSeq ?? 0,
    state,
    ...(title === undefined ? {} : { title }),
    agents,
    subscriptions,
    approvals,
    reconcile,
    // Object.fromEntries 用 CreateDataProperty，`__proto__` 这样的 id 只会成为普通自有键。
    orders: Object.fromEntries(orders),
    fills: Object.fromEntries(fills),
    ...(book === undefined ? {} : { book }),
    ...(books.size === 0 ? {} : { books: Object.fromEntries(books) }),
    ...(accountConfigs.size === 0 ? {} : { accountConfigs: Object.fromEntries(accountConfigs) }),
    injects,
    attention,
    connectivity,
  };
}

/** scheduler / venue / watch 的最后一句话；没有事实就是 unknown。 */
function connectivityOf(
  events: readonly ExecutorEvent[],
  base: Connectivity = { scheduler: 'unknown', venue: 'unknown', watch: 'unknown' },
): Connectivity {
  let scheduler: Connectivity['scheduler'] = base.scheduler;
  let venue: Connectivity['venue'] = base.venue;
  let watch: Connectivity['watch'] = base.watch;
  for (const event of events) {
    if (event.type === 'scheduler/armed') scheduler = 'running';
    else if (event.type === 'scheduler/stopped') scheduler = 'stopped';
    else if (event.type === 'venue/result') venue = 'ok';
    else if (event.type === 'venue/error') venue = 'error';
    else if (event.type === 'market/watch-opened') watch = 'open';
    else if (event.type === 'market/watch-closed') watch = 'closed';
  }
  return Object.freeze({ scheduler, venue, watch });
}
