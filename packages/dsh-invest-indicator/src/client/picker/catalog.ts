// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 指标选择器的纯数据层：原生目录、指标库条目、热门顺序、搜索与分组。
 *
 * family 与主副图由 type 关键字补齐；Vela 的 availableNativeIndicators() 只给
 * title/supported/present/multiInstance，没有分类。未知 type 一律归 other，避免
 * 用标题猜。
 *
 * @module dsh-invest-indicator/client/picker/catalog
 */

import type { NativeIndicatorMeta, IndicatorHandleView } from 'dsh-invest/client/service';
import type {
  IndicatorFamily, IndicatorSort, LibraryEntry, NativeEntry,
  NativeFilter, PickerEntry, PickerFilter, PickerSourceKind,
} from './types.ts';

/** 热门原生 type；M2 固定 6 条，顺序固定，缺失项直接跳过。 */
export const POPULAR_NATIVE_TYPES: readonly string[] = [
  'moving-average',
  'bollinger-bands',
  'rsi',
  'macd',
  'average-true-range',
  'vwap',
];

/** 兼容旧名字。 */
export const POPULAR_TYPES: readonly string[] = POPULAR_NATIVE_TYPES;

/** 热门的官方源引用；顺序固定，缺失项跳过。 */
export const POPULAR_OFFICIAL_REFS: readonly { readonly sourceSlug: string; readonly externalKey: string }[] = [
  { sourceSlug: 'dsh-invest-official-indicators', externalKey: 'filters/kalman' },
  { sourceSlug: 'dsh-invest-official-indicators', externalKey: 'trends-fir/hma' },
  { sourceSlug: 'dsh-invest-official-indicators', externalKey: 'cycles/ht_sine' },
  { sourceSlug: 'dsh-invest-official-indicators', externalKey: 'numerics/standardize' },
];

/** family 文案顺序。 */
export const FAMILIES: readonly IndicatorFamily[] = [
  'trend', 'channel', 'momentum', 'volatility', 'volume', 'statistics', 'cycle', 'other',
];

/** 来源顺序。 */
export const SOURCE_ORDER: readonly PickerSourceKind[] = ['native', 'official', 'thirdparty'];

/** 不占价格轴的 type；其余按主图处理。 */
const SUBCHART = new Set([
  'volume', 'vpvr', 'obv', 'net-volume', 'accumulation-distribution',
  'chaikin-money-flow', 'chaikin-oscillator', 'ease-of-movement', 'force-index',
  'klinger-oscillator', 'money-flow-index', 'negative-volume-index',
  'positive-volume-index', 'price-volume-trend', 'volume-oscillator', 'pvo',
  'volume-flow-indicator', 'intraday-intensity', 'rsi', 'stochastic',
  'stochastic-rsi', 'macd', 'ppo', 'awesome-oscillator', 'accelerator-oscillator',
  'commodity-channel-index', 'williams-percent-r', 'chande-momentum-oscillator',
  'connors-rsi', 'fisher-transform', 'trix', 'true-strength-index', 'smi-ergodic',
  'schaff-trend-cycle', 'know-sure-thing', 'coppock-curve',
  'detrended-price-oscillator', 'rate-of-change', 'momentum', 'ultimate-oscillator',
  'relative-vigor-index', 'relative-volatility-index', 'balance-of-power',
  'elder-ray', 'ttm-squeeze', 'accumulative-swing-index', 'rank-correlation-index',
  'majority-rule', 'advance-decline', 'average-directional-index', 'vortex-indicator',
  'trend-strength-index', 'chop-zone', 'average-true-range', 'historical-volatility',
  'volatility-close-to-close', 'volatility-ohlc', 'volatility-zero-trend',
  'chaikin-volatility', 'mass-index', 'standard-deviation', 'standard-error',
  'ulcer-index', 'choppiness-index', 'correlation-coefficient', 'correlation-log',
]);

