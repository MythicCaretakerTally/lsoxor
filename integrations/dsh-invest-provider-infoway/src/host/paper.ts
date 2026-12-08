// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Infoway 的本地模拟盘执行器(`paper:<venue>:<market>`)。
 *
 * 在线模拟盘只按宿主提供的盘口估算排队。回放没有实时端口，使用冻结窗口的日线。
 *
 * 记账按 Executor Session:`readState` 交给核心写进该 Executor Session 的
 * `checkpoint.json`,执行器自己不落文件。只做多、现金账户;非 A 股和外汇不计手续费,
 * 加密按 10 bps(与 Binance VIP0 的现货档同口径)。
 *
 * @module dsh-invest-provider-infoway/host/paper
 */

import { instrumentKeyOf } from 'dsh-invest/identity';
import type {
  EgressPort,
  ExecutorScope,
  HistoryFacet,
  HoldingView,
  LocalizedText,
  MarketFamily,
  OrderFill,
  OrderIntent,
  PaperBar,
  PaperMarketData,
  PaperMarketRef,
  RestingOrder,
  TradingAccount,
  TradingExecutor,
} from 'dsh-invest';
import {
  createCashPaperExecutor, createFlowOrders, readDepthState,
  isChiNext, isStarMarket, ashareQuantityRuleOf, type CashPaperMarketSession,
} from 'dsh-invest-executor-paper';
import { executionError, paperExecutionError } from './execution-error.ts';

/** 订单标的的结构化身份；随账本持久化，持仓重建与展示都用它。 */
type InstrumentRef = OrderIntent['instrument'];

/** 撮合只吃这个周期(与 `TradingExecutor.timeframe` 一致)。 */
const TIMEFRAME = '1d';
/** 取最近 bar 时往回看多久:覆盖周末与长假。 */
const LOOKBACK_MS = 10 * 86_400_000;
/** mark 的缓存时长:同一秒里下单与快照不会各打一次上游。 */
const MARK_TTL_MS = 30_000;
/** 缺省起始现金(界面在账户上配了 `balance` 就用它)。 */
const DEFAULT_CASH = 100_000;
/** 加密现货的 taker 费率(基点);股票/外汇为 0。 */
const CRYPTO_FEE_BPS = 10;

/** 一个现货持仓(只做多)。 */
interface PaperPosition {
  readonly instrument: InstrumentRef;
  qty: number;
  avgPrice: number;
}

/** 一条 Executor Session 的模拟账。 */
interface PaperBook {
  cash: number;
  realizedPnl: number;
  fees: number;
  readonly positions: Record<string, PaperPosition>;
  /** 每个标的最新 mark;checkpoint 的 equity 用它。 */
  readonly marks: Record<string, number>;
  seq: number;
  readonly startingEquity: number;
  readonly openedAt: number;
}

/** checkpoint 里的形状;核心不解释,只负责原样存回。 */
interface PaperStateBlob {
  kind: 'spot';
  orders: readonly unknown[];
  depthState: ReturnType<typeof readDepthState>;
  cash: number;
  positions: readonly (PaperPosition & { markPrice: number; notional: number })[];
  equity: number;
  realizedPnl: number;
  fees: number;
  seq: number;
  startingEquity: number;
  openedAt: number;
}

/** 一次快照。 */
export interface InfowayPaperSnapshot {
  readonly availableCash?: number;
  readonly frozenCash?: number;
  readonly cash: number;
  readonly positions: readonly HoldingView[];
  readonly equity: number;
  readonly realizedPnl: number;
  readonly fees: number;
}

/** 构造参数。 */
export interface InfowayPaperOptions {
  readonly scope: ExecutorScope;
  readonly id: string;
  readonly venue: string;
  /** 规范市场键(`stock` / `spot` / `fx`)。 */
  readonly marketType: string;
  readonly family: MarketFamily;
  readonly settleCurrency: string;
  /** 独立运行且没有宿主数据面时的日线来源。 */
  readonly history: HistoryFacet;
  /** 展示名(`Infoway 美股`),进执行器说明。 */
  readonly label: LocalizedText;
  readonly now?: () => number;
}

