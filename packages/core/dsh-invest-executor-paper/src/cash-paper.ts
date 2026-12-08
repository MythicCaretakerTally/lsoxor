// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 现金账户（股票 / ETF / 港股）模拟盘的**通用撮合与账本**。
 *
 * 交易所规则（一手多少、是否 T+1、涨跌停幅度、税率）由 provider 以 {@link CashPaperRules}
 * 传入；这里只做所有现金账户都成立的事：整手/零股清仓、T+1 可卖、冻结资金与冻结
 * 持仓、挂单、撤单、按 bar 推进成交、权益按市值计算。
 *
 * 为什么放在核心而不是各 provider：挂单生命周期、T+1 结算、权益口径与
 * `OrderIntent`/`RestingOrder` 的形状都属于契约层。provider 仍拥有「哪只票、哪个
 * 板块、哪条数据源」的知识 —— 它们通过 `instrumentOf` / `barOf` / `metaOf` 注入。
 *
 * 三条与真实交易所一致的约束：
 *
 * - **同一根 bar 不重复撮合**：挂单记下最后一次看过的 `barAt`，只有更新的 bar
 *   才可能成交。否则「下单 → 同一条 bar 反复查询」会变成无限成交的机器。
 * - **权益 = 现金 + 持仓市值**，不是「现金 + 未实现盈亏」。后者会漏掉持仓成本，
 *   在买入后的第一帧就把账户权益画少一个持仓成本。
 * - **T+1 按上海日期滚动**，不跟浏览器/服务器的本地时区走。
 *
 * @module dsh-invest/host/trading/cash-paper
 */

import type {
  ExecutorScope,
  HoldingView,
  LocalizedText,
  OrderFill,
  OrderForm,
  OrderIntent,
  OrderStatusView,
  PaperBar,
  PaperInstrument,
  PaperOrderFlow,
  RestingOrder,
  TradingAccount,
  TradingExecutor,
} from 'dsh-invest';
import { advanceQueue, joinQueue, parseQueue, sweepDepth, readDepthState, restoreDepthState, type QueuePosition } from './order-flow.ts';
import { cashOrderFormOf } from './order-form.ts';

/** 费用口径：佣金、过户费、印花税；币种由执行器自己的 `settleCurrency` 决定。 */
export interface CashPaperFeeSchedule {
  /** 佣金率（基点，3 = 万三）。 */
  readonly commissionBps: number;
  /** 单边佣金下限。 */
  readonly commissionMin: number;
  /** 过户费率（基点，0.1 = 十万分之一），双边。 */
  readonly transferBps?: number;
  /** 印花税率（基点，5 = 万五）。 */
  readonly stampDutyBps?: number;
  /** 只有卖出收印花税；港股是 false。 */
  readonly stampDutyOnSellOnly?: boolean;
  /** 经手费率（基点，0.341 = 0.00341%），双边。 */
  readonly handlingBps?: number;
  /** 证管费率（基点，0.2 = 0.002%），双边。 */
  readonly regulatoryBps?: number;
}

/** 一个现金市场的交易规则。 */
export interface CashPaperRules {
  /** 一手多少股/份；`instrument.stepSize` 存在时以它为准。 */
  readonly lotSize: number;
  /** 当天买入当天不能卖。 */
  readonly t1: boolean;
  /** 绝对价格上限，如每份最多兑付 1 美元的事件合约。 */
  readonly maxPrice?: number;
  /** 涨跌停幅度（基点）；没有涨跌停时 undefined。 */
  readonly priceLimitBps?: number;
  /** 按标的覆盖涨跌停幅度（板块/ST/退市整理期/新股）；返回 undefined 表示没有涨跌停。 */
  readonly priceLimitBpsOf?: (ref: CashPaperInstrumentRef, name: string | undefined, listedAt: number | undefined) => number | undefined;
  /** 按标的覆盖申报数量规则（科创板 200 股起、1 股递增）。 */
  readonly quantityRuleOf?: (ref: CashPaperInstrumentRef) => { readonly minQty?: number; readonly stepSize?: number } | undefined;
  /** 按标的覆盖 T+1；ETF 里跨境/债券/黄金/货币是 T+0。 */
  readonly t1Of?: (ref: CashPaperInstrumentRef, name: string | undefined) => boolean;
  /** 连续竞价的申报价格笼子（基点，200 = ±2%）；创业板/科创板用。 */
  readonly priceCageBpsOf?: (ref: CashPaperInstrumentRef, name: string | undefined) => number | undefined;
  /** 费用。 */
  readonly fee: CashPaperFeeSchedule;
  /** 结算周期；缺省按 `t1 ? 1 : 0`。 */
  readonly settlementDays?: number;
  /** 同一执行器里 T+0/T+1 混排（ETF）：不写单一结算周期，票据不显示 T+1。 */
  readonly mixedSettlement?: boolean;
  /** 卖出是否允许零股清仓（A 股必须允许）；缺省 true。 */
  readonly allowOddLotClose?: boolean;
  /**
   * 没有已安装 bar 时市价单怎么办：`reference` 用委托里的参考价兜底，
   * `reject` 报 `history-not-installed`。缺省 reject —— 不编价格。
   */
  readonly missingBar?: 'reference' | 'reject';
  /** `instrumentOf` 返回 undefined 时的诊断前缀。 */
  readonly instrumentErrorLabel?: string;
}

/** 一笔订单规约到本 venue 的行情身份。 */
export interface CashPaperInstrumentRef {
  /** 持仓/成交的规范写法（同一只票的多种写法必须归一到同一个 key）。 */
  readonly key: string;
  /** 湖里的源侧代码（不含 exchange 前缀）。 */
  readonly code: string;
  /** 交易所 id（`sh` / `sz` / `bj` / `hk`）。 */
  readonly exchange: string;
}

/** 标的所在市场的交易时段；`undefined` = 连续市场。 */
export interface CashPaperMarketSession {
  readonly open: boolean;
  /** 本交易日第一段开盘；闭市/连续市场缺省。 */
  readonly start?: number;
  readonly nextOpenAt?: number;
}

/** 构造参数。 */
export interface CashPaperOptions {
  readonly scope: ExecutorScope;
  readonly id: string;
  readonly venue: string;
  readonly marketType: string;
  readonly settleCurrency: string;
  readonly rules: CashPaperRules;
  /** 订单里的标的 → 本 venue 的规范身份；返回 undefined = `not-covered`。 */
  readonly instrumentOf: (intent: OrderIntent) => CashPaperInstrumentRef | undefined;
  /** 读一根已安装 bar；没有数据时 undefined。 */
  readonly barOf: (ref: CashPaperInstrumentRef) => Promise<PaperBar | undefined>;
  readonly flowOf?: (ref: CashPaperInstrumentRef) => Promise<PaperOrderFlow | undefined | null>;
  /** 读标的精度/最小下单量；缺省表示不做取整。 */
  readonly metaOf?: (ref: CashPaperInstrumentRef) => Promise<PaperInstrument | undefined>;
  /**
   * 读标的所在市场的交易时段；缺省表示连续市场。
   *
   * 闭市时不能拿最后一根 bar 撮合：市价单拒绝，限价单挂到下一交易时段。
   */
  readonly sessionOf?: (ref: CashPaperInstrumentRef) => Promise<CashPaperMarketSession | undefined>;
  /**
   * 分钟撮合要求 bar 落在当日开盘之后；停牌股的最后成交在上一交易日，不能拿它
   * 成交。日线执行的 provider 不打开它。
   */
  readonly requireFreshBar?: boolean;
  /** 规范 key → 行情身份；给快照/挂单刷新用。缺省时用 `instrumentOf` 反推。 */
  readonly refOfKey: (key: string) => CashPaperInstrumentRef | undefined;
  /** 展示名；进执行器说明。 */
  readonly label?: LocalizedText;
  readonly now?: () => number;
}

