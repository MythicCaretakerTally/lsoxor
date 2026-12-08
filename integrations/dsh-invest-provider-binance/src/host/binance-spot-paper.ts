/**
 * Binance **现货**模拟盘执行器（`paper:binance:spot`）。
 *
 * 与永续执行器是两个独立实现：现货是 quote cash + 多头持仓，没有保证金、没有
 * 杠杆、没有资金费；手续费按现货档 10bps，费用从计价币现金扣。共享的只有
 * 「bar 穿越 / tick-step 取整 / 挂单撮合」这些纯函数（见 `binance-paper-shared.ts`
 * 与 `binance-paper-orders.ts`）。
 *
 * 账本按 Executor Session 记：`readState` 交给核心写进该 Executor Session 的 `checkpoint.json`，
 * 执行器自己不落文件、也不读线上行情（价格与 instrument 都来自湖）。
 *
 * 订单生命週期与线上同接口：限价单可以挂着等价格、条件单/追踪单挂着等触发，
 * `cancel` / `openOrders` / `orderStatus` 都是真的；手续费按 maker/taker 分档。
 *
 * @module dsh-invest-provider-binance/host/binance-spot-paper
 */

import type {
  ExecutorScope,
  HoldingView,
  OrderFill,
  OrderIntent,
  PaperAccountData,
  PaperAccountFees,
  PaperBar,
  PaperMarketData,
  PaperInstrument,
  RestingOrder,
  OrderStatusView,
  TradingAccount,
  TradingExecutor,
} from 'dsh-invest';
import { upstreamTickerOf } from '../shared/market.ts';
import {
  paperCanFillWithoutBar,
  paperInstrumentIdOf,
  paperInstrumentOfFilters,
  paperPriceOf,
  paperRoundPrice,
  paperSizeOrder,
} from './binance-paper-shared.ts';
import type { BinancePaperPublic } from './binance-paper-public.ts';
import {
  accumulateFill,
  matchOnlineOrder,
  matchPaperOrder,
  paperCloseOrder,
  paperConditional,
  paperInstrumentRefOf,
  paperOpenOrderRow,
  paperOrderOf,
  paperOrderStatus,
  paperOrdersBlob,
  paperOpenOrders,
  paperRestingOrder,
  parsePaperOrders,
  type PaperInstrumentRef,
  type PaperOrderBook,
  type PaperOrderState,
} from './binance-paper-orders.ts';
import { intentTickerOf, intentVenueOf } from './intent-instrument.ts';
import { executionError, paperExecutionError } from './execution-error.ts';
import type { SymbolFilters } from './binance-rest.ts';
import { binanceOrderFormOf } from './order-form.ts';

/** 一个现货持仓（只做多）。 */
interface SpotPositionState {
  qty: number;
  avgPrice: number;
}

/** 一条 Executor Session 的现货模拟账。 */
interface SpotExecutorSessionBook extends PaperOrderBook {
  cash: number;
  realizedPnl: number;
  fees: number;
  readonly positions: Record<string, SpotPositionState>;
  seq: number;
  readonly startingEquity: number;
  /** 这本账归哪个账户；账户页不带 Executor Session 时要能找回来。 */
  accountId: string;
  /** 最后一次写账的时间；账户页取最近一本。 */
  touchedAt: number;
}

/** checkpoint 里的形状；核心不解释，只负责原样存回。 */
interface SpotStateBlob {
  cash: number;
  positions: readonly (SpotPositionState & { instrument: PaperInstrumentRef; markPrice: number; notional: number })[];
  positionsValue: number;
  equity: number;
  kind: 'spot';
  realizedPnl: number;
  fees: number;
  seq: number;
  startingEquity: number;
  accountId: string;
  touchedAt: number;
  orders: ReturnType<typeof paperOrdersBlob>['orders'];
  history: ReturnType<typeof paperOrdersBlob>['history'];
}

/** 构造参数。 */
export interface BinanceSpotPaperOptions {
  readonly scope: ExecutorScope;
  readonly id: string;
  readonly venue: string;
  /** 行情湖里的 venue；日线变体用 `binance` 读，身份仍是 `binance-1d`。 */
  readonly dataVenue?: string;
  /** 只认这个周期的已安装 bar（日线执行器传 `1d`）。 */
  readonly timeframe?: string;
  readonly now?: () => number;
  /** 覆盖现货费率（基点）；缺省 Binance VIP0 的 10/10。 */
  readonly fees?: { readonly makerBps?: number; readonly takerBps?: number };
  /** 公开市场数据（exchangeInfo / ticker）；生产装配注入，测试可省。 */
  readonly publicData?: BinancePaperPublic;
  /** 账户级只读数据（费率）；没有时用 options 里的 preset。 */
  readonly accountData?: PaperAccountData;
}

