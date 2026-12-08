// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Binance 模拟盘的**订单生命週期**：挂单、条件单、追踪单与下一次撮合的判定。
 *
 * 三个执行器（spot / USDⓈ-M / COIN-M）共享这一层，因为「价格穿过限价、止损触发、
 * 追踪极值回撤」与账户数学无关；账户、保证金与手续费仍在各自的执行器里。
 *
 * 遵守两条与真实交易所一致的规则，避免模拟盘给出不可能的成绩：
 *
 * - **同一根 bar 不重复撮合**：挂单记下最后一次看过的 `barAt`，只有更新的 bar 才
 *   可能成交。否则「下单 → 同一根 bar 反复查询」会变成一台无限成交的机器。
 * - **成交价不优于该 bar 能给的价格**：买方限价 60,000 而 bar 开在 59,000 时按
 *   59,000 成交（价格改善），不是按限价。
 *
 * @module dsh-invest-provider-binance/host/binance-paper-orders
 */

import type {
  OrderIntent,
  OrderFill,
  PaperOrderFlow,
  PaperMarketData,
  PaperMarketRef,
  OrderStatusView,
  OrderType,
  PaperBar,
  RestingOrder,
} from 'dsh-invest';

import { advanceQueue, joinQueue, parseQueue, sweepDepth, type QueuePosition } from 'dsh-invest-executor-paper';
import { paperExecutionError } from './execution-error.ts';
import { upstreamTickerOf } from '../shared/market.ts';

/** 结构化标的身份；核心没有从公开面导出 `OrderInstrumentRef`，借挂单记录取同形。 */
export type PaperInstrumentRef = RestingOrder['instrument'];

/**
 * checkpoint 里的结构化标的身份。
 *
 * 只认 `venue` + `ticker`；缺任一段就是旧记录，返回 undefined 由调用方丢弃。
 * 不读 `instrumentId` —— 身份不能从串反解。
 * @param raw - 任意 JSON 值。
 * @returns 结构化身份；形状不对时 undefined。
 */
export function paperInstrumentRefOf(raw: unknown): PaperInstrumentRef | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const row = raw as Record<string, unknown>;
  const venue = typeof row['venue'] === 'string' && row['venue'] !== '' ? row['venue'] : undefined;
  const ticker = typeof row['ticker'] === 'string' && row['ticker'] !== '' ? row['ticker'] : undefined;
  if (venue === undefined || ticker === undefined) return undefined;
  const market = typeof row['market'] === 'string' && row['market'] !== '' ? row['market'] : undefined;
  return { venue, ticker, ...(market === undefined ? {} : { market }) };
}

type OrderSide = 'buy' | 'sell';
type OrderEntryType = 'limit' | 'market' | 'stop-limit' | 'stop-market' | 'take-profit-limit' | 'take-profit-market' | 'trailing-stop';
type TimeInForce = 'GTC' | 'IOC' | 'FOK';
type StopKind = 'stop' | 'take-profit';
interface TrailingStop {
  readonly percent: number;
  readonly activationPrice?: number;
}

/** 一条挂单/历史单在模拟盘账本里的状态。 */
export interface PaperOrderState {
  readonly clientOrderId: string;
  readonly executorSessionId: string;
  readonly accountId: string;
  /** 结构化身份；成交/挂单记录与 risk 的键都读它。 */
  readonly instrument: PaperInstrumentRef;
  /** 上游连写 symbol；撮合与标记价只用它。 */
  readonly symbol: string;
  readonly side: OrderSide;
  readonly type: OrderType;
  readonly entryType: OrderEntryType;
  readonly qty: number;
  /** 限价单的限价；条件市价单的触发价（展示与占用名义用）。 */
  readonly price: number;
  readonly stopPrice?: number;
  readonly stopKind?: StopKind;
  readonly trailingStop?: TrailingStop;
  readonly timeInForce: TimeInForce;
  readonly postOnly: boolean;
  /** 只减仓；挂单成交时仍按这条判定，而不是按「下单那一刻」的持仓。 */
  readonly reduceOnly: boolean;
  /** 这张单实际用的杠杆（永续）。 */
  readonly leverage?: number;
  readonly createdAt: number;
  status: 'open' | 'filled' | 'canceled' | 'rejected' | 'expired';
  /** 最后一次参与撮合的 bar 时间；同一条 bar 不再成交第二次。 */
  barAt: number;
  /** 条件单实际触发的时间；缺省表示还没触发。 */
  triggeredAt?: number;
  /** 追踪单的激活价已到过。 */
  activated: boolean;
  /** 追踪单的极值价（卖单取最高、买单取最低）。 */
  extreme?: number;
  queue?: QueuePosition;
  filledQty: number;
  filledNotional: number;
  feeNotional: number;
  filledAt?: number;
  /** 成交价；反向合约的 `filledNotional / filledQty` 是 USD/张，不等于价格。 */
  fillPrice?: number;
  venueOrderId?: string;
}

