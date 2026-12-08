// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * CCXT 的本地模拟盘执行器（`paper:ccxt.<exchange>:<market>`）。
 *
 * 行情只读本地湖：湖里的 symbol 是 `encodeURIComponent(unified)`（`BTC%2FUSDT`），
 * 而交易面用 unified symbol（`BTC/USDT`）——执行器在取证时自己编码，和湖驱动
 * 写盘时的 `encodeLakeSymbol` 是同一套映射。
 *
 * 两种市场分开记账：
 * - `spot`：计价币现金 + 多头持仓；买入付名义 + 手续费，卖出收名义 − 手续费；
 * - 永续（`linear-*` / `inverse-*`）：结算币钱包 + 有符号持仓 + 保证金；手续费按
 *   名义收，盈亏和资金费按正向或反向合约的乘数与结算币计算。
 *
 * 费率按交易所的公开 taker 档位取一个快照（见 {@link PAPER_FEE_BPS}）；没有
 * 条目的长尾交易所用 10 bps 的保守默认，而不是零费。
 *
 * @module dsh-invest-provider-ccxt/host/paper
 */

import { quoteAmount } from './amount.ts';
import { createFlowOrders } from 'dsh-invest-executor-paper';
import { ccxtOrderFormOf } from './order-form.ts';
import type {
  ExecutorScope,
  HoldingView,
  OrderFill,
  OrderIntent,
  RestingOrder,
  PaperAccountData,
  PaperBar,
  PaperInstrument,
  PaperMarketData,
  TradingAccount,
  TradingExecutor,
} from 'dsh-invest';
import type { CcxtPaperPublic } from './paper-public.ts';

/** 公开 taker 费率（基点）的快照；长尾缺省 10 bps。 */
export const PAPER_FEE_BPS: Readonly<Record<string, number>> = {
  coinbase: 60,
  kraken: 26,
  okx: 10,
  bybit: 10,
  hyperliquid: 4.5,
  polymarket: 10,
};

/** 长尾交易所的保守默认费率。 */
export const DEFAULT_FEE_BPS = 10;

/** 一次构造。 */
export interface CcxtPaperOptions {
  readonly scope: ExecutorScope;
  readonly id: string;
  /** 执行器身份（`ccxt.<exchange>`）。 */
  readonly venue: string;
  /** 市场键（`spot` / `linear-usdt` / …）。 */
  readonly market: string;
  readonly now?: () => number;
  /** 公开市场数据（markets / mark / funding）；生产装配注入，测试可省。 */
  readonly publicData?: CcxtPaperPublic;
  /** 账户级只读数据（费率/杠杆）；没有时用内置 preset。 */
  readonly accountData?: PaperAccountData;
}

interface SpotPosition {
  qty: number;
  avgPrice: number;
}

interface PerpPosition {
  qty: number;
  avgPrice: number;
  leverage: number;
}

/** checkpoint 与快照里的结构化标的；交易面对它的唯一身份来源。 */
type InstrumentRef = OrderIntent['instrument'];

interface ExecutorSessionBook {
  cash: number;
  realizedPnl: number;
  fees: number;
  funding: number;
  readonly spot: Record<string, SpotPosition>;
  readonly perp: Record<string, PerpPosition>;
  readonly marks: Record<string, number>;
  readonly fundingAt: Record<string, number>;
  readonly checkedAt: Record<string, number>;
  /** 每个标的每张合约的 USD 价值；反向合约必填，现货/线性为 1。 */
  readonly contractSizes: Record<string, number>;
  seq: number;
  readonly startingEquity: number;
  readonly openedAt: number;
}

interface StateBlob {
  orders?: readonly unknown[];
  cash: number;
  positions: readonly { instrument: InstrumentRef; qty: number; avgPrice: number; leverage?: number; markPrice: number; notional: number }[];
  equity: number;
  realizedPnl: number;
  fees: number;
  funding: number;
  contractSizes?: Record<string, number>;
  seq: number;
  startingEquity: number;
  openedAt: number;
}

