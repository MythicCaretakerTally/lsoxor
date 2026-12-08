// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/** 有界 L2 + 主动成交模拟。看不到撤单的先后位置，缩量不直接推进队列。 */
import type { PaperOrderFlow } from 'dsh-invest';

export interface QueuePosition {
  epoch: string;
  seq: number;
  /** 超出可见档位时未知，不能假设排在第一。 */
  ahead?: number;
  priority: number;
}

interface QueueOrder {
  readonly side: 'buy' | 'sell';
  readonly price: number;
  readonly qty: number;
  readonly createdAt: number;
  readonly filledQty: number;
  queue?: QueuePosition;
}

export function parseQueue(value: unknown): QueuePosition | undefined {
  if (value === undefined) return undefined;
  const q = value as QueuePosition;
  if (!q || typeof q.epoch !== 'string' || !Number.isSafeInteger(q.seq) || q.seq < 0
    || !Number.isSafeInteger(q.priority) || q.priority < 0
    || (q.ahead !== undefined && (!Number.isFinite(q.ahead) || q.ahead < 0))) {
    throw new Error('paper-queue-state-corrupt');
  }
  return { ...q };
}

function visible(flow: PaperOrderFlow, order: QueueOrder): number | undefined {
  const depth = flow.depth;
  if (depth === undefined) return undefined;
  const levels = order.side === 'buy' ? depth.bids : depth.asks;
  const last = levels.at(-1);
  if (!last || (order.side === 'buy' ? last.price > order.price : last.price < order.price)) return undefined;
  return levels.find((level) => level.price === order.price)?.volume ?? 0;
}

/**
 * 只有盘口时排在本地单前面的公开量：所有更优价位 + 本价位。
 * 本价位低于可见档位时返回 undefined（看不清前方，不撮合）。
 */
function depthAhead(flow: PaperOrderFlow, order: QueueOrder): number | undefined {
  const depth = flow.depth;
  if (depth === undefined) return undefined;
  const levels = order.side === 'buy' ? depth.bids : depth.asks;
  const last = levels.at(-1);
  if (!last) return 0;
  if (order.side === 'buy' ? last.price > order.price : last.price < order.price) return undefined;
  let total = 0;
  for (const level of levels) {
    if (order.side === 'buy' ? level.price < order.price : level.price > order.price) break;
    total += level.volume;
  }
  return total;
}

export function joinQueue(flow: PaperOrderFlow | null, order: QueueOrder, others: readonly QueueOrder[]) {
  const priority = others.reduce((n, other) => Math.max(n, other.queue?.priority ?? 0), 0) + 1;
  const tier = flow?.tier ?? 'depth-trades';
  const ahead = flow === null ? undefined : tier === 'depth' ? depthAhead(flow, order) : visible(flow, order);
  order.queue = flow ? { epoch: flow.epoch, seq: flow.seq, ahead, priority }
    : { epoch: '', seq: 0, priority };
}

/** 必须一次传入同一账本、同一标的全部挂单。每笔成交的量只分配一次。 */
export function advanceQueue<T extends QueueOrder>(
  flow: PaperOrderFlow,
  orders: T[],
  book?: object,
): Map<T, number> {
  if (flow.depth?.stale || flow.depth?.marketClosed) return new Map();
  const tier = flow.tier ?? 'depth-trades';
  if (tier === 'trades') return advanceTrades(flow, orders);
  if (tier === 'depth') return advanceDepth(flow, orders, book);
  return advanceDepthTrades(flow, orders);
}

/** 仅采信从最新一笔倒查时连续的流水；重复序号或缺口前的队列需重建。 */
function firstContinuousSeq(flow: PaperOrderFlow): number {
  let start = flow.seq + 1;
  for (let i = flow.trades.length - 1; i >= 0; i--) {
    const trade = flow.trades[i]!;
    if (trade.seq !== start - 1 || !Number.isFinite(trade.price) || trade.price <= 0
      || !Number.isFinite(trade.amount) || trade.amount <= 0 || !Number.isFinite(trade.timestamp)) break;
    start = trade.seq;
  }
  return start;
}