/** 订单账本：`orders` 是还挂着的，`history` 是终态（成交/撤单/拒单）。 */
export interface PaperOrderBook {
  orders: Record<string, PaperOrderState>;
  history: Record<string, PaperOrderState>;
}

/** 一次撮合的结论。 */
export type PaperMatch =
  | { readonly kind: 'fill'; readonly price: number; readonly maker: boolean }
  | { readonly kind: 'rest' }
  | { readonly kind: 'reject'; readonly reason: string };

/** 把 intent 折回人读类型；与核心 `orderEntryTypeOf` 同一口径，但这里不能值导入核心。 */
export function paperEntryTypeOf(intent: OrderIntent): OrderEntryType {
  if (intent.trailingStop !== undefined) return 'trailing-stop';
  const conditional = Number.isFinite(intent.stopPrice) && (intent.stopPrice ?? 0) > 0;
  if (intent.type === 'market') {
    if (!conditional) return 'market';
    return intent.stopKind === 'take-profit' ? 'take-profit-market' : 'stop-market';
  }
  if (!conditional) return 'limit';
  return intent.stopKind === 'take-profit' ? 'take-profit-limit' : 'stop-limit';
}

/** 有没有触发条件（含追踪止损）。 */
export function paperConditional(intent: Pick<OrderIntent, 'stopPrice' | 'trailingStop'>): boolean {
  return (Number.isFinite(intent.stopPrice) && (intent.stopPrice ?? 0) > 0) || intent.trailingStop !== undefined;
}

/** 条件单是不是「触发后转市价」的那一类。 */
function marketLeg(order: PaperOrderState): boolean {
  return order.type === 'market' || order.entryType === 'trailing-stop';
}

/**
 * 从 intent 造一条挂单状态。
 * @param intent - 订单意图。
 * @param input - 已按 instrument 收敛过的数量/价格与当前 bar 时间。
 * @returns 新的订单状态。
 */
export function paperOrderOf(
  intent: OrderIntent,
  input: {
    readonly qty: number;
    /** 限价（限价单）或触发/参考价（条件市价单）。 */
    readonly price: number;
    readonly triggerPrice?: number;
    readonly at: number;
    readonly barAt: number;
    /**
     * 这个执行器交易的市场键。
     *
     * core 的执行器适配层通常已经把 market 填进 intent；直接构造 intent 的调用方
     * （测试、旧会话）可能没填，这里按执行器自己的市场补齐，不能退化成「按 ticker 猜市场」。
     */
    readonly market?: string;
  },
): PaperOrderState {
  const stopPrice = input.triggerPrice;
  const instrument = intent.instrument.market === undefined && input.market !== undefined
    ? { ...intent.instrument, market: input.market }
    : intent.instrument;
  return {
    clientOrderId: intent.clientOrderId,
    executorSessionId: intent.executorSessionId,
    accountId: intent.accountId,
    instrument,
    symbol: upstreamTickerOf(instrument),
    side: intent.side,
    type: intent.type,
    entryType: paperEntryTypeOf(intent),
    qty: input.qty,
    price: input.price,
    ...(stopPrice === undefined ? {} : { stopPrice }),
    ...(intent.stopKind === undefined ? {} : { stopKind: intent.stopKind }),
    ...(intent.trailingStop === undefined ? {} : { trailingStop: intent.trailingStop }),
    timeInForce: intent.timeInForce ?? 'GTC',
    postOnly: intent.postOnly === true,
    reduceOnly: intent.reduceOnly === true,
    ...(intent.leverage === undefined ? {} : { leverage: intent.leverage }),
    createdAt: input.at,
    status: 'open',
    barAt: input.barAt,
    // 没有激活价的追踪单从下单那一刻就开始追踪；有激活价的要等价格先到。
    activated: intent.trailingStop === undefined || intent.trailingStop.activationPrice === undefined,
    filledQty: 0,
    filledNotional: 0,
    feeNotional: 0,
  };
}

