// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * FMP 美股的本地模拟盘执行器（`paper:fmp:stock`）。
 *
 * FMP 只提供 **EOD 日线**，所以这里按「收盘价成交」的日线假设记账，不假装有
 * 盘口或日内撮合。规则按美股现金账户来：
 *
 * - 一手 1 股（整数股）；现金账户**不能做空**，卖出数量不能超过持仓。
 * - 佣金为 0（美国主流零售券商）；卖出另收 SEC Section 31 费（$27.80 / $1M
 *   名义）与 FINRA TAF（$0.000166/股，上限 $8.30）。
 * - 没有涨跌停（LULD 熔断不建模）；T+1 结算是券商资金层的事，这里不锁已实现
 *   盈利，只记现金与可再投资金额。
 * - 价格只读本地湖的最后一根已安装日线；没有数据就用 `intent` 的参考价，不偷偷
 *   读实时行情。
 *
 * @module dsh-invest-provider-fmp/host/fmp-paper
 */

import { instrumentKeyOf } from 'dsh-invest/identity';
import type {
  ExecutorScope,
  HoldingView,
  OrderFill,
  OrderForm,
  OrderIntent,
  PaperBar,
  PaperInstrument,
  PaperMarketData,
  TradingAccount,
  TradingExecutor,
} from 'dsh-invest';
import { fmpSymbolOf } from './symbol.ts';

/** SEC Section 31 费率：$27.80 / $1,000,000 名义（卖出）。 */
const SEC_FEE_RATE = 0.0000278;
/** FINRA TAF：$0.000166/股，单笔上限 $8.30（卖出）。 */
const TAF_PER_SHARE = 0.000166;
const TAF_MAX = 8.3;

/** 订单标的的结构化身份；随账本持久化，持仓重建与展示都用它。 */
type InstrumentRef = OrderIntent['instrument'];

/** 一条 Executor Session 的模拟账。 */
interface ExecutorSessionBook {
  cash: number;
  realizedPnl: number;
  fees: number;
  readonly positions: Record<string, { instrument: InstrumentRef; qty: number; avgPrice: number }>;
  /** 每个标的最新 mark；checkpoint 的 equity 用它。 */
  readonly marks: Record<string, number>;
  seq: number;
  readonly startingEquity: number;
  readonly openedAt: number;
}

/** checkpoint 形状；核心只原样存回。 */
interface StateBlob {
  cash: number;
  positions: readonly { instrument: InstrumentRef; qty: number; avgPrice: number; markPrice: number; notional: number }[];
  equity: number;
  realizedPnl: number;
  fees: number;
  seq: number;
  startingEquity: number;
  openedAt: number;
}

/** 一次快照。 */
export interface FmpSnapshot {
  readonly cash: number;
  readonly positions: readonly HoldingView[];
  readonly equity: number;
  readonly realizedPnl: number;
  readonly fees: number;
}