const DEFAULT_FEES = { makerBps: 10, takerBps: 10 } as const;
const MARK_TTL_MS = 5_000;

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function parseState(raw: unknown): { book: SpotExecutorSessionBook; marks: Map<string, number> } {
  const fail = (): never => { throw executionError('venue-error', 'binance-paper-state-corrupt'); };
  if (typeof raw !== 'object' || raw === null) return fail();
  const value = raw as Record<string, unknown>;
  const cash = value['cash'];
  if (!finite(cash)) return fail();
  const positions: Record<string, SpotPositionState> = {};
  const marks = new Map<string, number>();
  if (!Array.isArray(value['positions'])) return fail();
  for (const row of value['positions']) {
    if (typeof row !== 'object' || row === null) return fail();
    const position = row as Record<string, unknown>;
    const instrument = paperInstrumentRefOf(position['instrument']);
    const qty = position['qty'];
    const avgPrice = position['avgPrice'];
    // 旧 checkpoint 只有 `instrumentId`：没有结构化身份就当坏账丢弃。
    // 现货不可能有负持仓：负数量同样当坏文件。
    if (instrument === undefined || !finite(qty) || qty <= 0 || !finite(avgPrice)) return fail();
    const symbol = position['symbol'];
    if (typeof symbol !== 'string' || symbol === '') return fail();
    positions[symbol] = { qty, avgPrice };
    if (finite(position['markPrice']) && position['markPrice'] > 0) marks.set(symbol, position['markPrice']);
  }
  const startingEquity = value['startingEquity'];
  const realizedPnl = value['realizedPnl'];
  const fees = value['fees'];
  const seq = value['seq'];
  let orders: PaperOrderBook;
  try {
    orders = parsePaperOrders(value['orders'], value['history']);
  } catch {
    return fail();
  }
  return {
    book: {
      cash,
      realizedPnl: finite(realizedPnl) ? realizedPnl : 0,
      fees: finite(fees) ? fees : 0,
      positions,
      seq: finite(seq) ? seq : 0,
      startingEquity: finite(startingEquity) ? startingEquity : cash,
      accountId: typeof value['accountId'] === 'string' ? value['accountId'] : '',
      touchedAt: finite(value['touchedAt']) ? value['touchedAt'] : 0,
      ...orders,
    },
    marks,
  };
}

/** 现货模拟盘执行器：`TradingExecutor` + 账目明细。 */
export interface BinanceSpotPaperExecutor extends TradingExecutor {
  place(intent: OrderIntent, account: TradingAccount): Promise<OrderFill | RestingOrder>;
  orderStatus(account: TradingAccount, order: RestingOrder): Promise<OrderStatusView>;
  openOrders(account: TradingAccount): Promise<readonly unknown[]>;
  cancel(account: TradingAccount, clientOrderId: string): Promise<boolean>;
  snapshot(account: TradingAccount): Promise<SpotSnapshot>;
  snapshotExecutorSession(account: TradingAccount, executorSessionId: string): Promise<SpotSnapshot>;
  readState(executorSessionId: string): unknown;
  restoreState(executorSessionId: string, state: unknown): void;
}

/** 一次账户快照。 */
export interface SpotSnapshot {
  readonly cash: number;
  readonly positions: readonly HoldingView[];
  readonly equity: number;
  readonly realizedPnl: number;
  readonly fees: number;
}

/**
 * 造一个 Binance 现货模拟盘执行器。
 * @param options - 工作区作用域与费率。
 * @returns `TradingExecutor`。
 */