/** 挂单状态 → 核心认识的 `RestingOrder`。 */
export function paperRestingOrder(order: PaperOrderState): RestingOrder {
  return {
    resting: true,
    ...(order.fillPrice === undefined ? {} : { filledPrice: order.fillPrice }),
    clientOrderId: order.clientOrderId,
    accountId: order.accountId,
    instrument: order.instrument,
    side: order.side,
    type: order.type,
    entryType: order.entryType,
    qty: order.qty,
    price: order.price,
    ...(order.stopPrice === undefined ? {} : { triggerPrice: order.stopPrice }),
    timeInForce: order.timeInForce,
    ...(order.postOnly ? { postOnly: true } : {}),
    ...(order.trailingStop === undefined ? {} : { trailingStop: order.trailingStop }),
    filledQty: order.filledQty,
    filledNotional: order.filledNotional,
    ...(order.feeNotional > 0 ? { feeNotional: order.feeNotional } : {}),
    createdAt: order.createdAt,
    ...(order.venueOrderId === undefined ? {} : { venueOrderId: order.venueOrderId }),
  };
}

/** 挂单状态 → 核心的 `OrderStatusView`（累计值）。 */
export function paperOrderStatus(order: PaperOrderState): OrderStatusView {
  return {
    ...(order.queue && order.filledQty > 0 ? { incrementalPrice: order.price } : {}),
    status: order.status === 'open' ? (order.filledQty > 0 ? 'partial' : 'open') : order.status,
    filledQty: order.filledQty,
    filledNotional: order.filledNotional,
    ...(order.feeNotional > 0 ? { feeNotional: order.feeNotional } : {}),
    ...(order.venueOrderId === undefined ? {} : { venueOrderId: order.venueOrderId }),
  };
}

/** 挂单在 `openOrders` 里的一行；`id` 与 `clientOrderId` 同时给（恢复与对账各读一个）。 */
export function paperOpenOrderRow(order: PaperOrderState): Record<string, unknown> {
  return {
    id: order.clientOrderId,
    clientOrderId: order.clientOrderId,
    instrument: order.instrument,
    side: order.side,
    type: order.type,
    entryType: order.entryType,
    qty: order.qty,
    origQty: order.qty,
    price: order.price,
    filledQty: order.filledQty,
    executedQty: order.filledQty,
    ...(order.queue ? { queued: true } : {}),
    filledNotional: order.filledNotional,
    feeNotional: order.feeNotional,
    ...(order.stopPrice === undefined ? {} : { triggerPrice: order.stopPrice }),
    timeInForce: order.timeInForce,
    ...(order.postOnly ? { postOnly: true } : {}),
    ...(order.trailingStop === undefined ? {} : { trailingStop: order.trailingStop }),
    createdAt: order.createdAt,
  };
}

/** 极值初始化：追踪单下单时看到的当前价。 */
function seedExtreme(order: PaperOrderState, price: number): void {
  if (!Number.isFinite(price) || price <= 0) return;
  order.extreme = order.side === 'sell'
    ? Math.max(order.extreme ?? price, price)
    : Math.min(order.extreme ?? price, price);
}

/**
 * 追踪止损是否触发。
 *
 * 卖单追最高价回撤、买单追最低价反弹；`immediate` 只看当前收盘（下单那一刻），
 * 之后的 bar 用 high/low 捕捉盘中极值。
 * @returns 触发价；没触发时 undefined。
 */