/** 按 type 给 family；未知归 other。 */
export function familyOfType(type: string): IndicatorFamily {
  if (/^(volume|vpvr|obv|net-volume|accumulation-distribution|chaikin-money-flow|chaikin-oscillator|ease-of-movement|force-index|klinger-oscillator|money-flow-index|negative-volume-index|positive-volume-index|price-volume-trend|volume-oscillator|pvo|volume-flow-indicator|intraday-intensity)$/.test(type)) return 'volume';
  if (/(bollinger|percent-b|bandwidth|keltner|donchian|moving-average-channel|standard-error-bands|volatility-index|chandelier|chande-kroll|supertrend)/.test(type)) return 'channel';
  if (/(rsi|stochastic|macd|ppo|awesome|accelerator|commodity-channel|williams-percent|chande-momentum|connors|fisher|trix|true-strength|smi-ergodic|schaff|know-sure|coppock|detrended|rate-of-change|momentum|ultimate|relative-vigor|relative-volatility|balance-of-power|elder-ray|ttm-squeeze|accumulative-swing|rank-correlation|majority-rule|advance-decline)/.test(type)) return 'momentum';
  if (/(atr|average-true-range|historical-volatility|volatility-|chaikin-volatility|mass-index|standard-deviation|standard-error|ulcer|choppiness)/.test(type)) return 'volatility';
  if (/(correlation|linear-regression|standard)/.test(type)) return 'statistics';
  if (/(cycle|sine|hilbert)/.test(type)) return 'cycle';
  if (/(moving-average|sma|ema|rma|zlema|vidya|ma-envelope|lsma|linear-regression-slope|ma-cross|ema-cross|guppy|aroon|adx|average-directional|vortex|trend-strength|chop-zone|alligator|gator|ichimoku|parabolic-sar|pivot-points|52-week|zigzag|williams-fractal|median-price|typical-price|average-price|vwap)/.test(type)) return 'trend';
  return 'other';
}

/** native 是否画在主图。 */
export function overlayOfType(type: string): boolean {
  return !SUBCHART.has(type);
}

/** 把 Vela 目录和当前 handle 合成条目。 */
export function nativeEntries(
  metas: readonly NativeIndicatorMeta[],
  handles: readonly IndicatorHandleView[],
): NativeEntry[] {
  const counts = new Map<string, number>();
  for (const handle of handles) {
    if (handle.nativeType === undefined) continue;
    counts.set(handle.nativeType, (counts.get(handle.nativeType) ?? 0) + 1);
  }
  return metas.map((meta) => ({
    kind: 'native',
    source: 'native',
    id: `native:${meta.type}`,
    type: meta.type,
    title: meta.title,
    family: familyOfType(meta.type),
    overlay: overlayOfType(meta.type),
    supported: meta.supported,
    multiInstance: meta.multiInstance === true,
    ...(meta.beta === true ? { beta: true } : {}),
    presentCount: counts.get(meta.type) ?? 0,
    ...(meta.inputs === undefined ? {} : { inputs: meta.inputs }),
  }));
}

/** 给指标库条目补上当前图上的实例数。 */
export function libraryEntries(
  items: readonly Omit<LibraryEntry, 'presentCount' | 'kind'>[],
  handles: readonly IndicatorHandleView[],
): LibraryEntry[] {
  const ids = new Set(handles.map((handle) => handle.id));
  return items.map((item) => ({
    ...item,
    kind: 'script',
    presentCount: ids.has(item.id) ? 1 : 0,
  }));
}

/** 显示标题；原生目录已经是当前语言，脚本条目按界面语言取中英。 */
export function displayTitle(entry: PickerEntry, locale: 'zh' | 'en'): string {
  if (entry.kind === 'native') return entry.title;
  return locale === 'en' ? entry.title : entry.nameZh;
}

