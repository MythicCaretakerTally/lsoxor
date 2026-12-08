// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/** 无原生挂单账本的本地模拟盘共用。持仓、合约名义和费用仍交给各自的记账函数。 */
import type { OrderFill, OrderIntent, OrderStatusView, PaperOrderFlow, RestingOrder, TradingAccount } from 'dsh-invest';
import { advanceQueue, joinQueue, parseQueue, sweepDepth, restoreDepthState, type QueuePosition } from './order-flow.ts';

interface Pending {
  intent: OrderIntent;
  side: OrderIntent['side'];
  price: number;
  qty: number;
  createdAt: number;
  filledQty: number;
  filledNotional: number;
  feeNotional: number;
  filledPrice?: number;
  queue?: QueuePosition;
  status: 'open' | 'filled' | 'canceled' | 'rejected';
}

function reject(message: string): never {
  throw Object.assign(new Error(message), { code: 'rejected' });
}

function resting(order: Pending): RestingOrder {
  const { intent, qty, price, createdAt, filledQty, filledNotional, feeNotional } = order;
  return {
    clientOrderId: intent.clientOrderId, accountId: intent.accountId, instrument: intent.instrument,
    side: intent.side, type: 'limit', timeInForce: 'GTC', resting: true, postOnly: intent.postOnly,
    qty, price, createdAt, filledQty, filledNotional, feeNotional, filledPrice: order.filledPrice,
  };
}