function trailingTrigger(
  order: PaperOrderState,
  bar: PaperBar,
  immediate: boolean,
): number | undefined {
  const trailing = order.trailingStop;
  if (trailing === undefined) return undefined;
  const high = immediate ? bar.close : bar.high;
  const low = immediate ? bar.close : bar.low;
  const activation = trailing.activationPrice;
  if (!order.activated && activation !== undefined) {
    const reached = order.side === 'sell' ? high >= activation : low <= activation;
    if (!reached) return undefined;
    order.activated = true;
    order.extreme = activation;
  }
  seedExtreme(order, order.side === 'sell' ? high : low);
  const extreme = order.extreme;
  if (extreme === undefined) return undefined;
  const percent = trailing.percent;
  if (!(percent > 0) || percent > 20) return undefined;
  /*
   * 回撤判定用收盘价而不是 bar 的 low/high：同一根 bar 里「先创新高还是先回撤」
   * 无从知道，用盘中极值会让每一根宽幅 bar 都触发，等于给模拟盘开挂。
   */
  if (order.side === 'sell') {
    const stop = extreme * (1 - percent / 100);
    return bar.close <= stop ? stop : undefined;
  }
  const stop = extreme * (1 + percent / 100);
  return bar.close >= stop ? stop : undefined;
}

/** 止损/止盈的触发价；没触发时 undefined。 */
function stopTrigger(order: PaperOrderState, bar: PaperBar, immediate: boolean): number | undefined {
  const trigger = order.stopPrice;
  if (trigger === undefined) return undefined;
  const high = immediate ? bar.close : bar.high;
  const low = immediate ? bar.close : bar.low;
  const takeProfit = order.stopKind === 'take-profit';
  const hit = order.side === 'buy'
    ? (takeProfit ? low <= trigger : high >= trigger)
    : (takeProfit ? high >= trigger : low <= trigger);
  return hit ? trigger : undefined;
}

/** 条件单触发后，市价腿的成交价：止损按不利跳空收敛，止盈按触发价。 */
function triggerMarketPrice(order: PaperOrderState, bar: PaperBar, trigger: number): number {
  if (order.stopKind === 'take-profit' || order.entryType === 'trailing-stop') return trigger;
  // 止损市价：价格跳空穿过触发价时，真实成交只会更差，不会回到触发价。
  return order.side === 'buy' ? Math.max(trigger, bar.close) : Math.min(trigger, bar.close);
}

/**
 * 用一条 bar 推进一张挂单。
 *
 * `immediate` = 下单当刻的判定：市价/可立即成交的限价直接成交，不可成交的限价
 * 转挂单；`immediate` 为 false 时只认**更晚**的 bar。
 * @param order - 挂单状态（追踪极值与 `barAt` 会被就地更新）。
 * @param bar - 用于撮合的 bar。
 * @param immediate - 是否下单当刻。
 * @returns 成交价 / 继续挂 / 拒单理由。
 */
export function matchPaperOrder(order: PaperOrderState, bar: PaperBar, immediate: boolean): PaperMatch {
  if (order.status !== 'open') return { kind: 'rest' };
  if (!Number.isFinite(bar.close) || bar.close <= 0) return { kind: 'rest' };
  if (!immediate && bar.at <= order.barAt) return { kind: 'rest' };
  if (!immediate) order.barAt = bar.at;

  if (paperConditional(order)) {
    if (order.triggeredAt === undefined) {
      const trigger = order.trailingStop !== undefined
        ? trailingTrigger(order, bar, immediate)
        : stopTrigger(order, bar, immediate);
      if (trigger === undefined) return { kind: 'rest' };
      order.triggeredAt = bar.at;
      if (marketLeg(order)) {
        return { kind: 'fill', price: triggerMarketPrice(order, bar, trigger), maker: false };
      }
    } else if (marketLeg(order)) {
      // 条件市价单不会在触发后继续挂着；走到这里说明状态被外部改坏了。
      return { kind: 'reject', reason: 'paper-conditional-not-filled' };
    }
  } else if (order.type === 'market') {
    return { kind: 'fill', price: bar.close, maker: false };
  }

  // 到这里只剩「限价腿」（普通限价或已触发的止损限价/止盈限价）。
  const limit = order.price;
  if (!Number.isFinite(limit) || limit <= 0) return { kind: 'reject', reason: 'paper-limit-price-required' };
  if (immediate) {
    const marketable = order.side === 'buy' ? bar.close <= limit : bar.close >= limit;
    if (!marketable) {
      if (order.postOnly) return { kind: 'rest' };
      if (order.timeInForce === 'IOC') return { kind: 'reject', reason: 'paper-ioc-not-filled' };
      if (order.timeInForce === 'FOK') return { kind: 'reject', reason: 'paper-fok-not-filled' };
      return { kind: 'rest' };
    }
    if (order.postOnly) return { kind: 'reject', reason: 'paper-post-only-would-take' };
    // 可立即成交的限价按对手价成交，不按自己的限价占便宜。
    return { kind: 'fill', price: bar.close, maker: false };
  }

  const crossed = order.side === 'buy' ? bar.low <= limit : bar.high >= limit;
  if (!crossed) return { kind: 'rest' };
  const price = order.side === 'buy' ? Math.min(bar.open, limit) : Math.max(bar.open, limit);
  // 触发发生在同一根 bar 的是被动转主动，算 taker；挂过至少一根 bar 的才享受 maker 费。
  const maker = order.triggeredAt === undefined || order.triggeredAt < bar.at;
  return { kind: 'fill', price, maker };
}