/** 搜索文本。 */
function _searchText(entry: PickerEntry): string {
  if (entry.kind === 'native') {
    return `${entry.title} ${entry.type} ${entry.family}`.toLowerCase();
  }
  return [
    entry.nameZh, entry.title, entry.description, entry.descriptionZh, entry.descriptionEn,
    entry.externalKey, entry.sourceName, entry.origin, entry.family,
  ].filter((value) => typeof value === 'string').join(' ').toLowerCase();
}

/** 搜索评分：完全匹配、前缀、标题包含、key / type 包含、说明包含。 */
export function scoreOfEntry(entry: PickerEntry, query: string): number {
  if (query === '') return 0;
  const title = (entry.kind === 'native' ? entry.title : entry.nameZh).toLowerCase();
  const alt = (entry.kind === 'native' ? entry.title : entry.title).toLowerCase();
  if (title === query || alt === query) return 0;
  if (title.startsWith(query) || alt.startsWith(query)) return 1;
  if (title.includes(query) || alt.includes(query)) return 2;
  if (entry.kind === 'native') {
    return entry.type.includes(query) ? 3 : 5;
  }
  if (`${entry.externalKey} ${entry.sourceName}`.toLowerCase().includes(query)) return 3;
  return `${entry.descriptionZh} ${entry.descriptionEn}`.toLowerCase().includes(query) ? 4 : 5;
}

/** 兼容旧的 native 评分。 */
export function scoreOf(entry: NativeEntry, query: string): number {
  return scoreOfEntry(entry, query);
}

/** 排序标题。 */
function sortTitleOf(entry: PickerEntry): string {
  return entry.kind === 'native' ? entry.title : entry.nameZh;
}

/** 按视图 / 分类 / 来源 / 搜索过滤。 */
export function filterPickerEntries(entries: readonly PickerEntry[], filter: PickerFilter): PickerEntry[] {
  const query = filter.query.trim().toLowerCase();
  const sourceId = filter.sourceId;
  let rows = entries.filter((entry) => {
    if (filter.families.size > 0 && !filter.families.has(entry.family)) return false;
    if (sourceId !== undefined) {
      if (entry.kind === 'native' || entry.sourceId !== sourceId) return false;
    }
    if (query !== '' && scoreOfEntry(entry, query) >= 5) return false;
    if (filter.tab === 'onChart') return entry.presentCount > 0;
    if (filter.tab === 'popular') return entry.kind === 'native'
      ? POPULAR_NATIVE_TYPES.includes(entry.type)
      : POPULAR_OFFICIAL_REFS.some((ref) => ref.sourceSlug === entry.sourceSlug && ref.externalKey === entry.externalKey);
    if (filter.tab === 'mine') return entry.kind === 'script' && entry.source === 'my';
    if (filter.tab === 'favorites') return true;
    return true;
  });
  if (filter.tab === 'popular') {
    rows = popularOrder(rows);
  } else if (filter.tab === 'onChart') {
    // 保持 handle 顺序（调用方传入的是当前图上的顺序），这里不重排。
  } else if (filter.tab === 'mine') {
    rows = sortMineEntries(rows);
  } else if (filter.tab === 'favorites') {
    rows = sortFavoriteEntries(rows);
  } else {
    rows = sortEntries(rows, filter.sort ?? 'default', query);
  }
  return rows;
}

/** 我的按更新时间倒序；同时间按标题。 */
export function sortMineEntries(entries: readonly PickerEntry[]): PickerEntry[] {
  const collator = new Intl.Collator('zh-Hans-CN');
  return [...entries].sort((left, right) => updatedOf(right) - updatedOf(left)
    || collator.compare(sortTitleOf(left), sortTitleOf(right)));
}

