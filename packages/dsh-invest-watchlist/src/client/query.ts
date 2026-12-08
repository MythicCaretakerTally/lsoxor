// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 自选的纯查询函数:分组过滤、搜索、排序与统计。
 *
 * 全部是纯函数,因为它们是 10,000 行路径上**唯一值得单测**的部分:DOM 虚拟化
 * 只能证明"渲染得少",不能证明"过滤/去重/排序对"。
 *
 * ## 「全部」按标的去重,分组视图按 membership
 *
 * 同一只票可以在多个组(membership 语义)。「全部」显示一行(取第一条 membership
 * 的备注,`pinned` 取任一为真);组视图保留 membership,所以从半导体移除不影响
 * 核心自选。
 *
 * @module dsh-invest-watchlist/client/query
 */

import { instrumentRefKey } from 'dsh-invest/identity';
import type {
  WatchlistDocument,
  WatchlistGroup,
  WatchlistItem,
  WatchlistQuote,
} from 'dsh-invest/client/service';

/** 「全部」分组的哨兵 id。 */
export const GROUP_ALL = '__all__';

/** 「持仓」页签的哨兵 id（固定项，不是文档里的分组）。 */
export const GROUP_POSITIONS = '__positions__';

/**
 * 分组的显示顺序:先 `order`,同 order 按名称。
 *
 * 分组树、分组下拉、设置面板与「拖动排序写回的下标顺序」都读这一条 —— 四处各写
 * 一份的话,「看到的顺序」和「存下来的顺序」会慢慢分岔,而那种分岔只在拖动之后
 * 才看得见。
 * @param a - 分组。
 * @param b - 分组。
 * @returns 比较结果(给 `Array#sort`)。
 */
export function byOrderThenName(a: WatchlistGroup, b: WatchlistGroup): number {
  return (a.order - b.order) || a.name.localeCompare(b.name);
}

/** 分组树里的一个分组(带层级)。 */
export interface WatchlistGroupRow {
  readonly group: WatchlistGroup;
  /** 0 是顶层,子分组逐级 +1。 */
  readonly depth: number;
}

/**
 * 分组树顺序:父分组在前,子分组紧跟其后。
 *
 * 分组下拉、导航悬停浮层共用这一条 —— 两处各写一份的话,层次只会在某一处
 * 悄悄丢失,而那种丢失在扁平列表里看不出来。
 * @param groups - 全部分组。
 * @returns 带层级的分组行。
 */
export function groupTreeRows(groups: readonly WatchlistGroup[]): readonly WatchlistGroupRow[] {
  const rows: WatchlistGroupRow[] = [];
  const layer = (parentId: string | null, depth: number): void => {
    const level = groups
      .filter((group) => (group.parentId ?? null) === parentId)
      .sort(byOrderThenName);
    for (const group of level) {
      rows.push({ group, depth });
      layer(group.id, depth + 1);
    }
  };
  layer(null, 0);
  return rows;
}

/**
 * 行情「实时」的边界:最后一根 bar 距现在不超过它。
 *
 * 与核心 feed 的 `QUOTE_LIVE_WINDOW_MS` 是**同一个数**,但这边不 import 那个常量:
 * 浏览器半不能把 host 模块拉进产物(构建自检会拦)。核心的 `quote.stale` 只说
 * 「超出这个窗口」,这边再往上是「延迟」(到 30 分钟)与「过期」;两边都从 `asOf`
 * 起算,所以第一段的判断不会打架。
 */
export const QUOTE_LIVE_MS = 5 * 60_000;

/** 「延迟」的边界:超过它就算过期。 */
export const QUOTE_DELAYED_MS = 30 * 60_000;

/** 比 1m 粗的走势给新鲜度阈值补的余量；与 host 的 `sparkFreshnessSlackOf` 同一条规则。 */
const SPARK_FRESHNESS_SLACK_MS: Readonly<Record<string, number>> = {
  '5m': 4 * 60_000,
  '15m': 14 * 60_000,
  '30m': 29 * 60_000,
  '1h': 59 * 60_000,
};

function freshnessSlackOf(quote: WatchlistQuote): number {
  const interval = quote.sparkInterval;
  return interval === undefined ? 0 : SPARK_FRESHNESS_SLACK_MS[interval] ?? 0;
}

/**
 * 一份行情在界面上的状态。
 *
 * `simulated` 是**来源**属性,不是新鲜度:provider 自称模拟时它必须盖过「实时」,
 * 否则一屏假数据会带着绿色的实时点。过期排在最前面 —— 「这是旧数字」比「这是模拟
 * 数字」更需要先说,因为用户会把旧数字当成现在的价格去下单。
 */
