// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 执行会话的下单前风控：读 header 里冻结的 `policies.risk`，按**净持仓**判一笔 order.place。
 *
 * gate 面不带会话维度，只有 item.target；所以这里按 target 反查会话，再用该会话
 * header 的 limits 与它自己的日志折叠出仓位/日计数。审批仍然只是「ask」，收口由 loop 的
 * approval gate 做 —— 本模块不写任何 approval 事件。
 *
 * @module dsh-invest/host/trading/executor-session-risk
 */

import type {
  ActionTarget, ComposedAccount,
  ExecutorEvent,
  ExecutorSessionHeader,
} from 'dsh-invest-executor-session-format';
import type { InboxItem } from 'dsh-invest-executor';
import type { RiskGate } from 'dsh-invest-executor-loop';
import { checkRiskLimits, type RiskInput } from './risk.ts';
import { orderInstrumentRefOf } from './executor-adapter.ts';
import { normalizeRiskLimits } from '../../shared/trading/schema.ts';
import type { OrderIntent, RiskLimits, OrderInstrumentRef } from '../../shared/trading/types.ts';

const DAY_MS = 86_400_000;
const APPROVAL_TIMEOUT_MS = 120_000;

/** 一条会话的日志折叠结果；只保留判风控要用的那部分。 */
interface SessionBook {
  readonly positions: Map<string, { qty: number; cost: number; instrument: import('../../shared/trading/types.ts').OrderInstrumentRef }>;
  realized: number;
  filledNotional: number;
  acceptedOrders: number;
  pnl: number;
  killSwitch: boolean;
  /** 每个结构化标的最后一条成交价；市价单缺 referencePrice 时只用于名义判定。 */
  lastPrice: Map<string, number>;
}

interface Pricing {
  readonly market?: string;
  amount?(instrument: OrderInstrumentRef, side: 'buy' | 'sell', qty: number, price: number): number | Promise<number>;
}