export function createBinanceSpotPaperExecutor(options: BinanceSpotPaperOptions): BinanceSpotPaperExecutor {
  const now = options.now ?? (() => Date.now());
  const dataVenue = options.dataVenue ?? options.venue;
  const data: PaperMarketData | undefined = options.scope.paper;
  const fees = {
    makerBps: options.fees?.makerBps ?? DEFAULT_FEES.makerBps,
    takerBps: options.fees?.takerBps ?? DEFAULT_FEES.takerBps,
  };
  const feeRates = new Map<string, PaperAccountFees>();
  const books = new Map<string, SpotExecutorSessionBook>();
  const marks = new Map<string, { readonly at: number; readonly price: number }>();

  function matchOnline(book: SpotExecutorSessionBook, order: PaperOrderState, _account: TradingAccount,
    bar: PaperBar | undefined, immediate: boolean) {
    if (options.timeframe) return undefined;
    return matchOnlineOrder(book, order, data,
      { venue: dataVenue, marketType: 'spot', exchange: 'binance', ticker: order.symbol },
      (pending, price, maker, qty) => applyFill(book, pending, price, now(), maker, qty),
      now, { bar, immediate });
  }

  async function lastBar(ticker: string): Promise<PaperBar | undefined> {
    if (data === undefined) return undefined;
    try {
      return await data.bar({
        venue: dataVenue,
        marketType: 'spot',
        exchange: 'binance',
        ticker,
        ...(options.timeframe === undefined ? {} : { timeframe: options.timeframe }),
      });
    } catch {
      return undefined;
    }
  }

  async function instrumentOf(ticker: string): Promise<PaperInstrument | undefined> {
    const online = options.publicData === undefined
      ? undefined
      : paperInstrumentOfFilters(await options.publicData.filters(ticker));
    if (online !== undefined) return online;
    if (data === undefined) return undefined;
    try {
      return await data.instrument({ venue: dataVenue, marketType: 'spot', exchange: 'binance', ticker });
    } catch {
      return undefined;
    }
  }

  async function markOf(symbol: string, fallback: number): Promise<number> {
    const cached = marks.get(symbol);
    const at = now();
    if (cached !== undefined && at - cached.at < MARK_TTL_MS) return cached.price;
    const online = options.publicData === undefined ? undefined : await options.publicData.markPrice(symbol);
    if (online !== undefined) {
      marks.set(symbol, { at, price: online });
      return online;
    }
    const bar = await lastBar(symbol);
    if (bar === undefined || !Number.isFinite(bar.close) || bar.close <= 0) return cached?.price ?? fallback;
    marks.set(symbol, { at, price: bar.close });
    return bar.close;
  }

  function bookOf(account: TradingAccount, executorSessionId: string): SpotExecutorSessionBook {
    const existing = books.get(executorSessionId);
    if (existing !== undefined) {
      existing.touchedAt = Math.max(existing.touchedAt, now());
      if (existing.accountId === '') existing.accountId = account.id;
      return existing;
    }
    const startingEquity = account.balance !== undefined && Number.isFinite(account.balance) && account.balance >= 0
      ? account.balance
      : 10_000;
    const created: SpotExecutorSessionBook = {
      cash: startingEquity,
      realizedPnl: 0,
      fees: 0,
      positions: {},
      seq: 0,
      startingEquity,
      accountId: account.id,
      touchedAt: now(),
      orders: {},
      history: {},
    };
    books.set(executorSessionId, created);
    return created;
  }

  /** 找某条订单所在的账本（撤单/回查用）。 */
  function bookWithOrder(account: TradingAccount, clientOrderId: string): { book: SpotExecutorSessionBook; order: PaperOrderState } | undefined {
    for (const book of books.values()) {
      if (book.accountId !== '' && book.accountId !== account.id) continue;
      const order = book.orders[clientOrderId] ?? book.history[clientOrderId];
      if (order !== undefined) return { book, order };
    }
    return undefined;
  }

  /** 现货手续费：成交名义 × 基点；挂单成交用 maker 档。 */
  function feeOf(symbol: string, notional: number, maker: boolean): number {
    const rates = feeRates.get(symbol) ?? fees;
    const bps = maker ? rates.makerBps : rates.takerBps;
    return Number.isFinite(bps) && bps > 0 ? notional * (bps / 10_000) : 0;
  }

  function fillOf(book: SpotExecutorSessionBook, order: PaperOrderState): OrderFill {
    return {
      clientOrderId: order.clientOrderId,
      fillId: `${order.clientOrderId}:${book.seq}`,
      accountId: order.accountId,
      instrument: order.instrument,
      side: order.side,
      qty: order.filledQty,
      price: order.fillPrice ?? (order.filledQty > 0 ? order.filledNotional / order.filledQty : order.price),
      notional: order.filledNotional,
      ...(order.feeNotional > 0 ? { feeNotional: order.feeNotional } : {}),
      at: order.filledAt ?? now(),
    };
  }

  function applyFill(
    book: SpotExecutorSessionBook,
    order: PaperOrderState,
    price: number,
    at: number,
    maker: boolean,
    qty = order.qty,
  ): OrderFill {
    const notional = qty * price;
    const symbol = order.symbol;
    const fee = feeOf(symbol, notional, maker);
    const current = book.positions[symbol];
    if (order.side === 'buy' && notional + fee > book.cash) throw paperExecutionError('insufficient-funds');
    if (order.side === 'sell' && (current === undefined || current.qty < qty)) {
      throw paperExecutionError('insufficient-position');
    }
    book.cash = order.side === 'buy' ? book.cash - notional - fee : book.cash + notional - fee;
    if (order.side === 'buy') {
      const held = current?.qty ?? 0;
      const nextQty = held + qty;
      const avgPrice = current === undefined ? price : (current.qty * current.avgPrice + notional) / nextQty;
      book.positions[symbol] = { qty: nextQty, avgPrice };
    } else if (current !== undefined) {
      book.realizedPnl += (price - current.avgPrice) * qty;
      const nextQty = current.qty - qty;
      if (nextQty === 0) delete book.positions[symbol];
      else book.positions[symbol] = { qty: nextQty, avgPrice: current.avgPrice };
    }
    book.fees += fee;
    book.seq += 1;
    book.touchedAt = at;
    // 成交价不是标记价：配了公开数据面时由 markOf 去取 premiumIndex/ticker；
    // 没有公开数据面时才沿用旧口径（最后一根 bar 收盘/成交价）。
    if (options.publicData === undefined) marks.set(symbol, { at, price });
    accumulateFill(book, order, qty, price, notional, fee, at, false);
    return fillOf(book, order);
  }

  async function snapshotOfBook(book: SpotExecutorSessionBook): Promise<SpotSnapshot> {
    let positionsValue = 0;
    const positions: HoldingView[] = [];
    for (const [symbol, position] of Object.entries(book.positions)) {
      if (position.qty === 0) continue;
      const mark = await markOf(symbol, position.avgPrice);
      const notional = position.qty * mark;
      positionsValue += notional;
      positions.push({
        instrument: { venue: options.venue, ticker: paperInstrumentIdOf(symbol), market: 'spot' },
        qty: position.qty,
        avgPrice: position.avgPrice,
        markPrice: mark,
        notional,
      });
    }
    return {
      cash: book.cash,
      positions,
      equity: book.cash + positionsValue,
      realizedPnl: book.realizedPnl,
      fees: book.fees,
    };
  }

  /** 账户页不带 Executor Session 时取最近一本账。 */
  function latestBookOf(account: TradingAccount): SpotExecutorSessionBook | undefined {
    let best: SpotExecutorSessionBook | undefined;
    for (const book of books.values()) {
      if (book.accountId !== '' && book.accountId !== account.id) continue;
      if (best === undefined || book.touchedAt >= best.touchedAt) best = book;
    }
    return best;
  }

  return {
    id: options.id,
    venue: options.venue,
    marketType: 'spot',
    market: 'spot',
    settleCurrency: 'USDT',
    accountKind: 'cash',
    supportsLeverage: false,
    supportsShort: false,
    fees: { makerBps: fees.makerBps, takerBps: fees.takerBps },
    ...(options.timeframe === undefined ? {} : { timeframe: options.timeframe }),
    settlementDays: 0,
    description: {
      zh: `Binance 现货模拟盘：T+0、只做多、可挂限价/条件单${options.timeframe === undefined ? '' : `、只吃 ${options.timeframe}`}`,
      en: `Binance spot paper: T+0, long-only, resting and conditional orders${options.timeframe === undefined ? '' : `, ${options.timeframe} only`}`,
    },
    mode: 'paper',
    modes: ['paper'],
    orderTypes: ['limit', 'market'],
    orderEntryTypes: ['limit', 'market', 'stop-limit', 'stop-market', 'take-profit-limit', 'take-profit-market'],
    timeInForces: ['GTC', 'IOC', 'FOK'],
    postOnly: true,
    selectable: true,

    async orderForm(input) {
      const symbol = upstreamTickerOf({ ticker: input.ticker, market: 'spot' });
      let filters: SymbolFilters = {};
      if (options.publicData !== undefined) {
        filters = await options.publicData.filters(symbol).catch(() => ({} as SymbolFilters));
      }
      return binanceOrderFormOf({
        marketType: 'spot',
        settleCurrency: 'USDT',
        filters,
        entryTypes: ['limit', 'market', 'stop-limit', 'stop-market', 'take-profit-limit', 'take-profit-market'],
        timeInForces: ['GTC', 'IOC', 'FOK'],
        postOnly: true,
        reduceOnly: false,
      });
    },

    async place(intent, account) {
      const prefix = intentVenueOf(intent);
      if (prefix !== undefined && prefix !== dataVenue) {
        throw executionError('not-covered', `history-venue-mismatch: ${intent.instrument.venue}:${intent.instrument.ticker} 不属于 ${dataVenue}`);
      }
      const sessionId = intent.executorSessionId;
      const book = bookOf(account, sessionId);
      const existing = book.orders[intent.clientOrderId] ?? book.history[intent.clientOrderId];
      if (existing !== undefined) {
        if (existing.status === 'open') return paperRestingOrder(existing);
        if (existing.status === 'filled') return fillOf(book, existing);
        throw paperExecutionError('paper-order-closed');
      }

      // 现货账本没有空头：reduce-only 买单永远平不掉东西，与核心旧纸面账同一口径。
      if (intent.reduceOnly === true && intent.side === 'buy') throw paperExecutionError('reduce-only-no-short');
      if (intent.type === 'limit' && (!Number.isFinite(intent.limitPrice) || intent.limitPrice <= 0)) {
        throw paperExecutionError('paper-limit-price-required');
      }
      const ticker = upstreamTickerOf({ ticker: intentTickerOf(intent), market: 'spot' });
      const accountData = options.accountData;
      if (accountData !== undefined && !feeRates.has(ticker)) {
        const online = await accountData.fees(ticker);
        if (online !== undefined) feeRates.set(ticker, online);
      }
      const bar = await lastBar(ticker);
      if (bar !== undefined && (!Number.isFinite(bar.close) || bar.close <= 0)) {
        throw executionError('not-covered', 'history-not-installed');
      }
      const instrument = await instrumentOf(ticker);
      const conditional = paperConditional(intent);
      const reference = intent.type === 'limit' ? intent.limitPrice : paperPriceOf(intent);
      const sizingPrice = intent.type === 'limit'
        ? intent.limitPrice
        : (intent.stopPrice ?? intent.trailingStop?.activationPrice ?? bar?.close ?? reference);
      if (!Number.isFinite(reference) || reference <= 0 || !Number.isFinite(sizingPrice) || sizingPrice <= 0) {
        throw executionError('rejected', 'binance-paper-price-required');
      }
      if (!Number.isFinite(intent.qty) || intent.qty <= 0) {
        throw executionError('rejected', 'binance-paper-qty-invalid');
      }
      const sized = paperSizeOrder(instrument, intent.qty, sizingPrice);
      if ('error' in sized) throw paperExecutionError(sized.error);
      const orderPrice = intent.type === 'limit'
        ? paperRoundPrice(intent.limitPrice, instrument)
        : paperRoundPrice(sizingPrice, instrument);
      const triggerPrice = conditional
        ? paperRoundPrice(intent.stopPrice ?? intent.trailingStop?.activationPrice ?? sizingPrice, instrument)
        : undefined;
      const at = now();
      const order = paperOrderOf(intent, {
        qty: sized.qty,
        price: orderPrice,
        ...(triggerPrice === undefined ? {} : { triggerPrice }),
        at,
        barAt: bar?.at ?? 0,
        market: 'spot',
      });

      const online = await matchOnline(book, order, account, bar, true);
      if (online) return online;
      if (bar !== undefined) {
        const match = matchPaperOrder(order, bar, true);
        if (match.kind === 'reject') throw paperExecutionError(match.reason);
        if (match.kind === 'fill') return applyFill(book, order, match.price, at, match.maker);
        book.orders[order.clientOrderId] = order;
        book.touchedAt = at;
        return paperRestingOrder(order);
      }

      // 没有湖数据：条件单只能挂着等价格；市价/限价按意图价格成交。
      if (conditional) {
        book.orders[order.clientOrderId] = order;
        book.touchedAt = at;
        return paperRestingOrder(order);
      }
      if (intent.postOnly === true && intent.type === 'limit') {
        if (intent.timeInForce === 'IOC') throw paperExecutionError('paper-ioc-not-filled');
        if (intent.timeInForce === 'FOK') throw paperExecutionError('paper-fok-not-filled');
        book.orders[order.clientOrderId] = order;
        book.touchedAt = at;
        return paperRestingOrder(order);
      }
      /*
       * 走到这里只剩「会立即成交」的路径（条件单/postOnly 已经在上面转挂单）。
       * 没有线上 bar 时，限价单不能拿自己的限价当成交价；市价单的 referencePrice
       * 与平仓单仍可兜底。
       */
      if (!paperCanFillWithoutBar(intent)) throw paperExecutionError('paper-price-unavailable');
      return applyFill(book, order, orderPrice, at, false);
    },

    async orderStatus(account, resting) {
      const found = bookWithOrder(account, resting.clientOrderId);
      if (found === undefined) return { status: 'unknown', filledQty: 0, filledNotional: 0 };
      const { book, order } = found;
      if (order.status !== 'open') return paperOrderStatus(order);
      const bar = order.queue ? undefined : await lastBar(order.symbol);
      if (order.status !== 'open') return paperOrderStatus(order);
      try {
        const online = await matchOnline(book, order, account, bar, false);
        if (online || order.queue || !bar) return paperOrderStatus(order);
      } catch (error) {
        if ((error as { code?: string })?.code !== 'rejected') throw error;
        paperCloseOrder(book, order, 'rejected');
        return paperOrderStatus(order);
      }
      const match = matchPaperOrder(order, bar, false);
      if (match.kind === 'reject') {
        paperCloseOrder(book, order, 'rejected');
        return paperOrderStatus(order);
      }
      if (match.kind === 'fill') {
        try {
          applyFill(book, order, match.price, now(), match.maker);
        } catch {
          paperCloseOrder(book, order, 'rejected');
        }
      }
      return paperOrderStatus(order);
    },

    async openOrders(account) {
      const rows: unknown[] = [];
      for (const book of books.values()) {
        if (book.accountId !== '' && book.accountId !== account.id) continue;
        for (const order of paperOpenOrders(book)) rows.push(paperOpenOrderRow(order));
      }
      return rows;
    },

    async cancel(account, clientOrderId) {
      const found = bookWithOrder(account, clientOrderId);
      if (found === undefined || found.order.status !== 'open') return false;
      if (found.order.queue) {
        await matchOnline(found.book, found.order, account, undefined, false);
        if (found.order.status !== 'open') return false;
      }
      paperCloseOrder(found.book, found.order, 'canceled');
      return true;
    },

    probe: async () => ({ state: 'connected' }),
    reconcile: async () => ({ ok: true }),

    async snapshot(account) {
      const book = latestBookOf(account);
      if (book !== undefined) return await snapshotOfBook(book);
      const cash = account.balance !== undefined && Number.isFinite(account.balance) && account.balance >= 0
        ? account.balance
        : 10_000;
      return { cash, positions: [], equity: cash, realizedPnl: 0, fees: 0 };
    },

    async snapshotExecutorSession(account, executorSessionId) {
      return await snapshotOfBook(bookOf(account, executorSessionId));
    },

    readState(executorSessionId) {
      const book = books.get(executorSessionId);
      if (book === undefined) return undefined;
      const positions: SpotStateBlob['positions'] = Object.entries(book.positions).map(([symbol, position]) => {
        const markPrice = marks.get(symbol)?.price ?? position.avgPrice;
        return {
          symbol,
          instrument: { venue: options.venue, ticker: paperInstrumentIdOf(symbol), market: 'spot' },
          qty: position.qty,
          avgPrice: position.avgPrice,
          markPrice,
          notional: position.qty * markPrice,
        };
      });
      const positionsValue = positions.reduce((sum, position) => sum + position.notional, 0);
      const orders = paperOrdersBlob(book);
      const state: SpotStateBlob = {
        cash: book.cash,
        positions,
        positionsValue,
        equity: book.cash + positionsValue,
        kind: 'spot',
        realizedPnl: book.realizedPnl,
        fees: book.fees,
        seq: book.seq,
        startingEquity: book.startingEquity,
        accountId: book.accountId,
        touchedAt: book.touchedAt,
        orders: orders.orders,
        history: orders.history,
      };
      return state;
    },

    restoreState(executorSessionId, state) {
      const parsed = parseState(state);
      books.set(executorSessionId, parsed.book);
      for (const [symbol, price] of parsed.marks) marks.set(symbol, { at: now(), price });
    },
  };
}