/** 构造参数。 */
export interface FmpPaperOptions {
  readonly scope: ExecutorScope;
  readonly id: string;
  readonly venue: string;
  readonly marketType: string;
  /** 只认这个周期的已安装 bar（FMP 的湖目前是 EOD，传 `1d`）。 */
  readonly timeframe?: string;
  readonly now?: () => number;
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** 一次执行归属的 Executor Session id。 */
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
  const positions: Record<string, { instrument: InstrumentRef; qty: number; avgPrice: number }> = {};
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

/** FMP 模拟盘执行器：`TradingExecutor` + 账目明细。 */
export interface FmpPaperExecutor extends TradingExecutor {
  place(intent: OrderIntent, account: TradingAccount): Promise<OrderFill>;
  snapshot(account: TradingAccount): Promise<FmpSnapshot>;
  snapshotExecutorSession(account: TradingAccount, executorSessionId: string): Promise<FmpSnapshot>;
  readState(executorSessionId: string): unknown;
  restoreState(executorSessionId: string, state: unknown): void;
}

/**
 * 造一个 FMP 美股模拟盘执行器。
 * @param options - 作用域与身份。
 * @returns `TradingExecutor`。
 */
export function createFmpPaperExecutor(options: FmpPaperOptions): FmpPaperExecutor {
  const now = options.now ?? (() => Date.now());
  const data: PaperMarketData | undefined = options.scope.paper;

  /** 意图里的源侧 ticker；缺失即调用方漏填，不能回退去拆 `instrumentId`。 */
  function tickerOfIntent(intent: OrderIntent): string {
    const instrument: OrderIntent['instrument'] | undefined = intent.instrument;
    if (instrument === undefined) throw Object.assign(new Error('instrument-required'), { code: 'rejected' });
    return fmpSymbolOf(instrument.ticker) ?? instrument.ticker;
  }

  const books = new Map<string, ExecutorSessionBook>();

  /** 线上最后一口价；拿不到时 undefined（调用方决定能不能用参考价兜底）。 */
  async function barPriceOf(ticker: string): Promise<number | undefined> {
    if (data === undefined) return undefined;
    try {
      const bar: PaperBar | undefined = await data.bar({
        venue: options.venue,
        marketType: options.marketType,
        exchange: 'us',
        ticker,
        ...(options.timeframe === undefined ? {} : { timeframe: options.timeframe }),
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
      : 100_000;
    const created: ExecutorSessionBook = { cash: startingEquity, realizedPnl: 0, fees: 0, positions: {}, marks: {}, seq: 0, startingEquity, openedAt: now() };
    books.set(executorSessionId, created);
    return created;
  }

  /** 卖出费用：SEC 费 + TAF；买入 0 佣金。 */
  function feeOf(notional: number, qty: number, side: 'buy' | 'sell'): number {
    if (side === 'buy') return 0;
    const sec = notional * SEC_FEE_RATE;
    const taf = Math.min(TAF_MAX, qty * TAF_PER_SHARE);
    const total = sec + taf;
    return Number.isFinite(total) && total > 0 ? total : 0;
  }

  /** 整数股；FMP 的日线是每股报价，不支持碎股。 */
  function sizeOf(instrument: PaperInstrument | undefined, qty: number): { readonly qty: number } | { readonly error: string } {
    const step = instrument?.stepSize !== undefined && instrument.stepSize > 0 ? instrument.stepSize : 1;
    const sized = Number((Math.floor(qty / step + 1e-9) * step).toFixed(6));
    if (!Number.isFinite(sized) || sized <= 0) return { error: 'order-too-small' };
    if (instrument?.minQty !== undefined && sized < instrument.minQty) return { error: 'order-too-small' };
    return { qty: sized };
  }

  function applyFill(book: ExecutorSessionBook, intent: OrderIntent, price: number, at: number): OrderFill {
    const instrument = intent.instrument;
    const key = instrumentKeyOf(instrument);
    const current = book.positions[key];
    const held = current?.qty ?? 0;
    const notional = intent.qty * price;
    const fee = feeOf(notional, intent.qty, intent.side);
    if (intent.side === 'buy') {
      if (notional + fee > book.cash) throw Object.assign(new Error('insufficient-funds'), { code: 'rejected' });
    } else {
      // 现金账户不能做空：卖出不能超过持仓。
      if (intent.qty > held) throw Object.assign(new Error('insufficient-position'), { code: 'rejected' });
    }
    if (intent.side === 'buy') {
      const qty = held + intent.qty;
      book.positions[key] = {
        instrument,
        qty,
        avgPrice: held === 0 ? price : (held * (current?.avgPrice ?? price) + intent.qty * price) / qty,
      };
      book.cash -= notional + fee;
    } else {
      const qty = held - intent.qty;
      book.realizedPnl += (price - (current?.avgPrice ?? price)) * intent.qty;
      book.cash += notional - fee;
      if (qty === 0) delete book.positions[key];
      else book.positions[key] = { instrument, qty, avgPrice: current?.avgPrice ?? price };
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

  async function snapshotOf(account: TradingAccount, executorSessionId: string): Promise<FmpSnapshot> {
    const book = bookOf(account, executorSessionId);
    let unrealized = 0;
    const positions: HoldingView[] = [];
    for (const [key, position] of Object.entries(book.positions)) {
      const mark = await priceOf(position.instrument.ticker, book.marks[key] ?? position.avgPrice);
      book.marks[key] = mark;
      unrealized += (mark - position.avgPrice) * position.qty;
      positions.push({
        instrument: position.instrument,
        qty: position.qty,
        avgPrice: position.avgPrice,
        markPrice: mark,
        notional: Math.abs(position.qty) * mark,
        leverage: 1,
      });
    }
    return { cash: book.cash, positions, equity: book.cash + unrealized, realizedPnl: book.realizedPnl, fees: book.fees };
  }

  return {
    id: options.id,
    venue: options.venue,
    marketType: options.marketType,
    market: 'spot',
    settleCurrency: 'USD',
    accountKind: 'cash',
    supportsLeverage: false,
    supportsShort: false,
    fees: { makerBps: 0, takerBps: 0 },
    ...(options.timeframe === undefined ? {} : { timeframe: options.timeframe }),
    settlementDays: 1,
    description: {
      zh: `美股现金账户模拟盘：T+1 结算、整数股、零佣金${options.timeframe === undefined ? '' : `、只吃 ${options.timeframe}`}`,
      en: `US equities cash-account paper: T+1 settlement, whole shares, zero commission${options.timeframe === undefined ? '' : `, ${options.timeframe} only`}`,
    },
    mode: 'paper',
    modes: ['paper'],
    orderTypes: ['limit', 'market'],
    orderEntryTypes: ['limit', 'market'],
    selectable: true,

    async orderForm(input): Promise<OrderForm> {
      const symbol = fmpSymbolOf(input.ticker);
      if (symbol === undefined) throw Object.assign(new Error('not-covered'), { code: 'not-covered' });
      let instrument: PaperInstrument | undefined;
      try {
        instrument = await data?.instrument({ venue: options.venue, marketType: options.marketType, exchange: 'us', ticker: symbol });
      } catch {
        instrument = undefined;
      }
      const minQty = instrument?.minQty !== undefined && instrument.minQty > 0 ? instrument.minQty : 1;
      const step = instrument?.stepSize !== undefined && instrument.stepSize > 0 ? instrument.stepSize : 1;
      return {
        currency: 'USD',
        entries: [
          { type: 'limit', fields: ['price'] },
          { type: 'market', reference: 'last', fields: [] },
        ],
        quantity: {
          unit: 'share',
          minQty,
          step,
          ...(Number.isInteger(step) ? { precision: 0 } : {}),
          ...(instrument?.minNotional === undefined || !(instrument.minNotional > 0) ? {} : { minNotional: instrument.minNotional }),
        },
        price: {
          ...(instrument?.tickSize === undefined || !(instrument.tickSize > 0) ? {} : { tick: instrument.tickSize }),
        },
        settlement: { days: 1 },
        feeds: ['ticker'],
      };
    },

    async place(intent, account) {
      const book = bookOf(account, sessionIdOf(intent));
      const at = now();
      const reference = intent.type === 'limit' ? intent.limitPrice : intent.referencePrice;
      const barPrice = await barPriceOf(tickerOfIntent(intent));
      if (barPrice === undefined && intent.type === 'limit' && intent.reduceOnly !== true) {
        throw Object.assign(new Error('paper-price-unavailable'), { code: 'rejected' });
      }
      const price = barPrice ?? reference;
      if (!Number.isFinite(price) || price <= 0) throw Object.assign(new Error('price-required'), { code: 'rejected' });
      if (!Number.isFinite(intent.qty) || intent.qty <= 0) throw Object.assign(new Error('qty-invalid'), { code: 'rejected' });
      let instrument: PaperInstrument | undefined;
      try {
        instrument = await data?.instrument({ venue: options.venue, marketType: options.marketType, exchange: 'us', ticker: tickerOfIntent(intent) });
      } catch {
        instrument = undefined;
      }
      const sized = sizeOf(instrument, intent.qty);
      if ('error' in sized) throw Object.assign(new Error(sized.error), { code: 'rejected' });
      return applyFill(book, { ...intent, qty: sized.qty }, price, at);
    },

    async cancel() {
      return false;
    },

    probe: async () => ({ state: 'connected' }),
    reconcile: async () => ({ ok: true }),

    async snapshot(account) {
      const cash = account.balance !== undefined && Number.isFinite(account.balance) && account.balance >= 0 ? account.balance : 100_000;
      return { cash, positions: [], equity: cash, realizedPnl: 0, fees: 0 };
    },

    async snapshotExecutorSession(account, executorSessionId) {
      return await snapshotOf(account, executorSessionId);
    },


    readState(executorSessionId) {
      const book = books.get(executorSessionId);
      if (book === undefined) return undefined;
      let unrealized = 0;
      const positions = Object.entries(book.positions).map(([key, position]) => {
        const markPrice = book.marks[key] ?? position.avgPrice;
        unrealized += (markPrice - position.avgPrice) * position.qty;
        return {
          instrument: position.instrument,
          qty: position.qty,
          avgPrice: position.avgPrice,
          markPrice,
          notional: Math.abs(position.qty) * markPrice,
        };
      });
      const state: StateBlob = {
        cash: book.cash,
        positions,
        equity: book.cash + unrealized,
        realizedPnl: book.realizedPnl,
        fees: book.fees,
        seq: book.seq,
        startingEquity: book.startingEquity,
        openedAt: book.openedAt,
      };
      return state;
    },

    restoreState(executorSessionId, state) {
      const parsed = parseState(state);
      if (parsed !== undefined) books.set(executorSessionId, parsed);
    },
  };
}