/** 一次快照。 */
export interface CcxtSnapshot {
  readonly cash: number;
  readonly positions: readonly HoldingView[];
  readonly equity: number;
  readonly realizedPnl: number;
  readonly fees: number;
  readonly funding?: number;
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** 湖里的 symbol；与 `encodeLakeSymbol` 同一映射。 */
function lakeSymbolOf(symbol: string): string {
  return encodeURIComponent(symbol);
}

function sessionIdOf(intent: OrderIntent): string {
  const raw = intent as unknown as { executorSessionId?: unknown };
  if (typeof raw.executorSessionId === 'string' && raw.executorSessionId !== '') return raw.executorSessionId;
  return 'default';
}

function parseState(raw: unknown, derivative: boolean): ExecutorSessionBook | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const value = raw as Record<string, unknown>;
  const cash = value['cash'];
  if (!finite(cash) || !Array.isArray(value['positions'])) return undefined;
  const spot: Record<string, SpotPosition> = {};
  const perp: Record<string, PerpPosition> = {};
  const marks: Record<string, number> = {};
  const fundingAt: Record<string, number> = {};
  const checkedAt: Record<string, number> = {};
  const contractSizes: Record<string, number> = {};
  for (const [symbol, size] of Object.entries(typeof value['contractSizes'] === 'object' && value['contractSizes'] !== null ? value['contractSizes'] as Record<string, unknown> : {})) {
    if (finite(size) && size > 0) contractSizes[symbol] = size;
  }
  for (const [symbol, at] of Object.entries(typeof value['fundingAt'] === 'object' && value['fundingAt'] !== null ? value['fundingAt'] as Record<string, unknown> : {})) {
    if (finite(at)) fundingAt[symbol] = at;
  }
  for (const [symbol, at] of Object.entries(typeof value['checkedAt'] === 'object' && value['checkedAt'] !== null ? value['checkedAt'] as Record<string, unknown> : {})) {
    if (finite(at)) checkedAt[symbol] = at;
  }
  for (const row of value['positions']) {
    if (typeof row !== 'object' || row === null) continue;
    const position = row as Record<string, unknown>;
    // 旧记录只有 instrumentId：没有结构化身份就丢弃，不再回退拆字符串。
    const rawInstrument = position['instrument'];
    if (typeof rawInstrument !== 'object' || rawInstrument === null) continue;
    const instrumentRow = rawInstrument as Record<string, unknown>;
    const venue = instrumentRow['venue'];
    const ticker = instrumentRow['ticker'];
    if (typeof venue !== 'string' || typeof ticker !== 'string' || venue === '' || ticker === '') continue;
    const qty = position['qty'];
    const avgPrice = position['avgPrice'];
    if (!finite(qty) || qty === 0 || !finite(avgPrice)) return undefined;
    if (derivative) perp[ticker] = { qty, avgPrice, leverage: finite(position['leverage']) ? position['leverage'] : 1 };
    else spot[ticker] = { qty, avgPrice };
    if (finite(position['markPrice']) && position['markPrice'] > 0) marks[ticker] = position['markPrice'];
  }
  return {
    cash,
    realizedPnl: finite(value['realizedPnl']) ? value['realizedPnl'] : 0,
    fees: finite(value['fees']) ? value['fees'] : 0,
    funding: finite(value['funding']) ? value['funding'] : 0,
    spot,
    perp,
    marks,
    fundingAt,
    checkedAt,
    contractSizes,
    seq: finite(value['seq']) ? value['seq'] : 0,
    startingEquity: finite(value['startingEquity']) ? value['startingEquity'] : cash,
    openedAt: finite(value['openedAt']) ? value['openedAt'] : 0,
  };
}

/** CCXT 模拟盘执行器。 */
export interface CcxtPaperExecutor extends TradingExecutor {
  place(intent: OrderIntent, account: TradingAccount): Promise<OrderFill | RestingOrder>;
  snapshot(account: TradingAccount): Promise<CcxtSnapshot>;
  snapshotExecutorSession(account: TradingAccount, executorSessionId: string): Promise<CcxtSnapshot>;
  snapshotExecutorSession(account: TradingAccount, executorSessionId: string): Promise<CcxtSnapshot>;
  readState(executorSessionId: string): unknown;
  restoreState(executorSessionId: string, state: unknown): void;
}