export function createFlowOrders<Book extends object>(options: {
  books: Map<string, Book>;
  now: () => number;
  read: (symbol: string) => Promise<PaperOrderFlow | null | undefined>;
  fill: (book: Book, intent: OrderIntent, price: number, account: TradingAccount) => OrderFill;
  prepare?: (book: Book) => Promise<void>;
  inverse?: boolean;
  maxPrice?: number;
  available?: (book: Book, intent: OrderIntent) => number;
  cost?: (intent: OrderIntent, price: number, qty: number) => number;
}) {
  const pending = new WeakMap<Book, Pending[]>();
  function list(book: Book) {
    let rows = pending.get(book);
    if (!rows) { rows = []; pending.set(book, rows); }
    return rows;
  }
  function find(account: TradingAccount, id: string) {
    for (const book of options.books.values()) {
      const order = list(book).find((o) => o.intent.accountId === account.id && o.intent.clientOrderId === id);
      if (order) return { book, order };
    }
    return undefined;
  }
  function record(order: Pending, fill: OrderFill) {
    order.filledQty += fill.qty;
    order.filledNotional += fill.notional;
    order.feeNotional += fill.feeNotional ?? 0;
    if (order.qty - order.filledQty <= Number.EPSILON * order.qty * 4) {
      order.filledQty = order.qty;
      order.status = 'filled';
    }
  }
  async function refresh(book: Book, symbol: string, account: TradingAccount) {
    const flow = await options.read(symbol).catch(() => null);
    if (!flow) return flow;
    await options.prepare?.(book);
    const active = list(book).filter((o) => o.status === 'open' && o.intent.instrument.ticker === symbol);
    for (const [order, qty] of advanceQueue(flow, active, book)) {
      try {
        record(order, options.fill(book, { ...order.intent, qty }, order.price, account));
      } catch {
        order.status = 'rejected';
      }
    }
    return flow;
  }
  return {
    async place(book: Book, intent: OrderIntent, account: TradingAccount) {
      if (intent.stopPrice !== undefined || intent.trailingStop) reject('unsupported-order-type');
      const limit = intent.type === 'limit' ? intent.limitPrice : undefined;
      if (limit !== undefined && (!Number.isFinite(limit) || limit <= 0 || limit > (options.maxPrice ?? Infinity))) reject('price-required');
      const flow = await refresh(book, intent.instrument.ticker, account);
      if (flow === undefined) return undefined;
      if (!flow) reject('paper-orderbook-unavailable');
      const rows = list(book);
      if (rows.some((o) => o.intent.clientOrderId === intent.clientOrderId)) reject('duplicate-client-order-id');
      const take = flow.depth === undefined
        ? undefined
        : sweepDepth(book, flow, intent.side, intent.qty, limit, options.inverse);
      // 只有逐笔时没有可吃的盘口；市价单交给调用方的行情面兜底，限价单继续挂队列。
      if (take === undefined && limit === undefined) return undefined;
      if (take !== undefined && take.price > (options.maxPrice ?? Infinity)) reject('price-required');
      const tif = intent.timeInForce ?? 'GTC';
      const taken = take?.qty ?? 0;
      if (intent.postOnly && (limit === undefined || taken > 0 || tif !== 'GTC')) reject('paper-post-only-would-take');
      if (taken < intent.qty && (tif === 'FOK' || limit === undefined)) reject('paper-insufficient-depth');
      if (tif === 'IOC' && taken === 0) reject('paper-ioc-not-filled');
      const price = limit ?? take?.price ?? 0;
      const qty = tif === 'IOC' ? taken : intent.qty;
      if (options.available && options.cost) {
        if (intent.reduceOnly && intent.side === 'buy') reject('reduce-only-wrong-side');
        const held = rows.filter((o) => o.status === 'open' && o.side === intent.side
          && (o.side === 'buy' || o.intent.instrument.ticker === intent.instrument.ticker))
          .reduce((sum, o) => sum + options.cost!(o.intent, o.price, o.qty - o.filledQty), 0);
        if (held + options.cost(intent, price, qty) > options.available(book, intent) + 1e-9) {
          reject(intent.side === 'buy' ? 'insufficient-funds' : 'insufficient-position');
        }
      }
      const order: Pending = {
        intent, price, side: intent.side, qty, createdAt: options.now(),
        filledQty: 0, filledNotional: 0, feeNotional: 0, status: 'open',
      };
      if (take !== undefined && take.qty > 0) {
        const fill = options.fill(book, { ...intent, qty: take.qty }, take.price, account);
        order.filledPrice = take.price;
        take.commit();
        record(order, fill);
        if (order.status === 'filled') return fill;
      }
      joinQueue(flow, order, rows);
      rows.push(order);
      return resting(order);
    },
    async orderStatus(account: TradingAccount, value: RestingOrder): Promise<OrderStatusView> {
      const match = find(account, value.clientOrderId);
      if (!match) return { status: 'unknown', filledQty: 0, filledNotional: 0 };
      const { order, book } = match;
      if (order.status === 'open') await refresh(book, order.intent.instrument.ticker, account);
      const { status, filledQty, filledNotional, feeNotional } = order;
      return { incrementalPrice: order.price, status: status === 'open' && filledQty ? 'partial' : status, filledQty, filledNotional, feeNotional };
    },
    async openOrders(account: TradingAccount) {
      return [...options.books.values()].flatMap((book) => list(book)
        .filter((o) => o.status === 'open' && o.intent.accountId === account.id)
        .map((o) => ({ ...resting(o), queued: true, queueEstimated: true, id: o.intent.clientOrderId, executedQty: o.filledQty, origQty: o.qty })));
    },
    async cancel(account: TradingAccount, clientOrderId: string) {
      const match = find(account, clientOrderId);
      if (!match || match.order.status !== 'open') return false;
      const { book, order } = match;
      await refresh(book, order.intent.instrument.ticker, account);
      if (order.status !== 'open') return false;
      order.status = 'canceled';
      return true;
    },
    state(book: Book) {
      return list(book).map((o) => ({ ...o, queue: parseQueue(o.queue) }));
    },
    restore(book: Book, raw: unknown) {
      const { orders: rows = [], depthState } = raw as { orders?: Pending[]; depthState?: unknown };
      if (!Array.isArray(rows)) reject('paper-orders-corrupt');
      const ids = new Set<string>();
      const restored = rows.map((o) => {
        if (!o?.intent?.instrument?.ticker || !o.queue || o.intent.type !== 'limit'
          || o.side !== o.intent.side || o.qty !== o.intent.qty || o.price !== o.intent.limitPrice
          || !Number.isFinite(o.qty) || !Number.isFinite(o.price) || !Number.isFinite(o.filledQty)
          || o.qty <= 0 || o.price <= 0 || o.filledQty < 0 || o.filledQty > o.qty
          || !Number.isFinite(o.createdAt) || !Number.isFinite(o.filledNotional) || !Number.isFinite(o.feeNotional)
          || !['open', 'canceled', 'rejected', 'filled'].includes(o.status)
          || !o.intent.clientOrderId || ids.has(o.intent.clientOrderId)) reject('paper-orders-corrupt');
        ids.add(o.intent.clientOrderId);
        return { ...o, queue: parseQueue(o.queue) };
      });
      restoreDepthState(book, depthState);
      pending.set(book, restored);
    },
  };
}