export type QuoteStatus = 'live' | 'delayed' | 'stale' | 'noQuote' | 'simulated';

/** 状态 → 字典 key(两份字典都有这五条)。 */
export function quoteStatusKey(status: QuoteStatus): `status.${QuoteStatus}` {
  return `status.${status}`;
}

/**
 * 一份行情现在是实时/延迟/过期/无行情/模拟。
 *
 * 唯一判据是 `asOf`(最后一根 bar 的时间),不是取数时间:取数时间永远新鲜,拿它
 * 判断新鲜度等于永远说「实时」。表、状态行与详情都走这一个函数,阈值只在这里。
 * @param quote - 行情(可缺席)。
 * @param now - 当前时刻(epoch ms)。
 * @returns 状态。
 */
export function quoteStatusOf(quote: WatchlistQuote | undefined, now: number): QuoteStatus {
  if (quote === undefined) return 'noQuote';
  const age = now - quote.asOf;
  const slack = freshnessSlackOf(quote);
  if (!Number.isFinite(age) || age > QUOTE_DELAYED_MS + slack) return 'stale';
  if (quote.providerId.endsWith(':simulated')) return 'simulated';
  if (age > QUOTE_LIVE_MS + slack) return 'delayed';
  return 'live';
}

/**
 * 一份行情该不该进「平均涨跌幅」。
 *
 * 过期行情是**旧**数字:把它平均进来会得到一个既不是过去也不是现在的均值。
 * 表格的涨跌幅列对过期行情照样显示数字(旁边另有状态),调用方要与看到的那一列
 * 对齐时显式传 includeStale。
 * @param quote - 行情(可缺席)。
 * @param now - 当前时刻。
 * @param includeStale - 过期行情也计入。
 * @returns 参与平均的 pct;不该参与时 undefined。
 */
export function averagePctOf(
  quote: WatchlistQuote | undefined,
  now: number,
  includeStale = false,
): number | undefined {
  if (quote === undefined) return undefined;
  if (!Number.isFinite(quote.pct)) return undefined;
  if (!includeStale && quoteStatusOf(quote, now) === 'stale') return undefined;
  return quote.pct;
}

/** 查询条件。 */
export interface WatchlistQuery {
  /** 搜索词(代码/名称/场所/备注/标签)。 */
  readonly q: string;
  /** 分组 id;`GROUP_ALL` 表示全部。 */
  readonly groupId: string;
}

/** 显示名/代码的解析结果。 */
export interface DisplayName {
  readonly name: string;
  readonly code: string;
  readonly market?: string;
}

/**
 * 行情缓存键:条目的结构化身份拼出的对齐键。
 * @param item - 自选行。
 * @returns 行情 Map 的键。
 */
export function quoteKeyOf(item: WatchlistItem): string {
  return instrumentRefKey(item);
}

/**
 * 显示名:条目加入时记下的目录名优先,行情兜底,最后回落到代码。
 *
 * 条目名来自目录(那份名字是用户加自选时看中的);行情面自带的名字各家口径不一
 * (腾讯给 300223 的 `君正股份` 就不是 `北京君正`)。很多源只认 ticker,会把
 * `name` 填成代码,那不是名字,继续往下走。
 * @param item - membership。
 * @param quote - 行情(可缺席)。
 * @returns 名称/代码/市场。
 */
export function displayNameOf(
  item: WatchlistItem,
  quote: WatchlistQuote | undefined,
): DisplayName {
  const quoteName = quote?.name?.trim() ?? '';
  const quoteTicker = quote?.ticker?.trim() ?? '';
  const code = quote?.code?.trim() || quoteTicker || item.ticker;
  const itemName = item.name?.trim() ?? '';
  const name = itemName !== '' && itemName !== code
    ? itemName
    : quoteName !== '' && quoteName !== code
      ? quoteName
      : code;
  return { name, code, market: quote?.market ?? item.venue.toUpperCase() };
}

/**
 * 一个分组(含它的直接子分组)里的 membership。
 * @param items - 全部 membership。
 * @param groups - 全部分组。
 * @param groupId - 选中的分组。
 * @returns 过滤后的 membership(保持原顺序)。
 */
function itemsOfGroup(
  items: readonly WatchlistItem[],
  groups: readonly WatchlistGroup[],
  groupId: string,
): readonly WatchlistItem[] {
  if (groupId === GROUP_ALL) return items;
  const childIds = new Set(groups.filter((group) => group.parentId === groupId).map((group) => group.id));
  return items.filter((item) => item.groupId === groupId || childIds.has(item.groupId));
}

