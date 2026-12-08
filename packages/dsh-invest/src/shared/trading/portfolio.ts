// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 投资组合：账本的一个切片。
 *
 * 组合**不是实体**：它没有 id 分配器、没有文件、没有 CRUD，每次都从 `fill` 与
 * 持仓快照重算。两种切片各自回答一个问题 ——
 *
 * - `account`：「这个资金账户现在持有什么、权益多少」。持仓与现金取**场地**的口径
 *   （paper 账本或执行器快照），因为外部活动（别处下的单）只体现在那里。
 * - `strategy`：「这个策略在各账户上的合并头寸与盈亏」。策略不拥有资金，所以没有
 *   cash/equity；头寸只能由它自己的成交合并出来。
 *
 * 空头用**有符号持仓**表示：`qty < 0` 是空头，`avgPrice` 随之为负数（成本口径），
 * 这样 `(mark - avg) * qty` 对多空都给出正确方向的未实现盈亏。
 *
 * @module dsh-invest/shared/trading/portfolio
 */

import { instrumentKeyOf, type ExecutionMode, type HoldingView, type OrderInstrumentRef } from './types.ts';

/** 切片维度。 */
export type PortfolioScope =
  | { readonly kind: 'account'; readonly accountId: string }
  | { readonly kind: 'strategy'; readonly strategyId: string };

/** 组合里的一行持仓。 */
export interface PortfolioPosition {
  readonly instrument: OrderInstrumentRef;
  /** 有符号：负数是空头。 */
  readonly qty: number;
  /** 有符号成本；空头为负。 */
  readonly avgPrice: number;
  /** 最近观察价；没有行情时等于 `avgPrice`（与 `HoldingView` 同口径）。 */
  readonly markPrice: number;
  readonly notional: number;
  readonly unrealizedPnl: number;
  /** 占权益（account）或占 gross（strategy）的有符号比例；空头为负，分母为 0 时为 0。 */
  readonly weight: number;
}

/** 账户切片的执行器身份：provider 的持仓卡靠它选型。 */
export interface PortfolioExecutor {
  readonly executorId: string;
  /** provider 身份（执行器 venue），与 executor UI 注册表的 `pluginId` 同一份。 */
  readonly pluginId: string;
  /** 市场种类（`spot` / `perp` / `stock` / `etf` …），与注册表的 `kind` 同一份。 */
  readonly kind: string;
  readonly venue: string;
  readonly mode: ExecutionMode;
  /** 执行器声明的规范市场键（`linear-usdt` / `inverse-btc` …）。 */
  readonly marketType?: string;
  /** 执行器声明的记账币。 */
  readonly currency?: string;
}

/** 组合视图。 */
export interface PortfolioView {
  /** `acct:<accountId>` 或 `strat:<strategyId>`。 */
  readonly id: string;
  readonly scope: PortfolioScope;
  readonly label: string;
  /** 重算时刻（epoch 毫秒）。 */
  readonly asOf: number;
  /** 只有 account 切片有：策略不拥有资金。 */
  readonly cash?: number;
  readonly equity?: number;
  readonly positions: readonly PortfolioPosition[];
  /** 只有 account 切片有：账户绑定的执行器身份。 */
  readonly executor?: PortfolioExecutor;
  /** 敞口：net = Σ signed notional；gross = Σ |signed notional|。 */
  readonly exposure: { readonly net: number; readonly gross: number };
  /** 对账残差（只有 account 切片有）：场所快照 vs 本地账本。 */
  readonly reconciliation?: readonly PortfolioReconciliationRow[];
  /** 本系统记录到的已实现盈亏（含手续费）；外部活动不在其中。 */
  readonly realizedPnl: number;
  readonly unrealizedPnl: number;
}

/** 一行对账残差。 */
export interface PortfolioReconciliationRow {
  readonly instrument: OrderInstrumentRef;
  /** 本地账本的数量（成交，加上对账采纳的 venue 快照）。 */
  readonly oursQty: number;
  /** 场所快照的数量。 */
  readonly venueQty: number;
  /** 差额：venue - ours。 */
  readonly diffQty: number;
}

/** 组合里用到的一条成交。 */
export interface PortfolioFill {
  readonly instrument: OrderInstrumentRef;
  readonly side: 'buy' | 'sell';
  readonly qty: number;
  readonly price: number;
  /** 手续费；缺省 0。 */
  readonly fee?: number;
}

