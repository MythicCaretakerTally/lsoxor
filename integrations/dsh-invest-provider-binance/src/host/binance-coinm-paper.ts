// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * Binance **COIN-M 反向永续**模拟盘执行器（`paper:binance:inverse-btc`）。
 *
 * 与 USDⓈ-M 的关键差别在**记账单位**，不是「又一份 perp」：
 *
 * - 数量是**张数**，每张 `contractSize` 美元（BTCUSD_PERP = 100 USD）；
 *   名义 = `|张数| × contractSize`（USD），占用的保证金与盈亏结算在**币**上。
 * - 现金是币（BTC），不是 USDT；手续费、资金费都按「USD 名义 / 价格」折成币。
 * - 盈亏是反向合约公式：`张数 × contractSize × (1/开仓价 − 1/平仓价)`；
 *   多头在价格下跌时亏、上涨时赚，和线性永续正好反过来。
 *
 * 价格/资金费仍只读本地湖；没有数据就报 `history-not-installed` 或不结算。
 * 限价/条件单可以挂着等价格，手续费按 maker/taker 分档。
 *
 * @module dsh-invest-provider-binance/host/binance-coinm-paper
 */

import type {
  ExecutorScope,
  HoldingView,
  OrderFill,
  OrderIntent,
  OrderStatusView,
  PaperAccountData,
  PaperAccountFees,
  PaperBar,
  PaperFundingRecord,
  PaperInstrument,
  PaperLeverageBracket,
  PaperMarketData,
  RestingOrder,
  TradingAccount,
  TradingEffect,
  TradingExecutor,
} from 'dsh-invest';
import { INVERSE_MARKET, binanceCoinmInstrument, binanceCoinmSymbol } from '../shared/market.ts';
import { paperCanFillWithoutBar, paperInstrumentOfFilters, paperPriceOf, paperRoundPrice, paperSizeOrder } from './binance-paper-shared.ts';
import type { BinancePaperPublic } from './binance-paper-public.ts';
import {
  accumulateFill,
  matchOnlineOrder,
  matchPaperOrder,
  paperCloseOrder,
  paperConditional,
  paperInstrumentRefOf,
  paperOpenOrderRow,
  paperOpenOrders,
  paperOrderOf,
  paperOrderStatus,
  paperOrdersBlob,
  paperRestingOrder,
  parsePaperOrders,
  type PaperInstrumentRef,
  type PaperOrderBook,
  type PaperOrderState,
} from './binance-paper-orders.ts';
import { intentTickerOf, intentVenueOf } from './intent-instrument.ts';
import { executionError, paperExecutionError } from './execution-error.ts';
import type { SymbolFilters } from './binance-rest.ts';
import { binanceOrderFormOf, binancePreviewOf, coinmNotional } from './order-form.ts';

/** 一张反向合约缺省多少 USD；BTCUSD_PERP 就是 100。 */
const DEFAULT_CONTRACT_SIZE = 100;
const DEFAULT_FEES = { makerBps: 2, takerBps: 5 } as const;
const MARK_TTL_MS = 5_000;
const MAX_LEVERAGE = 125;
/** Binance 资金费结算点：00/08/16 UTC，按 8 小时对齐。 */
const FUNDING_INTERVAL_MS = 8 * 3_600_000;

/** 一个反向持仓；`qty` 是带符号的**张数**（负=空）。 */
interface ContractPositionState {
  qty: number;
  avgPrice: number;
  leverage: number;
  /** 这笔持仓建立/反手时的账本序号；强平 effectId 用它保持稳定。 */
  openedSeq: number;
}

/** 一条 Executor Session 的反向模拟账；现金/费用/资金费都以币计。 */
interface CoinmExecutorSessionBook extends PaperOrderBook {
  cash: number;
  realizedPnl: number;
  fees: number;
  /** 正数=已支付，负数=已收取。 */
  funding: number;
  readonly positions: Record<string, ContractPositionState>;
  readonly fundingAt: Record<string, number>;
  readonly checkedAt: Record<string, number>;
  /** 这条 Executor Session 用到的每张 USD 面值；缺 instrument 时是 100。 */
  contractSize: number;
  seq: number;
  readonly startingEquity: number;
  readonly openedAt: number;
  accountId: string;
  touchedAt: number;
  /** 这条会话已经强平过；之后不再开新仓。 */
  liquidated: boolean;
  /** 权益不够付强平费时记下的坏账（币）。 */
  badDebt: number;
  /** 还没被 journal 确认的 effect；重放时原样返回。 */
  pendingEffects: TradingEffect[];
}

/** checkpoint 里的形状；核心不解释，只负责原样存回。 */
interface CoinmStateBlob {
  cash: number;
  positions: readonly (ContractPositionState & { instrument: PaperInstrumentRef; markPrice: number; notional: number })[];
  positionsValue: number;
  equity: number;
  kind: 'coinm';
  liquidated: boolean;
  badDebt: number;
  pendingEffects: readonly TradingEffect[];
  realizedPnl: number;
  fees: number;
  funding: number;
  fundingAt: Record<string, number>;
  checkedAt: Record<string, number>;
  contractSize: number;
  seq: number;
  startingEquity: number;
  openedAt: number;
  accountId: string;
  touchedAt: number;
  orders: ReturnType<typeof paperOrdersBlob>['orders'];
  history: ReturnType<typeof paperOrdersBlob>['history'];
}