/** 逐笔只有成交价，没有排队位置：只有严格穿越限价的成交才撮合（保守）。 */
function advanceTrades<T extends QueueOrder>(flow: PaperOrderFlow, orders: T[]): Map<T, number> {
  const fills = new Map<T, number>();
  const start = firstContinuousSeq(flow);
  const active = orders.filter((order) => {
    const q = order.queue;
    if (!q) return false;
    if (q.epoch === flow.epoch && q.seq > flow.seq) return false;
    if (q.epoch !== flow.epoch || q.seq < start - 1) {
      order.queue = { epoch: flow.epoch, seq: flow.seq, priority: q.priority };
      return false;
    }
    return q.seq < flow.seq;
  }).sort((a, b) => a.side !== b.side ? (a.side === 'buy' ? -1 : 1)
    : (a.side === 'buy' ? b.price - a.price : a.price - b.price)
      || a.queue!.priority - b.queue!.priority || a.createdAt - b.createdAt);
  if (!active.length) return fills;
  for (const trade of flow.trades.slice(flow.trades.length - (flow.seq - start + 1))) {
    let left = trade.amount;
    for (const order of active) {
      const q = order.queue!;
      if (q.seq >= trade.seq || trade.timestamp <= order.createdAt || order.side === trade.side) continue;
      // 价位相同或更差时没有前方排队量可参照，不假设自己排到了前面。
      if (order.side === 'buy' ? trade.price >= order.price : trade.price <= order.price) continue;
      const previous = fills.get(order) ?? 0;
      const qty = Math.min(left, order.qty - order.filledQty - previous);
      if (qty > 0) {
        fills.set(order, previous + qty);
        left -= qty;
      }
    }
  }
  for (const order of active) order.queue!.seq = flow.seq;
  return fills;
}

/**
 * 只有盘口快照：把对手盘可见深度吃满「前方公开量 + 自己的剩余量」。
 * 同一快照内用 sweepDepth 的账本避免重复消费；换快照后按新的盘口重估。
 */
function advanceDepth<T extends QueueOrder>(
  flow: PaperOrderFlow,
  orders: T[],
  book?: object,
): Map<T, number> {
  const fills = new Map<T, number>();
  if (flow.depth === undefined) return fills;
  const active: T[] = [];
  for (const order of orders) {
    const q = order.queue;
    if (!q) continue;
    if (q.epoch !== flow.epoch) {
      order.queue = { epoch: flow.epoch, seq: flow.seq, priority: q.priority, ahead: depthAhead(flow, order) };
      continue;
    }
    if (q.seq >= flow.seq) continue;
    active.push(order);
  }
  if (active.length === 0 || book === undefined) return fills;
  active.sort((a, b) => a.side !== b.side ? (a.side === 'buy' ? -1 : 1)
    : (a.side === 'buy' ? b.price - a.price : a.price - b.price)
      || a.queue!.priority - b.queue!.priority || a.createdAt - b.createdAt);
  // 本侧更优价位与同价前方量是嵌套的，每张委托只扣其他委托尚未消耗的公共部分。
  const consumed = { buy: 0, sell: 0 };
  for (const order of active) {
    const q = order.queue!;
    const visibleAhead = depthAhead(flow, order);
    if (visibleAhead === undefined) {
      q.seq = flow.seq;
      continue;
    }
    const ahead = Math.max(0, Math.min(q.ahead ?? visibleAhead, visibleAhead) - consumed[order.side]);
    const remaining = order.qty - order.filledQty - (fills.get(order) ?? 0);
    if (remaining <= 0) {
      q.seq = flow.seq;
      continue;
    }
    const sweep = sweepDepth(book, flow, order.side, ahead + remaining, order.price);
    const got = Math.min(sweep.qty, ahead + remaining);
    consumed[order.side] += Math.min(got, ahead);
    const fill = Math.max(0, Math.min(remaining, got - ahead));
    if (fill > 0) {
      fills.set(order, (fills.get(order) ?? 0) + fill);
      q.ahead = 0;
    } else {
      q.ahead = Math.max(0, ahead - got);
    }
    sweep.commit();
    q.seq = flow.seq;
  }
  return fills;
}

