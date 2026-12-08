// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 执行会话的权益历史：从会话日志里的 venue 快照与成交，加上持仓标的的历史收盘价，
 * 合成一条按账户的曲线。
 *
 * 为什么不再按读取采样：读取只发生在有人看着页面时，曲线会随「页面开没开」缺块；
 * 采到的 `equity - positionsValue` 对永续是错的（开仓不是现金流出）。实际的事实已经
 * 在日志里：对账/成交后写入的 `book/snapshot`、每轮对账的 `reconcile/snapshot`
 * 都带 venue 的现金与权益。这里只负责把它们之间的空白用历史 bar 的收盘价标出来。
 *
 * 口径：
 * - 快照是锚：现金、权益、持仓直接取 venue 的值；
 * - 快照之间按成交重放持仓，用 bar 收盘价标市值；
 * - 现货 `equity = cash + Σ qty×mark`，永续 `equity = cash + Σ qty×(mark - avg)`。
 *
 * @module dsh-invest/host/trading/executor-session-equity
 */

import type { ExecutorEvent } from 'dsh-invest-executor-session-format';
import { positionUnrealizedOf } from 'dsh-invest-executor';
import { applyFill } from '../../shared/trading/portfolio.ts';
import { instrumentKeyOf, type OrderInstrumentRef } from '../../shared/trading/types.ts';

/** 一个账户在某时刻的权益。 */
export interface AccountEquityPoint {
  readonly at: number;
  readonly accountId: string;
  readonly equity: number;
  readonly cash: number;
  readonly positionsValue: number;
}

/** 合成用的一个账户。 */
export interface EquityAccount {
  readonly accountId: string;
  /** 现货与衍生品的现金口径不同，不能混算。 */
  readonly market: 'spot' | 'perp';
  /** 日志里没有快照时的起点（paper 账户有）。 */
  readonly initialCash?: number;
}

/** 合成入参。 */
export interface EquityHistoryInput {
  /** 会话日志，按 seq 升序。 */
  readonly events: readonly ExecutorEvent[];
  readonly accounts: readonly EquityAccount[];
  /** 某个账户某个标的历史收盘价；没有数据时返回空表。 */
  readonly marksOf: (accountId: string, instrument: OrderInstrumentRef) => Promise<readonly EquityMark[]>;
  readonly now: number;
  /** 时间轴上限；超出时等距抽样，保留首尾。 */
  readonly maxPoints?: number;
}

/** 一条历史收盘价。 */
export interface EquityMark {
  readonly at: number;
  readonly price: number;
}

/** 读取过滤；口径与旧接口一致。 */
export interface EquityQuery {
  readonly account?: string;
  /** 只取这个时刻之前的点（分页游标）。 */
  readonly before?: number;
  readonly limit?: number;
}

/** 一条汇总后的权益点。 */
export interface EquityRow {
  readonly at: number;
  readonly equity: number;
  readonly cash: number;
  readonly positionsValue: number;
}

/** 一个持仓标的在会话快照里的最新价轨迹。 */
export interface PositionMarkPoint {
  readonly at: number;
  readonly mark: number;
  readonly avg: number;
  readonly qty: number;
  readonly volume: number;
}

/** 按账户与结构化标的区分的持仓标记序列。 */
export interface PositionMarkSeries {
  readonly accountId: string;
  readonly instrument: OrderInstrumentRef;
  readonly points: readonly PositionMarkPoint[];
}

/** 一页权益点。 */
export interface EquityPage {
  readonly points: readonly EquityRow[];
  /** 这一页之前还有更早的点。 */
  readonly hasOlder: boolean;
  /** 持仓标记的会话内轨迹；市场报价不可用时也能量出持仓自己的走势。 */
  readonly marks?: readonly PositionMarkSeries[];
}

/** 每个持仓标记序列最多回给页面的点数。 */
const POSITION_MARK_POINTS = 240;

/**
 * 从会话的 venue 快照抽每个持仓标的的标记轨迹。
 * @param events - 会话日志，按 seq 升序。
 * @returns 按账户与结构化标的聚合、升序的标记序列。
 */