/** 模拟盘执行器。 */
export interface InfowayPaperExecutor extends TradingExecutor {
  place(intent: OrderIntent, account: TradingAccount): Promise<OrderFill | RestingOrder>;
  snapshot(account: TradingAccount): Promise<InfowayPaperSnapshot>;
  snapshotExecutorSession(account: TradingAccount, executorSessionId: string): Promise<InfowayPaperSnapshot>;
  readState(executorSessionId: string): unknown;
  restoreState(executorSessionId: string, state: unknown): void;
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

// 九个市场都声明了盘口。只有回放或独立运行时才没有端口，在线缺帧不能切到日线。
async function flowOf(data: PaperMarketData | undefined, query: PaperMarketRef) {
  if (!data?.orderFlow) return undefined;
  const flow = await data.orderFlow(query);
  return flow?.depth && !flow.depth.stale && !flow.depth.marketClosed ? flow : null;
}

/** 一根可用的 bar:四个价都有限、正数,且 high ≥ low。 */
function validBar(bar: PaperBar | undefined): bar is PaperBar {
  if (bar === undefined) return false;
  const { open, high, low, close } = bar;
  return [open, high, low, close].every((value) => Number.isFinite(value) && value > 0) && high >= low;
}

/**
 * 结构化标的 → 本 venue 的行情 ticker。
 *
 * 只看 `instrument.venue` 与源侧 ticker；别的 venue 的标的是 `not-covered`，
 * 不拿它去问本包的 history。
 */
const VENUE_SUFFIX: Readonly<Record<string, RegExp>> = {
  'infoway.us': /\.US$/i,
  'infoway.hk': /\.HK$/i,
  'infoway.cn': /\.(?:SH|SZ)$/i,
  'infoway.jp': /\.JP$/i,
  'infoway.in': /\.IN$/i,
  'infoway.kr': /\.KS$/i,
  'infoway.tw': /\.TW$/i,
};

function symbolOf(venue: string, instrument: InstrumentRef): { readonly symbol: string } | { readonly error: string } {
  if (instrument.venue.toLowerCase() !== venue.toLowerCase()) return { error: 'history-venue-mismatch' };
  const symbol = instrument.ticker.trim();
  const suffix = VENUE_SUFFIX[venue];
  if (symbol === '' || (suffix !== undefined && !suffix.test(symbol))) return { error: 'history-venue-mismatch' };
  return { symbol };
}

/**
 * 撮合一根 bar。
 *
 * 错误码与 binance / 核心旧 paper 撮合共用同一套词;`place` 再把私有码折成封闭码。
 */
function matchOf(intent: OrderIntent, bar: PaperBar): { readonly price: number } | { readonly error: string } {
  if (intent.type === 'market') {
    if (!Number.isFinite(bar.close) || bar.close <= 0) return { error: 'history-not-installed' };
    return { price: bar.close };
  }
  if (!Number.isFinite(intent.limitPrice) || intent.limitPrice <= 0) return { error: 'paper-limit-price-required' };
  const crossed = intent.side === 'buy' ? bar.low <= intent.limitPrice : bar.high >= intent.limitPrice;
  if (!crossed) return { error: 'paper-limit-not-crossed' };
  return { price: intent.limitPrice };
}

/** checkpoint 的严格解析:坏数据必须抛错,不能静默清空一本可能有仓位的账。 */
function parseState(raw: unknown): PaperBook {
  const fail = (): never => { throw executionError('venue-error', 'infoway-paper-state-corrupt'); };
  if (typeof raw !== 'object' || raw === null) return fail();
  const value = raw as Record<string, unknown>;
  if (value['kind'] !== 'spot') return fail();
  const cash = value['cash'];
  if (!finite(cash) || !Array.isArray(value['positions'])) return fail();
  const positions: Record<string, PaperPosition> = {};
  const marks: Record<string, number> = {};
  for (const row of value['positions']) {
    if (typeof row !== 'object' || row === null) return fail();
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
    // 现货不可能有负持仓:出现就是坏文件。
    if (!finite(qty) || qty <= 0 || !finite(avgPrice)) return fail();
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

/**
 * 造一个 Infoway 模拟盘执行器。
 * @param options - 工作区作用域、身份与 history 切面。
 * @returns `TradingExecutor`。
 */
export function createInfowayPaperExecutor(options: InfowayPaperOptions): InfowayPaperExecutor {
  const now = options.now ?? options.scope.now;
  const data: PaperMarketData | undefined = options.scope.paper;
  const queryOf = (ticker: string) => ({
    venue: options.venue, marketType: options.marketType, exchange: options.venue.split('.').pop() ?? '', ticker,
  });
  const crypto = options.family === 'spot';
  const feeBps = crypto ? CRYPTO_FEE_BPS : 0;
  const quantityStep = crypto ? 0.000001 : 1;
  const minQty = crypto ? 0.000001 : 1;

  const books = new Map<string, PaperBook>();
  /** 按行情 ticker 缓存的最近日线。 */
  const marks = new Map<string, { readonly at: number; readonly bar: PaperBar }>();

  async function barOf(symbol: string): Promise<PaperBar | undefined> {
    if (data !== undefined) {
      const bar = await data.bar({ ...queryOf(symbol), timeframe: TIMEFRAME }).catch(() => undefined);
      return validBar(bar) ? bar : undefined;
    }
    const cached = marks.get(symbol);
    const at = now();
    if (cached !== undefined && at - cached.at < MARK_TTL_MS) return cached.bar;
    try {
      // 宿主的出站面返回 `{ status, json() }`;history 切面要的是 `{ status, body }`。
      const egress = await options.scope.egress();
      const port: EgressPort = {
        async fetchJson(url, init) {
          const response = await egress(url, init);
          let body: unknown;
          try {
            body = await response.json();
          } catch {
            body = undefined;
          }
          return { status: response.status, body };
        },
      };
      const page = await options.history.fetch({
        series: { venue: options.venue, family: options.family, symbol, timeframe: TIMEFRAME },
        from: at - LOOKBACK_MS,
        to: at,
        limit: 2,
      }, port);
      const last = page.bars.at(-1);
      if (last === undefined) return cached?.bar;
      const bar: PaperBar = {
        at: last.eventTime,
        open: last.open,
        high: last.high,
        low: last.low,
        close: last.close,
      };
      if (!validBar(bar)) return cached?.bar;
      marks.set(symbol, { at, bar });
      return bar;
    } catch {
      // 缺 Key / 限速 / 网络:退回缓存;没有缓存时由 `place` 用委托价降级。
      return cached?.bar;
    }
  }

  async function markOf(instrument: InstrumentRef, fallback: number): Promise<number> {
    const located = symbolOf(options.venue, instrument);
    if ('error' in located) return fallback;
    const bar = await barOf(located.symbol);
    return bar !== undefined && bar.close > 0 ? bar.close : fallback;
  }

  function bookOf(account: TradingAccount, executorSessionId: string): PaperBook {
    const existing = books.get(executorSessionId);
    if (existing !== undefined) return existing;
    const startingEquity = account.balance !== undefined && Number.isFinite(account.balance) && account.balance >= 0
      ? account.balance
      : DEFAULT_CASH;
    const created: PaperBook = {
      cash: startingEquity,
      realizedPnl: 0,
      fees: 0,
      positions: {},
      marks: {},
      seq: 0,
      startingEquity,
      openedAt: now(),
    };
    books.set(executorSessionId, created);
    return created;
  }

  /** 手续费:股票/外汇 0,加密 taker 10 bps。 */
  function feeOf(notional: number): number {
    if (feeBps <= 0) return 0;
    const fee = notional * (feeBps / 10_000);
    return Number.isFinite(fee) && fee > 0 ? fee : 0;
  }

  /** 按 step 向下取整:宁可少买,不能报一个账户买不起的数量。 */
  function sizeOf(qty: number): number {
    if (!Number.isFinite(qty) || qty <= 0) throw paperExecutionError('qty-invalid');
    const sized = Number((Math.floor(qty / quantityStep + 1e-9) * quantityStep).toFixed(6));
    if (!Number.isFinite(sized) || sized <= 0) throw paperExecutionError('order-too-small');
    if (sized < minQty) throw paperExecutionError('order-too-small');
    return sized;
  }

  function applyFill(book: PaperBook, intent: OrderIntent, price: number, at: number): OrderFill {
    const instrument = intent.instrument;
    const key = instrumentKeyOf(instrument);
    const current = book.positions[key];
    const held = current?.qty ?? 0;
    const notional = intent.qty * price;
    const fee = feeOf(notional);

    if (intent.side === 'buy') {
      if (intent.reduceOnly === true) throw paperExecutionError('reduce-only-no-short');
      if (notional + fee > book.cash + 1e-9) throw paperExecutionError('insufficient-funds');
      const qty = held + intent.qty;
      const avgPrice = held === 0 || current === undefined
        ? price
        : (held * current.avgPrice + notional) / qty;
      book.positions[key] = { instrument, qty, avgPrice };
      book.cash -= notional + fee;
    } else {
      if (current === undefined || held < intent.qty) throw paperExecutionError('insufficient-position');
      book.realizedPnl += (price - current.avgPrice) * intent.qty;
      book.cash += notional - fee;
      const qty = held - intent.qty;
      if (qty <= 0) delete book.positions[key];
      else book.positions[key] = { instrument: current.instrument, qty, avgPrice: current.avgPrice };
    }

    book.marks[key] = price;
    book.fees += fee;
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
      ...(fee > 0 ? { feeNotional: fee } : {}),
      at,
    };
  }

  function orderCost(intent: OrderIntent, price: number, qty: number): number {
    return intent.side === 'buy' ? price * qty + feeOf(price * qty) : qty;
  }

  const orders = createFlowOrders({
    books, now,
    read: async (ticker) => {
      if (!data?.orderFlow) return undefined;
      const query = queryOf(ticker);
      const session = await data.session?.(query, now());
      if (session && !session.open) return null;
      return flowOf(data, query);
    },
    fill: (book, intent, price) => applyFill(book, intent, price, now()),
    available: (book, intent) => intent.side === 'buy'
      ? book.cash : book.positions[instrumentKeyOf(intent.instrument)]?.qty ?? 0,
    cost: orderCost,
  });

  async function snapshotOf(account: TradingAccount, executorSessionId: string): Promise<InfowayPaperSnapshot> {
    const book = bookOf(account, executorSessionId);
    let frozenCash = 0;
    const frozen = new Map<string, number>();
    for (const order of orders.state(book)) {
      if (order.status !== 'open') continue;
      const cost = orderCost(order.intent, order.price, order.qty - order.filledQty);
      if (order.side === 'buy') frozenCash += cost;
      else {
        const key = instrumentKeyOf(order.intent.instrument);
        frozen.set(key, (frozen.get(key) ?? 0) + cost);
      }
    }
    let positionsValue = 0;
    const positions: HoldingView[] = [];
    for (const [key, position] of Object.entries(book.positions)) {
      const mark = await markOf(position.instrument, book.marks[key] ?? position.avgPrice);
      book.marks[key] = mark;
      const notional = position.qty * mark;
      positionsValue += notional;
      const frozenQty = frozen.get(key) ?? 0;
      positions.push({
        ...(data?.orderFlow ? { frozenQty, sellableQty: Math.max(0, position.qty - frozenQty) } : {}),
        instrument: position.instrument,
        qty: position.qty,
        avgPrice: position.avgPrice,
        markPrice: mark,
        notional,
      });
    }
    return {
      cash: book.cash,
      frozenCash,
      availableCash: Math.max(0, book.cash - frozenCash),
      positions,
      equity: book.cash + positionsValue,
      realizedPnl: book.realizedPnl,
      fees: book.fees,
    };
  }

  return {
    id: options.id,
    venue: options.venue,
    marketType: options.marketType,
    market: 'spot',
    settleCurrency: options.settleCurrency,
    accountKind: 'cash',
    supportsLeverage: false,
    supportsShort: false,
    fees: { makerBps: feeBps, takerBps: feeBps },
    timeframe: TIMEFRAME,
    settlementDays: options.family === 'stock' ? 1 : 0,
    description: {
      zh: `${options.label.zh} 模拟盘：${data?.orderFlow ? '按盘口估算排队' : '按日线撮合'}、只做多${feeBps > 0 ? `、手续费 ${String(feeBps)} bps` : '、不计手续费'}`,
      en: `${options.label.en} paper: ${data?.orderFlow ? 'estimated queue from depth' : 'daily bars'}, long-only${feeBps > 0 ? `, ${String(feeBps)} bps fee` : ', no fees'}`,
    },
    mode: 'paper',
    modes: ['paper'],
    orderTypes: ['limit', 'market'],
    selectable: true,

    async place(intent, account) {
      const sessionId = intent.executorSessionId === '' ? 'default' : intent.executorSessionId;
      const book = bookOf(account, sessionId);
      const at = now();
      const located = symbolOf(options.venue, intent.instrument);
      if ('error' in located) throw paperExecutionError(located.error);

      if (intent.instrument.market !== undefined && intent.instrument.market !== options.marketType) {
        throw paperExecutionError('history-venue-mismatch');
      }
      if ((crypto && !/^[A-Z0-9]+USDT$/.test(located.symbol)) ||
          (options.family === 'fx' && !/^[A-Z]{3}USD(?:_S)?$/.test(located.symbol))) {
        throw executionError('not-covered', 'paper-quote-currency-mismatch');
      }

      const qty = sizeOf(intent.qty);
      const adjusted: OrderIntent = qty === intent.qty ? intent : { ...intent, qty };
      const result = await orders.place(book, adjusted, account);
      if (result !== undefined) return result;
      const bar = await barOf(located.symbol);
      let price: number;
      if (bar !== undefined) {
        const matched = matchOf(intent, bar);
        if ('error' in matched) throw paperExecutionError(matched.error);
        price = matched.price;
      } else {
        /*
         * 数据面暂时不可用(缺 Key / 限速 / 网络 / 这段没有 bar):市价单用委托里
         * 的参考价兜底；限价单不能拿自己的限价当成交价，直接拒；平仓单放行。
         */
        const fallback = intent.type === 'limit' ? intent.limitPrice : intent.referencePrice;
        if (!Number.isFinite(fallback) || fallback <= 0) throw paperExecutionError('price-required');
        if (intent.type === 'limit' && intent.reduceOnly !== true) {
          throw paperExecutionError('paper-price-unavailable');
        }
        price = fallback;
      }
      return applyFill(book, adjusted, price, at);
    },

    cancel: orders.cancel,
    orderStatus: orders.orderStatus,
    openOrders: orders.openOrders,

    probe: async () => ({ state: 'connected' }),
    reconcile: async () => ({ ok: true }),

    async snapshot(account) {
      const cash = account.balance !== undefined && Number.isFinite(account.balance) && account.balance >= 0
        ? account.balance
        : DEFAULT_CASH;
      return { cash, positions: [], equity: cash, realizedPnl: 0, fees: 0 };
    },

    async snapshotExecutorSession(account, executorSessionId) {
      return await snapshotOf(account, executorSessionId);
    },

    readState(executorSessionId) {
      const book = books.get(executorSessionId);
      if (book === undefined) return undefined;
      let positionsValue = 0;
      const positions: PaperStateBlob['positions'] = Object.entries(book.positions).map(([key, position]) => {
        const markPrice = book.marks[key] ?? position.avgPrice;
        const notional = position.qty * markPrice;
        positionsValue += notional;
        return { instrument: position.instrument, qty: position.qty, avgPrice: position.avgPrice, markPrice, notional };
      });
      const state: PaperStateBlob = {
        kind: 'spot',
        orders: orders.state(book),
        depthState: readDepthState(book),
        cash: book.cash,
        positions,
        equity: book.cash + positionsValue,
        realizedPnl: book.realizedPnl,
        fees: book.fees,
        seq: book.seq,
        startingEquity: book.startingEquity,
        openedAt: book.openedAt,
      };
      return state;
    },

    restoreState(executorSessionId, state) {
      const book = parseState(state);
      orders.restore(book, state);
      books.set(executorSessionId, book);
    },
  };
}

/** 构造参数：A 股专用模拟盘（`paper:infoway.cn:stock`）。 */
export interface InfowayCnPaperOptions {
  readonly scope: ExecutorScope;
  readonly id: string;
  readonly venue: string;
  readonly marketType: string;
  readonly history: HistoryFacet;
  readonly label: LocalizedText;
  readonly now?: () => number;
}

/**
 * Infoway 的 A 股模拟盘：规则、T+1、整手与费用走核心现金账户引擎。
 *
 * 与通用 `createInfowayPaperExecutor` 的差别全部是 A 股规则：100 股一手、T+1、
 * 涨跌停按板块、佣金/印花税/过户费。日线提供昨收，开市后按盘口逐档成交。
 * @param options - 身份、history 切面与时钟。
 * @returns `TradingExecutor`。
 */
export function createInfowayCnPaperExecutor(options: InfowayCnPaperOptions): TradingExecutor {
  const quantityStep = 100;
  const data = options.scope.paper;
  const queryOf = (ref: { exchange: string; code: string }) => ({
    venue: options.venue, marketType: options.marketType, exchange: ref.exchange, ticker: ref.code,
  });

  function located(intent: OrderIntent): { symbol: string } | undefined {
    if (intent.instrument.market !== undefined && intent.instrument.market !== options.marketType) return undefined;
    const found = symbolOf(options.venue, intent.instrument);
    return 'error' in found ? undefined : found;
  }

  async function barOfSymbol(symbol: string): Promise<PaperBar | undefined> {
    const at = options.now?.() ?? Date.now();
    try {
      const egress = await options.scope.egress();
      const port: EgressPort = {
        async fetchJson(url, init) {
          const response = await egress(url, init);
          let body: unknown;
          try {
            body = await response.json();
          } catch {
            body = undefined;
          }
          return { status: response.status, body };
        },
      };
      const page = await options.history.fetch({
        series: { venue: options.venue, family: 'stock', symbol, timeframe: TIMEFRAME },
        from: at - LOOKBACK_MS,
        to: at,
        limit: 2,
      }, port);
      const last = page.bars.at(-1);
      const previous = page.bars.at(-2);
      if (last === undefined) return undefined;
      const bar: PaperBar = {
        at: last.eventTime, open: last.open, high: last.high, low: last.low, close: last.close,
        ...(previous === undefined || !(previous.close > 0) ? {} : { prevClose: previous.close }),
      };
      return validBar(bar) ? bar : undefined;
    } catch {
      // 没有盘口且没有日线时，现金账户引擎拒绝市价单。
      return undefined;
    }
  }

  /** 板块幅度：创业板/科创板 20%、北交所 30%、其余 10%。ST 无名称，按板块。 */
  function limitBpsOf(symbol: string, listedAt: number | undefined, now: number): number | undefined {
    const code = symbol.replace(/\.(?:SH|SZ)$/i, '');
    if (listedAt !== undefined && now - listedAt < 5 * 86_400_000 && (isStarMarket(code) || isChiNext(code))) return undefined;
    if (/^(?:4|8|92)/.test(code)) return 3_000;
    if (/^(?:300|301|688|689)/.test(code)) return 2_000;
    return 1_000;
  }

  return createCashPaperExecutor({
    scope: options.scope,
    id: options.id,
    venue: options.venue,
    marketType: options.marketType,
    settleCurrency: 'CNY',
    rules: {
      missingBar: options.venue === 'infoway.cn' ? 'reject' : 'reference',
      instrumentErrorLabel: 'infoway-paper-instrument-invalid',
      lotSize: quantityStep,
      t1: true,
      priceLimitBps: 1_000,
      priceLimitBpsOf: (ref, _name, listedAt) => limitBpsOf(ref.code, listedAt, options.now?.() ?? Date.now()),
      quantityRuleOf: (ref) => ashareQuantityRuleOf(ref.code),
      fee: {
        commissionBps: 3, commissionMin: 5, transferBps: 0.1, stampDutyBps: 5, stampDutyOnSellOnly: true,
        handlingBps: 0.341, regulatoryBps: 0.2,
      },
    },
    instrumentOf: (intent) => {
      const found = located(intent);
      return found === undefined ? undefined : { key: `${options.venue}:${found.symbol}`, code: found.symbol, exchange: found.symbol.slice(-2).toLowerCase() };
    },
    barOf: async (ref) => {
      if (!data) return barOfSymbol(ref.code);
      const bar = await data.bar({ ...queryOf(ref), timeframe: TIMEFRAME });
      return validBar(bar) ? bar : undefined;
    },
    flowOf: (ref) => flowOf(data, queryOf(ref)),
    sessionOf: async (ref): Promise<CashPaperMarketSession | undefined> =>
      data?.session?.(queryOf(ref), options.now?.() ?? options.scope.now()),
    refOfKey: (key) => {
      const symbol = key.startsWith(`${options.venue}:`) ? key.slice(options.venue.length + 1) : key;
      return /\.(?:SH|SZ)$/i.test(symbol)
        ? { key: `${options.venue}:${symbol}`, code: symbol, exchange: symbol.slice(-2).toLowerCase() }
        : undefined;
    },
    label: {
      zh: options.label.zh + (data?.orderFlow ? ' 模拟盘（盘口估算排队）' : ' 模拟盘（日线撮合）'),
      en: options.label.en + (data?.orderFlow ? ' paper (estimated depth queue)' : ' paper (daily bars)'),
    },
    ...(options.now === undefined ? {} : { now: options.now }),
  });
}