/** 账本里的一个有符号头寸。 */
export interface BookPosition {
  readonly qty: number;
  readonly avgPrice: number;
  readonly instrument: OrderInstrumentRef;
}

/** 组合 id。 */
export function portfolioViewId(scope: PortfolioScope): string {
  return scope.kind === 'account' ? `acct:${scope.accountId}` : `strat:${scope.strategyId}`;
}

/**
 * 把一条成交记进账本，返回它带来的已实现盈亏。
 *
 * 同向加仓按数量加权更新成本；反向先平后开，平掉的部分结算已实现盈亏，
 * 剩余部分以成交价重设成本。手续费从已实现盈亏里扣。
 * @param book - 标的键 → 有符号头寸。
 * @param fill - 成交。
 * @returns 这条成交的已实现盈亏（含手续费）。
 */
export function applyFill(book: Map<string, BookPosition>, fill: PortfolioFill): number {
  const fee = typeof fill.fee === 'number' && Number.isFinite(fill.fee) ? fill.fee : 0;
  const key = instrumentKeyOf(fill.instrument);
  const current = book.get(key);
  const delta = fill.side === 'buy' ? fill.qty : -fill.qty;
  if (current === undefined || current.qty === 0) {
    book.set(key, { qty: delta, avgPrice: fill.price, instrument: fill.instrument });
    return -fee;
  }
  const sameSide = Math.sign(current.qty) === Math.sign(delta);
  if (sameSide) {
    const held = Math.abs(current.qty);
    const added = Math.abs(delta);
    book.set(key, {
      qty: current.qty + delta,
      avgPrice: (current.avgPrice * held + fill.price * added) / (held + added),
      instrument: current.instrument,
    });
    return -fee;
  }
  const closed = Math.min(Math.abs(current.qty), Math.abs(delta));
  const realized = (fill.price - current.avgPrice) * closed * Math.sign(current.qty) - fee;
  const next = current.qty + delta;
  if (next === 0) book.delete(key);
  else if (Math.sign(next) !== Math.sign(current.qty)) book.set(key, { qty: next, avgPrice: fill.price, instrument: current.instrument });
  else book.set(key, { qty: next, avgPrice: current.avgPrice, instrument: current.instrument });
  return realized;
}

/** 从成交序列算头寸与已实现盈亏。 */
export function bookFromFills(fills: readonly PortfolioFill[]): { readonly book: Map<string, BookPosition>; readonly realizedPnl: number } {
  const book = new Map<string, BookPosition>();
  let realizedPnl = 0;
  for (const fill of fills) realizedPnl += applyFill(book, fill);
  return { book, realizedPnl };
}

/** 把账本按给定的 mark 价格标成组合行。 */
export function valueBook(
  book: ReadonlyMap<string, BookPosition>,
  marks: ReadonlyMap<string, number>,
): { readonly positions: readonly PortfolioPosition[]; readonly unrealizedPnl: number } {
  const positions: PortfolioPosition[] = [];
  let unrealizedPnl = 0;
  for (const [key, position] of book) {
    const markPrice = marks.get(key) ?? position.avgPrice;
    const unrealized = (markPrice - position.avgPrice) * position.qty;
    unrealizedPnl += unrealized;
    positions.push({
      instrument: position.instrument,
      qty: position.qty,
      avgPrice: position.avgPrice,
      markPrice,
      notional: position.qty * markPrice,
      unrealizedPnl: unrealized,
      // 具体分母由调用方给（account 用 equity，strategy 用 gross）;这里只给 0 占位。
      weight: 0,
    });
  }
  positions.sort((left, right) => instrumentKeyOf(left.instrument).localeCompare(instrumentKeyOf(right.instrument)));
  return { positions, unrealizedPnl };
}

/** 敞口：net 是有符号和，gross 是绝对值之和。 */
function exposureOf(positions: readonly PortfolioPosition[]): { readonly net: number; readonly gross: number } {
  let net = 0;
  let gross = 0;
  for (const position of positions) {
    net += position.notional;
    gross += Math.abs(position.notional);
  }
  return { net, gross };
}