export function positionMarksOf(events: readonly ExecutorEvent[]): readonly PositionMarkSeries[] {
  const log = parseLog(events);
  const fillsByKey = new Map<string, { readonly at: number; readonly qty: number }[]>();
  for (const fill of log.fills) {
    const key = `${fill.accountId}\u0000${instrumentKeyOf(fill.instrument)}`;
    const list = fillsByKey.get(key) ?? [];
    list.push({ at: fill.at, qty: fill.qty });
    fillsByKey.set(key, list);
  }
  const byKey = new Map<string, {
    readonly accountId: string;
    readonly instrument: OrderInstrumentRef;
    readonly marks: Map<number, { readonly mark: number; readonly avg: number; readonly qty: number }>;
  }>();
  for (const snapshot of log.snapshots) {
    for (const position of snapshot.positions) {
      if (position.mark === undefined || !Number.isFinite(position.mark) || position.mark <= 0) continue;
      const key = `${snapshot.accountId}\u0000${instrumentKeyOf(position.instrument)}`;
      const current = byKey.get(key) ?? {
        accountId: snapshot.accountId,
        instrument: position.instrument,
        marks: new Map<number, { readonly mark: number; readonly avg: number; readonly qty: number }>(),
      };
      current.marks.set(snapshot.at, { mark: position.mark, avg: position.avg, qty: position.qty });
      byKey.set(key, current);
    }
  }
  return [...byKey.entries()].map(([key, series]) => {
    const entries = [...series.marks.entries()].sort((left, right) => left[0] - right[0]);
    const fills = fillsByKey.get(key) ?? [];
    const points = entries.map(([at, point], index) => {
      const previousAt = index === 0 ? Number.NEGATIVE_INFINITY : entries[index - 1]![0];
      const volume = fills
        .filter((fill) => fill.at > previousAt && fill.at <= at)
        .reduce((sum, fill) => sum + fill.qty, 0);
      return { at, ...point, volume };
    }).slice(-POSITION_MARK_POINTS);
    return { accountId: series.accountId, instrument: series.instrument, points };
  }).filter((series) => series.points.length > 0);
}

const DEFAULT_MAX_POINTS = 2_000;

/** 实时订阅一次给多少时间点；更早的历史由 `before` 分页补。 */
export const EQUITY_LIVE_POINTS = 900;

interface FillFact {
  readonly at: number;
  readonly seq: number;
  readonly accountId: string;
  readonly instrument: import('../../shared/trading/types.ts').OrderInstrumentRef;
  readonly side: 'buy' | 'sell';
  readonly qty: number;
  readonly price: number;
  readonly fee: number;
  readonly source: string;
}

interface SnapshotPosition {
  readonly instrument: import('../../shared/trading/types.ts').OrderInstrumentRef;
  readonly qty: number;
  readonly avg: number;
  readonly mark?: number;
  readonly notional?: number;
}

interface SnapshotFact {
  readonly at: number;
  readonly seq: number;
  readonly accountId: string;
  readonly kind: 'book' | 'reconcile';
  readonly positions: readonly SnapshotPosition[];
  readonly cash?: number;
  readonly equity?: number;
}

function finite(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}


/** 读结构化标的。 */
function instrumentOf(value: unknown): import('../../shared/trading/types.ts').OrderInstrumentRef | undefined {
  const row = typeof value === 'object' && value !== null ? value as Record<string, unknown> : undefined;
  const venue = text(row?.['venue']);
  const ticker = text(row?.['ticker']);
  const market = text(row?.['market']);
  return venue === undefined || ticker === undefined ? undefined : { venue, ticker, ...(market === undefined ? {} : { market }) };
}

function sideOf(value: unknown): 'buy' | 'sell' | undefined {
  return value === 'buy' || value === 'sell' ? value : undefined;
}

/** 一条事件的数据行；监听器层的 `data` 可能缺席。 */
function dataOf(event: ExecutorEvent): Record<string, unknown> | undefined {
  const data = (event as { readonly data?: unknown }).data;
  return typeof data === 'object' && data !== null && !Array.isArray(data)
    ? data as Record<string, unknown>
    : undefined;
}