export interface ExecutorRiskGateOptions {
  readonly pricingOf?: (account: ComposedAccount) => Promise<Pricing>;
  readonly sessionOfTarget: (target: ActionTarget) => string | undefined;
  readonly headerOf: (executorSessionId: string) => ExecutorSessionHeader | undefined;
  readonly eventsOf: (executorSessionId: string) => Promise<readonly ExecutorEvent[]>;
  readonly now?: () => number;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/**
 * 正数参数。票据把 qty/price 作为字符串发出来，agent 发数字；风控和后端适配器
 * （`executor-adapter.ts` 的同名函数）必须是同一套收窄，否则同一个订单在人点与
 * agent 两条路上会得到不同结论。
 */
function positive(value: unknown): number | undefined {
  if (typeof value === 'string' && !/^\d+(\.\d+)?$/.test(value)) return undefined;
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function dayOf(at: number): number {
  return Math.floor(at / DAY_MS);
}

function instrumentKey(instrument: import('../../shared/trading/types.ts').OrderInstrumentRef): string {
  return `${instrument.venue}\u0000${instrument.market ?? ''}\u0000${instrument.ticker}`;
}

function lastPriceOf(book: SessionBook, instrument: import('../../shared/trading/types.ts').OrderInstrumentRef): number | undefined {
  const exact = book.lastPrice.get(instrumentKey(instrument));
  if (exact !== undefined) return exact;
  /* 同一标的的市场段可能一边缺省（票据只给 ticker）：按 venue + ticker 兜一次，仍不拆字符串。 */
  for (const [key, price] of book.lastPrice) {
    const [venue, , ticker] = key.split('\u0000');
    if (venue === instrument.venue && ticker === instrument.ticker) return price;
  }
  return undefined;
}

function applyFill(book: SessionBook, instrument: import('../../shared/trading/types.ts').OrderInstrumentRef, side: string, qty: number, price: number): void {
  const key = instrumentKey(instrument);
  book.lastPrice.set(key, price);
  const entry = book.positions.get(key) ?? { qty: 0, cost: 0, instrument };
  let remaining = qty;
  const sign = side === 'buy' ? 1 : -1;
  if (entry.qty !== 0 && Math.sign(entry.qty) !== sign) {
    const held = Math.abs(entry.qty);
    const closed = Math.min(held, remaining);
    const average = entry.cost / entry.qty;
    const realized = (price - average) * closed * Math.sign(entry.qty);
    book.realized += realized;
    book.pnl += realized;
    entry.qty -= closed * Math.sign(entry.qty);
    entry.cost -= average * closed * Math.sign(entry.qty);
    remaining -= closed;
  }
  if (remaining > 0) {
    entry.qty += sign * remaining;
    entry.cost += sign * remaining * price;
  }
  book.positions.set(key, entry);
}

type Row = Record<string, unknown>;

async function amountOf(pricing: Pricing, instrument: OrderInstrumentRef, side: 'buy' | 'sell', qty: number, price: number) {
  if (pricing.market && instrument.market && pricing.market !== instrument.market) throw new Error('market-mismatch');
  if (!pricing.amount && (pricing.market ?? instrument.market)?.startsWith('inverse-')) throw new Error('missing-face-value');
  const value = pricing.amount ? await pricing.amount(instrument, side, qty, price) : qty * price;
  if (!Number.isFinite(value) || value <= 0) throw new Error('invalid-notional');
  return Number(value.toPrecision(15));
}

/** 按成交去重。只有没有逐笔事实的旧订单才使用累计回报，不能把成交和终态再相加。 */
async function foldBook(events: readonly ExecutorEvent[], at: number, account: ComposedAccount, pricing: Pricing) {
  const book: SessionBook = {
    positions: new Map(), realized: 0, filledNotional: 0, acceptedOrders: 0, pnl: 0, killSwitch: false, lastPrice: new Map(),
  };
  const today = dayOf(at);
  const orders = new Map<string, Row>();
  const seen = new Set<string>();
  const totals = new Map<string, number>();
  const counted = new Set<string>();
  const fills: { data: Row; time: number; id: string }[] = [];
  for (const event of events) {
    const data = record(event.data);
    if (!data) continue;
    if (event.type === 'risk/kill-switch') book.killSwitch = data['latched'] === true;
    if (data['accountId'] !== account.accountId || data['executorId'] !== account.executorId) continue;
    const id = String(data['clientOrderId'] ?? data['orderId'] ?? '');
    if (event.type.startsWith('order/') && id) {
      const status = event.type.slice(6);
      orders.set(id, { ...orders.get(id), ...data, status, at: event.at });
      if (dayOf(event.at) === today && (status === 'ack' || status === 'filled' || status === 'partial')) counted.add(id);
    }
    if (event.type !== 'fill/fill') continue;
    const fillId = String(data['fillId'] ?? event.seq);
    if (seen.has(fillId)) continue;
    seen.add(fillId);
    totals.set(id, (totals.get(id) ?? 0) + (positive(data['qty']) ?? 0));
    fills.push({ data, time: event.at, id });
  }
  for (const [id, order] of orders) {
    const cumulative = positive(order['filledQty']) ?? (order['status'] === 'filled' ? positive(order['qty']) : undefined);
    if (!cumulative) continue;
    const missing = cumulative - (totals.get(id) ?? 0);
    if (missing > 1e-12) {
      if (account.mode !== 'paper') throw new Error('missing-execution-price');
      fills.push({ data: { ...order, qty: missing }, time: Number(order['at']), id });
    }
  }
  for (const { data, time, id } of fills) {
    const order = orders.get(id);
    const instrument = orderInstrumentRefOf(data['instrument'] ?? order?.['instrument'], pricing.market);
    const side = data['side'] ?? order?.['side'];
    const qty = positive(data['qty']);
    const price = positive(data['price']);
    if (!instrument || !qty || !price || (side !== 'buy' && side !== 'sell')) throw new Error('invalid-fill');
    applyFill(book, instrument, side, qty, price);
    if (dayOf(time) === today) book.filledNotional += await amountOf(pricing, instrument, side, qty, price);
  }
  book.acceptedOrders = counted.size;
  return { book, orders, totals };
}

function limitsOf(header: ExecutorSessionHeader | undefined): { limits: RiskLimits; mode: string } | undefined {
  const value = record(header?.policies['risk']?.value);
  if (value === undefined) return undefined;
  const rawLimits = record(value['limits']);
  const limits = normalizeRiskLimits(rawLimits);
  /*
   * 旧的字符串白名单会被规整掉。少一项就等于放宽限制，所以这里按「策略缺失」
   * 处理（gate 会 deny），不带着空表把会话当成不限制标的。
   */
  const rawAllowlist = rawLimits?.['symbolAllowlist'];
  if (rawAllowlist !== undefined && (!Array.isArray(rawAllowlist) || rawAllowlist.length !== limits.symbolAllowlist.length)) {
    return undefined;
  }
  return {
    limits,
    mode: typeof value['mode'] === 'string' ? value['mode'] : 'human-approval',
  };
}

function intentOf(
  args: Record<string, unknown>,
  item: Pick<InboxItem, 'actionId' | 'rationale'>,
  executorSessionId: string,
  accountId: string,
  lastPriceOf: (instrument: import('../../shared/trading/types.ts').OrderInstrumentRef) => number | undefined,
): OrderIntent | undefined {
  const instrument = orderInstrumentRefOf(args['instrument']);
  const side = args['side'] === 'buy' ? 'buy' as const : args['side'] === 'sell' ? 'sell' as const : undefined;
  const entry = args['type'];
  const group = entry === 'bracket' || entry === 'oco' || entry === 'oto';
  const price = positive(args['price']);
  const limit = entry === 'limit' || entry === 'stop-limit' || entry === 'take-profit-limit' || (group && price !== undefined);
  if (!limit && !group && entry !== 'market' && entry !== 'notional' && entry !== 'stop-market'
    && entry !== 'take-profit-market' && entry !== 'trailing-stop') return undefined;
  if (!instrument || !side) return undefined;
  const referencePrice = positive(args['referencePrice']);
  const notional = positive(args['notional']);
  if (args['notional'] !== undefined && (!notional || args['qty'] !== undefined)) return undefined;
  if (entry === 'notional' && !notional) return undefined;
  const estimate = limit ? price : referencePrice ?? price;
  const qty = notional && estimate ? notional / estimate : positive(args['qty']);
  if (!qty || !Number.isFinite(qty)) return undefined;
  const leverage = positive(args['leverage']);
  const base = {
    clientOrderId: typeof args['clientOrderId'] === 'string' ? args['clientOrderId'] : `${executorSessionId}-${item.actionId}`,
    executorSessionId,
    accountId,
    instrument,
    side,
    qty,
    ...(notional === undefined ? {} : { notional }),
    basis: typeof args['basis'] === 'string' ? args['basis'] : (item.rationale ?? ''),
    ...(args['reduceOnly'] === true ? { reduceOnly: true as const } : {}),
    ...(leverage === undefined ? {} : { leverage }),
  };
  if (limit) {
    return price === undefined ? undefined : { ...base, type: 'limit', limitPrice: price };
  }
  /*
   * 市价单没有价格输入；票据通常带 referencePrice。关闭仓位这类入口可能只带
   * qty/side，用同一标的的最后成交价作名义参考（成交价仍由执行器决定）。
   */
  const reference = referencePrice ?? price ?? lastPriceOf(instrument);
  return reference === undefined ? undefined : { ...base, type: 'market', referencePrice: reference };
}

/**
 * 造一个执行会话的 pretrade 风控门。
 * @param options - 会话反查、header、日志与时钟。
 * @returns RiskGate：allow / deny{reason} / ask{request}。
 */
export function createExecutorRiskGate(options: ExecutorRiskGateOptions): RiskGate {
  const now = options.now ?? Date.now;
  return async (item) => {
    /*
     * 账户级设置也跟随会话的风控规则：full-access 直接过，human-approval 仍然 ask。
     * 票据里不允许再另写一套「账户设置永远免审」的旁路。
     */
    if (item.name === 'account.setMarginMode' || item.name === 'account.setPositionMode') {
      const executorSessionId = options.sessionOfTarget(item.target);
      if (executorSessionId === undefined) return { verdict: 'deny', reason: 'session-unresolved' };
      const policy = limitsOf(options.headerOf(executorSessionId));
      if (policy === undefined) return { verdict: 'deny', reason: 'risk-policy-missing' };
      if (policy.mode !== 'human-approval') return { verdict: 'allow' };
      return {
        verdict: 'ask',
        request: {
          policy: 'human',
          deadline: (options.now ?? Date.now)() + APPROVAL_TIMEOUT_MS,
          summary: '账户设置前需要人工确认',
        },
      };
    }
    const modifying = item.name === 'order.modify';
    if (!modifying && item.name !== 'order.place') return { verdict: 'allow' };
    const executorSessionId = options.sessionOfTarget(item.target);
    if (executorSessionId === undefined) return { verdict: 'deny', reason: 'session-unresolved' };
    const args = record(item.args);
    if (args === undefined) return { verdict: 'deny', reason: 'bad-args' };
    // 预演不产生订单：闸门放行，限额判定由调用方按 snapshot 的 policy 自查。
    if (!modifying && args['dryRun'] === true) return { verdict: 'allow' };
    const header = options.headerOf(executorSessionId);
    const policy = limitsOf(header);
    if (policy === undefined) return { verdict: 'deny', reason: 'risk-policy-missing' };
    const target = item.target;
    if (target.kind !== 'executor') return { verdict: 'deny', reason: 'unsupported-target' };
    const account = header?.accounts.find((a) => a.accountId === target.accountId && a.executorId === target.executorId);
    if (!account) return { verdict: 'deny', reason: 'account-mismatch' };
    const { accountId } = account;
    const at = now();
    try {
      const pricing = await options.pricingOf?.(account) ?? {};
      const { book, orders, totals } = await foldBook(await options.eventsOf(executorSessionId), at, account, pricing);
      if (book.killSwitch) return { verdict: 'deny', reason: 'kill-switch: latched' };
      const changeId = modifying ? args['clientOrderId'] : undefined;
      let request = args;
      let found = false;
      let openNotional = 0;
      for (const [id, order] of orders) {
        if (!modifying && id === (args['clientOrderId'] ?? executorSessionId + '-' + item.actionId)) {
          return { verdict: 'deny', reason: 'duplicate-order' };
        }
        if (order['status'] === 'unknown' || order['status'] === 'intent') return { verdict: 'deny', reason: 'order-unresolved' };
        if (!['partial', 'ack', 'adopted'].includes(String(order['status']))) continue;
        const filled = Math.max(positive(order['filledQty']) ?? 0, totals.get(id) ?? 0);
        const side = order['side'];
        const instrument = orderInstrumentRefOf(order['instrument'], pricing.market);
        const qty = positive(id === changeId && args['qty'] !== undefined ? args['qty'] : order['qty']);
        const price = positive(id === changeId && args['price'] !== undefined ? args['price'] : order['price']);
        if (!instrument || !qty || !price || (side !== 'buy' && side !== 'sell') || qty <= filled) {
          return { verdict: 'deny', reason: 'open-order-unpriced' };
        }
        if (id === changeId) {
          request = { instrument, side, type: 'limit', price, qty: qty - filled };
          found = true;
        } else {
          openNotional += await amountOf(pricing, instrument, side, qty - filled, price);
        }
      }
      if (modifying && !found) return { verdict: 'deny', reason: 'unknown-order' };
      if (account.mode === 'live' && (request['type'] === 'market' || request['type'] === 'notional')) {
        return { verdict: 'deny', reason: 'market-not-allowed-live' };
      }
      const instrument = orderInstrumentRefOf(request['instrument'], pricing.market);
      const intent = intentOf({ ...request, instrument }, item, executorSessionId, accountId,
        (ref) => lastPriceOf(book, ref));
      if (!intent) return { verdict: 'deny', reason: 'bad-args' };
      const held = book.positions.get(instrumentKey(intent.instrument));
      if (intent.reduceOnly && held && (held.qty * (intent.side === 'buy' ? 1 : -1) >= 0
        || intent.qty > Math.abs(held.qty) || intent.notional !== undefined)) {
        return { verdict: 'deny', reason: 'invalid-reduce-only' };
      }
      const price = intent.type === 'limit' ? intent.limitPrice : intent.referencePrice;
      const amount = intent.notional ?? await amountOf(pricing, intent.instrument, intent.side, intent.qty, price);
      const cash = account.initialCash ?? 0;
      const equity = cash > 0 ? cash + book.realized : undefined;
      const positions = [];
      for (const entry of book.positions.values()) {
        if (!entry.qty) continue;
        const notional = await amountOf(pricing, entry.instrument, entry.qty > 0 ? 'buy' : 'sell',
          Math.abs(entry.qty), Math.abs(entry.cost / entry.qty));
        positions.push({ instrument: entry.instrument, notional });
      }
      const input: RiskInput = {
        at,
        account: { id: accountId, state: 'connected' },
        executorSession: { id: executorSessionId, status: 'running' },
        intent: { ...intent, notional: amount },
        exposure: {
          positions,
          drawdownPct: equity === undefined || equity >= cash ? 0 : ((cash - equity) / cash) * 100,
          consecutiveLosses: 0,
          ...(equity === undefined ? {} : { equity }),
        },
        day: {
          filledNotional: book.filledNotional, openNotional,
          acceptedOrders: book.acceptedOrders,
          pnl: book.pnl,
        },
        market: { sourceState: 'ready', slippageBps: 0 },
        killSwitch: book.killSwitch,
      };
      const verdict = checkRiskLimits(input, policy.limits);
      if (verdict.decision === 'deny') {
        return { verdict: 'deny', reason: `${verdict.code}: ${verdict.detail}` };
      }
      if (policy.mode === 'human-approval') {
        return {
          verdict: 'ask',
          request: { policy: 'human', deadline: at + APPROVAL_TIMEOUT_MS, summary: '下单前需要人工确认' },
        };
      }
      return { verdict: 'allow' };
    } catch {
      return { verdict: 'deny', reason: 'risk-data-unavailable' };
    }
  };
}