/**
 * 一个 venue + ticker 在文档里声明过的市场(小写)。
 *
 * `instrumentRefKey` 把市场缺席当成空串,于是手工加入/TradingView 导入写下的
 * 条目(没有市场键)与目录/动态分组写下的同一条票(`market: stock`)会变成两个
 * 键。市场缺席不是「另一个市场」,这里把它当未知,与唯一声明的市场对齐。
 */
function declaredMarkets(items: readonly WatchlistItem[]): Map<string, Set<string>> {
  const markets = new Map<string, Set<string>>();
  for (const item of items) {
    const market = (item.market ?? '').trim().toLowerCase();
    if (market === '') continue;
    const base = instrumentRefKey({ venue: item.venue, ticker: item.ticker });
    const known = markets.get(base);
    if (known === undefined) markets.set(base, new Set([market]));
    else known.add(market);
  }
  return markets;
}

/**
 * 「全部」视图去重:同一标的(`instrumentRefKey`)取第一条 membership,`pinned` 取任一为真。
 *
 * 市场缺席的 membership 折进同一 `venue+ticker` 唯一声明的市场;声明过多个市场
 * (现货/永续)时不猜,保持分开。
 * @param items - 全部 membership。
 * @returns 每个 instrument 一条。
 */
export function dedupeAll(items: readonly WatchlistItem[]): readonly WatchlistItem[] {
  const markets = declaredMarkets(items);
  const byInstrument = new Map<string, WatchlistItem>();
  for (const item of items) {
    const market = (item.market ?? '').trim();
    const known = markets.get(instrumentRefKey({ venue: item.venue, ticker: item.ticker }));
    /*
     * 只在唯一市场时对齐:多个市场意味着这条代码本身跨市场,缺席的那条可能属于
     * 其中任何一个,归并它就是编一个身份。
     */
    const onlyMarket = known?.size === 1 ? [...known][0] : undefined;
    const key = market === '' && onlyMarket !== undefined
      ? instrumentRefKey({ venue: item.venue, ticker: item.ticker, market: onlyMarket })
      : instrumentRefKey(item);
    const existing = byInstrument.get(key);
    if (existing === undefined) {
      byInstrument.set(key, item);
      continue;
    }
    if (item.pinned === true && existing.pinned !== true) {
      byInstrument.set(key, { ...existing, pinned: true });
    }
  }
  return [...byInstrument.values()];
}

/**
 * 过滤出当前视图的 membership。
 * @param document - 文档(取 items/groups)。
 * @param query - 搜索词与分组。
 * @param quotes - 行情(搜索名称用)。
 * @returns 过滤后的 membership。
 */
export function filterItems(
  document: Pick<WatchlistDocument, 'items' | 'groups'>,
  query: WatchlistQuery,
  quotes: ReadonlyMap<string, WatchlistQuote> = new Map(),
): readonly WatchlistItem[] {
  const scoped = query.groupId === GROUP_ALL
    ? dedupeAll(document.items)
    : itemsOfGroup(document.items, document.groups, query.groupId);
  const q = query.q.trim().toLowerCase();
  if (q === '') return scoped;
  return scoped.filter((item) => {
    const quote = quotes.get(quoteKeyOf(item));
    const display = displayNameOf(item, quote);
    const haystack = [
      display.name,
      display.code,
      item.ticker,
      item.venue,
      item.note ?? '',
      ...(item.tags ?? []),
    ].join('\n').toLowerCase();
    return haystack.includes(q);
  });
}

/** 排序键。 */
export type WatchlistSortKey = string;

/**
 * 稳定排序。相同值按原顺序(用 index 兜底),所以 10,000 行不会在每次刷新时抖动。
 * @param items - 已过滤的 membership。
 * @param quotes - 行情。
 * @param key - 列 id。
 * @param dir - 方向。
 * @param valueOf - 内建列之外的排序值(AI 列);键不在内建列里时用它。
 * @returns 新数组。
 */