/** 盘口 + 逐笔：按公开盘口量估算前方排队，用主动成交逐笔消耗。 */
function advanceDepthTrades<T extends QueueOrder>(flow: PaperOrderFlow, orders: T[]): Map<T, number> {
  const fills = new Map<T, number>();
  if (flow.depth === undefined) return fills;
  const start = firstContinuousSeq(flow);
  const active = orders.filter((order) => {
    const q = order.queue;
    if (!q) return false;
    if (q.epoch === flow.epoch && q.seq > flow.seq) return false;
    if (q.epoch !== flow.epoch || q.seq < start - 1) {
      // 断线、重启、丢帧都重新排在可见量之后，跳过缺口期间的成交。
      order.queue = { epoch: flow.epoch, seq: flow.seq, priority: q.priority, ahead: visible(flow, order) };
      return false;
    }
    if (q.seq === flow.seq) q.ahead ??= visible(flow, order);
    return q.seq < flow.seq;
  }).sort((a, b) => a.side !== b.side ? (a.side === 'buy' ? -1 : 1)
    : (a.side === 'buy' ? b.price - a.price : a.price - b.price)
      || a.queue!.priority - b.queue!.priority || a.createdAt - b.createdAt);
  if (!active.length) return fills;
  for (const trade of flow.trades.slice(flow.trades.length - (flow.seq - start + 1))) {
    if (!trade.side) continue;
    let left = trade.amount;
    let external = 0;
    for (const order of active) {
      const q = order.queue!;
      if (q.seq >= trade.seq || trade.timestamp <= order.createdAt || order.side === trade.side
        || (order.side === 'buy' ? trade.price > order.price : trade.price < order.price)) continue;
      if (trade.price !== order.price) {
        // 更差价位已有成交，本档前方的公开委托已被穿透。
        q.ahead = 0;
      } else {
        if (q.ahead === undefined) continue;
        // 同价各自记的是公开盘口量，已经扣过的公共部分不能再扣。
        const consumed = Math.min(left, Math.max(0, q.ahead - external));
        left -= consumed;
        external += consumed;
        q.ahead = Math.max(0, q.ahead - external);
      }
      const previous = fills.get(order) ?? 0;
      const qty = Math.min(left, order.qty - order.filledQty - previous);
      if (qty > 0) {
        fills.set(order, previous + qty);
        left -= qty;
      }
    }
  }
  for (const order of active) {
    order.queue!.seq = flow.seq;
    order.queue!.ahead ??= visible(flow, order);
  }
  return fills;
}

/** 同一账本不能反复吃同一张盘口。账本校验和成交均成功后才扣档位。 */
const taken = new WeakMap<object, Map<string, { at: number; used: Map<number, number> }>>();

export function readDepthState(book: object) {
  return Array.from(taken.get(book) ?? [], ([key, { at, used }]) => ({ key, at, used: [...used] }));
}

export function restoreDepthState(book: object, raw: unknown): void {
  if (raw === undefined) return;
  if (!Array.isArray(raw)) throw new Error('paper-depth-state-corrupt');
  const streams = new Map<string, { at: number; used: Map<number, number> }>();
  for (const row of raw as ReturnType<typeof readDepthState>) {
    if (!row || typeof row.key !== 'string' || !row.key || streams.has(row.key)
      || !Number.isFinite(row.at) || row.at < 0 || !Array.isArray(row.used)) throw new Error('paper-depth-state-corrupt');
    const used = new Map<number, number>();
    for (const level of row.used) {
      if (!Array.isArray(level) || level.length !== 2 || !level.every((v) => Number.isFinite(v) && v > 0)
        || used.has(level[0])) throw new Error('paper-depth-state-corrupt');
      used.set(level[0], level[1]);
    }
    streams.set(row.key, { at: row.at, used });
  }
  taken.set(book, streams);
}

export function sweepDepth(book: object, flow: PaperOrderFlow, side: 'buy' | 'sell', qty: number,
  limit?: number, inverse = false) {
  if (flow.depth === undefined || flow.depth.stale || flow.depth.marketClosed) {
    return { qty: 0, price: 0, commit() {} };
  }
  const depth = flow.depth;
  let byStream = taken.get(book);
  if (!byStream) { byStream = new Map(); taken.set(book, byStream); }
  const key = (flow.streamKey ?? flow.epoch) + side;
  const at = depth.asOf ?? flow.seq;
  let ledger = byStream.get(key);
  if (ledger && ledger.at > at) return { qty: 0, price: 0, commit() {} };
  if (!ledger || ledger.at !== at) {
    ledger = { at, used: new Map() };
    byStream.set(key, ledger);
  }
  const used = ledger.used;
  const next = new Map<number, number>();
  let filled = 0;
  let value = 0;
  for (const level of side === 'buy' ? depth.asks : depth.bids) {
    if (limit !== undefined && (side === 'buy' ? level.price > limit : level.price < limit)) break;
    const previous = next.get(level.price) ?? used.get(level.price) ?? 0;
    const size = Math.min(qty - filled, level.volume - previous);
    if (size <= 0) continue;
    next.set(level.price, previous + size);
    value += inverse ? size / level.price : size * level.price;
    filled += size;
    if (filled >= qty) break;
  }
  return {
    qty: filled,
    price: filled === 0 ? 0 : inverse ? filled / value : value / filled,
    commit() { for (const [price, size] of next) used.set(price, size); },
  };
}