/**
 * 造一个 CCXT 模拟盘执行器。
 * @param options - 作用域、身份与市场。
 * @returns `TradingExecutor`。
 */
export function createCcxtPaperExecutor(options: CcxtPaperOptions): CcxtPaperExecutor {
  const now = options.now ?? (() => Date.now());
  const data: PaperMarketData | undefined = options.scope.paper;
  const books = new Map<string, ExecutorSessionBook>();
  const derivative = options.market !== 'spot';
  const inverse = options.market.startsWith('inverse');
  const exchangeId = options.venue.includes('.') ? options.venue.split('.').pop() ?? '' : options.venue;
  const feeBps = PAPER_FEE_BPS[exchangeId] ?? DEFAULT_FEE_BPS;
  const MAX_LEVERAGE = 125;
  const feeBpsBySymbol = new Map<string, number>();
  const maxLeverageBySymbol = new Map<string, number>();

  /** 账本按 unified symbol 存仓位；结构化身份由执行器的 venue + 市场键还原。 */
  function instrumentOfSymbol(symbol: string): InstrumentRef {
    return { venue: options.venue, ticker: symbol, market: options.market };
  }

  /** 线上最后一口价；拿不到时 undefined（调用方决定能不能用参考价兜底）。 */
  async function barPriceOf(symbol: string): Promise<number | undefined> {
    if (data === undefined) return undefined;
    try {
      const bar: PaperBar | undefined = await data.bar({
        venue: options.venue,
        marketType: options.market,
        exchange: exchangeId,
        ticker: lakeSymbolOf(symbol),
      });
      if (bar !== undefined && Number.isFinite(bar.close) && bar.close > 0) return bar.close;
    } catch {
      // 行情面暂时不可用：由调用方决定降级方式。
    }
    return undefined;
  }

  /** 估值用的价格：公开 mark price 优先，拿不到才用最后一根 bar / fallback。 */
  async function priceOf(symbol: string, fallback: number): Promise<number> {
    const mark = options.publicData === undefined ? undefined : await options.publicData.markPrice(symbol);
    return mark ?? (await barPriceOf(symbol)) ?? fallback;
  }

  /** 合约规格：公开 markets 优先，拿不到才回落到宿主的 instrument 面。 */
  async function instrumentOf(symbol: string): Promise<PaperInstrument | undefined> {
    const online = options.publicData === undefined ? undefined : await options.publicData.instrument(symbol);
    if (online !== undefined) return online;
    try {
      return await data?.instrument({
        venue: options.venue,
        marketType: options.market,
        exchange: exchangeId,
        ticker: lakeSymbolOf(symbol),
      });
    } catch {
      return undefined;
    }
  }

  /** 每个标的只提醒一次：线上资金费不可用，保留游标等下轮。 */
  const fundingWarned = new Set<string>();
  function warnFundingOnce(symbol: string, reason: string): void {
    if (fundingWarned.has(symbol)) return;
    fundingWarned.add(symbol);
    options.scope.warn?.(`[ccxt-paper] ${symbol} 有持仓但${reason}，跳过这次资金费结算（检查线上资金费能力）`);
  }

  /**
   * 把游标之后、`at` 之前的资金费入账。
   *
   * 只在永续上调用；结算金额沿用本执行器的线性名义口径（`qty × contractSize × mark × rate`），
   * 与它自己的保证金/盈亏算法一致。读不到记录时保留游标，下轮重试。
   */
  async function settleFunding(book: ExecutorSessionBook, at: number): Promise<void> {
    if (!derivative || options.publicData === undefined) return;
    for (const [symbol, position] of Object.entries(book.perp)) {
      if (position.qty === 0) continue;
      const checkedAt = book.checkedAt[symbol] ?? 0;
      if (at - checkedAt < 60_000) continue;
      const cursor = book.fundingAt[symbol];
      if (cursor === undefined) {
        book.fundingAt[symbol] = at;
        book.checkedAt[symbol] = at;
        continue;
      }
      if (at <= cursor) {
        book.checkedAt[symbol] = at;
        continue;
      }
      let records: readonly { readonly at: number; readonly rate: number; readonly markPrice?: number }[] | undefined;
      try {
        records = await options.publicData.funding(symbol, cursor, at);
      } catch {
        warnFundingOnce(symbol, '资金费读取失败');
        book.checkedAt[symbol] = at;
        continue;
      }
      if (records === undefined) {
        warnFundingOnce(symbol, '资金费数据不可用');
        book.checkedAt[symbol] = at;
        continue;
      }
      if (records.length === 0) {
        book.fundingAt[symbol] = at;
        book.checkedAt[symbol] = at;
        continue;
      }
      const fallbackMark = await priceOf(symbol, position.avgPrice);
      let lastSettled = cursor;
      for (const record of [...records].sort((left, right) => left.at - right.at)) {
        if (record.at <= lastSettled || record.at > at || !Number.isFinite(record.rate)) continue;
        const mark = record.markPrice !== undefined && record.markPrice > 0 ? record.markPrice : fallbackMark;
        const amount = inverse
          ? position.qty * (book.contractSizes[symbol] ?? 1) * record.rate / mark
          : position.qty * (book.contractSizes[symbol] ?? 1) * mark * record.rate;
        if (Number.isFinite(amount) && amount !== 0) {
          // 正费率多头付、空头收：qty 的符号已经包含方向。
          book.cash -= amount;
          book.funding += amount;
        }
        lastSettled = record.at;
      }
      book.fundingAt[symbol] = lastSettled;
      book.checkedAt[symbol] = at;
    }
  }

  function bookOf(account: TradingAccount, executorSessionId: string): ExecutorSessionBook {
    const existing = books.get(executorSessionId);
    if (existing !== undefined) return existing;
    const startingEquity = account.balance !== undefined && Number.isFinite(account.balance) && account.balance >= 0
      ? account.balance
      : 10_000;
    const created: ExecutorSessionBook = {
      cash: startingEquity,
      realizedPnl: 0,
      fees: 0,
      funding: 0,
      spot: {},
      perp: {},
      marks: {},
      fundingAt: {},
      checkedAt: {},
      contractSizes: {},
      seq: 0,
      startingEquity,
      openedAt: now(),
    };
    books.set(executorSessionId, created);
    return created;
  }

  /** 手续费：线性/现货收计价币，反向收结算币（USD 名义 / 价格）。 */
  function feeOf(symbol: string, notionalUsd: number, price: number): number {
    const bps = feeBpsBySymbol.get(symbol) ?? feeBps;
    const fee = inverse
      ? (notionalUsd * (bps / 10_000)) / price
      : notionalUsd * (bps / 10_000);
    return Number.isFinite(fee) && fee > 0 ? fee : 0;
  }

  function sizeOf(
    instrument: PaperInstrument | undefined,
    qty: number,
    price: number,
    contractSize: number,
  ): { qty: number } | { error: string } {
    const step = instrument?.stepSize !== undefined && instrument.stepSize > 0 ? instrument.stepSize : undefined;
    const sized = step === undefined ? qty : Number((Math.floor(qty / step + 1e-9) * step).toFixed(12));
    if (!Number.isFinite(sized) || sized <= 0) return { error: 'order-too-small' };
    if (instrument?.minQty !== undefined && sized < instrument.minQty) return { error: 'order-too-small' };
    if (instrument?.minNotional !== undefined && instrument.minNotional > 0) {
      const notional = inverse ? sized * contractSize : sized * contractSize * price;
      if (notional < instrument.minNotional) return { error: 'order-too-small' };
    }
    return { qty: sized };
  }

  function applySpotFill(book: ExecutorSessionBook, intent: OrderIntent, price: number, at: number): OrderFill {
    const symbol = intent.instrument.ticker;
    const current = book.spot[symbol];
    const held = current?.qty ?? 0;
    const notional = intent.qty * price;
    const fee = feeOf(symbol, notional, price);
    if (intent.side === 'sell' && intent.qty > held) throw Object.assign(new Error('insufficient-position'), { code: 'rejected' });
    if (intent.side === 'buy' && notional + fee > book.cash) throw Object.assign(new Error('insufficient-funds'), { code: 'rejected' });
    if (intent.side === 'buy') {
      const qty = held + intent.qty;
      book.spot[symbol] = {
        qty,
        avgPrice: held === 0 ? price : (held * (current?.avgPrice ?? price) + intent.qty * price) / qty,
      };
      book.cash -= notional + fee;
    } else {
      const qty = held - intent.qty;
      book.realizedPnl += (price - (current?.avgPrice ?? price)) * intent.qty;
      book.cash += notional - fee;
      if (qty === 0) delete book.spot[symbol];
      else book.spot[symbol] = { qty, avgPrice: current?.avgPrice ?? price };
    }
    // 成交价不是标记价：配了公开数据面时由 priceOf 取 mark；没有时才沿用旧口径。
    if (options.publicData === undefined) book.marks[symbol] = price;
    book.fees += fee;
    book.seq += 1;
    return {
      clientOrderId: intent.clientOrderId,
      fillId: `${intent.clientOrderId}:${book.seq}`,
      accountId: intent.accountId,
      instrument: intent.instrument,
      side: intent.side,
      qty: intent.qty,
      price,
      notional,
      ...(fee > 0 ? { feeNotional: fee } : {}),
      at,
    };
  }

  /** 反向合约的未实现/已实现盈亏（结算币）。 */
  function inversePnl(qty: number, entry: number, mark: number, size: number): number {
    return qty * size * (1 / entry - 1 / mark);
  }

  function applyPerpFill(book: ExecutorSessionBook, intent: OrderIntent, price: number, at: number, fallbackLeverage?: number): OrderFill {
    const symbol = intent.instrument.ticker;
    const size = book.contractSizes[symbol] ?? 1;
    const current = book.perp[symbol];
    const held = current?.qty ?? 0;
    const signed = intent.side === 'buy' ? intent.qty : -intent.qty;
    const notionalUsd = inverse ? Math.abs(signed) * size : Math.abs(signed) * size * price;
    const fee = feeOf(symbol, notionalUsd, price);
    const maxLeverage = maxLeverageBySymbol.get(symbol) ?? MAX_LEVERAGE;
    const leverage = Math.min(maxLeverage, Math.max(1, intent.leverage ?? current?.leverage ?? fallbackLeverage ?? 1));

    if (intent.reduceOnly === true) {
      if (held === 0) throw Object.assign(new Error('reduce-only-no-position'), { code: 'rejected' });
      if (Math.sign(held) === Math.sign(signed)) throw Object.assign(new Error('reduce-only-wrong-side'), { code: 'rejected' });
      if (intent.qty > Math.abs(held)) throw Object.assign(new Error('reduce-only-exceeds-position'), { code: 'rejected' });
    }

    const sameDirection = held === 0 || Math.sign(held) === Math.sign(signed);
    if (sameDirection) {
      if (inverse) {
        const unrealized = held === 0 ? 0 : inversePnl(held, current?.avgPrice ?? price, price, size);
        const marginUsed = held === 0 ? 0 : (Math.abs(held) * size) / (current?.avgPrice ?? price) / (current?.leverage ?? leverage);
        const newMargin = notionalUsd / price / leverage;
        if (newMargin + fee > book.cash + unrealized - marginUsed) {
          throw Object.assign(new Error('insufficient-margin'), { code: 'rejected' });
        }
        book.cash -= fee;
        const qty = held + signed;
        const avgPrice = held === 0
          ? price
          : Math.abs(qty) / (Math.abs(held) / (current?.avgPrice ?? price) + Math.abs(signed) / price);
        book.perp[symbol] = { qty, avgPrice, leverage };
      } else {
        const unrealized = held === 0 ? 0 : (price - (current?.avgPrice ?? price)) * held * size;
        const marginUsed = held === 0 ? 0 : (Math.abs(held) * size * (current?.avgPrice ?? price)) / (current?.leverage ?? leverage);
        const newMargin = notionalUsd / leverage;
        if (newMargin + fee > book.cash + unrealized - marginUsed) {
          throw Object.assign(new Error('insufficient-margin'), { code: 'rejected' });
        }
        book.cash -= fee;
        const qty = held + signed;
        const avgPrice = held === 0
          ? price
          : (Math.abs(held) * (current?.avgPrice ?? price) + Math.abs(signed) * price) / Math.abs(qty);
        book.perp[symbol] = { qty, avgPrice, leverage };
      }
    } else {
      const closeQty = Math.min(Math.abs(signed), Math.abs(held));
      const realized = inverse
        ? closeQty * size * (1 / (current?.avgPrice ?? price) - 1 / price) * Math.sign(held)
        : (price - (current?.avgPrice ?? price)) * closeQty * size * Math.sign(held);
      const qty = held + signed;
      const flipping = qty !== 0 && Math.sign(qty) !== Math.sign(held);
      const flipMargin = inverse
        ? (Math.abs(qty) * size) / price / leverage
        : (Math.abs(qty) * size * price) / leverage;
      if (flipping && flipMargin + fee > book.cash + realized) {
        throw Object.assign(new Error('insufficient-margin'), { code: 'rejected' });
      }
      book.realizedPnl += realized;
      book.cash += realized - fee;
      if (qty === 0) delete book.perp[symbol];
      else if (flipping) {
        book.perp[symbol] = { qty, avgPrice: price, leverage };
        // 反手后的剩下那一半是新仓，资金费游标从这一刻重新起算。
        book.fundingAt[symbol] = at;
        book.checkedAt[symbol] = at;
      } else book.perp[symbol] = { qty, avgPrice: current?.avgPrice ?? price, leverage: current?.leverage ?? leverage };
    }
    // 成交价不是标记价：配了公开数据面时由 priceOf 取 mark；没有时才沿用旧口径。
    if (options.publicData === undefined) book.marks[symbol] = price;
    // 开仓/加仓时把资金费游标对齐到成交时刻；平掉后清掉游标。
    if (book.perp[symbol] === undefined) {
      delete book.fundingAt[symbol];
      delete book.checkedAt[symbol];
    } else {
      book.fundingAt[symbol] ??= at;
    }
    book.fees += fee;
    book.seq += 1;
    return {
      clientOrderId: intent.clientOrderId,
      fillId: `${intent.clientOrderId}:${book.seq}`,
      accountId: intent.accountId,
      instrument: intent.instrument,
      side: intent.side,
      qty: intent.qty,
      price,
      notional: notionalUsd,
      ...(fee > 0 ? { feeNotional: fee } : {}),
      at,
    };
  }

  const orders = createFlowOrders({
    books, now,
    read: async (ticker) => data?.orderFlow?.({
      venue: options.venue, marketType: options.market, ticker, exchange: exchangeId,
    }),
    inverse,
    prepare: derivative ? async (book) => settleFunding(book, now()) : undefined,
    fill: (book, intent, price, account) => derivative
      ? applyPerpFill(book, intent, price, now(), account.leverage) : applySpotFill(book, intent, price, now()),
    available: derivative ? undefined : (book, intent) => intent.side === 'buy'
      ? book.cash : book.spot[intent.instrument.ticker]?.qty ?? 0,
    cost: (intent, price, qty) => intent.side === 'buy'
      ? price * qty + feeOf(intent.instrument.ticker, price * qty, price) : qty,
  });

  async function snapshotOf(account: TradingAccount, executorSessionId: string): Promise<CcxtSnapshot> {
    const book = bookOf(account, executorSessionId);
    await settleFunding(book, now());
    let positionValue = 0;
    const positions: HoldingView[] = [];
    if (derivative) {
      for (const [symbol, position] of Object.entries(book.perp)) {
        const mark = await priceOf(symbol, book.marks[symbol] ?? position.avgPrice);
        book.marks[symbol] = mark;
        const size = book.contractSizes[symbol] ?? 1;
        positionValue += inverse
          ? inversePnl(position.qty, position.avgPrice, mark, size)
          : (mark - position.avgPrice) * position.qty * size;
        positions.push({
          instrument: instrumentOfSymbol(symbol),
          qty: position.qty,
          avgPrice: position.avgPrice,
          markPrice: mark,
          notional: inverse ? Math.abs(position.qty) * size : Math.abs(position.qty) * size * mark,
          leverage: position.leverage,
        });
      }
    } else {
      for (const [symbol, position] of Object.entries(book.spot)) {
        const mark = await priceOf(symbol, book.marks[symbol] ?? position.avgPrice);
        book.marks[symbol] = mark;
        positionValue += mark * position.qty;
        positions.push({
          instrument: instrumentOfSymbol(symbol),
          qty: position.qty,
          avgPrice: position.avgPrice,
          markPrice: mark,
          notional: Math.abs(position.qty) * mark,
          leverage: 1,
        });
      }
    }
    return {
      cash: book.cash,
      positions,
      equity: book.cash + positionValue,
      realizedPnl: book.realizedPnl,
      fees: book.fees,
      funding: book.funding,
    };
  }

  return {
    id: options.id,
    venue: options.venue,
    marketType: options.market,
    market: derivative ? 'perp' : 'spot',
    accountKind: derivative ? 'derivative' : 'cash',
    supportsLeverage: derivative,
    supportsShort: derivative,
    fees: { takerBps: feeBps },
    ...(derivative ? { settleCurrency: options.market.split('-')[1]?.toUpperCase() } : {}),
    settlementDays: 0,
    description: {
      zh: `${exchangeId} 模拟盘：${derivative ? '永续、可做空' : '现货、只做多'}，按 taker 费率 ${feeBps} bps`,
      en: `${exchangeId} paper: ${derivative ? 'perpetual, can short' : 'spot, long-only'}, taker ${feeBps} bps`,
    },
    mode: 'paper',
    modes: ['paper'],
    orderTypes: ['limit', 'market'],
    orderEntryTypes: ['limit', 'market'],
    selectable: true,

    async riskNotional(symbol, _side, qty, price) {
      const size = derivative ? (await instrumentOf(symbol))?.contractSize : 1;
      return quoteAmount(options.market, size ?? (inverse ? undefined : 1), qty, price);
    },

    async orderForm(input) {
      const symbol = input.ticker.trim();
      if (symbol === '') throw Object.assign(new Error('not-covered'), { code: 'not-covered' });
      let instrument: PaperInstrument | undefined;
      try {
        instrument = await options.publicData?.instrument(symbol);
      } catch {
        instrument = undefined;
      }
      let leverageMax: number | undefined;
      if (derivative) {
        try {
          const bracket = await options.accountData?.leverageBracket(symbol);
          if (bracket?.maxLeverage !== undefined && bracket.maxLeverage > 0) leverageMax = bracket.maxLeverage;
        } catch {
          // 杠杆档位读不到时用执行器的上限，具体由下单时的交易所校验兜底。
        }
      }
      const quote = symbol.split('/')[1]?.split(':')[0]?.toUpperCase();
      const currency = quote ?? 'USD';
      return ccxtOrderFormOf({
        marketType: options.market,
        currency,
        entryTypes: ['limit', 'market'],
        timeInForces: ['GTC'],
        postOnly: false,
        reduceOnly: false,
        derivative,
        ...(instrument === undefined ? {} : { instrument }),
        ...(leverageMax === undefined ? {} : { leverageMax }),
      });
    },

    async place(intent, account) {
      const book = bookOf(account, sessionIdOf(intent));
      const at = now();
      const reference = intent.type === 'limit' ? intent.limitPrice : intent.referencePrice;
      const barPrice = await barPriceOf(intent.instrument.ticker);
      const price = barPrice ?? reference;
      if (!Number.isFinite(price) || price <= 0) throw Object.assign(new Error('price-required'), { code: 'rejected' });
      if (!Number.isFinite(intent.qty) || intent.qty <= 0) throw Object.assign(new Error('qty-invalid'), { code: 'rejected' });
      const instrument = await instrumentOf(intent.instrument.ticker);
      const symbol = intent.instrument.ticker;
      const accountData = options.accountData;
      if (accountData !== undefined && !feeBpsBySymbol.has(symbol)) {
        const online = await accountData.fees(symbol);
        if (online !== undefined) feeBpsBySymbol.set(symbol, online.takerBps);
      }
      if (accountData !== undefined && !maxLeverageBySymbol.has(symbol)) {
        const bracket = await accountData.leverageBracket(symbol);
        if (bracket?.maxLeverage !== undefined && bracket.maxLeverage > 0) {
          maxLeverageBySymbol.set(symbol, bracket.maxLeverage);
        }
      }
      const contractSize = instrument?.contractSize ?? (inverse ? undefined : 1);
      if (derivative && inverse && (contractSize === undefined || !(contractSize > 0))) {
        // 反向合约没有 contractSize 就算不出名义/资金费；宁可拒单，不猜 1。
        throw Object.assign(new Error('contract-size-unavailable'), { code: 'rejected' });
      }
      if (contractSize !== undefined && contractSize > 0) book.contractSizes[symbol] = contractSize;
      const sized = sizeOf(instrument, intent.qty, intent.type === 'limit' ? intent.limitPrice : price, book.contractSizes[symbol] ?? 1);
      if ('error' in sized) throw Object.assign(new Error(sized.error), { code: 'rejected' });
      const adjusted = { ...intent, qty: sized.qty };
      const result = await orders.place(book, adjusted, account);
      if (result) return result;
      if (barPrice === undefined && intent.type === 'limit') {
        // 没有线上价时不能拿限价单自己的价格当成交价（市价单/平仓单仍可兜底）。
        throw Object.assign(new Error('paper-price-unavailable'), { code: 'rejected' });
      }
      if (intent.type === 'limit' && (intent.side === 'buy' ? price > intent.limitPrice : price < intent.limitPrice)) {
        throw Object.assign(new Error('paper-limit-not-marketable'), { code: 'rejected' });
      }
      if (derivative) {
        await settleFunding(book, at);
        return applyPerpFill(book, adjusted, price, at, account.leverage);
      }
      return applySpotFill(book, adjusted, price, at);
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
      const positions: { instrument: InstrumentRef; qty: number; avgPrice: number; leverage?: number; markPrice: number; notional: number }[] = [];
      if (derivative) {
        for (const [symbol, position] of Object.entries(book.perp)) {
          const markPrice = book.marks[symbol] ?? position.avgPrice;
          const size = book.contractSizes[symbol] ?? 1;
          positionValue += inverse
            ? inversePnl(position.qty, position.avgPrice, markPrice, size)
            : (markPrice - position.avgPrice) * position.qty * size;
          positions.push({
            instrument: instrumentOfSymbol(symbol),
            qty: position.qty,
            avgPrice: position.avgPrice,
            leverage: position.leverage,
            markPrice,
            notional: inverse ? Math.abs(position.qty) * size : Math.abs(position.qty) * size * markPrice,
          });
        }
      } else {
        for (const [symbol, position] of Object.entries(book.spot)) {
          const markPrice = book.marks[symbol] ?? position.avgPrice;
          positionValue += markPrice * position.qty;
          positions.push({ instrument: instrumentOfSymbol(symbol), qty: position.qty, avgPrice: position.avgPrice, markPrice, notional: Math.abs(position.qty) * markPrice });
        }
      }
      return {
        cash: book.cash,
        orders: orders.state(book),
        positions,
        equity: book.cash + positionValue,
        realizedPnl: book.realizedPnl,
        fees: book.fees,
        funding: book.funding,
        contractSizes: { ...book.contractSizes },
        seq: book.seq,
        startingEquity: book.startingEquity,
        openedAt: book.openedAt,
      } satisfies StateBlob;
    },

    restoreState(executorSessionId, state) {
      const parsed = parseState(state, derivative);
      if (parsed !== undefined) {
        orders.restore(parsed, state);
        books.set(executorSessionId, parsed);
      }
    },
  };
}