/**
 * account 切片：持仓与现金取场地的口径。
 *
 * `ours` 给了就同时算对账残差：我方由成交派生的数量与场所快照逐标的比较。
 * @param input - 账户、快照持仓、现金、已实现盈亏与我方派生账本。
 * @returns 组合视图。
 */
export function buildAccountPortfolio(input: {
  readonly accountId: string;
  readonly label: string;
  readonly asOf: number;
  readonly cash: number;
  readonly equity?: number;
  readonly positions: readonly HoldingView[];
  readonly realizedPnl: number;
  readonly ours?: ReadonlyMap<string, BookPosition>;
  readonly executor?: PortfolioExecutor;
  /** 这个账户的场所；带上后每行持仓都标出场所。 */
  readonly venue?: string;
}): PortfolioView {
  const equity = input.equity;
  const rows = input.positions
    .map((position) => {
      /*
       * `HoldingView.notional` 是**敞口大小**（空头也取正），风控的 reduce-only
       * 判据依赖它。组合视图要的是有符号名义，net 才对得上多空；符号从 qty 补，
       * 金额本身仍用执行器给的口径（COIN-M 的 notional 不是 qty × 标记价）。
       */
      const notional = position.qty < 0 ? -Math.abs(position.notional) : Math.abs(position.notional);
      return {
        instrument: position.instrument,
        qty: position.qty,
        avgPrice: position.avgPrice,
        markPrice: position.markPrice,
        notional,
        unrealizedPnl: (position.markPrice - position.avgPrice) * position.qty,
      };
    })
    .sort((left, right) => instrumentKeyOf(left.instrument).localeCompare(instrumentKeyOf(right.instrument)));
  const positions: PortfolioPosition[] = rows.map((position) => ({
    ...position,
    weight: equity === undefined || equity === 0 ? 0 : position.notional / equity,
  }));
  const unrealizedPnl = positions.reduce((sum, position) => sum + position.unrealizedPnl, 0);
  const scope: PortfolioScope = { kind: 'account', accountId: input.accountId };
  return {
    id: portfolioViewId(scope),
    scope,
    label: input.label,
    asOf: input.asOf,
    cash: input.cash,
    ...(equity === undefined ? {} : { equity }),
    positions,
    ...(input.executor === undefined ? {} : { executor: input.executor }),
    exposure: exposureOf(positions),
    ...(input.ours === undefined ? {} : { reconciliation: reconciliationOf(input.ours, input.positions) }),
    realizedPnl: input.realizedPnl,
    unrealizedPnl,
  };
}

/** 逐标的比较「我方派生」与「场所快照」;两边都没有的标的不出现。 */
function reconciliationOf(
  ours: ReadonlyMap<string, BookPosition>,
  venue: readonly HoldingView[],
): readonly PortfolioReconciliationRow[] {
  const venueQty = new Map<string, number>();
  for (const position of venue) venueQty.set(instrumentKeyOf(position.instrument), position.qty);
  const ids = new Set<string>([...ours.keys(), ...venueQty.keys()]);
  const rows: PortfolioReconciliationRow[] = [];
  for (const key of [...ids].sort()) {
    const position = ours.get(key);
    const instrument = position?.instrument ?? venue.find((one) => instrumentKeyOf(one.instrument) === key)?.instrument;
    if (instrument === undefined) continue;
    const oursQty = position?.qty ?? 0;
    const held = venueQty.get(key) ?? 0;
    rows.push({ instrument, oursQty, venueQty: held, diffQty: held - oursQty });
  }
  return rows;
}

/**
 * strategy 切片：策略不拥有资金，所以没有 cash/equity。
 * @param input - 策略、成交、mark 价格与重算时刻。
 * @returns 组合视图。
 */
export function buildStrategyPortfolio(input: {
  readonly strategyId: string;
  readonly label: string;
  readonly asOf: number;
  readonly fills: readonly PortfolioFill[];
  readonly marks: ReadonlyMap<string, number>;
  /** 标的 → 场所；策略的成交可能来自多个场所，逐标的给。 */
  readonly venues?: ReadonlyMap<string, string>;
}): PortfolioView {
  const { book, realizedPnl } = bookFromFills(input.fills);
  const { positions, unrealizedPnl } = valueBook(book, input.marks);
  const exposure = exposureOf(positions);
  const weighted = positions.map((position) => ({
    ...position,
    weight: exposure.gross === 0 ? 0 : position.notional / exposure.gross,
  }));
  const scope: PortfolioScope = { kind: 'strategy', strategyId: input.strategyId };
  return {
    id: portfolioViewId(scope),
    scope,
    label: input.label,
    asOf: input.asOf,
    positions: weighted,
    exposure,
    realizedPnl,
    unrealizedPnl,
  };
}

