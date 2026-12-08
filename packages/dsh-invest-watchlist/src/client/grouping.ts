// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 行聚合与分组:纯函数,输入当前视图顺序的 membership,输出「要画的行」。
 *
 * ## 聚合规则(唯一一条,测试与文档共用)
 *
 * 「聚合」把**同一代码在不同交易场所**的 membership 折成一行:
 *
 *  1. 代码 = 条目自带的 ticker(大写)。只有**数据源投影声明为 crypto** 的
 *     venue 才去掉 `USDT`/`USDC`/`USD` 计价后缀 —— 否则 `binance:BTCUSDT` 与
 *     `hyperliquid:BTC` 永远不会是同一只票。
 *     非 crypto venue 原样保留:外汇 `fx:EURUSD` 的 `USD` 是货币对的一半,不是
 *     计价后缀,去掉会把它折成 `EUR`。客户端不维护交易所名单,资产类别来自
 *     `/sources` 的 `assetClass`。
 *  2. 同一代码按**视图顺序**取第一条作为代表行;后面的 membership 只贡献
 *     「交易场所计数」,不再各占一行。
 *  3. 行上的价格/涨跌**始终是代表行那一份行情**,不求和、不平均 —— 不同场所的
 *     同一代码价格接近但不是同一个报价,合成一个数字就是编数字。
 *  4. 右击/删除/移动等行动作仍作用于代表行那条 membership。聚合是**视图**,
 *     不是把 membership 合并掉;文档里仍然一条不少。
 *
 * ## 分组规则
 *
 * 组的顺序是确定的:venue/asset/market 按固定枚举顺序(venue 按名称),manual 按
 * 文档里的分组顺序;组内保持视图顺序。没有元数据的两项(section/sector)只落
 * 一个诚实的「未分类」桶 —— provider 没有板块/行业字段,不编一个。
 *
 * @module dsh-invest-watchlist/client/grouping
 */

import type { WatchlistGroup, WatchlistItem } from 'dsh-invest/client/service';
import type { Translate } from './i18n.ts';
import type { GroupMode } from './rowmode.ts';

/** 数据源投影里与本视图有关的两个字段。 */
export interface VenueMeta {
  readonly assetClass?: string;
  readonly marketType?: string;
}

/** venue id → 投影元数据;缺省/读不到时按「非 crypto」处理。 */
export type VenueMetaLookup = ReadonlyMap<string, VenueMeta>;

/** 资产类别(与表格筛选、分组菜单共用同一套判据)。 */
export type AssetClass = 'crypto' | 'stocks' | 'fx';

/** 标的的 venue(条目加入时记下的行情来源)。 */
export function venueOf(item: WatchlistItem): string {
  return item.venue;
}

/** 标的的资产类别:由数据源投影的 `assetClass` 决定,不认识具体交易所。 */
export function assetOf(item: WatchlistItem, venues?: VenueMetaLookup): AssetClass {
  const assetClass = venues?.get(venueOf(item))?.assetClass;
  if (assetClass === 'crypto') return 'crypto';
  if (assetClass === 'fx') return 'fx';
  return 'stocks';
}

/** 标的市场类型:条目自带的 family 优先,其次由数据源投影的 `marketType` 决定。 */
export function marketOf(item: WatchlistItem, venues?: VenueMetaLookup): 'spot' | 'perp' {
  const family = item.family;
  if (family !== undefined) {
    return family === 'perp' || family === 'future' || family === 'option' ? 'perp' : 'spot';
  }
  /* 条目没带 family 时才看 venue 的粗声明；多市场 venue 的逐市场结论不在这里猜。 */
  return venues?.get(venueOf(item))?.marketType === 'perp' ? 'perp' : 'spot';
}

/**
 * 聚合用的代码键。
 *
 * 只对 crypto venue 去计价后缀:那个后缀在跨场所比较里没有信息;股票/外汇代码里
 * 的 `USD` 是身份的一部分。
 * @param item - membership。
 * @param venues - 数据源投影;决定这个 venue 是不是 crypto。
 * @returns 规范化后的代码键。
 */
export function tickerKeyOf(item: WatchlistItem, venues?: VenueMetaLookup): string {
  const ticker = item.ticker.trim().toUpperCase();
  if (assetOf(item, venues) !== 'crypto') return ticker;
  const match = /(USDT|USDC|USD)$/.exec(ticker);
  if (match === null || ticker.length === (match[1] ?? '').length) return ticker;
  // `coinbase:ETH-USD` 的分离符要一起去掉,否则键会停在 `ETH-`。
  return ticker.slice(0, -(match[1] ?? '').length).replace(/[-/]$/, '');
}

/** 要画的一行:代表 membership + 它代表的交易场所(去重、按出现顺序)。 */
export interface RowItem {
  readonly item: WatchlistItem;
  readonly venues: readonly string[];
}

/**
 * 平表:每条 membership 一行,venues 只有它自己。
 * @param items - 当前视图顺序的 membership。
 * @returns 行。
 */
export function rowsOf(items: readonly WatchlistItem[]): RowItem[] {
  return items.map((item) => ({ item, venues: [venueOf(item)] }));
}

/**
 * 按代码聚合(规则见模块注释)。
 * @param items - 当前视图顺序的 membership。
 * @param venues - 数据源投影;决定哪些 venue 的计价后缀可以折掉。
 * @returns 代表行;顺序是**第一次出现**的顺序。
 */