/** 收藏按收藏时间倒序；原生与库条目混排。 */
export function sortFavoriteEntries(entries: readonly PickerEntry[]): PickerEntry[] {
  const collator = new Intl.Collator('zh-Hans-CN');
  const time = (entry: PickerEntry): string => entry.kind === 'native'
    ? (entry.favoritedAt ?? '')
    : (entry.favoritedAt ?? '');
  return [...entries].sort((left, right) => time(right).localeCompare(time(left))
    || collator.compare(sortTitleOf(left), sortTitleOf(right)));
}

/** 按相关度 / 名称 / 更新时间排序；视图顺序由调用方负责。 */
export function sortEntries(
  entries: readonly PickerEntry[],
  sort: IndicatorSort,
  query = '',
): PickerEntry[] {
  const collator = new Intl.Collator('zh-Hans-CN');
  if (query.trim() !== '') {
    const q = query.trim().toLowerCase();
    return [...entries].sort((left, right) => scoreOfEntry(left, q) - scoreOfEntry(right, q)
      || collator.compare(sortTitleOf(left), sortTitleOf(right)));
  }
  if (sort === 'updated') {
    return [...entries].sort((left, right) => updatedOf(right) - updatedOf(left)
      || collator.compare(sortTitleOf(left), sortTitleOf(right)));
  }
  return [...entries].sort((left, right) => collator.compare(sortTitleOf(left), sortTitleOf(right)));
}

/** 更新时间戳；原生没有。 */
function updatedOf(entry: PickerEntry): number {
  if (entry.kind === 'native') return 0;
  const stamp = Date.parse(entry.updatedAt);
  return Number.isFinite(stamp) ? stamp : 0;
}

/** 热门固定顺序：先 6 条原生，再 4 条官方引用。 */
export function popularOrder(entries: readonly PickerEntry[]): PickerEntry[] {
  const nativeOrder = new Map(POPULAR_NATIVE_TYPES.map((type, index) => [type, index]));
  const refOrder = new Map(POPULAR_OFFICIAL_REFS.map((ref, index) => [`${ref.sourceSlug}:${ref.externalKey}`, index]));
  return [...entries].sort((left, right) => {
    const leftOrder = left.kind === 'native'
      ? (nativeOrder.get(left.type) ?? 99)
      : 100 + (refOrder.get(`${left.sourceSlug}:${left.externalKey}`) ?? 99);
    const rightOrder = right.kind === 'native'
      ? (nativeOrder.get(right.type) ?? 99)
      : 100 + (refOrder.get(`${right.sourceSlug}:${right.externalKey}`) ?? 99);
    return leftOrder - rightOrder;
  });
}

/** 来源分组；来源已选时返回平铺一组。 */
export interface PickerGroup {
  readonly source: PickerSourceKind | null;
  readonly rows: readonly PickerEntry[];
}

/** 分组。 */
export function groupPickerEntries(
  entries: readonly PickerEntry[],
  sourceId?: string,
  sort: IndicatorSort = 'default',
  query = '',
): PickerGroup[] {
  if (sourceId !== undefined) return entries.length === 0 ? [] : [{ source: null, rows: entries }];
  return SOURCE_ORDER.flatMap((source) => {
    const rows = sortEntries(entries.filter((entry) => entry.source === source), sort, query);
    return rows.length === 0 ? [] : [{ source, rows }];
  });
}

/** 兼容旧调用的 native 过滤。 */
export function filterEntries(entries: readonly NativeEntry[], filter: NativeFilter): NativeEntry[] {
  return filterPickerEntries(entries, filter) as NativeEntry[];
}

/** 目录按 family 分组时的顺序。 */
export function groupByFamily(entries: readonly NativeEntry[]): ReadonlyArray<{ family: IndicatorFamily; rows: readonly NativeEntry[] }> {
  return FAMILIES.map((family) => ({ family, rows: entries.filter((entry) => entry.family === family) }))
    .filter((group) => group.rows.length > 0);
}

/** 一条指标是否属于某个来源。 */
export function sourceOf(entry: PickerEntry): PickerSourceKind {
  return entry.kind === 'native' ? 'native' : entry.source;
}
