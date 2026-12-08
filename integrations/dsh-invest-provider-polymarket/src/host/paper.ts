// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * Polymarket 的本地模拟盘执行器（`paper:polymarket:prediction`）。
 *
 * 事件合约是**二元期权**：一份 outcome 份额在结算时值 0 或 1，中间价格就是市场
 * 概率。模拟盘按现货方式记账：
 *
 * - 现金是 USD，持仓是 outcome 份额（可小数），**不能做空**；
 * - 手续费 0（Polymarket 目前对多数市场不收交易费）；
 * - 价格只读本地湖的概率 K 线；没有已安装数据时回落 `intent` 的参考价；
 * - **不模拟结算**：没有 resolution 数据，份额只在市场里按最后价格盯市，不会自动
 *   按 1/0 兑付。要模拟结算得先接市场的 resolution 字段。
 *
 * @module dsh-invest-provider-polymarket/host/paper
 */

import { instrumentKeyOf } from 'dsh-invest/identity';
import { createFlowOrders } from 'dsh-invest-executor-paper';
import type {
  ExecutorScope,
  HoldingView,
  OrderFill,
  OrderForm,
  OrderIntent,
  RestingOrder,
  PaperBar,
  PaperMarketData,
  TradingAccount,
  TradingExecutor,
} from 'dsh-invest';
/** 一张合约的标价范围（概率）。 */
const MAX_PRICE = 1;

/** 构造参数。 */
export interface PolymarketPaperOptions {
  readonly scope: ExecutorScope;
  readonly id: string;
  readonly venue: string;
  readonly market: string;
  readonly now?: () => number;
}

/** 订单标的的结构化身份；随账本持久化，持仓重建与展示都用它。 */
type InstrumentRef = OrderIntent['instrument'];

interface PositionState {
  readonly instrument: InstrumentRef;
  qty: number;
  avgPrice: number;
}

interface ExecutorSessionBook {
  cash: number;
  realizedPnl: number;
  fees: number;
  readonly positions: Record<string, PositionState>;
  readonly marks: Record<string, number>;
  seq: number;
  readonly startingEquity: number;
  readonly openedAt: number;
}

/** 一次快照。 */
export interface PolymarketSnapshot {
  readonly cash: number;
  readonly positions: readonly HoldingView[];
  readonly equity: number;
  readonly realizedPnl: number;
  readonly fees: number;
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function sessionIdOf(intent: OrderIntent): string {
  const raw = intent as unknown as { executorSessionId?: unknown };
  if (typeof raw.executorSessionId === 'string' && raw.executorSessionId !== '') return raw.executorSessionId;
  return 'default';
}

function parseState(raw: unknown): ExecutorSessionBook | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const value = raw as Record<string, unknown>;
  const cash = value['cash'];
  if (!finite(cash) || !Array.isArray(value['positions'])) return undefined;
  const positions: Record<string, PositionState> = {};
  const marks: Record<string, number> = {};
  for (const row of value['positions']) {
    if (typeof row !== 'object' || row === null) continue;
    const position = row as Record<string, unknown>;
    // 旧记录只有 instrumentId：没有结构化身份就丢弃，不再回退拆字符串。
    const rawInstrument = position['instrument'];
    if (typeof rawInstrument !== 'object' || rawInstrument === null) continue;
    const instrumentRow = rawInstrument as Record<string, unknown>;
    const venue = instrumentRow['venue'];
    const ticker = instrumentRow['ticker'];
    const market = instrumentRow['market'];
    if (typeof venue !== 'string' || typeof ticker !== 'string' || venue === '' || ticker === '') continue;
    const instrument: InstrumentRef = {
      venue,
      ticker,
      ...(typeof market === 'string' ? { market } : {}),
    };
    const qty = position['qty'];
    const avgPrice = position['avgPrice'];
    if (!finite(qty) || qty === 0 || !finite(avgPrice)) return undefined;
    const key = instrumentKeyOf(instrument);
    positions[key] = { instrument, qty, avgPrice };
    if (finite(position['markPrice']) && position['markPrice'] > 0) marks[key] = position['markPrice'];
  }
  return {
    cash,
    realizedPnl: finite(value['realizedPnl']) ? value['realizedPnl'] : 0,
    fees: finite(value['fees']) ? value['fees'] : 0,
    positions,
    marks,
    seq: finite(value['seq']) ? value['seq'] : 0,
    startingEquity: finite(value['startingEquity']) ? value['startingEquity'] : cash,
    openedAt: finite(value['openedAt']) ? value['openedAt'] : 0,
  };
}