/** 构造参数。 */
export interface BinanceCoinmPaperOptions {
  readonly scope: ExecutorScope;
  readonly id: string;
  readonly venue: string;
  /** 行情湖里的 venue；日线变体用 `binance` 读，身份仍是 `binance-1d`。 */
  readonly dataVenue?: string;
  /** 只认这个周期的已安装 bar（日线执行器传 `1d`）。 */
  readonly timeframe?: string;
  readonly now?: () => number;
  /** 覆盖反向合约费率（基点）；缺省 VIP0 固定档 2/5。 */
  readonly fees?: { readonly makerBps?: number; readonly takerBps?: number };
  /** 资金费重查节流；缺省 60s。 */
  readonly fundingCheckMs?: number;
  /**
   * 线上资金费历史；缺省回落到宿主注入的 `scope.paper.funding`（湖）。
   *
   * 生产装配（`binanceExecutionFacet`）总是传线上读取器；只有直接构造的
   * 测试替身才走湖，避免测试依赖真实网络。
   */
  readonly onlineFunding?: (symbol: string, from: number, to: number) => Promise<readonly PaperFundingRecord[] | undefined>;
  /** 维持保证金率（基点）；缺省 50 = 0.5%。模拟盘近似值，不是交易所档位表。 */
  readonly maintenanceMarginBps?: number;
  /** 强平费（基点）；缺省 125 = 1.25%。模拟盘近似值，不是交易所档位表。 */
  readonly liquidationFeeBps?: number;
  /** 公开市场数据（exchangeInfo / premiumIndex）；生产装配注入，测试可省。 */
  readonly publicData?: BinancePaperPublic;
  /** 账户级只读数据（费率/杠杆/维持保证金）；没有时用 options 里的 preset。 */
  readonly accountData?: PaperAccountData;
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function parseState(raw: unknown): { book: CoinmExecutorSessionBook; marks: Map<string, number> } {
  const fail = (): never => { throw executionError('venue-error', 'binance-paper-state-corrupt'); };
  if (typeof raw !== 'object' || raw === null) return fail();
  const value = raw as Record<string, unknown>;
  const cash = value['cash'];
  if (!finite(cash)) return fail();
  const contractSize = finite(value['contractSize']) && value['contractSize'] > 0
    ? value['contractSize']
    : DEFAULT_CONTRACT_SIZE;
  const positions: Record<string, ContractPositionState> = {};
  const marks = new Map<string, number>();
  if (!Array.isArray(value['positions'])) return fail();
  for (const row of value['positions']) {
    if (typeof row !== 'object' || row === null) return fail();
    const position = row as Record<string, unknown>;
    const instrument = paperInstrumentRefOf(position['instrument']);
    const qty = position['qty'];
    const avgPrice = position['avgPrice'];
    // 旧 checkpoint 只有 `instrumentId`：没有结构化身份就当坏账丢弃。
    if (instrument === undefined || !finite(qty) || qty === 0 || !finite(avgPrice)) return fail();
    const symbol = binanceCoinmSymbol(instrument.ticker);
    positions[symbol] = {
      qty,
      avgPrice,
      leverage: finite(position['leverage']) && position['leverage'] > 0 ? position['leverage'] : 1,
      openedSeq: finite(position['openedSeq']) ? position['openedSeq'] : 0,
    };
    if (finite(position['markPrice']) && position['markPrice'] > 0) marks.set(symbol, position['markPrice']);
  }
  const fundingAt: Record<string, number> = {};
  for (const [symbol, at] of Object.entries(typeof value['fundingAt'] === 'object' && value['fundingAt'] !== null ? value['fundingAt'] as Record<string, unknown> : {})) {
    if (finite(at)) fundingAt[symbol] = at;
  }
  const checkedAt: Record<string, number> = {};
  for (const [symbol, at] of Object.entries(typeof value['checkedAt'] === 'object' && value['checkedAt'] !== null ? value['checkedAt'] as Record<string, unknown> : {})) {
    if (finite(at)) checkedAt[symbol] = at;
  }
  const startingEquity = value['startingEquity'];
  const openedAt = value['openedAt'];
  const realizedPnl = value['realizedPnl'];
  const fees = value['fees'];
  const funding = value['funding'];
  const seq = value['seq'];
  let orders: PaperOrderBook;
  try {
    orders = parsePaperOrders(value['orders'], value['history']);
  } catch {
    return fail();
  }
  if (value['pendingEffects'] !== undefined && !Array.isArray(value['pendingEffects'])) return fail();
  const pendingEffects = (value['pendingEffects'] as readonly TradingEffect[] | undefined) ?? [];
  for (const effect of pendingEffects) {
    if (typeof effect !== 'object' || effect === null || effect.kind !== 'liquidation') return fail();
  }
  return {
    book: {
      cash,
      realizedPnl: finite(realizedPnl) ? realizedPnl : 0,
      fees: finite(fees) ? fees : 0,
      funding: finite(funding) ? funding : 0,
      positions,
      fundingAt,
      checkedAt,
      contractSize,
      seq: finite(seq) ? seq : 0,
      startingEquity: finite(startingEquity) ? startingEquity : cash,
      openedAt: finite(openedAt) ? openedAt : 0,
      accountId: typeof value['accountId'] === 'string' ? value['accountId'] : '',
      touchedAt: finite(value['touchedAt']) ? value['touchedAt'] : 0,
      liquidated: value['liquidated'] === true,
      badDebt: finite(value['badDebt']) ? value['badDebt'] : 0,
      pendingEffects: [...pendingEffects],
      ...orders,
    },
    marks,
  };
}

/** 反向合约模拟盘执行器：`TradingExecutor` + 账目明细。 */
export interface BinanceCoinmPaperExecutor extends TradingExecutor {
  place(intent: OrderIntent, account: TradingAccount): Promise<OrderFill | RestingOrder>;
  orderStatus(account: TradingAccount, order: RestingOrder): Promise<OrderStatusView>;
  advance(
    account: TradingAccount,
    executorSessionId: string,
    input: { readonly acknowledged: readonly string[] },
  ): Promise<readonly TradingEffect[]>;
  openOrders(account: TradingAccount): Promise<readonly unknown[]>;
  cancel(account: TradingAccount, clientOrderId: string): Promise<boolean>;
  snapshot(account: TradingAccount): Promise<CoinmSnapshot>;
  snapshotExecutorSession(account: TradingAccount, executorSessionId: string): Promise<CoinmSnapshot>;
  readState(executorSessionId: string): unknown;
  restoreState(executorSessionId: string, state: unknown): void;
}

/** 一次账户快照；金额单位是**币**。 */
export interface CoinmSnapshot {
  readonly cash: number;
  readonly positions: readonly HoldingView[];
  readonly equity: number;
  readonly realizedPnl: number;
  readonly fees: number;
  readonly funding: number;
}

/**
 * 造一个 Binance COIN-M 反向永续模拟盘执行器。
 * @param options - 工作区作用域、费率与资金费节流。
 * @returns `TradingExecutor`。
 */
export function createBinanceCoinmPaperExecutor(options: BinanceCoinmPaperOptions): BinanceCoinmPaperExecutor {
  const now = options.now ?? (() => Date.now());
  const dataVenue = options.dataVenue ?? options.venue;
  const data: PaperMarketData | undefined = options.scope.paper;
  const fundingCheckMs = options.fundingCheckMs ?? 60_000;
  const maintenanceMarginBps = options.maintenanceMarginBps ?? 50;
  const liquidationFeeBps = options.liquidationFeeBps ?? 125;
  const fees = {
    makerBps: options.fees?.makerBps ?? DEFAULT_FEES.makerBps,
    takerBps: options.fees?.takerBps ?? DEFAULT_FEES.takerBps,
  };
  const feeRates = new Map<string, PaperAccountFees>();
  const brackets = new Map<string, PaperLeverageBracket>();
  const books = new Map<string, CoinmExecutorSessionBook>();
  const marks = new Map<string, { readonly at: number; readonly price: number }>();
  /** 每个标的只提醒一次：有持仓、跨过结算点，却拿不到任何资金费记录。 */
  const fundingWarned = new Set<string>();
  function warnFundingOnce(symbol: string, cursor: number, at: number, reason: string): void {
    if (Math.floor(cursor / FUNDING_INTERVAL_MS) >= Math.floor(at / FUNDING_INTERVAL_MS)) return;
    if (fundingWarned.has(symbol)) return;
    fundingWarned.add(symbol);
    options.scope.warn?.(`[binance-paper] ${symbol} 有持仓但${reason}，跳过这次资金费结算（检查资金费下载或线上数据源）`);
  }

  function matchOnline(book: CoinmExecutorSessionBook, order: PaperOrderState, account: TradingAccount,
    bar: PaperBar | undefined, immediate: boolean) {
    if (options.timeframe) return undefined;
    return matchOnlineOrder(book, order, data,
      { venue: dataVenue, marketType: INVERSE_MARKET, exchange: 'binance', ticker: order.symbol },
      (pending, price, maker, qty) => applyFill(book, pending, price, now(), maker, account.leverage, qty),
      now, { bar, immediate, prepare: () => settleFunding(book, now()), contractSize: book.contractSize });
  }

  async function lastBar(ticker: string): Promise<PaperBar | undefined> {
    if (data === undefined) return undefined;
    try {
      return await data.bar({
        venue: dataVenue,
        marketType: INVERSE_MARKET,
        exchange: 'binance',
        ticker,
        ...(options.timeframe === undefined ? {} : { timeframe: options.timeframe }),
      });
    } catch {
      return undefined;
    }
  }

  // 一本模拟账本只持有一种保证金币。避免后来的合约重估已有仓位和挂单。
  async function contractFilters(symbol: string): Promise<SymbolFilters> {
    if (!/^BTCUSD_(PERP|[0-9]{6})$/.test(symbol)) {
      throw executionError('not-covered', 'binance-coinm-paper-settlement-unsupported');
    }
    const instrument = await instrumentOf(symbol);
    return {
      contractSize: instrument?.contractSize ?? DEFAULT_CONTRACT_SIZE,
      stepSize: String(instrument?.stepSize ?? 1),
      minQty: instrument?.minQty ?? 1,
      ...(instrument?.tickSize === undefined ? {} : { tickSize: String(instrument.tickSize) }),
      ...(instrument?.minNotional === undefined ? {} : { minNotional: instrument.minNotional }),
    };
  }

  async function instrumentOf(ticker: string): Promise<PaperInstrument | undefined> {
    const online = options.publicData === undefined
      ? undefined
      : paperInstrumentOfFilters(await options.publicData.filters(ticker));
    if (online !== undefined) return online;
    if (data === undefined) return undefined;
    try {
      return await data.instrument({ venue: dataVenue, marketType: INVERSE_MARKET, exchange: 'binance', ticker });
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

  function bookOf(account: TradingAccount, executorSessionId: string): CoinmExecutorSessionBook {
    const existing = books.get(executorSessionId);
    if (existing !== undefined) {
      existing.touchedAt = Math.max(existing.touchedAt, now());
      if (existing.accountId === '') existing.accountId = account.id;
      return existing;
    }
    const startingEquity = account.balance !== undefined && Number.isFinite(account.balance) && account.balance >= 0
      ? account.balance
      : 1;
    const created: CoinmExecutorSessionBook = {
      cash: startingEquity,
      realizedPnl: 0,
      fees: 0,
      funding: 0,
      positions: {},
      fundingAt: {},
      checkedAt: {},
      contractSize: DEFAULT_CONTRACT_SIZE,
      seq: 0,
      startingEquity,
      openedAt: now(),
      accountId: account.id,
      touchedAt: now(),
      liquidated: false,
      badDebt: 0,
      pendingEffects: [],
      orders: {},
      history: {},
    };
    books.set(executorSessionId, created);
    return created;
  }

  function bookWithOrder(account: TradingAccount, clientOrderId: string): { book: CoinmExecutorSessionBook; order: PaperOrderState } | undefined {
    for (const book of books.values()) {
      if (book.accountId !== '' && book.accountId !== account.id) continue;
      const order = book.orders[clientOrderId] ?? book.history[clientOrderId];
      if (order !== undefined) return { book, order };
    }
    return undefined;
  }

  /**
   * 把游标之后、`at` 之前的资金费入账（以币计）。
   *
   * 资金费按「USD 名义 × 费率 / 标记价」折成币；必须在改仓之前结算。
   */
  async function settleFunding(book: CoinmExecutorSessionBook, at: number): Promise<void> {
    const onlineFunding = options.onlineFunding;
    if (data === undefined && onlineFunding === undefined) return;
    for (const [symbol, position] of Object.entries(book.positions)) {
      if (position.qty === 0) continue;
      const checkedAt = book.checkedAt[symbol] ?? 0;
      if (at - checkedAt < fundingCheckMs) continue;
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
      let records: readonly PaperFundingRecord[] | undefined;
      try {
        records = onlineFunding !== undefined
          ? await onlineFunding(symbol, cursor, at)
          : await data!.funding({ venue: dataVenue, marketType: INVERSE_MARKET, exchange: 'binance', ticker: symbol, from: cursor, to: at });
      } catch {
        warnFundingOnce(symbol, cursor, at, '资金费读取失败');
        book.checkedAt[symbol] = at;
        continue;
      }
      if (records === undefined) {
        // 线上读取器自己已经告警过一次（带 HTTP/解析细节）；只有走湖的
        // 回落路径才需要这里补一句，避免同一次失败报两遍。
        if (onlineFunding === undefined) warnFundingOnce(symbol, cursor, at, '资金费数据面不可用');
        book.checkedAt[symbol] = at;
        continue;
      }
      if (records.length === 0) {
        /*
         * 跨过结算点却没有任何记录：不要把游标推过去，否则这笔资金费就永久丢了。
         * 先提醒一次，下一次检查（60s 后）仍会带着同一个区间重试。
         */
        if (Math.floor(cursor / FUNDING_INTERVAL_MS) < Math.floor(at / FUNDING_INTERVAL_MS)) {
          warnFundingOnce(symbol, cursor, at, '资金费记录为空');
          book.checkedAt[symbol] = at;
          continue;
        }
        book.fundingAt[symbol] = at;
        book.checkedAt[symbol] = at;
        continue;
      }
      const fallbackMark = await markOf(symbol, position.avgPrice);
      let lastSettled = cursor;
      for (const record of [...records].sort((left, right) => left.at - right.at)) {
        if (record.at <= lastSettled || record.at > at || !Number.isFinite(record.rate)) continue;
        const mark = record.markPrice !== undefined && record.markPrice > 0 ? record.markPrice : fallbackMark;
        // 名义（USD）× 费率 = USD 金额；再除以价格折成币。
        const amountInCoin = (position.qty * book.contractSize * record.rate) / mark;
        if (Number.isFinite(amountInCoin) && amountInCoin !== 0) {
          book.cash -= amountInCoin;
          book.funding += amountInCoin;
        }
        lastSettled = record.at;
      }
      book.fundingAt[symbol] = lastSettled;
      book.checkedAt[symbol] = at;
    }
  }

  /** 反向手续费：USD 名义 × 基点，再折成币；挂单成交用 maker 档。 */
  function feeOf(symbol: string, notional: number, price: number, maker: boolean): number {
    const rates = feeRates.get(symbol) ?? fees;
    const bps = maker ? rates.makerBps : rates.takerBps;
    if (!(Number.isFinite(bps) && bps > 0) || !(price > 0)) return 0;
    return (notional * (bps / 10_000)) / price;
  }

  /** 反向合约的未实现盈亏（币）：`张数 × contractSize × (1/开仓 − 1/标记)`。 */
  function pnlOf(qty: number, entry: number, mark: number, size: number): number {
    if (!(entry > 0) || !(mark > 0)) return 0;
    return qty * size * (1 / entry - 1 / mark);
  }

  function fillOf(book: CoinmExecutorSessionBook, order: PaperOrderState): OrderFill {
    return {
      clientOrderId: order.clientOrderId,
      fillId: `${order.clientOrderId}:${book.seq}`,
      accountId: order.accountId,
      instrument: order.instrument,
      side: order.side,
      qty: order.filledQty,
      price: order.fillPrice ?? order.price,
      notional: order.filledNotional,
      ...(order.feeNotional > 0 ? { feeNotional: order.feeNotional } : {}),
      at: order.filledAt ?? now(),
    };
  }

  function applyFill(
    book: CoinmExecutorSessionBook,
    order: PaperOrderState,
    price: number,
    at: number,
    maker: boolean,
    fallbackLeverage?: number,
    qty = order.qty,
  ): OrderFill {
    const size = book.contractSize;
    if (order.instrument === undefined) throw executionError('rejected', 'instrument-identity-missing');
    const symbol = binanceCoinmSymbol(order.instrument.ticker);
    const current = book.positions[symbol];
    const held = current?.qty ?? 0;
    const signed = order.side === 'buy' ? qty : -qty;
    const maxLeverage = brackets.get(symbol)?.maxLeverage ?? MAX_LEVERAGE;
    const leverage = Math.min(maxLeverage, Math.max(1, order.leverage ?? fallbackLeverage ?? 1));
    const notional = Math.abs(signed) * size;
    const fee = feeOf(symbol, notional, price, maker);
    if (order.reduceOnly) {
      if (held === 0) throw paperExecutionError('reduce-only-no-position');
      if (Math.sign(held) === Math.sign(signed)) throw paperExecutionError('reduce-only-wrong-side');
      if (qty > Math.abs(held)) throw paperExecutionError('reduce-only-exceeds-position');
    }
    const sameDirection = held === 0 || Math.sign(held) === Math.sign(signed);
    if (sameDirection) {
      // 开仓/加仓：只占保证金（以币计），名义本金不进现金。
      const unrealized = held === 0 ? 0 : pnlOf(held, current?.avgPrice ?? price, price, size);
      const marginUsed = (Math.abs(held) * size) / (current?.avgPrice ?? price) / (current?.leverage ?? leverage);
      const newMargin = notional / price / leverage;
      if (newMargin + fee > book.cash + unrealized - marginUsed) throw paperExecutionError('insufficient-margin');
      book.cash -= fee;
      const nextQty = held + signed;
      const avgPrice = held === 0
        ? price
        : Math.abs(nextQty) / (Math.abs(held) / (current?.avgPrice ?? price) + Math.abs(signed) / price);
      book.positions[symbol] = {
        qty: nextQty,
        avgPrice,
        leverage,
        openedSeq: held === 0 ? book.seq + 1 : (current?.openedSeq ?? book.seq + 1),
      };
      book.fundingAt[symbol] ??= at;
    } else {
      /*
       * 减仓/平仓/反手：反手剩下的那一半是新仓，保证金不足时必须整张单被拒 ——
       * 先判再落账。
       */
      const closeQty = Math.min(Math.abs(signed), Math.abs(held));
      // 反向：平仓盈亏 = 张数 × contractSize × (1/开仓 − 1/平仓)，方向由 held 的符号带。
      const realized = closeQty * size * (1 / (current?.avgPrice ?? price) - 1 / price) * Math.sign(held);
      const nextQty = held + signed;
      const flipping = nextQty !== 0 && Math.sign(nextQty) !== Math.sign(held);
      if (flipping && (Math.abs(nextQty) * size) / price / leverage > book.cash + realized - fee) {
        throw paperExecutionError('insufficient-margin');
      }
      book.realizedPnl += realized;
      book.cash += realized - fee;
      if (nextQty === 0) {
        delete book.positions[symbol];
        delete book.fundingAt[symbol];
        delete book.checkedAt[symbol];
      } else if (flipping) {
        book.positions[symbol] = { qty: nextQty, avgPrice: price, leverage, openedSeq: book.seq + 1 };
        book.fundingAt[symbol] = at;
        book.checkedAt[symbol] = at;
      } else {
        book.positions[symbol] = {
          qty: nextQty,
          avgPrice: current?.avgPrice ?? price,
          leverage: current?.leverage ?? leverage,
          openedSeq: current?.openedSeq ?? book.seq,
        };
      }
    }
    book.fees += fee;
    book.seq += 1;
    book.touchedAt = at;
    // 成交价不是标记价：配了公开数据面时由 markOf 去取 premiumIndex/ticker；
    // 没有公开数据面时才沿用旧口径（最后一根 bar 收盘/成交价）。
    if (options.publicData === undefined) marks.set(symbol, { at, price });
    accumulateFill(book, order, qty, price, notional, fee, at, true);
    return fillOf(book, order);
  }

  async function snapshotOfBook(book: CoinmExecutorSessionBook): Promise<CoinmSnapshot> {
    await settleFunding(book, now());
    let unrealized = 0;
    const positions: HoldingView[] = [];
    for (const [symbol, position] of Object.entries(book.positions)) {
      if (position.qty === 0) continue;
      const mark = await markOf(symbol, position.avgPrice);
      unrealized += pnlOf(position.qty, position.avgPrice, mark, book.contractSize);
      positions.push({
        instrument: {
          venue: options.venue,
          ticker: binanceCoinmInstrument(symbol),
          market: INVERSE_MARKET,
        },
        qty: position.qty,
        avgPrice: position.avgPrice,
        markPrice: mark,
        // 反向合约的名义是 USD：张数 × 每张 USD 面值。
        notional: Math.abs(position.qty) * book.contractSize,
        leverage: position.leverage,
      });
    }
    /*
     * 反向合约的权益/维持保证金都以币计。解 equity = maintenance：
     *   cash + qty×C×(1/avg − 1/p) = |qty|×C×m/p
     *   p = C×(qty + |qty|×m) / (cash + qty×C/avg)
     */
    const only = positions.length === 1 ? positions[0] : undefined;
    if (only !== undefined) {
      const qty = only.qty;
      const denominator = book.cash + qty * book.contractSize / only.avgPrice;
      const price = denominator === 0
        ? undefined
        : book.contractSize * (qty + Math.abs(qty) * (maintenanceMarginBps / 10_000)) / denominator;
      if (price !== undefined && Number.isFinite(price) && price > 0) {
        positions[0] = { ...only, liquidationPrice: price };
      }
    }
    return {
      cash: book.cash,
      positions,
      equity: book.cash + unrealized,
      realizedPnl: book.realizedPnl,
      fees: book.fees,
      funding: book.funding,
    };
  }

  function latestBookOf(account: TradingAccount): CoinmExecutorSessionBook | undefined {
    let best: CoinmExecutorSessionBook | undefined;
    for (const book of books.values()) {
      if (book.accountId !== '' && book.accountId !== account.id) continue;
      if (best === undefined || book.touchedAt >= best.touchedAt) best = book;
    }
    return best;
  }

  return {
    id: options.id,
    venue: options.venue,
    marketType: INVERSE_MARKET,
    market: 'perp',
    settleCurrency: 'BTC',
    accountKind: 'derivative',
    supportsLeverage: true,
    maxLeverage: MAX_LEVERAGE,
    supportsShort: true,
    fees: { makerBps: fees.makerBps, takerBps: fees.takerBps },
    ...(options.timeframe === undefined ? {} : { timeframe: options.timeframe }),
    settlementDays: 0,
    description: {
      zh: `Binance COIN-M 反向永续模拟盘：币本位记账、可挂条件单${options.timeframe === undefined ? '' : `、只吃 ${options.timeframe}`}`,
      en: `Binance COIN-M inverse perpetual paper: coin-denominated, resting/conditional orders${options.timeframe === undefined ? '' : `, ${options.timeframe} only`}`,
    },
    mode: 'paper',
    modes: ['paper'],
    orderTypes: ['limit', 'market'],
    orderEntryTypes: ['limit', 'market', 'stop-limit', 'stop-market', 'take-profit-limit', 'take-profit-market', 'trailing-stop'],
    timeInForces: ['GTC', 'IOC', 'FOK'],
    postOnly: true,
    selectable: true,

    /* paper 不向交易所写保证金/持仓模式；由 account/config 事件记录，票据和视图立即生效。 */
    async configureAccount(): Promise<void> {},

    async riskNotional(ticker, _side, qty) {
      return coinmNotional(qty, (await contractFilters(binanceCoinmSymbol(ticker))).contractSize);
    },

    async previewOrder(intent) {
      const filters = await contractFilters(binanceCoinmSymbol(intentTickerOf(intent)));
      return binancePreviewOf({ intent, filters, perp: true, contracts: true });
    },

    async orderForm(input) {
      const symbol = binanceCoinmSymbol(input.ticker);
      const filters = await contractFilters(symbol);
      let leverageMax = MAX_LEVERAGE;
      try {
        const bracket = await options.accountData?.leverageBracket(symbol);
        if (bracket?.maxLeverage !== undefined && bracket.maxLeverage > 0) leverageMax = bracket.maxLeverage;
      } catch {
        // 杠杆档位读不到：表单给执行器的上限，具体上限由下单时的交易所校验兜底。
      }
      return binanceOrderFormOf({
        marketType: INVERSE_MARKET,
        settleCurrency: 'BTC',
        filters,
        entryTypes: ['limit', 'market', 'stop-limit', 'stop-market', 'take-profit-limit', 'take-profit-market', 'trailing-stop'],
        timeInForces: ['GTC', 'IOC', 'FOK'],
        postOnly: true,
        reduceOnly: true,
        leverageMax,
      });
    },

    async place(intent, account) {
      const prefix = intentVenueOf(intent);
      if (prefix !== undefined && prefix !== dataVenue) {
        throw executionError('not-covered', `history-venue-mismatch: ${intent.instrument.venue}:${intent.instrument.ticker} 不属于 ${dataVenue}`);
      }
      const book = bookOf(account, intent.executorSessionId);
      if (book.liquidated) throw paperExecutionError('liquidated');
      const existing = book.orders[intent.clientOrderId] ?? book.history[intent.clientOrderId];
      if (existing !== undefined) {
        if (existing.status === 'open') return paperRestingOrder(existing);
        if (existing.status === 'filled') return fillOf(book, existing);
        throw paperExecutionError('paper-order-closed');
      }

      if (intent.type === 'limit' && (!Number.isFinite(intent.limitPrice) || intent.limitPrice <= 0)) {
        throw paperExecutionError('paper-limit-price-required');
      }
      const ticker = binanceCoinmSymbol(intentTickerOf(intent));
      const accountData = options.accountData;
      if (accountData !== undefined && !feeRates.has(ticker)) {
        const online = await accountData.fees(ticker);
        if (online !== undefined) feeRates.set(ticker, online);
      }
      if (accountData !== undefined && !brackets.has(ticker)) {
        const online = await accountData.leverageBracket(ticker);
        if (online !== undefined) brackets.set(ticker, online);
      }
      const bar = await lastBar(ticker);
      if (bar !== undefined && (!Number.isFinite(bar.close) || bar.close <= 0)) {
        throw executionError('not-covered', 'history-not-installed');
      }
      const instrument = paperInstrumentOfFilters(await contractFilters(ticker));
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
      const size = coinmNotional(1, instrument?.contractSize);
      if (size !== book.contractSize && (Object.keys(book.orders).length || Object.keys(book.positions).length)) {
        throw executionError('rejected', 'binance-coinm-contract-size-changed');
      }
      if (!Number.isSafeInteger(intent.qty)) throw executionError('rejected', 'binance-coinm-precision');
      book.contractSize = size;
      const sized = paperSizeOrder(instrument, intent.qty, sizingPrice);
      if ('error' in sized) throw paperExecutionError(sized.error);
      const orderPrice = intent.type === 'limit'
        ? paperRoundPrice(intent.limitPrice, instrument)
        : paperRoundPrice(sizingPrice, instrument);
      if (sized.qty !== intent.qty || (intent.type === 'limit' && orderPrice !== intent.limitPrice)) {
        throw executionError('rejected', 'binance-coinm-precision');
      }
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
        market: INVERSE_MARKET,
      });

      const online = await matchOnline(book, order, account, bar, true);
      if (online) return online;
      if (bar !== undefined) {
        const match = matchPaperOrder(order, bar, true);
        if (match.kind === 'reject') throw paperExecutionError(match.reason);
        if (match.kind === 'fill') {
          await settleFunding(book, at);
          return applyFill(book, order, match.price, at, match.maker, account.leverage);
        }
        book.orders[order.clientOrderId] = order;
        book.touchedAt = at;
        return paperRestingOrder(order);
      }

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
      // 没有线上 bar：限价单不能拿自己的限价当成交价；市价单/平仓单仍可兜底。
      if (!paperCanFillWithoutBar(intent)) throw paperExecutionError('paper-price-unavailable');
      await settleFunding(book, at);
      return applyFill(book, order, orderPrice, at, false, account.leverage);
    },

    async orderStatus(account, resting) {
      const found = bookWithOrder(account, resting.clientOrderId);
      if (found === undefined) return { status: 'unknown', filledQty: 0, filledNotional: 0 };
      const { book, order } = found;
      const status = () => ({
        ...paperOrderStatus(order),
        ...(order.fillPrice === undefined || order.queue ? {} : { incrementalPrice: order.fillPrice }),
      });
      if (order.status !== 'open') return status();
      const bar = order.queue ? undefined : await lastBar(order.symbol);
      if (order.status !== 'open') return status();
      try {
        const online = await matchOnline(book, order, account, bar, false);
        if (online || order.queue || !bar) return status();
      } catch (error) {
        if ((error as { code?: string })?.code !== 'rejected') throw error;
        paperCloseOrder(book, order, 'rejected');
        return status();
      }
      const match = matchPaperOrder(order, bar, false);
      if (match.kind === 'reject') {
        paperCloseOrder(book, order, 'rejected');
        return status();
      }
      if (match.kind === 'fill') {
        const at = now();
        await settleFunding(book, at);
        try {
          applyFill(book, order, match.price, at, match.maker, account.leverage);
        } catch {
          paperCloseOrder(book, order, 'rejected');
        }
      }
      return status();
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


    async advance(account, executorSessionId, input) {
      const book = bookOf(account, executorSessionId);
      const at = now();
      await settleFunding(book, at);
      if (input.acknowledged.length > 0) {
        const acknowledged = new Set(input.acknowledged);
        book.pendingEffects = book.pendingEffects.filter((effect) => !acknowledged.has(effect.effectId));
      }
      if (book.liquidated) return [...book.pendingEffects];

      const entries: Array<{ symbol: string; position: ContractPositionState; mark: number }> = [];
      let equity = book.cash;
      let maintenance = 0;
      for (const [symbol, position] of Object.entries(book.positions)) {
        if (position.qty === 0) continue;
        const mark = await markOf(symbol, position.avgPrice);
        const rate = (brackets.get(symbol)?.maintenanceMarginBps ?? maintenanceMarginBps) / 10_000;
        equity += position.qty * book.contractSize * (1 / position.avgPrice - 1 / mark);
        maintenance += Math.abs(position.qty) * book.contractSize * rate / mark;
        entries.push({ symbol, position, mark });
      }
      if (entries.length === 0 || equity > maintenance) return [...book.pendingEffects];

      const feeRate = liquidationFeeBps / 10_000;
      const canceledOrderIds = paperOpenOrders(book).map((order) => order.clientOrderId);
      const fees = entries.reduce(
        (sum, entry) => sum + Math.abs(entry.position.qty) * book.contractSize * feeRate / entry.mark,
        0,
      );
      const badDebt = Math.max(0, fees - equity);
      const liquidationPriceOf = (position: ContractPositionState): number | undefined => {
        if (entries.length !== 1) return undefined;
        const rate = (brackets.get(entries[0]!.symbol)?.maintenanceMarginBps ?? maintenanceMarginBps) / 10_000;
        const denominator = book.cash + position.qty * book.contractSize / position.avgPrice;
        if (denominator === 0) return undefined;
        const price = book.contractSize * (position.qty + Math.abs(position.qty) * rate) / denominator;
        return Number.isFinite(price) && price > 0 ? price : undefined;
      };
      let realized = 0;
      const effects: TradingEffect[] = entries.map((entry, index) => {
        const { position, mark, symbol } = entry;
        const instrument: PaperInstrumentRef = {
          venue: options.venue,
          ticker: binanceCoinmInstrument(symbol),
          market: INVERSE_MARKET,
        };
        const qty = Math.abs(position.qty);
        const notional = qty * book.contractSize;
        realized += position.qty * book.contractSize * (1 / position.avgPrice - 1 / mark);
        const liquidationPrice = liquidationPriceOf(position);
        return {
          kind: 'liquidation',
          effectId: `liq:${options.id}:${executorSessionId}:${instrument.ticker}:${position.openedSeq}`,
          accountId: account.id,
          instrument,
          side: position.qty > 0 ? 'sell' : 'buy',
          qty,
          price: mark,
          notional,
          currency: 'BTC',
          feeNotional: notional * feeRate / mark,
          at,
          reason: 'maintenance-margin',
          ...(index === 0 && canceledOrderIds.length > 0 ? { canceledOrderIds } : {}),
          detail: {
            markPrice: mark,
            equity,
            maintenanceMargin: maintenance,
            ...(liquidationPrice === undefined ? {} : { liquidationPrice }),
            ...(index === 0 ? { badDebt } : {}),
          },
        };
      });

      for (const entry of entries) {
        delete book.positions[entry.symbol];
        delete book.fundingAt[entry.symbol];
        delete book.checkedAt[entry.symbol];
      }
      for (const clientOrderId of canceledOrderIds) {
        const order = book.orders[clientOrderId];
        if (order !== undefined) paperCloseOrder(book, order, 'canceled');
      }
      book.realizedPnl += realized;
      book.fees += fees;
      book.cash = Math.max(0, equity - fees);
      book.badDebt = badDebt;
      book.liquidated = true;
      book.touchedAt = at;
      book.pendingEffects.push(...effects);
      return [...book.pendingEffects];
    },

    probe: async () => ({ state: 'connected' }),
    reconcile: async () => ({ ok: true }),

    async snapshot(account) {
      const book = latestBookOf(account);
      if (book !== undefined) return await snapshotOfBook(book);
      const cash = account.balance !== undefined && Number.isFinite(account.balance) && account.balance >= 0
        ? account.balance
        : 1;
      return { cash, positions: [], equity: cash, realizedPnl: 0, fees: 0, funding: 0 };
    },

    async snapshotExecutorSession(account, executorSessionId) {
      return await snapshotOfBook(bookOf(account, executorSessionId));
    },

    readState(executorSessionId) {
      const book = books.get(executorSessionId);
      if (book === undefined) return undefined;
      const positions: CoinmStateBlob['positions'] = Object.entries(book.positions).map(([symbol, position]) => {
        const markPrice = marks.get(symbol)?.price ?? position.avgPrice;
        return {
          instrument: {
            venue: options.venue,
            ticker: binanceCoinmInstrument(symbol),
            market: INVERSE_MARKET,
          },
          qty: position.qty,
          avgPrice: position.avgPrice,
          leverage: position.leverage,
          openedSeq: position.openedSeq,
          markPrice,
          notional: Math.abs(position.qty) * book.contractSize,
        };
      });
      const positionsValue = positions.reduce((sum, position) => sum + position.notional, 0);
      const unrealized = positions.reduce(
        (sum, position) => sum + position.qty * book.contractSize * (1 / position.avgPrice - 1 / position.markPrice),
        0,
      );
      const orders = paperOrdersBlob(book);
      const state: CoinmStateBlob = {
        cash: book.cash,
        positions,
        positionsValue,
        equity: book.cash + unrealized,
        kind: 'coinm',
        liquidated: book.liquidated,
        badDebt: book.badDebt,
        pendingEffects: [...book.pendingEffects],
        realizedPnl: book.realizedPnl,
        fees: book.fees,
        funding: book.funding,
        fundingAt: { ...book.fundingAt },
        checkedAt: { ...book.checkedAt },
        contractSize: book.contractSize,
        seq: book.seq,
        startingEquity: book.startingEquity,
        openedAt: book.openedAt,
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