function positionsOf(raw: unknown): readonly SnapshotPosition[] {
  if (!Array.isArray(raw)) return [];
  const positions: SnapshotPosition[] = [];
  for (const row of raw) {
    if (typeof row !== 'object' || row === null) continue;
    const record = row as Record<string, unknown>;
    const instrument = instrumentOf(record['instrument']);
    const qty = finite(record['qty']);
    const avg = finite(record['avg']);
    if (instrument === undefined || qty === undefined || avg === undefined) continue;
    const mark = finite(record['mark']);
    const notional = finite(record['notional']);
    positions.push({
      instrument,
      qty,
      avg,
      ...(mark === undefined ? {} : { mark }),
      ...(notional === undefined ? {} : { notional }),
    });
  }
  return positions;
}

interface ParsedLog {
  readonly fills: readonly FillFact[];
  readonly snapshots: readonly SnapshotFact[];
  readonly sessionStart: number | undefined;
}

/** 把日志收成两类事实；订单行只用来补成交的标的/方向。 */
function parseLog(events: readonly ExecutorEvent[]): ParsedLog {
  const orders = new Map<string, { readonly instrument?: import('../../shared/trading/types.ts').OrderInstrumentRef; readonly side?: 'buy' | 'sell' }>();
  const fills: FillFact[] = [];
  const snapshots: SnapshotFact[] = [];
  let sessionStart: number | undefined;
  for (const event of events) {
    if (sessionStart === undefined && event.type === 'session/created') sessionStart = event.at;
    const data = dataOf(event);
    if (data === undefined) continue;
    if (event.type.startsWith('order/')) {
      const clientOrderId = text(data['clientOrderId']);
      if (clientOrderId !== undefined) {
        const instrument = instrumentOf(data['instrument']);
        const side = sideOf(data['side']);
        orders.set(clientOrderId, {
          ...(instrument === undefined ? {} : { instrument }),
          ...(side === undefined ? {} : { side }),
        });
      }
      continue;
    }
    if (event.type === 'fill/fill') {
      const accountId = text(data['accountId']);
      const clientOrderId = text(data['clientOrderId']);
      const order = clientOrderId === undefined ? undefined : orders.get(clientOrderId);
      const instrument = instrumentOf(data['instrument']) ?? order?.instrument;
      const side = sideOf(data['side']) ?? order?.side;
      const qty = finite(data['qty']);
      const price = finite(data['price']);
      if (accountId === undefined || instrument === undefined || side === undefined) continue;
      if (qty === undefined || qty <= 0 || price === undefined || price <= 0) continue;
      const fee = finite(data['fee']) ?? 0;
      fills.push({
        at: event.at, seq: event.seq, accountId, instrument, side, qty, price, fee,
        source: text(data['source']) ?? '',
      });
      continue;
    }
    if (event.type === 'book/snapshot' || event.type === 'reconcile/snapshot') {
      const accountId = text(data['accountId']);
      if (accountId === undefined) continue;
      const balances = typeof data['balances'] === 'object' && data['balances'] !== null
        ? data['balances'] as Record<string, unknown>
        : undefined;
      const positions = positionsOf(data['positions']);
      if (balances === undefined && positions.length === 0) continue;
      const cash = balances === undefined ? undefined : finite(balances['cash']);
      const equity = balances === undefined ? undefined : finite(balances['equity']);
      snapshots.push({
        at: event.at,
        seq: event.seq,
        accountId,
        kind: event.type === 'reconcile/snapshot' ? 'reconcile' : 'book',
        positions,
        ...(cash === undefined ? {} : { cash }),
        ...(equity === undefined ? {} : { equity }),
      });
    }
  }
  fills.sort((left, right) => (left.at === right.at ? left.seq - right.seq : left.at - right.at));
  snapshots.sort((left, right) => (left.at === right.at ? left.seq - right.seq : left.at - right.at));
  return { fills, snapshots, sessionStart };
}

interface MarkSeries {
  readonly times: readonly number[];
  readonly prices: readonly number[];
}