/** 是否还有未成交的挂单。 */
export function paperOrderOpen(order: PaperOrderState): boolean {
  return order.status === 'open';
}

/** 账本里所有还挂着的单。 */
export function paperOpenOrders(book: PaperOrderBook): readonly PaperOrderState[] {
  return Object.values(book.orders).filter(paperOrderOpen);
}

/**
 * 把一条挂单收成终态并搬进 history。
 *
 * 历史只留最近的 200 条：checkpoint 是每次写盘都要序列化的，不能无界增长；
 * 200 条足够覆盖一次会话里需要回查的订单。
 */
export function paperCloseOrder(
  book: PaperOrderBook,
  order: PaperOrderState,
  status: 'filled' | 'canceled' | 'rejected' | 'expired',
): void {
  order.status = status;
  delete book.orders[order.clientOrderId];
  book.history[order.clientOrderId] = order;
  const rows = Object.values(book.history);
  if (rows.length <= 200) return;
  rows.sort((left, right) => right.createdAt - left.createdAt);
  for (const stale of rows.slice(200)) delete book.history[stale.clientOrderId];
}

/** checkpoint 里的订单切片。 */
export interface PaperOrderStateBlob {
  readonly orders: readonly PaperOrderState[];
  readonly history: readonly PaperOrderState[];
}

/** 写盘用的订单切片。 */
export function paperOrdersBlob(book: PaperOrderBook): PaperOrderStateBlob {
  return { orders: Object.values(book.orders).map((o) => ({ ...o, queue: parseQueue(o.queue) })), history: Object.values(book.history) };
}

const STATUSES = new Set<PaperOrderState['status']>(['open', 'filled', 'canceled', 'rejected', 'expired']);
const ENTRY_TYPES = new Set<OrderEntryType>([
  'limit', 'market', 'stop-limit', 'stop-market', 'take-profit-limit', 'take-profit-market', 'trailing-stop',
]);
const TIME_IN_FORCES = new Set<TimeInForce>(['GTC', 'IOC', 'FOK']);