/** Polymarket 模拟盘执行器。 */
export interface PolymarketPaperExecutor extends TradingExecutor {
  place(intent: OrderIntent, account: TradingAccount): Promise<OrderFill | RestingOrder>;
  snapshot(account: TradingAccount): Promise<PolymarketSnapshot>;
  snapshotExecutorSession(account: TradingAccount, executorSessionId: string): Promise<PolymarketSnapshot>;
  snapshotExecutorSession(account: TradingAccount, executorSessionId: string): Promise<PolymarketSnapshot>;
  readState(executorSessionId: string): unknown;
  restoreState(executorSessionId: string, state: unknown): void;
}

/**
 * 造一个 Polymarket 模拟盘执行器。
 * @param options - 作用域与身份。
 * @returns `TradingExecutor`。
 */
export function createPolymarketPaperExecutor(options: PolymarketPaperOptions): PolymarketPaperExecutor {
  const now = options.now ?? (() => Date.now());
  const data: PaperMarketData | undefined = options.scope.paper;


  const books = new Map<string, ExecutorSessionBook>();

  /** 线上最后一口价；拿不到时 undefined（调用方决定能不能用参考价兜底）。 */
  async function barPriceOf(ticker: string): Promise<number | undefined> {
    if (data === undefined) return undefined;
    try {
      const bar: PaperBar | undefined = await data.bar({
        venue: options.venue,
        marketType: options.market,
        exchange: 'polymarket',
        ticker,
      });
      if (bar !== undefined && Number.isFinite(bar.close) && bar.close > 0) return bar.close;
    } catch {
      // 行情面暂时不可用：由调用方决定降级方式。
    }
    return undefined;
  }

  /** 估值用的价格：线上价优先，拿不到才用给定 fallback。 */
  async function priceOf(ticker: string, fallback: number): Promise<number> {
    return (await barPriceOf(ticker)) ?? fallback;
  }

  function bookOf(account: TradingAccount, executorSessionId: string): ExecutorSessionBook {
    const existing = books.get(executorSessionId);
    if (existing !== undefined) return existing;
    const startingEquity = account.balance !== undefined && Number.isFinite(account.balance) && account.balance >= 0
      ? account.balance
      : 10_000;
    const created: ExecutorSessionBook = { cash: startingEquity, realizedPnl: 0, fees: 0, positions: {}, marks: {}, seq: 0, startingEquity, openedAt: now() };
    books.set(executorSessionId, created);
    return created;
  }

  function applyFill(book: ExecutorSessionBook, intent: OrderIntent, price: number, at: number): OrderFill {
    const instrument = intent.instrument;
    const key = instrumentKeyOf(instrument);
    const current = book.positions[key];
    const held = current?.qty ?? 0;
    const notional = intent.qty * price;
    if (intent.side === 'sell' && intent.qty > held) throw Object.assign(new Error('insufficient-position'), { code: 'rejected' });
    if (intent.side === 'buy' && notional > book.cash) throw Object.assign(new Error('insufficient-funds'), { code: 'rejected' });
    if (intent.side === 'buy') {
      const qty = held + intent.qty;
      book.positions[key] = {
        instrument,
        qty,
        avgPrice: held === 0 ? price : (held * (current?.avgPrice ?? price) + intent.qty * price) / qty,
      };
      book.cash -= notional;
    } else {
      const qty = held - intent.qty;
      book.realizedPnl += (price - (current?.avgPrice ?? price)) * intent.qty;
      book.cash += notional;
      if (qty === 0) delete book.positions[key];
      else book.positions[key] = { instrument: current?.instrument ?? instrument, qty, avgPrice: current?.avgPrice ?? price };
    }
    book.marks[key] = price;
    book.seq += 1;
    return {
      clientOrderId: intent.clientOrderId,
      fillId: `${intent.clientOrderId}:${book.seq}`,
      accountId: intent.accountId,
      instrument,
      side: intent.side,
      qty: intent.qty,
      price,
      notional,
      at,
    };
  }

  const orders = createFlowOrders({
    books, now,
    read: async (ticker) => data?.orderFlow?.({
      venue: options.venue, marketType: options.market, ticker, exchange: 'polymarket',
    }),
    maxPrice: MAX_PRICE,
    fill: (book, intent, price) => applyFill(book, intent, price, now()),
    available: (book, intent) => intent.side === 'buy' ? book.cash : book.positions[instrumentKeyOf(intent.instrument)]?.qty ?? 0,
    cost: (intent, price, qty) => intent.side === 'buy' ? price * qty : qty,
  });

  async function snapshotOf(account: TradingAccount, executorSessionId: string): Promise<PolymarketSnapshot> {
    const book = bookOf(account, executorSessionId);
    let positionValue = 0;
    const positions: HoldingView[] = [];
    for (const [key, position] of Object.entries(book.positions)) {
      const mark = await priceOf(position.instrument.ticker, book.marks[key] ?? position.avgPrice);
      book.marks[key] = mark;
      positionValue += mark * position.qty;
      positions.push({
        instrument: position.instrument,
        qty: position.qty,
        avgPrice: position.avgPrice,
        markPrice: mark,
        notional: Math.abs(position.qty) * mark,
        leverage: 1,
      });
    }
    return { cash: book.cash, positions, equity: book.cash + positionValue, realizedPnl: book.realizedPnl, fees: book.fees };
  }

  return {
    id: options.id,
    venue: options.venue,
    marketType: options.market,
    market: 'spot',
    settleCurrency: 'USD',
    accountKind: 'cash',
    supportsLeverage: false,
    supportsShort: false,
    fees: { makerBps: 0, takerBps: 0 },
    settlementDays: 0,
    description: {
      zh: 'Polymarket 事件合约模拟盘：按概率价买卖，不模拟结算',
      en: 'Polymarket prediction paper: trade at probability prices, no resolution settlement',
    },
    mode: 'paper',
    modes: ['paper'],
    orderTypes: ['limit', 'market'],
    orderEntryTypes: ['limit', 'market'],
    selectable: true,

    async orderForm(input): Promise<OrderForm> {
      const ticker = input.ticker.trim();
      if (ticker === '') throw Object.assign(new Error('not-covered'), { code: 'not-covered' });
      return {
        currency: 'USD',
        entries: [
          { type: 'limit', fields: ['price'] },
          { type: 'market', reference: 'last', fields: [] },
        ],
        quantity: { unit: 'share', minQty: 0, step: 0 },
        price: { tick: 0.001 },
        settlement: { days: 0 },
        feeds: ['book', 'ticker'],
      };
    },

    async place(intent, account) {
      const book = bookOf(account, sessionIdOf(intent));
      const at = now();
      const reference = intent.type === 'limit' ? intent.limitPrice : intent.referencePrice;
      const barPrice = await barPriceOf(intent.instrument.ticker);
      const price = barPrice ?? reference;
      if (!Number.isFinite(price) || price <= 0 || price > MAX_PRICE) {
        throw Object.assign(new Error('price-required'), { code: 'rejected' });
      }
      if (!Number.isFinite(intent.qty) || intent.qty <= 0) throw Object.assign(new Error('qty-invalid'), { code: 'rejected' });
      const result = await orders.place(book, intent, account);
      if (result) return result;
      if (barPrice === undefined && intent.type === 'limit') {
        // 没有线上价时不能拿限价单自己的价格当成交价（市价单/平仓单仍可兜底）。
        throw Object.assign(new Error('paper-price-unavailable'), { code: 'rejected' });
      }
      if (intent.type === 'limit' && (intent.side === 'buy' ? price > intent.limitPrice : price < intent.limitPrice)) {
        throw Object.assign(new Error('paper-limit-not-marketable'), { code: 'rejected' });
      }
      return applyFill(book, intent, price, at);
    },

    cancel: orders.cancel,
    orderStatus: orders.orderStatus,
    openOrders: orders.openOrders,

    probe: async () => ({ state: 'connected' }),
    reconcile: async () => ({ ok: true }),

    async snapshot(account) {
      const cash = account.balance !== undefined && Number.isFinite(account.balance) && account.balance >= 0 ? account.balance : 10_000;
      return { cash, positions: [], equity: cash, realizedPnl: 0, fees: 0 };
    },

    async snapshotExecutorSession(account, executorSessionId) {
      return await snapshotOf(account, executorSessionId);
    },

    readState(executorSessionId) {
      const book = books.get(executorSessionId);
      if (book === undefined) return undefined;
      let positionValue = 0;
      const positions = Object.entries(book.positions).map(([key, position]) => {
        const markPrice = book.marks[key] ?? position.avgPrice;
        positionValue += markPrice * position.qty;
        return { ...position, markPrice, notional: Math.abs(position.qty) * markPrice };
      });
      return {
        cash: book.cash,
        orders: orders.state(book),
        positions,
        equity: book.cash + positionValue,
        realizedPnl: book.realizedPnl,
        fees: book.fees,
        seq: book.seq,
        startingEquity: book.startingEquity,
        openedAt: book.openedAt,
      };
    },

    restoreState(executorSessionId, state) {
      const parsed = parseState(state);
      if (parsed !== undefined) {
        orders.restore(parsed, state);
        books.set(executorSessionId, parsed);
      }
    },
  };
}