/** 把多来源的 mark 合成一条按时间升序、同一时刻只留一条的序列。 */
function mergeMarks(marks: readonly EquityMark[]): MarkSeries {
  const byAt = new Map<number, number>();
  for (const mark of marks) {
    if (!Number.isFinite(mark.at) || !Number.isFinite(mark.price) || mark.price <= 0) continue;
    byAt.set(mark.at, mark.price);
  }
  const times = [...byAt.keys()].sort((left, right) => left - right);
  return { times, prices: times.map((at) => byAt.get(at)!) };
}

/** 最近一个不晚于 `at` 的收盘价。 */
function priceAt(series: MarkSeries, at: number): number | undefined {
  let low = 0;
  let high = series.times.length - 1;
  let found: number | undefined;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const time = series.times[middle]!;
    if (time <= at) {
      found = series.prices[middle];
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found;
}

/** 时间轴超上限时等距抽样；首尾一定保留。 */
function sampleTimes(times: readonly number[], maxPoints: number): readonly number[] {
  if (times.length <= maxPoints) return times;
  const kept: number[] = [];
  const step = (times.length - 1) / (maxPoints - 1);
  for (let index = 0; index < maxPoints; index += 1) {
    kept.push(times[Math.round(index * step)]!);
  }
  return [...new Set(kept)];
}

interface AccountSeriesInput {
  readonly account: EquityAccount;
  readonly fills: readonly FillFact[];
  readonly snapshots: readonly SnapshotFact[];
  readonly times: readonly number[];
  readonly marks: ReadonlyMap<string, MarkSeries>;
  readonly now: number;
}

interface AccountState {
  readonly positions: Map<string, import('../../shared/trading/portfolio.ts').BookPosition>;
  cash: number;
  anchorEquity?: number;
  floatingAnchor: number;
  realizedSince: number;
}

function floatingOf(
  positions: ReadonlyMap<string, import('../../shared/trading/portfolio.ts').BookPosition>,
  marks: ReadonlyMap<string, MarkSeries>,
  at: number,
  notionalPerContract: ReadonlyMap<string, number>,
): number {
  let total = 0;
  for (const [key, position] of positions) {
    const mark = priceAt(marks.get(key) ?? { times: [], prices: [] }, at) ?? position.avgPrice;
    const notional = notionalPerContract.get(key);
    const unrealized = positionUnrealizedOf({
      instrument: position.instrument,
      qty: position.qty,
      avg: position.avgPrice,
      mark,
      ...(notional === undefined ? {} : { notional: Math.abs(notional * position.qty) }),
    });
    if (unrealized !== undefined) total += unrealized;
  }
  return total;
}

/** 单个账户在这条公共时间轴上的点。 */
function accountPoints(input: AccountSeriesInput): AccountEquityPoint[] {
  const { account } = input;
  const fills = input.fills.filter((row) => row.accountId === account.accountId);
  const snapshots = input.snapshots.filter((row) => row.accountId === account.accountId);
  let fillIndex = 0;
  let snapshotIndex = 0;
  const state: AccountState = {
    positions: new Map(),
    cash: 0,
    floatingAnchor: 0,
    realizedSince: 0,
  };
  const notionalPerContract = new Map<string, number>();
  let started = false;
  const points: AccountEquityPoint[] = [];

  const applySnapshot = (snapshot: SnapshotFact): void => {
    state.positions.clear();
    notionalPerContract.clear();
    for (const position of snapshot.positions) {
      if (position.qty === 0) continue;
      const key = instrumentKeyOf(position.instrument);
      state.positions.set(key, { qty: position.qty, avgPrice: position.avg, instrument: position.instrument });
      if (position.instrument.market?.startsWith('inverse-') === true && position.notional !== undefined) {
        notionalPerContract.set(key, Math.abs(position.notional) / Math.abs(position.qty));
      }
    }
    const cash = snapshot.cash ?? state.cash;
    state.cash = cash;
    const value = snapshot.positions.reduce((sum, position) => {
      const mark = position.mark ?? priceAt(input.marks.get(instrumentKeyOf(position.instrument)) ?? { times: [], prices: [] }, snapshot.at) ?? position.avg;
      return sum + position.qty * mark;
    }, 0);
    state.anchorEquity = snapshot.equity ?? cash + value;
    state.floatingAnchor = floatingOf(state.positions, input.marks, snapshot.at, notionalPerContract);
    state.realizedSince = 0;
  };

  const applyFillFact = (fill: FillFact): void => {
    const signed = fill.side === 'buy' ? fill.qty : -fill.qty;
    const realized = applyFill(state.positions, {
      instrument: fill.instrument,
      side: fill.side,
      qty: fill.qty,
      price: fill.price,
      fee: fill.fee,
    });
    // `applyFill` 的已实现盈亏已经扣过手续费，不能再扣一次。
    state.realizedSince += realized;
    // 现货按现金流记现金；永续的开仓不动现金，只把已实现盈亏记进钱包余额。
    state.cash += account.market === 'spot' ? -signed * fill.price - fill.fee : realized;
  };

  for (const at of input.times) {
    while (fillIndex < fills.length && fills[fillIndex]!.at <= at) {
      applyFillFact(fills[fillIndex]!);
      fillIndex += 1;
    }
    while (snapshotIndex < snapshots.length && snapshots[snapshotIndex]!.at <= at) {
      applySnapshot(snapshots[snapshotIndex]!);
      snapshotIndex += 1;
    }
    if (state.anchorEquity === undefined) {
      // 还没有 venue 快照：paper 账户用 header 的初始资金起算。
      if (account.initialCash !== undefined && account.initialCash > 0 && !started) {
        state.cash = account.initialCash;
        state.anchorEquity = account.initialCash;
        started = true;
      } else {
        continue;
      }
    }
    const positionsValue = [...state.positions].reduce((sum, [instrument, position]) => {
      const mark = priceAt(input.marks.get(instrument) ?? { times: [], prices: [] }, at) ?? position.avgPrice;
      return sum + position.qty * mark;
    }, 0);
    const floating = floatingOf(state.positions, input.marks, at, notionalPerContract);
    const equity = account.market === 'spot'
      ? state.cash + positionsValue
      : state.anchorEquity + state.realizedSince + (floating - state.floatingAnchor);
    if (!Number.isFinite(equity)) continue;
    points.push({ at, accountId: account.accountId, equity, cash: state.cash, positionsValue });
  }
  return points;
}

/**
 * 合成权益历史。
 * @param input - 日志、账户与历史 bar。
 * @returns 每个账户的权益点，按时间升序；账户在快照之前没有点。
 */
export async function buildEquityHistory(input: EquityHistoryInput): Promise<readonly AccountEquityPoint[]> {
  const { fills, snapshots, sessionStart } = parseLog(input.events);
  const instrumentsByAccount = new Map<string, Map<string, OrderInstrumentRef>>();
  const remember = (accountId: string, instrument: OrderInstrumentRef): void => {
    const map = instrumentsByAccount.get(accountId) ?? new Map<string, OrderInstrumentRef>();
    map.set(instrumentKeyOf(instrument), instrument);
    instrumentsByAccount.set(accountId, map);
  };
  for (const fill of fills) remember(fill.accountId, fill.instrument);
  for (const snapshot of snapshots) {
    for (const position of snapshot.positions) remember(snapshot.accountId, position.instrument);
  }

  /*
   * 对账采纳的外部成交把 venue 的仓位记进本地账本；同一轮的快照已经带这份仓位，
   * 再回放一次会把它算双（权益曲线出现一个瞬间尖峰），它的成交价也不能当标记价。
   */
  const replayFills = fills.filter((fill) => fill.source === 'session');
  const marksByAccount = new Map<string, Map<string, MarkSeries>>();
  const allTimes = new Set<number>();
  for (const account of input.accounts) {
    const series = new Map<string, MarkSeries>();
    for (const [key, instrument] of instrumentsByAccount.get(account.accountId) ?? []) {
      const bars = await input.marksOf(account.accountId, instrument).catch(() => []);
      const marks: EquityMark[] = [...bars];
      for (const snapshot of snapshots) {
        if (snapshot.accountId !== account.accountId) continue;
        const position = snapshot.positions.find((row) => instrumentKeyOf(row.instrument) === key);
        if (position?.mark !== undefined) marks.push({ at: snapshot.at, price: position.mark });
      }
      for (const fill of replayFills) {
        if (fill.accountId === account.accountId && instrumentKeyOf(fill.instrument) === key) {
          marks.push({ at: fill.at, price: fill.price });
        }
      }
      const merged = mergeMarks(marks);
      series.set(key, merged);
      for (const time of merged.times) if (time <= input.now) allTimes.add(time);
    }
    marksByAccount.set(account.accountId, series);
  }

  const startCandidates: number[] = [];
  for (const snapshot of snapshots) startCandidates.push(snapshot.at);
  for (const account of input.accounts) {
    if (account.initialCash !== undefined) startCandidates.push(sessionStart ?? input.now);
  }
  const start = startCandidates.length === 0 ? undefined : Math.min(...startCandidates);
  for (const snapshot of snapshots) allTimes.add(snapshot.at);
  for (const fill of replayFills) allTimes.add(fill.at);
  if (start !== undefined) allTimes.add(start);
  allTimes.add(input.now);

  const times = sampleTimes(
    [...allTimes]
      .filter((time) => Number.isFinite(time) && time <= input.now && (start === undefined || time >= start))
      .sort((left, right) => left - right),
    input.maxPoints ?? DEFAULT_MAX_POINTS,
  );
  const points: AccountEquityPoint[] = [];
  for (const account of input.accounts) {
    points.push(...accountPoints({
      account,
      fills: replayFills,
      snapshots,
      times,
      marks: marksByAccount.get(account.accountId) ?? new Map(),
      now: input.now,
    }));
  }
  return points.sort((left, right) => (left.at === right.at ? (left.accountId < right.accountId ? -1 : 1) : left.at - right.at));
}

/**
 * 按时刻汇总多个账户，作为一条曲线的点。
 * @param points - `buildEquityHistory` 的产物。
 * @param query - 账户过滤与条数上限。
 * @returns 升序的点；同一时刻的多个账户相加。
 */
export function aggregateEquity(
  points: readonly AccountEquityPoint[],
  query: EquityQuery = {},
): readonly { readonly at: number; readonly equity: number; readonly cash: number; readonly positionsValue: number }[] {
  const filtered = query.account === undefined || query.account === ''
    ? points
    : points.filter((point) => point.accountId === query.account);
  const byAt = new Map<number, { equity: number; cash: number; positionsValue: number }>();
  for (const point of filtered) {
    const current = byAt.get(point.at) ?? { equity: 0, cash: 0, positionsValue: 0 };
    byAt.set(point.at, {
      equity: current.equity + point.equity,
      cash: current.cash + point.cash,
      positionsValue: current.positionsValue + point.positionsValue,
    });
  }
  const rows = [...byAt.entries()]
    .sort((left, right) => left[0] - right[0])
    .map(([at, value]) => ({ at, ...value }));
  // 不传 limit = 返回全部历史：权益曲线要能从第一个持仓快照看到现在，
  // 不能悄悄只给最后 500 个点。
  const limit = query.limit === undefined || !Number.isInteger(query.limit) || query.limit <= 0
    ? rows.length
    : Math.min(query.limit, DEFAULT_MAX_POINTS);
  return limit >= rows.length ? rows : rows.slice(-limit);
}

/**
 * 汇总后切一页：`before` 是向更早翻的游标，返回值带 `hasOlder`。
 * @param points - `buildEquityHistory` 的产物。
 * @param query - 账户过滤、游标与页大小。
 * @returns 这一页与是否还有更早的点。
 */
export function pageEquity(
  points: readonly AccountEquityPoint[],
  query: EquityQuery = {},
): EquityPage {
  const all = aggregateEquity(points, query.account === undefined ? {} : { account: query.account });
  const filtered = query.before === undefined ? all : all.filter((point) => point.at < query.before!);
  const limit = query.limit === undefined || !Number.isInteger(query.limit) || query.limit <= 0
    ? filtered.length
    : Math.min(query.limit, DEFAULT_MAX_POINTS);
  const kept = limit >= filtered.length ? filtered : filtered.slice(-limit);
  return { points: kept, hasOlder: filtered.length > kept.length };
}