export function aggregateRows(items: readonly WatchlistItem[], venues?: VenueMetaLookup): RowItem[] {
  const byTicker = new Map<string, { item: WatchlistItem; venues: string[] }>();
  for (const item of items) {
    const key = tickerKeyOf(item, venues);
    const venue = venueOf(item);
    const existing = byTicker.get(key);
    if (existing === undefined) {
      byTicker.set(key, { item, venues: [venue] });
      continue;
    }
    if (!existing.venues.includes(venue)) existing.venues.push(venue);
  }
  return [...byTicker.values()].map((entry) => ({ item: entry.item, venues: entry.venues }));
}

/** 表格里的一个分组段。 */
export interface ItemSection {
  /** 稳定的段键(测试与 React key 用,不显示)。 */
  readonly key: string;
  /** 段标题(已经是当前语言的文案)。 */
  readonly label: string;
  readonly rows: readonly RowItem[];
}

/** 分组的依赖:文档里的分组(manual 用)与翻译。 */
export interface GroupRowsOptions {
  readonly groups: readonly WatchlistGroup[];
  readonly t: Translate;
  /** 数据源投影;资产类别/市场类型只从这里读。 */
  readonly venues?: VenueMetaLookup;
}

/** 资产类别的固定枚举顺序(与筛选菜单一致)。 */
const ASSET_ORDER: readonly AssetClass[] = ['crypto', 'stocks', 'fx'];

/** 市场类型的固定枚举顺序。 */
const MARKET_ORDER: ReadonlyArray<'spot' | 'perp'> = ['spot', 'perp'];

/**
 * 按一种方式分组。
 *
 * `none` 返回**一个无标题段**:调用方据此统一走「段列表」这条路径,不必在表面层
 * 再写一份平表分支。空输入返回空数组(没有组要画)。
 * @param rows - 当前视图的行。
 * @param mode - 分组方式。
 * @param options - 文档分组与翻译。
 * @returns 分组段(顺序确定、组内保持视图顺序)。
 */
export function groupRows(
  rows: readonly RowItem[],
  mode: GroupMode,
  options: GroupRowsOptions,
): ItemSection[] {
  if (rows.length === 0) return [];
  if (mode === 'none') return [{ key: 'none', label: '', rows: [...rows] }];
  const { t } = options;
  const buckets = new Map<string, { label: string; rows: RowItem[] }>();
  const add = (key: string, label: string, row: RowItem): void => {
    const bucket = buckets.get(key);
    if (bucket === undefined) buckets.set(key, { label, rows: [row] });
    else bucket.rows.push(row);
  };
  for (const row of rows) {
    const item = row.item;
    if (mode === 'venue') {
      const venue = venueOf(item);
      add(`venue:${venue}`, venue.toUpperCase(), row);
    } else if (mode === 'asset') {
      const asset = assetOf(item, options.venues);
      add(`asset:${asset}`, assetLabel(asset, t), row);
    } else if (mode === 'market') {
      const market = marketOf(item, options.venues);
      add(`market:${market}`, t(market === 'perp' ? 'filter.perp' : 'filter.spot'), row);
    } else if (mode === 'manual') {
      add(`manual:${item.groupId}`, manualLabel(item.groupId, options.groups, t), row);
    } else {
      // section / sector:provider 没有元数据,只有一个诚实的未分类桶。
      add(`${mode}:unclassified`, t('rowMode.unclassified'), row);
    }
  }
  const sections = [...buckets.entries()].map(([key, bucket]) => ({
    key,
    label: bucket.label,
    rows: bucket.rows,
  }));
  return sections.sort((a, b) => sectionRank(a.key, mode, options.groups) - sectionRank(b.key, mode, options.groups)
    || a.key.localeCompare(b.key));
}

/** 资产类别的显示名(走现有筛选词典,不重复一套同义词)。 */
function assetLabel(asset: AssetClass, t: Translate): string {
  if (asset === 'crypto') return t('filter.crypto');
  if (asset === 'fx') return t('filter.fx');
  return t('filter.stocks');
}

/** manual 分组:分组名;文档里找不到这条分组时显示原始 groupId(不编名字)。 */
function manualLabel(groupId: string, groups: readonly WatchlistGroup[], t: Translate): string {
  const group = groups.find((one) => one.id === groupId);
  if (group !== undefined) return group.name;
  return groupId === '' ? t('rowMode.unclassified') : groupId;
}

/**
 * 段的排序键。
 *
 * 枚举类分组用固定顺序(不是字典序:资产类别按 crypto→stocks→fx 读起来才像
 * 分类,而不是按译名字母)。manual 用文档里的分组顺序;找不到的分组排在最后。
 */
function sectionRank(key: string, mode: GroupMode, groups: readonly WatchlistGroup[]): number {
  if (mode === 'asset') return ASSET_ORDER.indexOf(key.slice('asset:'.length) as AssetClass);
  if (mode === 'market') return MARKET_ORDER.indexOf(key.slice('market:'.length) as 'spot' | 'perp');
  if (mode === 'manual') {
    const order = groups.findIndex((group) => `manual:${group.id}` === key);
    return order < 0 ? groups.length : order;
  }
  return 0;
}