function numberField(row: Record<string, unknown>, key: string): number | undefined {
  const value = row[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function textField(row: Record<string, unknown>, key: string): string | undefined {
  const value = row[key];
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** 从 checkpoint 恢复一条订单；形状不对时 undefined（由调用方决定是否报错）。 */
function parseOrder(raw: unknown): PaperOrderState | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const row = raw as Record<string, unknown>;
  const clientOrderId = textField(row, 'clientOrderId');
  const side = row['side'] === 'buy' || row['side'] === 'sell' ? row['side'] : undefined;
  const type = row['type'] === 'limit' || row['type'] === 'market' ? row['type'] : undefined;
  const status = typeof row['status'] === 'string' && STATUSES.has(row['status'] as PaperOrderState['status'])
    ? row['status'] as PaperOrderState['status']
    : undefined;
  const entryType = typeof row['entryType'] === 'string' && ENTRY_TYPES.has(row['entryType'] as OrderEntryType)
    ? row['entryType'] as OrderEntryType
    : undefined;
  const timeInForce = typeof row['timeInForce'] === 'string' && TIME_IN_FORCES.has(row['timeInForce'] as TimeInForce)
    ? row['timeInForce'] as TimeInForce
    : 'GTC';
  const qty = numberField(row, 'qty');
  const price = numberField(row, 'price');
  if (clientOrderId === undefined || side === undefined || type === undefined || status === undefined) return undefined;
  if (qty === undefined || qty <= 0 || price === undefined || price <= 0) return undefined;
  const stopPrice = numberField(row, 'stopPrice');
  const trailingRaw = row['trailingStop'];
  const trailing = typeof trailingRaw === 'object' && trailingRaw !== null
    ? trailingRaw as Record<string, unknown>
    : undefined;
  const trailingPercent = trailing === undefined ? undefined : numberField(trailing, 'percent');
  const activationPrice = trailing === undefined ? undefined : numberField(trailing, 'activationPrice');
  const resolvedEntry = entryType ?? (type === 'market' ? 'market' : 'limit');
  // 条件单没有触发条件就不是条件单 —— 宁可让整本账报错，也不要把止损伤单当市价打出去。
  const needsTrigger = resolvedEntry !== 'limit' && resolvedEntry !== 'market';
  if (needsTrigger && stopPrice === undefined && trailingPercent === undefined) return undefined;
  const symbol = textField(row, 'symbol');
  const instrument = paperInstrumentRefOf(row['instrument']);
  if (symbol === undefined || instrument === undefined) return undefined;
  return {
    clientOrderId,
    executorSessionId: textField(row, 'executorSessionId') ?? '',
    accountId: textField(row, 'accountId') ?? '',
    instrument,
    symbol,
    side,
    type,
    entryType: resolvedEntry,
    qty,
    price,
    ...(stopPrice === undefined ? {} : { stopPrice }),
    ...(row['stopKind'] === 'take-profit' ? { stopKind: 'take-profit' as const } : row['stopKind'] === 'stop' ? { stopKind: 'stop' as const } : {}),
    ...(trailingPercent === undefined ? {} : {
      trailingStop: {
        percent: trailingPercent,
        ...(activationPrice === undefined ? {} : { activationPrice }),
      },
    }),
    timeInForce,
    postOnly: row['postOnly'] === true,
    reduceOnly: row['reduceOnly'] === true,
    ...(numberField(row, 'leverage') === undefined ? {} : { leverage: numberField(row, 'leverage') }),
    createdAt: numberField(row, 'createdAt') ?? 0,
    status,
    barAt: numberField(row, 'barAt') ?? 0,
    ...(numberField(row, 'triggeredAt') === undefined ? {} : { triggeredAt: numberField(row, 'triggeredAt') }),
    activated: row['activated'] === true,
    ...(numberField(row, 'extreme') === undefined ? {} : { extreme: numberField(row, 'extreme') }),
    queue: parseQueue(row['queue']),
    filledQty: numberField(row, 'filledQty') ?? 0,
    filledNotional: numberField(row, 'filledNotional') ?? 0,
    feeNotional: numberField(row, 'feeNotional') ?? 0,
    ...(numberField(row, 'filledAt') === undefined ? {} : { filledAt: numberField(row, 'filledAt') }),
    ...(numberField(row, 'fillPrice') === undefined ? {} : { fillPrice: numberField(row, 'fillPrice') }),
    ...(textField(row, 'venueOrderId') === undefined ? {} : { venueOrderId: textField(row, 'venueOrderId') }),
  };
}

/**
 * 从 checkpoint 恢复订单账本。
 *
 * 旧 checkpoint 没有 `orders` 字段是**合法**的（那时还没有挂单功能），返回空账本；
 * 但字段存在却装不下一条订单时抛错 —— 静默丢掉一张可能还活着的单比读不出来更危险。
 * @param raw - `state.orders` / `state.history`。
 * @returns 订单账本。
 */
export function parsePaperOrders(orders: unknown, history: unknown): PaperOrderBook {
  const book: PaperOrderBook = { orders: {}, history: {} };
  const read = (value: unknown, into: Record<string, PaperOrderState>, key: 'orders' | 'history'): void => {
    if (value === undefined) return;
    if (!Array.isArray(value)) throw new Error(`binance-paper-state-corrupt: ${key}`);
    for (const row of value) {
      const parsed = parseOrder(row);
      if (parsed === undefined) throw new Error(`binance-paper-state-corrupt: ${key}`);
      into[parsed.clientOrderId] = parsed;
    }
  };
  read(orders, book.orders, 'orders');
  read(history, book.history, 'history');
  return book;
}

type Fill = (order: PaperOrderState, price: number, maker: boolean, qty: number) => OrderFill;

/** 币本位盘口供界面展示币数，成交和委托都是张数。 */
function contractFlow(flow: PaperOrderFlow, size: number): PaperOrderFlow {
  const depth = flow.depth;
  if (depth === undefined) return flow;
  const convert = (levels: NonNullable<PaperOrderFlow['depth']>['bids']) => levels.map((level) => ({
    price: level.price, volume: Math.round(level.volume * level.price / size),
  }));
  return { ...flow, depth: { ...depth, bids: convert(depth.bids), asks: convert(depth.asks) } };
}

/** 任意一张委托的同步都按同一标的整体推进，查询顺序不决定成交顺序。 */
function advanceBinanceQueue(book: PaperOrderBook, symbol: string, flow: PaperOrderFlow, fill: Fill) {
  const orders = paperOpenOrders(book).filter((o) => o.symbol === symbol);
  for (const [order, qty] of advanceQueue(flow, orders)) {
    try {
      fill(order, order.price, true, qty);
    } catch {
      paperCloseOrder(book, order, 'rejected');
    }
  }
}

function enterBinanceQueue(book: PaperOrderBook, order: PaperOrderState, flow: PaperOrderFlow | null,
  inverse: boolean, fill: Fill): RestingOrder | OrderFill {
  const limit = order.type === 'limit' ? order.price : undefined;
  const take = flow && sweepDepth(book, flow, order.side, order.qty, limit, inverse);
  if (take && take.qty > 0 && order.postOnly) throw paperExecutionError('paper-post-only-would-take');
  if (!take || take.qty < order.qty) {
    if (order.timeInForce === 'FOK') throw paperExecutionError('paper-fok-not-filled');
    if (order.timeInForce === 'IOC' && !take?.qty) throw paperExecutionError('paper-ioc-not-filled');
    if (limit === undefined) throw paperExecutionError('paper-insufficient-depth');
  }
  if (take && take.qty > 0) {
    const result = fill(order, take.price, false, take.qty);
    take.commit();
    if (take.qty >= order.qty) return result;
    if (order.timeInForce === 'IOC') {
      paperCloseOrder(book, order, 'canceled');
      return result;
    }
  }
  joinQueue(flow, order, paperOpenOrders(book));
  book.orders[order.clientOrderId] = order;
  return paperRestingOrder(order);
}

export function accumulateFill(book: PaperOrderBook, order: PaperOrderState, qty: number, price: number,
  notional: number, fee: number, at: number, inverse: boolean) {
  const old = order.filledQty;
  order.filledQty += qty;
  order.filledNotional += notional;
  order.feeNotional += fee;
  order.filledAt = at;
  order.fillPrice = old === 0 ? price : inverse
    ? order.filledQty / (old / order.fillPrice! + qty / price)
    : order.filledNotional / order.filledQty;
  if (order.qty - order.filledQty <= Number.EPSILON * order.qty * 4) {
    order.filledQty = order.qty;
    paperCloseOrder(book, order, 'filled');
  }
}


/** 只由线上非日线执行器调用。条件单以 bar 判断触发，触发后的执行只走盘口。 */
export async function matchOnlineOrder(
  book: PaperOrderBook & { touchedAt: number },
  order: PaperOrderState,
  data: PaperMarketData | undefined,
  query: PaperMarketRef,
  fill: Fill,
  now: () => number,
  options: {
    bar?: PaperBar;
    immediate: boolean;
    contractSize?: number;
    prepare?: () => Promise<void>;
  },
): Promise<OrderFill | RestingOrder | undefined> {
  const { bar, immediate, contractSize } = options;
  const raw = await data?.orderFlow?.(query).catch(() => null);
  if (raw === undefined) return undefined;
  const flow = raw && contractSize !== undefined ? contractFlow(raw, contractSize) : raw;
  await options.prepare?.();
  if (flow) advanceBinanceQueue(book, order.symbol, flow, fill);
  if (!immediate && (order.queue || order.status !== 'open')) return paperRestingOrder(order);
  if (paperConditional(order) && order.triggeredAt === undefined) {
    if (bar) matchPaperOrder(order, bar, immediate);
    if (order.triggeredAt === undefined) {
      book.orders[order.clientOrderId] = order;
      return paperRestingOrder(order);
    }
  }
  book.touchedAt = now();
  return enterBinanceQueue(book, order, flow, contractSize !== undefined, fill);
}