/** 一次会话快照；`positions` 带可卖与今日买入，供持仓卡与票据使用。 */
export interface CashPaperSnapshot {
  readonly cash: number;
  readonly availableCash: number;
  readonly positions: readonly HoldingView[];
  readonly equity: number;
  readonly realizedPnl: number;
  readonly fees: number;
}

/** 现金账户模拟盘执行器。 */
export interface CashPaperExecutor extends TradingExecutor {
  place(intent: OrderIntent, account: TradingAccount): Promise<OrderFill | RestingOrder>;
  snapshot(account: TradingAccount): Promise<CashPaperSnapshot>;
  snapshotExecutorSession(account: TradingAccount, executorSessionId: string): Promise<CashPaperSnapshot>;
  orderStatus(account: TradingAccount, order: RestingOrder): Promise<OrderStatusView>;
  openOrders(account: TradingAccount): Promise<readonly unknown[]>;
  cancel(account: TradingAccount, clientOrderId: string): Promise<boolean>;
  readState(executorSessionId: string): unknown;
  restoreState(executorSessionId: string, state: unknown): void;
}

/** 一个持仓；`sellable` 已扣掉 T+1 锁定，`frozenQty` 是挂着的卖单。 */
interface PositionState {
  instrument: { venue: string; ticker: string; market?: string };
  qty: number;
  avgPrice: number;
  sellable: number;
  boughtToday: number;
  boughtOn: string;
  frozenQty: number;
  /** 这个标的当天买入是否锁到次日；逐标的覆盖 ETF 的 T+0。 */
  t1?: boolean;
}

/** 还挂着的限价单。 */
interface OrderState {
  readonly clientOrderId: string;
  readonly accountId: string;
  readonly instrumentKey: string;
  readonly instrument: { venue: string; ticker: string; market?: string };
  readonly side: 'buy' | 'sell';
  readonly qty: number;
  readonly price: number;
  readonly createdAt: number;
  /** 最后一次参与撮合的 bar 时间。 */
  barAt: number;
  filledQty: number;
  filledNotional: number;
  feeNotional: number;
  status: 'open' | 'filled' | 'canceled' | 'rejected' | 'expired';
  /** 买单冻结的现金（含预估费用）。 */
  reserveCash: number;
  queue?: QueuePosition;
  readonly postOnly?: boolean;
  /** 卖单冻结的持仓。 */
  reserveQty: number;
  /** 下单时解析出的涨跌停幅度；ST 这类按标的走的档位不能到 refresh 时再猜。 */
  readonly limitBps?: number;
  /** 下单时解析出的 T+1；T+0 品种不能到成交时再按规则猜。 */
  readonly t1?: boolean;
  readonly venueOrderId?: string;
}

/** 一条会话的账本。 */
interface Book {
  accountId: string;
  cash: number;
  reservedCash: number;
  realizedPnl: number;
  fees: number;
  readonly positions: Record<string, PositionState>;
  readonly orders: Record<string, OrderState>;
  readonly history: OrderState[];
  readonly marks: Record<string, number>;
  seq: number;
  readonly startingEquity: number;
  readonly openedAt: number;
}