export function sortItems(
  items: readonly WatchlistItem[],
  quotes: ReadonlyMap<string, WatchlistQuote>,
  key: WatchlistSortKey,
  dir: 'asc' | 'desc',
  valueOf?: (item: WatchlistItem) => string | number | undefined,
): readonly WatchlistItem[] {
  const factor = dir === 'desc' ? -1 : 1;
  const index = new Map(items.map((item, at) => [item.id, at]));
  const valueOfItem = (item: WatchlistItem): string | number | undefined => {
    const quote = quotes.get(quoteKeyOf(item));
    if (key === 'order') return item.order;
    if (key === 'pinned') return item.pinned === true ? 1 : 0;
    if (key === 'name') return displayNameOf(item, quote).name;
    /*
     * 价格列把「涨幅 / 最新价」画在一格,主信息是涨幅;点它的表头就要按涨幅排,
     * 按最新价排会得到与屏幕上那个大字无关的顺序。`pct` 列同理。
     */
    if (key === 'price' || key === 'pct') return quote?.pct;
    if (key === 'chg') return quote?.chg;
    if (key === 'amount') return quote?.amount;
    if (key === 'turnover') return quote?.turnover;
    if (key === 'vr') return quote?.vr;
    if (valueOf !== undefined) return valueOf(item);
    return item.order;
  };
  return [...items].sort((a, b) => {
    const av = valueOfItem(a);
    const bv = valueOfItem(b);
    // 没有行情的行**永远排在最后**(升序时不要因为 -Infinity 跑到最上面)。
    if (av === undefined && bv === undefined) {
      return (index.get(a.id) ?? 0) - (index.get(b.id) ?? 0);
    }
    if (av === undefined) return 1;
    if (bv === undefined) return -1;
    if (av < bv) return -1 * factor;
    if (av > bv) return 1 * factor;
    return (index.get(a.id) ?? 0) - (index.get(b.id) ?? 0);
  });
}

/** 一个分组的统计。 */
export interface GroupStat {
  readonly count: number;
  /** 平均涨跌幅;没有一条有行情时为 undefined。 */
  readonly avgPct?: number;
}

/** 分组统计的可选项。 */
export interface GroupStatsOptions {
  /**
   * 过期行情也计入均值。
   *
   * 表格的涨跌幅列对过期行情照样显示数字,收盘后按另一套口算平均会让界面出现
   * 一排 —;导航浮层按表里看到的算。
   */
  readonly includeStale?: boolean;
}

/**
 * 每个分组(含「全部」)的计数与平均涨跌幅。
 *
 * 「全部」按标的去重,与表格「全部」视图一致 —— 否则计数会比表格多。
 * 均值默认只算**有限且不过期**的涨跌幅(见 {@link averagePctOf}):一行过期行情不该
 * 拉动旁边那个「均」。
 * @param document - 文档。
 * @param quotes - 行情。
 * @param now - 当前时刻(判断过期);缺省取系统时间。
 * @param options - 是否把过期行情也算进均值。
 * @returns `分组 id -> 统计`;`GROUP_ALL` 也在里面。
 */
export function groupStats(
  document: Pick<WatchlistDocument, 'items' | 'groups'>,
  quotes: ReadonlyMap<string, WatchlistQuote>,
  now: number = Date.now(),
  options: GroupStatsOptions = {},
): ReadonlyMap<string, GroupStat> {
  const counts = new Map<string, number>();
  const sums = new Map<string, number>();
  const measured = new Map<string, number>();
  for (const item of document.items) {
    counts.set(item.groupId, (counts.get(item.groupId) ?? 0) + 1);
    const pct = averagePctOf(quotes.get(quoteKeyOf(item)), now, options.includeStale === true);
    if (pct === undefined) continue;
    sums.set(item.groupId, (sums.get(item.groupId) ?? 0) + pct);
    measured.set(item.groupId, (measured.get(item.groupId) ?? 0) + 1);
  }
  const stats = new Map<string, GroupStat>();
  for (const group of document.groups) {
    let count = counts.get(group.id) ?? 0;
    let sum = sums.get(group.id) ?? 0;
    let hits = measured.get(group.id) ?? 0;
    for (const child of document.groups) {
      if (child.parentId !== group.id) continue;
      count += counts.get(child.id) ?? 0;
      sum += sums.get(child.id) ?? 0;
      hits += measured.get(child.id) ?? 0;
    }
    stats.set(group.id, { count, ...(hits === 0 ? {} : { avgPct: sum / hits }) });
  }
  // 「全部」用去重后的集合,与表格「全部」视图一致。
  const unique = dedupeAll(document.items);
  let sum = 0;
  let hits = 0;
  for (const item of unique) {
    const pct = averagePctOf(quotes.get(quoteKeyOf(item)), now, options.includeStale === true);
    if (pct === undefined) continue;
    sum += pct;
    hits += 1;
  }
  stats.set(GROUP_ALL, { count: unique.length, ...(hits === 0 ? {} : { avgPct: sum / hits }) });
  return stats;
}