/** 带时刻的成交:NAV 序列要按时间轴重放。 */
export interface NavFill extends PortfolioFill {
  readonly at: number;
}

/** 一次 mark 观测。 */
export interface NavMark {
  readonly at: number;
  readonly instrument: OrderInstrumentRef;
  readonly price: number;
}

/** NAV 曲线上的一个 as-of 点。 */
export interface NavPoint {
  readonly at: number;
  /** 有符号净敞口。 */
  readonly net: number;
  readonly gross: number;
  readonly realizedPnl: number;
  readonly unrealizedPnl: number;
}

/** 序列参数。 */
export interface NavSeriesOptions {
  readonly from?: number;
  readonly to?: number;
  /** 最多保留多少点(等距抽样,保留最后一个);缺省 1000。 */
  readonly maxPoints?: number;
}

/**
 * 从成交与 mark 观测派生一条 NAV/PnL 序列。
 *
 * 组合是函数,不是表:这条曲线的每个点都是「截至该时刻的成交重放 + 当时的 mark」
 * 的估值,不读任何组合快照。没有 mark 的标的退回成本价(与组合行同口径),所以
 * 曲线不会因为缺行情而撒谎成 0。
 *
 * 时间轴取成交与观测的并集:成交改变持仓,观测改变估值;两者都可能移动曲线。
 * 同一毫秒的事件合并成一个点。`maxPoints` 只做等距抽样,不改变每个点的含义。
 * @param fills - 带时刻的成交(顺序不限)。
 * @param marks - mark 观测(顺序不限)。
 * @param options - 时间范围与抽样上限。
 * @returns 按时间升序的点;没有事件时为空。
 */
export function navSeries(
  fills: readonly NavFill[],
  marks: readonly NavMark[],
  options: NavSeriesOptions = {},
): readonly NavPoint[] {
  const from = options.from ?? Number.NEGATIVE_INFINITY;
  const to = options.to ?? Number.POSITIVE_INFINITY;
  const inRange = (at: number): boolean => Number.isFinite(at) && at >= from && at <= to;
  const orderedFills = [...fills].filter((fill) => inRange(fill.at)).sort((left, right) => left.at - right.at);
  const orderedMarks = [...marks].filter((mark) => inRange(mark.at) && Number.isFinite(mark.price) && mark.price > 0)
    .sort((left, right) => left.at - right.at);
  if (orderedFills.length === 0 && orderedMarks.length === 0) return [];

  const times = new Set<number>();
  for (const fill of orderedFills) times.add(fill.at);
  for (const mark of orderedMarks) times.add(mark.at);
  const timeline = [...times].sort((left, right) => left - right);

  const book = new Map<string, BookPosition>();
  const markMap = new Map<string, number>();
  let realizedPnl = 0;
  let fillIndex = 0;
  let markIndex = 0;
  const points: NavPoint[] = [];
  for (const at of timeline) {
    while (fillIndex < orderedFills.length && orderedFills[fillIndex]!.at <= at) {
      realizedPnl += applyFill(book, orderedFills[fillIndex]!);
      fillIndex += 1;
    }
    while (markIndex < orderedMarks.length && orderedMarks[markIndex]!.at <= at) {
      markMap.set(instrumentKeyOf(orderedMarks[markIndex]!.instrument), orderedMarks[markIndex]!.price);
      markIndex += 1;
    }
    const { positions, unrealizedPnl } = valueBook(book, markMap);
    const exposure = exposureOf(positions);
    points.push({ at, net: exposure.net, gross: exposure.gross, realizedPnl, unrealizedPnl });
  }

  const limit = Math.max(2, Math.floor(options.maxPoints ?? 1000));
  if (points.length <= limit) return points;
  const step = Math.ceil(points.length / limit);
  const sampled = points.filter((_, index) => index % step === 0);
  const last = points[points.length - 1]!;
  if (sampled[sampled.length - 1]?.at !== last.at) sampled.push(last);
  return sampled;
}