/** checkpoint 形状；核心只原样存回。 */
interface StateBlob {
  depthState?: ReturnType<typeof readDepthState>;
  kind: 'cash-paper';
  accountId: string;
  cash: number;
  reservedCash: number;
  positions: readonly (PositionState & {
    instrumentKey: string;
    markPrice: number;
    notional: number;
  })[];
  orders: readonly OrderState[];
  history: readonly OrderState[];
  equity: number;
  realizedPnl: number;
  fees: number;
  seq: number;
  startingEquity: number;
  openedAt: number;
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** 交易所日期（UTC+8）：T+1 的「当天」不能跟着本地时区走。 */
export function shanghaiDay(at: number): string {
  return new Date(at + 8 * 3_600_000).toISOString().slice(0, 10);
}

function sessionIdOf(intent: OrderIntent): string {
  const raw = (intent as unknown as { executorSessionId?: unknown }).executorSessionId;
  return typeof raw === 'string' && raw !== '' ? raw : 'default';
}


function errorWith(code: 'not-covered' | 'rejected' | 'venue-error', message: string): Error {
  return Object.assign(new Error(message), { code });
}

/** 够不够一手：允许极小的浮点误差，避免 0.1 这类步长把整手判成零股。 */
function multipleOf(value: number, step: number): boolean {
  if (!(step > 0)) return true;
  const ratio = value / step;
  const units = Math.round(ratio);
  return units >= 1 && Math.abs(ratio - units) < Math.max(1e-9, Number.EPSILON * ratio);
}

/** 限价只能向更保守的一档对齐。先还原最近档的十进制值，避免 0.3 / 0.1 误差。 */
function priceOfTick(price: number, tick: number | undefined, side: 'buy' | 'sell'): number {
  if (tick === undefined || !(tick > 0)) return price;
  const units = Math.round(price / tick);
  const at = (n: number) => Number((n * tick).toFixed(12));
  const nearest = at(units);
  if (side === 'buy' && nearest > price) return at(units - 1);
  if (side === 'sell' && nearest < price) return at(units + 1);
  return nearest;
}

/**
 * 造一个现金账户模拟盘执行器。
 * @param options - provider 注入的规则、标的解析与行情读取面。
 * @returns `TradingExecutor` 加账本方法。
 */
export function createCashPaperExecutor(options: CashPaperOptions): CashPaperExecutor {
  const now = options.now ?? options.scope.now ?? (() => Date.now());
  const rules = options.rules;
  const books = new Map<string, Book>();
  const marks = new Map<string, { readonly at: number; readonly price: number }>();
  const MARK_TTL_MS = 5_000;

  function bookOf(account: TradingAccount, executorSessionId: string): Book {
    const existing = books.get(executorSessionId);
    if (existing !== undefined) {
      if (existing.accountId === '') existing.accountId = account.id;
      return existing;
    }
    const startingEquity = finite(account.balance) && account.balance >= 0 ? account.balance : 10_000;
    const created: Book = {
      accountId: account.id,
      cash: startingEquity,
      reservedCash: 0,
      realizedPnl: 0,
      fees: 0,
      positions: {},
      orders: {},
      history: [],
      marks: {},
      seq: 0,
      startingEquity,
      openedAt: now(),
    };
    books.set(executorSessionId, created);
    return created;
  }

  function refOf(key: string): CashPaperInstrumentRef | undefined {
    return options.refOfKey(key);
  }

  /** 跨日结算 T+1：昨天及更早买入的股数今天可以卖。 */
  function settle(book: Book, at: number): void {
    const day = shanghaiDay(at);
    for (const position of Object.values(book.positions)) {
      if (position.t1 === false) {
        position.boughtToday = 0;
        position.boughtOn = '';
        continue;
      }
      if (position.boughtOn === '' || position.boughtOn === day) continue;
      position.sellable = Math.min(position.qty, position.sellable + position.boughtToday);
      position.boughtToday = 0;
      position.boughtOn = '';
    }
  }

  /** 佣金 + 过户费（+ 卖出印花税）。 */
  function feeOf(notional: number, side: 'buy' | 'sell'): number {
    const fee = rules.fee;
    const commission = Math.max(fee.commissionMin, notional * (fee.commissionBps / 10_000));
    const transfer = notional * ((fee.transferBps ?? 0) / 10_000);
    const stamp = (fee.stampDutyOnSellOnly ?? true) && side === 'buy'
      ? 0
      : notional * ((fee.stampDutyBps ?? 0) / 10_000);
    const handling = notional * ((fee.handlingBps ?? 0) / 10_000);
    const regulatory = notional * ((fee.regulatoryBps ?? 0) / 10_000);
    const total = commission + transfer + stamp + handling + regulatory;
    return Number.isFinite(total) && total > 0 ? total : 0;
  }

  function priceLimitBpsOf(
    ref: CashPaperInstrumentRef,
    name: string | undefined,
    listedAt: number | undefined,
  ): number | undefined {
    return rules.priceLimitBpsOf?.(ref, name, listedAt) ?? rules.priceLimitBps;
  }

  /** 读市场时段；读不到按连续市场，不因为一次时钟读取失败把单子全判成闭市。 */
  async function marketSession(ref: CashPaperInstrumentRef): Promise<CashPaperMarketSession | undefined> {
    if (options.sessionOf === undefined) return undefined;
    try {
      return await options.sessionOf(ref);
    } catch {
      return undefined;
    }
  }

  /** 闭市的拒单原因；带下一开盘时刻，agent 不用再猜什么时候能下。 */
  function closedReason(session: CashPaperMarketSession): string {
    return session.nextOpenAt === undefined
      ? 'market-closed'
      : `market-closed: next open ${new Date(session.nextOpenAt).toISOString()}`;
  }

  /** 用标的名读表单时没有真实的订单意图；只借 `instrumentOf` 的标的结构化解析。 */
  function probeIntentOf(account: TradingAccount, ticker: string): OrderIntent {
    return {
      clientOrderId: 'order-form',
      executorSessionId: 'order-form',
      accountId: account.id,
      instrument: { venue: options.venue, ticker, market: options.marketType },
      side: 'buy',
      qty: 1,
      basis: 'order-form',
      type: 'market',
      referencePrice: 1,
    };
  }

  /** 开盘后的宽限：第一分钟可能还没有成交，不能因为一根 bar 都没出就判停牌。 */
  const FRESH_GRACE_MS = 5 * 60_000;

  /**
   * 这根 bar 是不是上一交易日的。
   *
   * 停牌股的最后成交停在停牌前；拿它当现价成交等于买到一只当天不能买的票。
   * 只有分钟撮合（`requireFreshBar`）才检查；日线执行器没有当日 bar 是常态。
   */
  function staleBar(bar: PaperBar | undefined, session: CashPaperMarketSession | undefined): boolean {
    if (options.requireFreshBar !== true || session === undefined || !session.open || session.start === undefined) return false;
    if (bar === undefined) return true;
    return bar.at < session.start - FRESH_GRACE_MS;
  }

  /** 限价单穿价后的成交价：开盘更优时按开盘价，不按委托价。 */
  function matchPrice(side: 'buy' | 'sell', limit: number, bar: PaperBar): number {
    const open = finite(bar.open) && bar.open > 0 ? bar.open : limit;
    const raw = side === 'buy' ? Math.min(limit, open) : Math.max(limit, open);
    const low = finite(bar.low) ? bar.low : raw;
    const high = finite(bar.high) ? bar.high : raw;
    return Math.min(Math.max(raw, low), high);
  }

  function checkPriceLimit(price: number, reference: number, limitBps: number | undefined): void {
    if (limitBps === undefined || !(reference > 0) || !(price > 0)) return;
    const change = Math.abs(price / reference - 1) * 10_000;
    if (change > limitBps + 1e-6) throw errorWith('rejected', 'price-limit-exceeded');
  }

  /**
   * 科创/创业连续竞价的申报价格笼子。
   *
   * 交易所的基准价是最优买/卖价，这里只有 bar，用最新收盘近似；加上半个 tick
   * 的宽容，避免正常价格被误拒。日线和盘后不检查。
   */
  function checkPriceCage(
    ref: CashPaperInstrumentRef,
    instrument: PaperInstrument | undefined,
    side: 'buy' | 'sell',
    price: number,
    bar: PaperBar | undefined,
    open: boolean,
  ): void {
    if (!open || bar === undefined || !finite(bar.close) || bar.close <= 0) return;
    const bps = rules.priceCageBpsOf?.(ref, instrument?.name);
    if (bps === undefined) return;
    const tick = instrument?.tickSize ?? 0.01;
    // 交易所口径：低价股按 10 个最小变动单位取宽，创业板 / 科创板保留同样的宽容。
    const upper = Math.max(bar.close * (1 + bps / 10_000), bar.close + 10 * tick);
    const lower = Math.min(bar.close * (1 - bps / 10_000), bar.close - 10 * tick);
    if (side === 'buy' && price > upper) throw errorWith('rejected', 'price-cage-exceeded');
    if (side === 'sell' && price < lower) throw errorWith('rejected', 'price-cage-exceeded');
  }

  /** A 股涨跌停价按 0.01 取整；没有昨收时返回空。 */
  function limitPricesOf(bar: PaperBar | undefined, limitBps: number | undefined): { upper?: number; lower?: number } {
    if (bar?.prevClose === undefined || !(bar.prevClose > 0) || limitBps === undefined) return {};
    return {
      upper: Math.round(bar.prevClose * (1 + limitBps / 10_000) * 100) / 100,
      lower: Math.round(bar.prevClose * (1 - limitBps / 10_000) * 100) / 100,
    };
  }

  /**
   * 一字板：全天只在一个价位成交时，对手盘不存在。
   *
   * 日线没有逐笔，只能用 high == low == 涨/跌停价做保守判断；振幅打开过就当作
   * 有成交机会，不因为收盘停在涨停就拒绝所有买单。
   */
  function lockedOf(bar: PaperBar | undefined, side: 'buy' | 'sell', limitBps: number | undefined): 'up' | 'down' | undefined {
    const { upper, lower } = limitPricesOf(bar, limitBps);
    if (bar === undefined) return undefined;
    if (side === 'buy' && upper !== undefined && bar.low >= upper - 0.005 && bar.high >= upper - 0.005) return 'up';
    if (side === 'sell' && lower !== undefined && bar.high <= lower + 0.005 && bar.low <= lower + 0.005) return 'down';
    return undefined;
  }

  /** 可卖数量：持仓 − 挂着的卖单 − 今日买入（T+1）。 */
  function sellableOf(position: PositionState | undefined): number {
    if (position === undefined) return 0;
    const locked = (position.t1 ?? rules.t1) ? position.boughtToday : 0;
    return Math.max(0, position.qty - position.frozenQty - locked);
  }

  /** 数量/价格收敛到 instrument 约束；买入必须整手，卖出允许整笔零股清仓。 */
  function sizeOf(
    ref: CashPaperInstrumentRef,
    instrument: PaperInstrument | undefined,
    intent: OrderIntent,
    position: PositionState | undefined,
  ): { readonly qty: number; readonly price?: number } | { readonly error: string } {
    if (!finite(intent.qty) || intent.qty <= 0) return { error: 'qty-invalid' };
    const quantityRule = rules.quantityRuleOf?.(ref);
    const step = instrument?.stepSize ?? quantityRule?.stepSize ?? rules.lotSize;
    const minQty = instrument?.minQty ?? quantityRule?.minQty;
    const fullClose = intent.side === 'sell'
      && position !== undefined
      && Math.abs(intent.qty - position.qty) < 1e-9
      && (rules.allowOddLotClose ?? true);
    if (!fullClose && !multipleOf(intent.qty, step)) return { error: 'order-lot-size' };
    if (!fullClose && minQty !== undefined && intent.qty < minQty) return { error: 'order-too-small' };

    if (intent.type === 'market') return { qty: intent.qty };

    if (!Number.isFinite(intent.limitPrice) || intent.limitPrice <= 0) return { error: 'paper-limit-price-required' };
    const price = priceOfTick(intent.limitPrice, instrument?.tickSize, intent.side);
    if (!finite(price) || price <= 0) return { error: 'price-out-of-range' };
    if (rules.maxPrice !== undefined && (intent.limitPrice > rules.maxPrice || price > rules.maxPrice)) {
      return { error: 'price-out-of-range' };
    }
    if (instrument?.minNotional !== undefined && intent.qty * price < instrument.minNotional) return { error: 'order-too-small' };
    return { qty: intent.qty, price };
  }

  /** 下单前的资金/持仓校验；不写账，只在失败时抛。 */
  function validateReservation(book: Book, side: 'buy' | 'sell', qty: number, price: number, position: PositionState | undefined): void {
    const notional = qty * price;
    if (!finite(notional) || notional <= 0) throw errorWith('rejected', 'notional-invalid');
    if (side === 'buy') {
      const fee = feeOf(notional, 'buy');
      if (notional + fee > book.cash - book.reservedCash + 1e-9) throw errorWith('rejected', 'insufficient-funds');
      return;
    }
    if (position === undefined || qty > position.qty - position.frozenQty + 1e-9) {
      throw errorWith('rejected', 'insufficient-position');
    }
    if (qty > sellableOf(position) + 1e-9) {
      throw errorWith('rejected', position.boughtToday > 0 ? 't1-not-sellable' : 'insufficient-position');
    }
  }

  function reserve(book: Book, order: OrderState): void {
    if (order.side === 'buy') {
      book.reservedCash += order.reserveCash;
      return;
    }
    const position = book.positions[order.instrumentKey];
    if (position !== undefined) position.frozenQty += order.reserveQty;
  }

  function release(book: Book, order: OrderState): void {
    if (order.side === 'buy') {
      book.reservedCash = Math.max(0, book.reservedCash - order.reserveCash);
      return;
    }
    const position = book.positions[order.instrumentKey];
    if (position !== undefined) position.frozenQty = Math.max(0, position.frozenQty - order.reserveQty);
  }

  /** 记账成交；所有调用点都已经做过校验。 */
  function applyFill(
    book: Book,
    input: {
      readonly clientOrderId: string;
      readonly accountId: string;
      readonly instrumentKey: string;
      readonly instrument: { venue: string; ticker: string; market?: string };
      readonly side: 'buy' | 'sell';
      readonly qty: number;
      readonly price: number;
      /** 这一笔是否锁到次日；T+0 品种传 false。 */
      readonly t1?: boolean;
    },
    at: number,
    incrementalFee?: number,
  ): OrderFill {
    const day = shanghaiDay(at);
    settle(book, at);
    const position = book.positions[input.instrumentKey];
    const notional = input.qty * input.price;
    const fee = incrementalFee ?? feeOf(notional, input.side);

    if (input.side === 'buy') {
      if (notional + fee > book.cash + 1e-9) throw errorWith('rejected', 'insufficient-funds');
      book.cash -= notional + fee;
      const t1 = input.t1 ?? position?.t1 ?? rules.t1;
      if (position === undefined) {
        book.positions[input.instrumentKey] = {
          instrument: input.instrument,
          qty: input.qty,
          avgPrice: input.price,
          sellable: t1 ? 0 : input.qty,
          boughtToday: t1 ? input.qty : 0,
          boughtOn: t1 ? day : '',
          frozenQty: 0,
          t1,
        };
      } else {
        const qty = position.qty + input.qty;
        position.avgPrice = (position.qty * position.avgPrice + notional) / qty;
        position.qty = qty;
        position.t1 = t1;
        if (!t1) position.sellable += input.qty;
        if (t1) position.boughtToday += input.qty;
        position.boughtOn = t1 ? day : '';
      }
    } else {
      if (position === undefined || input.qty > position.qty + 1e-9) {
        throw errorWith('rejected', 'insufficient-position');
      }
      if (input.qty > sellableOf(position) + 1e-9) throw errorWith('rejected', 't1-not-sellable');
      book.cash += notional - fee;
      book.realizedPnl += (input.price - position.avgPrice) * input.qty;
      position.qty -= input.qty;
      position.sellable = Math.max(0, position.sellable - input.qty);
      if (position.qty <= 1e-9) delete book.positions[input.instrumentKey];
    }

    book.marks[input.instrumentKey] = input.price;
    book.fees += fee;
    book.seq += 1;
    return {
      clientOrderId: input.clientOrderId,
      fillId: `${input.clientOrderId}:${book.seq}`,
      accountId: input.accountId,
      instrument: input.instrument,
      side: input.side,
      qty: input.qty,
      price: input.price,
      notional,
      ...(fee > 0 ? { feeNotional: fee } : {}),
      at,
    };
  }

  /** 读最新的 mark；同一秒里多次快照不再各打一次上游。 */
  async function markOf(ref: CashPaperInstrumentRef, fallback: number): Promise<number> {
    const cached = marks.get(ref.key);
    const at = now();
    if (cached !== undefined && at - cached.at < MARK_TTL_MS) return cached.price;
    try {
      const bar = await options.barOf(ref);
      if (bar !== undefined && finite(bar.close) && bar.close > 0) {
        marks.set(ref.key, { at, price: bar.close });
        return bar.close;
      }
    } catch {
      // 湖缺数据：退回上一次 mark / 成本价，不因为估值失败让快照失败。
    }
    return cached?.price ?? fallback;
  }

  /** 分笔成交按整单累计金额算费用差额，最低佣金只收一次。 */
  function fillResting(book: Book, order: OrderState, qty: number, price: number, at: number) {
    release(book, order);
    const total = order.filledNotional + qty * price;
    const fee = feeOf(total, order.side);
    try {
      applyFill(book, { ...order, qty, price }, at, fee - order.feeNotional);
      order.filledQty += qty;
      order.filledNotional = total;
      order.feeNotional = fee;
      const remaining = order.qty - order.filledQty;
      if (remaining > 1e-9) {
        const cost = remaining * order.price;
        order.reserveCash = order.side === 'buy' ? cost + feeOf(total + cost, 'buy') - fee : 0;
        order.reserveQty = order.side === 'sell' ? remaining : 0;
        reserve(book, order);
        return;
      }
      order.status = 'filled';
    } catch {
      order.status = 'rejected';
    }
    delete book.orders[order.clientOrderId];
    book.history.push(order);
  }

  function advance(book: Book, key: string, flow: PaperOrderFlow, at: number) {
    const orders = Object.values(book.orders).filter((o) => o.instrumentKey === key);
    for (const [order, qty] of advanceQueue(flow, orders, book)) fillResting(book, order, qty, order.price, at);
  }

  /** 优先按逐笔推进。只有未提供双通道的标的才用后续 bar。 */
  async function refresh(book: Book, at: number, onlyKey?: string): Promise<void> {
    /*
     * 闭市时不能用最后一根 bar 撮合：这根 bar 是上一交易时段的，拿它成交等于
     * 用历史价成交。限价单继续挂着，等下一交易时段的新 bar。
     */
    const first = Object.values(book.orders).find((order) => order.status === 'open');
    const firstRef = first === undefined ? undefined : refOf(first.instrumentKey);
    let session: CashPaperMarketSession | undefined;
    if (firstRef !== undefined) {
      session = await marketSession(firstRef);
      if (session !== undefined && !session.open) return;
    }
    const bars = new Map<string, PaperBar | undefined>();
    const processed = new Set<string>();
    for (const order of Object.values(book.orders)) {
      if (order.status !== 'open') continue;
      const ref = refOf(order.instrumentKey);
      if (onlyKey !== undefined && order.instrumentKey !== onlyKey) continue;
      if (processed.has(order.instrumentKey)) continue;
      if (ref && options.flowOf && !bars.has(order.instrumentKey)) {
        const flow = await options.flowOf(ref).catch(() => null);
        if (flow !== undefined) {
          processed.add(ref.key);
          if (flow) {
            for (const pending of Object.values(book.orders)) {
              if (pending.instrumentKey === ref.key && !pending.queue) joinQueue(flow, pending, Object.values(book.orders));
            }
            advance(book, ref.key, flow, at);
          }
          continue;
        }
      }
      // 已按盘口入队的挂单，即使数据源暂时卸载也绝不切回 K 线。
      if (order.queue) continue;
      let bar = bars.get(order.instrumentKey);
      if (!bars.has(order.instrumentKey)) {
        bar = ref === undefined ? undefined : await options.barOf(ref).catch(() => undefined);
        bars.set(order.instrumentKey, bar);
      }
      // 等行情时可能已经撤单，或另一次刷新已完成撮合。
      if (book.orders[order.clientOrderId] !== order || order.status !== 'open') continue;
      if (bar === undefined || !(bar.at > order.barAt)) continue;
      order.barAt = bar.at;
      if (staleBar(bar, session)) continue;
      const orderLimitBps = order.limitBps
        ?? (ref === undefined ? undefined : priceLimitBpsOf(ref, undefined, undefined));
      if (lockedOf(bar, order.side, orderLimitBps) !== undefined) continue;
      const crossed = order.side === 'buy' ? bar.low <= order.price : bar.high >= order.price;
      if (!crossed) continue;
      fillResting(book, order, order.qty - order.filledQty, matchPrice(order.side, order.price, bar), at);
    }
  }

  /** 把一个 intent 折成挂单状态；调用前已校验并确认不会立即成交。 */
  function restingOrderOf(
    intent: OrderIntent,
    ref: CashPaperInstrumentRef,
    qty: number,
    price: number,
    barAt: number,
    at: number,
    limitBps: number | undefined,
    t1: boolean,
  ): OrderState {
    const notional = qty * price;
    return {
      clientOrderId: intent.clientOrderId,
      accountId: intent.accountId,
      instrumentKey: ref.key,
      instrument: intent.instrument,
      side: intent.side,
      qty,
      price,
      createdAt: at,
      ...(intent.postOnly ? { postOnly: true } : {}),
      barAt,
      filledQty: 0,
      filledNotional: 0,
      feeNotional: 0,
      status: 'open',
      reserveCash: intent.side === 'buy' ? notional + feeOf(notional, 'buy') : 0,
      reserveQty: intent.side === 'sell' ? qty : 0,
      ...(limitBps === undefined ? {} : { limitBps }),
      t1,
    };
  }

  function restingView(order: OrderState): RestingOrder {
    return {
      resting: true,
      clientOrderId: order.clientOrderId,
      accountId: order.accountId,
      instrument: order.instrument,
      side: order.side,
      type: 'limit',
      ...(order.postOnly ? { postOnly: true } : {}),
      qty: order.qty,
      price: order.price,
      timeInForce: 'GTC',
      filledQty: order.filledQty,
      filledNotional: order.filledNotional,
      ...(order.feeNotional > 0 ? { feeNotional: order.feeNotional } : {}),
      createdAt: order.createdAt,
      ...(order.venueOrderId === undefined ? {} : { venueOrderId: order.venueOrderId }),
    };
  }

  function statusOf(order: OrderState): OrderStatusView {
    return {
      status: order.status === 'open' ? (order.filledQty > 0 ? 'partial' : 'open') : order.status,
      filledQty: order.filledQty,
      filledNotional: order.filledNotional,
      ...(order.feeNotional > 0 ? { feeNotional: order.feeNotional } : {}),
      ...(order.venueOrderId === undefined ? {} : { venueOrderId: order.venueOrderId }),
    };
  }

  function openRow(order: OrderState): Record<string, unknown> {
    return {
      id: order.clientOrderId,
      clientOrderId: order.clientOrderId,
      instrument: order.instrument,
      side: order.side,
      type: 'limit',
      ...(order.postOnly ? { postOnly: true } : {}),
      qty: order.qty,
      origQty: order.qty,
      price: order.price,
      filledQty: order.filledQty,
      executedQty: order.filledQty,
      ...(order.queue ? { queued: true, queueEstimated: true } : {}),
      filledNotional: order.filledNotional,
      feeNotional: order.feeNotional,
      status: order.filledQty > 0 ? 'partial' : 'open',
      createdAt: order.createdAt,
    };
  }

  /** 按 accountId 找账本；paper 的账户按会话建，正常只会命中一本。 */
  function booksOf(account: TradingAccount): readonly Book[] {
    return [...books.values()].filter((book) => book.accountId === account.id);
  }

  function findOrder(account: TradingAccount, clientOrderId: string): { book: Book; order: OrderState } | undefined {
    for (const book of booksOf(account)) {
      const open = book.orders[clientOrderId];
      if (open !== undefined) return { book, order: open };
      const closed = book.history.find((row) => row.clientOrderId === clientOrderId);
      if (closed !== undefined) return { book, order: closed };
    }
    return undefined;
  }

  async function snapshotOf(account: TradingAccount, executorSessionId: string): Promise<CashPaperSnapshot> {
    const book = bookOf(account, executorSessionId);
    const at = now();
    settle(book, at);
    await refresh(book, at);
    let positionsValue = 0;
    const positions: HoldingView[] = [];
    for (const [key, position] of Object.entries(book.positions)) {
      if (position.qty <= 1e-9) continue;
      const ref = refOf(key);
      const fallback = book.marks[key] ?? position.avgPrice;
      const mark = ref === undefined ? fallback : await markOf(ref, fallback);
      book.marks[key] = mark;
      const notional = position.qty * mark;
      positionsValue += notional;
      positions.push({
        instrument: position.instrument,
        qty: position.qty,
        avgPrice: position.avgPrice,
        markPrice: mark,
        notional,
        sellableQty: Math.max(0, position.sellable - position.frozenQty),
        todayQty: position.boughtToday,
        frozenQty: position.frozenQty,
      });
    }
    return {
      cash: book.cash,
      availableCash: Math.max(0, book.cash - book.reservedCash),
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
    supportsTpSl: false,
    fees: { takerBps: rules.fee.commissionBps },
    lotSize: rules.lotSize,
    ...(rules.mixedSettlement === true
      ? {}
      : { settlementDays: rules.settlementDays ?? (rules.t1 ? 1 : 0) }),
    ...(rules.priceLimitBps === undefined ? {} : { priceLimitBps: rules.priceLimitBps }),
    feeSchedule: {
      commissionBps: rules.fee.commissionBps,
      commissionMin: rules.fee.commissionMin,
      ...(rules.fee.transferBps === undefined ? {} : { transferBps: rules.fee.transferBps }),
      ...(rules.fee.stampDutyBps === undefined ? {} : { stampDutyBps: rules.fee.stampDutyBps }),
      stampDutyOnSellOnly: rules.fee.stampDutyOnSellOnly ?? true,
      ...(rules.fee.handlingBps === undefined ? {} : { handlingBps: rules.fee.handlingBps }),
      ...(rules.fee.regulatoryBps === undefined ? {} : { regulatoryBps: rules.fee.regulatoryBps }),
    },
    description: options.label ?? {
      zh: '现金账户模拟盘：整手、T+1 与费用按交易所规则',
      en: 'Cash-account paper: lots, T+1 and fees follow the exchange rules',
    },
    mode: 'paper',
    modes: ['paper'],
    orderTypes: ['limit', 'market'],
    orderEntryTypes: ['limit', 'market'],
    timeInForces: ['GTC', 'IOC', 'FOK'],
    postOnly: true,
    selectable: true,

    async orderForm(input): Promise<OrderForm | undefined> {
      const ticker = input.ticker.trim();
      const ref = ticker === '' ? undefined : options.instrumentOf(probeIntentOf(input.account, ticker));
      if (ref === undefined) {
        throw errorWith('not-covered', `${options.rules.instrumentErrorLabel ?? 'cash-paper-instrument-invalid'}: ${options.venue}:${ticker}`);
      }
      let instrument: PaperInstrument | undefined;
      try {
        instrument = await options.metaOf?.(ref);
      } catch {
        instrument = undefined;
      }
      const bar = await options.barOf(ref).catch(() => undefined);
      return cashOrderFormOf({
        rules,
        ref,
        ...(instrument === undefined ? {} : { instrument }),
        ...(bar === undefined ? {} : { bar }),
        currency: options.settleCurrency,
        marketType: options.marketType,
      });
    },

    async previewOrder(intent) {
      const ref = options.instrumentOf(intent);
      if (ref === undefined) {
        throw errorWith('not-covered', `${options.rules.instrumentErrorLabel ?? 'cash-paper-instrument-invalid'}: ${options.venue}:${intent.instrument.ticker}`);
      }
      let instrument: PaperInstrument | undefined;
      try {
        instrument = await options.metaOf?.(ref);
      } catch {
        instrument = undefined;
      }
      const bar = await options.barOf(ref).catch(() => undefined);
      const session = await marketSession(ref);
      const open = session === undefined || session.open;
      const tick = instrument?.tickSize;
      const sized = sizeOf(ref, instrument, intent, undefined);
      const reference = finite(intent.referencePrice) && intent.referencePrice > 0
        ? intent.referencePrice
        : (bar !== undefined && finite(bar.close) && bar.close > 0 ? bar.close : 0);
      const limitPrice = intent.type === 'limit' ? intent.limitPrice : reference;
      const price = intent.type === 'limit'
        ? priceOfTick(limitPrice, tick, intent.side)
        : reference;
      const qty = intent.qty;
      const notional = Number.isFinite(qty * price) ? qty * price : 0;
      const fee = notional > 0 ? feeOf(notional, intent.side) : 0;
      const issues: string[] = [];
      const push = (issue: string): void => {
        if (issues.length === 0) issues.push(issue);
      };
      if ('error' in sized) push(sized.error);
      else if (intent.type === 'market' && staleBar(bar, session)) push('no-recent-trade');
      if (issues.length === 0) {
        const limitBps = priceLimitBpsOf(ref, instrument?.name, instrument?.listedAt);
        const prevClose = bar?.prevClose !== undefined && bar.prevClose > 0 ? bar.prevClose : undefined;
        const bandReference = open
          ? (prevClose ?? (reference > 0 ? reference : (bar?.open ?? 0)))
          : (bar !== undefined && bar.close > 0 ? bar.close : (prevClose ?? reference));
        if (!(price > 0)) {
          push(intent.type === 'market' ? 'history-not-installed' : 'price-out-of-range');
        } else if (rules.maxPrice !== undefined && price > rules.maxPrice) {
          push('price-invalid');
        } else {
          try {
            checkPriceLimit(price, bandReference, limitBps);
            if (intent.type === 'limit') checkPriceCage(ref, instrument, intent.side, price, bar, open);
          } catch (error) {
            push(error instanceof Error ? error.message : 'rejected');
          }
          if (issues.length === 0 && instrument?.minNotional !== undefined && notional < instrument.minNotional) {
            push('order-too-small');
          }
        }
      }
      return {
        qty,
        price,
        notional,
        ...(fee > 0 ? { fee } : {}),
        issues,
      };
    },

    async place(intent, account): Promise<OrderFill | RestingOrder> {
      if (intent.stopPrice !== undefined || intent.trailingStop !== undefined) {
        throw errorWith('rejected', 'unsupported-order-type');
      }
      if (intent.reduceOnly && intent.side === 'buy') throw errorWith('rejected', 'reduce-only-wrong-side');
      const tif = intent.timeInForce ?? 'GTC';
      if (intent.postOnly && (intent.type !== 'limit' || tif !== 'GTC')) throw errorWith('rejected', 'invalid-post-only');
      const sessionId = sessionIdOf(intent);
      const book = bookOf(account, sessionId);
      const at = now();
      settle(book, at);
      await refresh(book, at);

      const ref = options.instrumentOf(intent);
      if (ref === undefined) throw errorWith('not-covered', `${options.rules.instrumentErrorLabel ?? 'cash-paper-instrument-invalid'}: ${intent.instrument === undefined ? 'unknown' : `${intent.instrument.venue}:${intent.instrument.ticker}`}`);
      const session = await marketSession(ref);
      const open = session === undefined || session.open;
      if (intent.type === 'market' && session !== undefined && !session.open) {
        throw errorWith('rejected', closedReason(session));
      }
      let instrument: PaperInstrument | undefined;
      try {
        instrument = await options.metaOf?.(ref);
      } catch {
        instrument = undefined;
      }
      const position = book.positions[ref.key];
      const sized = sizeOf(ref, instrument, intent, position);
      if ('error' in sized) throw errorWith('rejected', sized.error);

      const bar = await options.barOf(ref).catch(() => undefined);
      const flow = open && options.flowOf ? await options.flowOf(ref).catch(() => null) : undefined;
      if (flow) advance(book, ref.key, flow, now());
      if (Object.hasOwn(book.orders, intent.clientOrderId) || book.history.some((o) => o.clientOrderId === intent.clientOrderId)) throw errorWith('rejected', 'duplicate-client-order-id');
      const stale = staleBar(bar, session);
      const t1 = rules.t1Of?.(ref, instrument?.name) ?? rules.t1;
      const hasDepth = flow !== null && flow !== undefined && flow.depth !== undefined;
      if (intent.type === 'market' && stale && !hasDepth) throw errorWith('rejected', 'no-recent-trade');
      const reference = finite(intent.referencePrice) && intent.referencePrice > 0 ? intent.referencePrice : 0;
      const limitBps = priceLimitBpsOf(ref, instrument?.name, instrument?.listedAt);
      const prevClose = bar?.prevClose !== undefined && bar.prevClose > 0 ? bar.prevClose : undefined;
      /*
       * 闭市时最后一根 bar 是刚收盘的那一场，它的 close 才是下一场的昨收；
       * 用它当涨跌停分母，否则周五盘后挂周一的价格会按周四的收盘判。
       */
      const bandReference = open
        ? (prevClose ?? (reference > 0 ? reference : (bar?.open ?? 0)))
        : (bar !== undefined && bar.close > 0 ? bar.close : (prevClose ?? reference));

      if (intent.type === 'limit') {
        const price = sized.price ?? intent.limitPrice;
        checkPriceLimit(price, bandReference, limitBps);
        checkPriceCage(ref, instrument, intent.side, price, bar, open);
        validateReservation(book, intent.side, sized.qty, price, book.positions[ref.key]);
        const take = hasDepth ? sweepDepth(book, flow!, intent.side, sized.qty, price) : undefined;
        const crossed = flow === undefined && open && !stale && bar !== undefined
          && lockedOf(bar, intent.side, limitBps) === undefined
          && (intent.side === 'buy' ? bar.close <= price : bar.close >= price);
        const qty = take?.qty ?? (crossed ? sized.qty : 0);
        if (intent.postOnly && qty > 0) throw errorWith('rejected', 'paper-post-only-would-take');
        if (tif === 'FOK' && qty < sized.qty) throw errorWith('rejected', 'paper-fok-not-filled');
        if (tif === 'IOC' && qty === 0) throw errorWith('rejected', 'paper-ioc-not-filled');
        if (qty < sized.qty && tif === 'GTC') {
          const order = restingOrderOf(intent, ref, sized.qty, price, bar?.at ?? 0, now(), limitBps, t1);
          if (flow !== undefined) joinQueue(flow, order, Object.values(book.orders));
          book.orders[order.clientOrderId] = order;
          reserve(book, order);
          if (take && qty > 0) {
            fillResting(book, order, qty, take.price, now());
            take.commit();
          }
          return restingView(order);
        }
        const fillPrice = take?.price ?? bar!.close;
        const fill = applyFill(book, {
          clientOrderId: intent.clientOrderId,
          accountId: intent.accountId,
          instrumentKey: ref.key,
          instrument: intent.instrument,
          side: intent.side,
          qty,
          price: fillPrice,
          t1,
        }, now());
        take?.commit();
        return fill;
      }

      if (flow === null) throw errorWith('rejected', 'paper-orderbook-unavailable');
      const take = hasDepth ? sweepDepth(book, flow!, intent.side, sized.qty) : undefined;
      if (take && take.qty < sized.qty) throw errorWith('rejected', 'paper-insufficient-depth');
      const fallback = (rules.missingBar ?? 'reject') === 'reference' ? reference : 0;
      const price = take?.price ?? (bar !== undefined && finite(bar.close) && bar.close > 0 ? bar.close : fallback);
      if (price > (rules.maxPrice ?? Infinity)) throw errorWith('rejected', 'price-invalid');
      if (!(price > 0)) throw errorWith('not-covered', 'history-not-installed');
      if (instrument?.minNotional !== undefined && sized.qty * price < instrument.minNotional) {
        throw errorWith('rejected', 'order-too-small');
      }
      checkPriceLimit(price, bandReference, limitBps);
      const locked = take ? undefined : lockedOf(bar, intent.side, limitBps);
      if (locked === 'up') throw errorWith('rejected', 'limit-up-locked');
      if (locked === 'down') throw errorWith('rejected', 'limit-down-locked');
      validateReservation(book, intent.side, sized.qty, price, book.positions[ref.key]);
      const fill = applyFill(book, {
        clientOrderId: intent.clientOrderId,
        accountId: intent.accountId,
        instrumentKey: ref.key,
        instrument: intent.instrument,
        side: intent.side,
        qty: sized.qty,
        price,
        t1,
      }, now());
      take?.commit();
      return fill;
    },

    async orderStatus(account, order): Promise<OrderStatusView> {
      const found = findOrder(account, order.clientOrderId);
      if (found === undefined) {
        return { status: 'unknown', filledQty: 0, filledNotional: 0 };
      }
      const at = now();
      settle(found.book, at);
      if (found.order.status === 'open') await refresh(found.book, at, found.order.instrumentKey);
      return statusOf(found.order);
    },

    async openOrders(account): Promise<readonly unknown[]> {
      const at = now();
      const rows: Record<string, unknown>[] = [];
      for (const book of booksOf(account)) {
        settle(book, at);
        // 刻意不在这里推进挂单：`order.sync` 要靠「同步前」的累计成交做差额。
        for (const order of Object.values(book.orders)) rows.push(openRow(order));
      }
      return rows;
    },

    async cancel(account, clientOrderId): Promise<boolean> {
      const found = findOrder(account, clientOrderId);
      if (found === undefined || found.order.status !== 'open') return false;
      if (found.order.queue) {
        const at = now();
        settle(found.book, at);
        await refresh(found.book, at, found.order.instrumentKey);
        if (found.order.status !== 'open') return false;
      }
      release(found.book, found.order);
      found.order.status = 'canceled';
      delete found.book.orders[clientOrderId];
      found.book.history.push(found.order);
      return true;
    },

    async snapshot(account) {
      const cash = finite(account.balance) && account.balance >= 0 ? account.balance : 10_000;
      return { cash, availableCash: cash, positions: [], equity: cash, realizedPnl: 0, fees: 0 };
    },

    async snapshotExecutorSession(account, executorSessionId) {
      return await snapshotOf(account, executorSessionId);
    },

    readState(executorSessionId) {
      const book = books.get(executorSessionId);
      if (book === undefined) return undefined;
      settle(book, now());
      let positionsValue = 0;
      const positions = Object.entries(book.positions)
        .filter(([, position]) => position.qty > 1e-9)
        .map(([key, position]) => {
          const markPrice = book.marks[key] ?? position.avgPrice;
          const notional = position.qty * markPrice;
          positionsValue += notional;
          return {
            instrument: position.instrument,
            instrumentKey: key,
            qty: position.qty,
            avgPrice: position.avgPrice,
            sellable: position.sellable,
            boughtToday: position.boughtToday,
            boughtOn: position.boughtOn,
            frozenQty: position.frozenQty,
            ...(position.t1 === undefined ? {} : { t1: position.t1 }),
            markPrice,
            notional,
          };
        });
      const state: StateBlob = {
        kind: 'cash-paper',
        depthState: readDepthState(book),
        accountId: book.accountId,
        cash: book.cash,
        reservedCash: book.reservedCash,
        positions,
        orders: Object.values(book.orders).map((o) => ({ ...o, queue: parseQueue(o.queue) })),
        history: [...book.history],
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
      const parsed = parseState(state);
      if (parsed === undefined) throw errorWith('venue-error', 'cash-paper-state-corrupt');
      restoreDepthState(parsed, (state as StateBlob).depthState);
      books.set(executorSessionId, parsed);
    },
  };
}

/**
 * checkpoint 的严格解析：坏数据必须抛错，不能静默清空一本可能有仓位的账。
 *
 * 同时接受迁移前 tencent/eastmoney 写下的两种旧形状（只有 `positions`，没有挂单）：
 * 用户已有的模拟盘会话在升级后不应该因为账本格式变化而失败。
 */
function parseState(raw: unknown): Book | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const value = raw as Record<string, unknown>;
  const cash = value['cash'];
  if (!finite(cash) || !Array.isArray(value['positions'])) return undefined;

  const positions: Record<string, PositionState> = {};
  const marks: Record<string, number> = {};
  for (const row of value['positions']) {
    if (typeof row !== 'object' || row === null) return undefined;
    const position = row as Record<string, unknown>;
    const instrumentKey = position['instrumentKey'];
    if (typeof instrumentKey !== 'string' || instrumentKey === '') return undefined;
    const rawInstrument = position['instrument'];
    const instrument = typeof rawInstrument === 'object' && rawInstrument !== null
      ? rawInstrument as { venue?: unknown; ticker?: unknown; market?: unknown }
      : undefined;
    const qty = position['qty'];
    const avgPrice = position['avgPrice'];
    if (instrument === undefined || typeof instrument.venue !== 'string' || typeof instrument.ticker !== 'string' || !finite(qty) || qty <= 0 || !finite(avgPrice)) return undefined;
    const key = instrumentKey;
    positions[key] = {
      instrument: { venue: instrument.venue, ticker: instrument.ticker, ...(typeof instrument.market === 'string' ? { market: instrument.market } : {}) },
      qty,
      avgPrice,
      sellable: finite(position['sellable']) ? Math.min(qty, Math.max(0, position['sellable'])) : qty,
      boughtToday: finite(position['boughtToday']) ? Math.min(qty, Math.max(0, position['boughtToday'])) : 0,
      // 旧 tencent 用 `boughtDay`，旧 eastmoney 用 `boughtOn`。
      boughtOn: typeof position['boughtOn'] === 'string'
        ? position['boughtOn']
        : typeof position['boughtDay'] === 'string' ? position['boughtDay'] : '',
      frozenQty: finite(position['frozenQty']) ? Math.max(0, position['frozenQty']) : 0,
      ...(typeof position['t1'] === 'boolean' ? { t1: position['t1'] } : {}),
    };
    if (finite(position['markPrice']) && position['markPrice'] > 0) marks[key] = position['markPrice'];
  }

  const orders: Record<string, OrderState> = {};
  const history: OrderState[] = [];
  const readOrder = (row: unknown): OrderState | undefined => {
    if (typeof row !== 'object' || row === null) return undefined;
    const order = row as Record<string, unknown>;
    if (typeof order['clientOrderId'] !== 'string' || typeof order['instrumentKey'] !== 'string') return undefined;
    const rawInstrument = order['instrument'];
    if (typeof rawInstrument !== 'object' || rawInstrument === null) return undefined;
    const instrument = rawInstrument as { venue?: unknown; ticker?: unknown; market?: unknown };
    if (typeof instrument.venue !== 'string' || typeof instrument.ticker !== 'string') return undefined;
    if (order['side'] !== 'buy' && order['side'] !== 'sell') return undefined;
    if (!finite(order['qty']) || !finite(order['price']) || !finite(order['createdAt'])) return undefined;
    return {
      clientOrderId: order['clientOrderId'],
      accountId: typeof order['accountId'] === 'string' ? order['accountId'] : '',
      instrumentKey: order['instrumentKey'],
      instrument: { venue: instrument.venue, ticker: instrument.ticker, ...(typeof instrument.market === 'string' ? { market: instrument.market } : {}) },
      side: order['side'],
      qty: order['qty'],
      price: order['price'],
      createdAt: order['createdAt'],
      queue: parseQueue(order['queue']),
      ...(order['postOnly'] === true ? { postOnly: true } : {}),
      barAt: finite(order['barAt']) ? order['barAt'] : 0,
      filledQty: finite(order['filledQty']) ? order['filledQty'] : 0,
      filledNotional: finite(order['filledNotional']) ? order['filledNotional'] : 0,
      feeNotional: finite(order['feeNotional']) ? order['feeNotional'] : 0,
      status: order['status'] === 'filled' || order['status'] === 'canceled'
        || order['status'] === 'rejected' || order['status'] === 'expired'
        ? order['status'] : 'open',
      reserveCash: finite(order['reserveCash']) ? order['reserveCash'] : 0,
      reserveQty: finite(order['reserveQty']) ? order['reserveQty'] : 0,
      ...(finite(order['limitBps']) ? { limitBps: order['limitBps'] } : {}),
      ...(typeof order['t1'] === 'boolean' ? { t1: order['t1'] } : {}),
      ...(typeof order['venueOrderId'] === 'string' ? { venueOrderId: order['venueOrderId'] } : {}),
    };
  };
  if (value['orders'] !== undefined && !Array.isArray(value['orders'])) return undefined;
  for (const row of Array.isArray(value['orders']) ? value['orders'] : []) {
    const order = readOrder(row);
    if (order === undefined || order.status !== 'open' || Object.hasOwn(orders, order.clientOrderId)
      || order.qty <= 0 || order.price <= 0 || order.filledQty < 0 || order.filledQty >= order.qty) return undefined;
    orders[order.clientOrderId] = order;
  }
  for (const row of Array.isArray(value['history']) ? value['history'] : []) {
    const order = readOrder(row);
    if (order !== undefined) history.push(order);
  }

  return {
    accountId: typeof value['accountId'] === 'string' ? value['accountId'] : '',
    cash,
    reservedCash: finite(value['reservedCash']) ? value['reservedCash'] : 0,
    realizedPnl: finite(value['realizedPnl']) ? value['realizedPnl'] : 0,
    fees: finite(value['fees']) ? value['fees'] : 0,
    positions,
    orders,
    history,
    marks,
    seq: finite(value['seq']) ? value['seq'] : 0,
    startingEquity: finite(value['startingEquity']) ? value['startingEquity'] : cash,
    openedAt: finite(value['openedAt']) ? value['openedAt'] : 0,
  };
}
