/**
 * 「添加标的」多选弹窗。
 *
 * 版式参考 `docs/watchlist/screenshots/add.png`:顶部搜索、市场 tab、左侧
 * 结果列表、右侧市场多选、底部键盘提示与添加按钮。
 *
 * 标的目录与市场名**全部来自宿主投影**:`/sources` 给出有哪些源，`/data/:venue/symbols`
 * 给出每个源的目录。客户端不写死交易所、代码或「某个代码在别处也叫什么」的映射；
 * 取不到就是空态，并提供重试。
 *
 * @module dsh-invest-watchlist/client/components/add-symbol-dialog
 */

import { markOfInstrument } from '../../shared/invest/mark.ts';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactElement,
  type UIEvent,
} from 'react';
import { ArrowLeft, ChevronDown, Search, Star } from 'lucide-react';
import { Menu } from '@deepseek-ai/dsh-client-ui-primitives';
import { instrumentRefKey } from '../../shared/invest/identity.ts';
import type { WatchlistQuote } from '../../shared/watchlist.ts';
import type { Translate } from '../i18n.ts';
import { priceText as predictionPriceText } from '../chart/prediction-view.ts';
import { MARKET_ORDER, compareSymbolSearchRows, foldSearchText, quoteRankOf, type MarketOrderKey } from '../symbol-search-order.ts';

/** 首屏先加载多少个源(按声明的 order)。其余长尾源在主源预热完后自动补。 */
const PRIMARY_SOURCE_LIMIT = 20;

/** 客户端源目录缓存:关掉弹窗再打开不重拉;10 分钟后允许重新验证。 */
const SOURCE_CACHE_TTL_MS = 10 * 60_000;

/** 服务端搜索结果缓存:同一查询在会话内立即出结果,网络请求仍会刷新。 */
const SEARCH_CACHE_TTL_MS = 30_000;

/**
 * 一页取多少行。
 *
 * 翻页的页大小(首屏另算,见 {@link FIRST_PAGE_LIMIT});宿主单次上限是 2000。
 */
const PAGE_LIMIT = 500;

/**
 * 首屏取多少行。
 *
 * 列表是虚拟化的,一屏只画十几个标的;首屏要 500 行等于把几十屏数据一次性
 * 转成 JSON、解析、分组、再过一遍客户端过滤,而其中九成永远不会被看到。
 */
const FIRST_PAGE_LIMIT = 120;

/** 测量之前(以及没有布局的 jsdom)先渲染多少行。 */
const INITIAL_RENDER = 40;
/** 视口上下各多渲染几行,快速滚动时不露白。 */
const ROW_OVERSCAN = 6;
/** 行高兜底;真实值由首行量出来(窄容器里是 48)。 */
const ADD_ROW_HEIGHT = 58;
/** 离列表底部多少像素就当作「到底了」。 */
const PRELOAD_PX = 240;
/** 离已加载末尾还有这么多行就先取下一页,别让用户滚到底等网络。 */
const PREFETCH_ROWS = 60;

/** revision 事件的合并窗口:一批 slot 提交只处理一次。 */
const REVISION_DEBOUNCE_MS = 400;
/**
 * 两次索引刷新之间至少隔这么久。
 *
 * 预热期 revision 事件按 slot 连续来,只有 400ms 防抖的话列表会一直重取;
 * 这个闸把「每个事件刷新」压成「每几秒最多一次」。
 */
const REFRESH_MIN_INTERVAL_MS = 3_000;

/**
 * 报价的前端缓存:面板重开、来回输入、关上再打开都先读它。
 *
 * 一张标的的报价在几十秒内不会变;而 symbol search 的输入每停顿一次就会换一批
 * 可见行,不缓存的话同一只标的会被反复打一遍上游。
 */
const QUOTE_TTL_MS = 60_000;
/** 上游没有这条报价时的静默期,免得每次重试都再打一遍。 */
const QUOTE_MISS_TTL_MS = 5 * 60_000;
/** 一次请求失败后的冷却;网络恢复后还能再试。 */
const QUOTE_FAIL_TTL_MS = 15_000;
/** 报价请求的合并窗口:打字过程中攒一批再发。 */
const QUOTE_BATCH_MS = 150;
/** 缓存上限;只留最近看过的这些标的。 */
const QUOTE_CACHE_MAX = 600;
/** 右栏一次最多为多少行取报价(它没有虚拟化,整体取会把事件下的上百个 outcome 全打出去)。 */
const ASIDE_QUOTE_LIMIT = 20;

interface CachedSearch {
  readonly at: number;
  readonly rows: readonly SymbolCatalogRow[];
  readonly total: number;
}

const SEARCH_CACHE = new WeakMap<SymbolCatalogPort, Map<string, CachedSearch>>();

function searchCacheFor(api: SymbolCatalogPort): Map<string, CachedSearch> {
  let cache = SEARCH_CACHE.get(api);
  if (cache === undefined) { cache = new Map(); SEARCH_CACHE.set(api, cache); }
  return cache;
}

/** 会话内的搜索结果最多留 12 条查询;每次最多 800 行,不清会随输入累积。 */
const SEARCH_CACHE_MAX = 12;

/**
 * 报价缓存按结构拼出的对齐键(`instrumentRefKey`)存;同一个键与来源无关,
 * 所以首页、自选、图表弹窗共用这一份。
 */
const QUOTE_CACHE = new Map<string, { readonly at: number; readonly quote: WatchlistQuote }>();
/** 上游没给这条报价的时点(冷却期内不再请求)。 */
const QUOTE_MISSED = new Map<string, number>();
/** 请求失败的时点(冷却比「没有这条」短)。 */
const QUOTE_FAILED = new Map<string, number>();
/** 正在请求的对齐键:并发的面板/行不会把同一条再打一遍。 */
const QUOTE_INFLIGHT = new Set<string>();

/**
 * 取缓存里还新鲜的报价。
 * @param key - `instrumentRefKey`。
 * @param now - 当前时间(测试可注入)。
 * @returns 过期或没有时 undefined。
 */
function cachedQuote(key: string, now = Date.now()): WatchlistQuote | undefined {
  const hit = QUOTE_CACHE.get(key);
  if (hit === undefined || now - hit.at > QUOTE_TTL_MS) return undefined;
  return hit.quote;
}

/**
 * 名单只留最近的这些条;跨会话累积没有意义。
 * @param names - id → 时点。
 */
function capNames(names: Map<string, number>): void {
  while (names.size > QUOTE_CACHE_MAX) {
    const oldest = names.keys().next().value;
    if (oldest === undefined) return;
    names.delete(oldest);
  }
}

/**
 * 记一条报价;顺带把它从「没有 / 失败」名单里放出来,并按写入顺序淘汰最旧的。
 * @param key - `instrumentRefKey`。
 * @param quote - 行情。
 */
function rememberQuote(key: string, quote: WatchlistQuote): void {
  QUOTE_CACHE.delete(key);
  QUOTE_CACHE.set(key, { at: Date.now(), quote });
  QUOTE_MISSED.delete(key);
  QUOTE_FAILED.delete(key);
  while (QUOTE_CACHE.size > QUOTE_CACHE_MAX) {
    const oldest = QUOTE_CACHE.keys().next().value;
    if (oldest === undefined) break;
    QUOTE_CACHE.delete(oldest);
  }
}

/** 单选模式/未提供自选集合时的空集。 */
const EMPTY_IDS: ReadonlySet<string> = new Set();

/** `/sources` 的一条数据源投影(面板只保留用到的字段)。 */
export interface SymbolSourceInfo {
  readonly id: string;
  readonly label: { readonly zh: string; readonly en: string };
  /** 源的一句话说明;展示名认不出地区时(如 `通达信盘后包`)靠它兜底。 */
  readonly description?: { readonly zh: string; readonly en: string };
  readonly assetClass?: string;
  readonly marketType?: string;
  readonly order?: number;
  readonly aliases?: readonly string[];
  readonly venue?: {
    readonly capabilities?: { readonly enumerate: boolean };
    /** manifest 声明的规范市场键；手动输入靠它剥市场段。 */
    readonly markets?: readonly string[];
    /** 市场的展示名（「日股 / 港股」这类）；区域按它认，不靠源名猜。 */
    readonly marketNames?: readonly { readonly zh: string; readonly en: string }[];
  };
}

/** 目录索引里的一行。 */
export interface SymbolCatalogRow {
  readonly venue: string;
  readonly market?: string;
  readonly ticker: string;
  readonly description?: string;
  readonly type?: string;
  readonly assetClass?: string;
  readonly base?: string;
  readonly quote?: string;
  readonly name?: string;
  /** 预测市场的事件与结果轴。 */
  readonly eventId?: string;
  readonly eventTitle?: string;
  readonly outcomeIndex?: number;
  /** 上游的最新价（预测市场是事件价格）。 */
  readonly price?: number;
  /** 总市值（上游计价币种的基本单位）；只用于排序。 */
  readonly marketCap?: number;
  /** 流通市值；单位同 `marketCap`。 */
  readonly floatMarketCap?: number;
  /** 成交额（基本单位）。 */
  readonly turnover?: number;
  /** 成交量（上游口径）。 */
  readonly volume?: number;
  /** 涨跌幅（百分数）。 */
  readonly changePct?: number;
}

/** 目录预热进度。 */
export interface SymbolWarmInfo {
  readonly running: boolean;
  readonly total: number;
  readonly done: number;
  readonly failed: number;
  readonly pending: number;
  readonly active: number;
  readonly startedAt?: number;
  readonly finishedAt?: number;
  readonly lastError?: string;
  readonly failures?: readonly { readonly venue: string; readonly message: string; readonly blocked?: boolean }[];
}

/** 目录索引状态。 */
export interface SymbolCatalogIndex {
  readonly available: boolean;
  readonly rows?: number;
  readonly venues?: readonly { readonly venue: string; readonly rows: number; readonly fetchedAt: number }[];
  readonly updatedAt?: number;
  readonly message?: string;
}

/** 一次目录搜索结果。 */
export type SymbolSearchResult =
  | {
    readonly ok: true;
    readonly q: string;
    readonly rows: readonly SymbolCatalogRow[];
    readonly total: number;
    readonly limit: number;
    readonly warming?: SymbolWarmInfo;
  }
  | { readonly ok: false; readonly code: string; readonly message: string };

/** 目录索引状态结果。 */
export type SymbolStatusResult =
  | { readonly ok: true; readonly index: SymbolCatalogIndex; readonly warming?: SymbolWarmInfo }
  | { readonly ok: false; readonly code: string; readonly message: string };

/** 预热结果。 */
export type SymbolWarmResult =
  | { readonly ok: true; readonly warming: SymbolWarmInfo }
  | { readonly ok: false; readonly code: string; readonly message: string };

/** 搜索面板需要的最小目录面。 */
export interface SymbolCatalogPort {
  sources(): Promise<readonly SymbolSourceInfo[]>;
  catalogSearch(
    q: string,
    limit?: number,
    offset?: number,
    venues?: readonly string[],
  ): Promise<SymbolSearchResult>;
  catalogStatus(): Promise<SymbolStatusResult>;
  catalogWarm(venues: readonly string[], force?: boolean): Promise<SymbolWarmResult>;
}

/** 一个可写入的自选分组。 */
export interface SymbolSearchGroup {
  readonly id: string;
  readonly label: string;
}

/** 手动输入一行的解析结论。 */
export type SymbolManualParse =
  | {
    readonly ok: true;
    /** 解析出的规范源与源侧 ticker;手动输入也结构化落文档。 */
    readonly venue: string;
    readonly ticker: string;
    /** 源声明过的市场键;输入里带了才在这里出现。 */
    readonly market?: string;
  }
  | { readonly ok: false; readonly reason: 'sources-unavailable' }
  | { readonly ok: false; readonly reason: 'bad-format' }
  | { readonly ok: false; readonly reason: 'unknown-venue'; readonly venue: string };

/** 手动输入的解析器(自选包提供;面板不写死 venue 规则)。 */
export type SymbolManualParser = (raw: string, sources?: readonly SymbolSourceInfo[]) => SymbolManualParse;

/** 一个可添加/可选的标的(来自某个源的真实目录)。 */
export interface SymbolSearchEntry {
  /** 同一浮层里的 UI key（`instrumentRefKey`）；身份传参用 venue/ticker/market。 */
  readonly key: string;
  readonly venue: string;
  /** 数据源 id:加入自选时随条目一起存下来,读取期不再按来源顺序猜。 */
  readonly provider: string;
  /** 规范市场键;宿主 `/symbols` 给出了才带。 */
  readonly market?: string;
  readonly venueLabel: string;
  /** 目录行的资产类别（equity / crypto / …）；图表文档的 `instrument.type` 用它。 */
  readonly type?: string;
  readonly sourceAssetClass?: string;
  readonly sourceMarketType?: string;
  /** 目录边界算出的市场区域；图标只读它，不在下游重新猜。 */
  readonly region?: string;
  readonly ticker: string;
  readonly base: string;
  readonly quote: string;
  readonly name?: string;
  /** 预测市场:事件 id / 标题 / outcome 下标 / 价格。 */
  readonly eventId?: string;
  readonly eventTitle?: string;
  readonly outcomeIndex?: number;
  readonly price?: number;
  /** 上游行情标量:排序降级链用;缺失时下一档接手。 */
  readonly marketCap?: number;
  readonly floatMarketCap?: number;
  readonly turnover?: number;
  readonly volume?: number;
  readonly changePct?: number;
  /** 源的声明顺序;只用于让代表条目稳定,不显示。 */
  readonly sourceOrder?: number;
}

/** 同一代码在多个源的目录里出现时,聚成一个可展开的行。 */
interface CatalogSymbol {
  readonly base: string;
  readonly name?: string;
  readonly eventId?: string;
  readonly eventTitle?: string;
  readonly entries: readonly SymbolSearchEntry[];
}

/** 列表主文案:预测市场用事件标题,股票用名称,都没有才退回代码。 */
function displayNameOf(symbol: CatalogSymbol): string {
  return symbol.eventTitle ?? symbol.name ?? symbol.base;
}

/** Polymarket ticker 的 marketId 部分:`<marketId>.<outcomeIndex>`。 */
function marketIdOf(entry: SymbolSearchEntry): string {
  return entry.ticker.replace(/\.\d+$/u, '');
}

/** 多市场事件:每个 market 只保留 Yes/最低 outcome 一条,避免同名候选重复。 */
function eventOutcomeRows(entries: readonly SymbolSearchEntry[]): SymbolSearchEntry[] {
  const marketIds = new Set(entries.map(marketIdOf));
  if (marketIds.size <= 1) {
    return [...entries].sort((a, b) => (a.outcomeIndex ?? 0) - (b.outcomeIndex ?? 0));
  }
  const byMarket = new Map<string, SymbolSearchEntry>();
  for (const entry of entries) {
    const id = marketIdOf(entry);
    const current = byMarket.get(id);
    if (current === undefined || (entry.outcomeIndex ?? 0) < (current.outcomeIndex ?? 0)) {
      byMarket.set(id, entry);
    }
  }
  return [...byMarket.values()].sort((a, b) => (a.outcomeIndex ?? 0) - (b.outcomeIndex ?? 0));
}

/** 多市场事件里,每个 market 的问题才是候选名;把 `Will … win …?` 收成名字。 */
function marketQuestionOf(entry: SymbolSearchEntry): string {
  const question = (entry.name ?? '').split(' · ')[0]?.trim() ?? '';
  const win = /^Will\s+(.+?)\s+win\b/iu.exec(question);
  if (win !== null) return win[1]!.trim();
  const stripped = question.replace(/^Will\s+/iu, '').replace(/\?+\s*$/u, '').trim();
  return stripped !== '' ? stripped : entry.ticker;
}

/** 预测市场一个 outcome 的名字:`问题 · outcome` 只留后半段。 */
function outcomeLabelOf(entry: SymbolSearchEntry): string {
  const name = entry.name?.trim() ?? '';
  const parts = name.split(' · ');
  const label = parts.length > 1 ? parts[parts.length - 1]!.trim() : name;
  return label !== '' ? label : entry.ticker;
}

/** 预测市场的价格（目录给的是报价币种价格，不做 0–1 夹逼）。 */
function priceOf(entry: SymbolSearchEntry): number | undefined {
  return entry.price !== undefined && Number.isFinite(entry.price) ? entry.price : undefined;
}

/** 添加一条标的(多选模式的提交项):只有结构化字段。 */
export interface SymbolSearchAddItem {
  readonly venue: string;
  readonly ticker: string;
  readonly market?: string;
  /** 目录里的显示名;自选保存它,首屏不必等行情。 */
  readonly name?: string;
  readonly groupId: string;
}

/** 写入自选时随条目保存的显示名:事件标题优先,其次目录名。 */
function savedNameOf(entry: SymbolSearchEntry): string | undefined {
  const name = (entry.eventTitle ?? entry.name ?? '').trim();
  return name === '' || name === entry.ticker ? undefined : name;
}

/** 目录候选 → 自选写入项。 */
function addItemOf(entry: SymbolSearchEntry, groupId: string): SymbolSearchAddItem {
  const name = savedNameOf(entry);
  return {
    venue: entry.venue,
    ticker: entry.ticker,
    ...(entry.market === undefined || entry.market === '' ? {} : { market: entry.market }),
    ...(name === undefined ? {} : { name }),
    groupId,
  };
}

/** 一条要取报价的标的:宿主按 venue/ticker(+market) 取 K 线与日线。 */
export interface SymbolQuoteTarget {
  readonly venue: string;
  readonly ticker: string;
  readonly market?: string;
}

/** scoped 模式的一次搜索入参。 */
export interface SymbolScopedSearchQuery {
  readonly q: string;
  readonly venues: readonly string[];
  readonly limit: number;
  readonly offset: number;
}

/** scoped 模式的一页结果。 */
export interface SymbolScopedSearchPage {
  readonly rows: readonly SymbolCatalogRow[];
  readonly total: number;
}

/** 限定 venue 的搜索回调；给出它时面板不需要目录端口。 */
export type SymbolScopedSearch = (query: SymbolScopedSearchQuery) => Promise<SymbolScopedSearchPage>;

/** 通用搜索面板的公共入参。 */
interface SymbolSearchPanelBaseProps {
  readonly t: Translate;
  /** 当前语言:数据源 label 是双语的,只在这里折平。 */
  readonly locale?: string;
  /** 打开时预填的查询词(图表弹窗用;关闭后状态自然丢弃)。 */
  readonly initialQuery?: string;
  /** `/sources` 的投影;缺席时面板自己读。 */
  readonly sources?: readonly SymbolSourceInfo[];
  /** 读 `/sources` 失败：与「还在读」分开，给可重试的错误空态。 */
  readonly sourcesFailed?: boolean;
  /** 重新读 `/sources`（父级拥有 sources 时用）。 */
  readonly onReloadSources?: () => Promise<unknown>;
  /** 父级已经拿到的行情；`loadQuotes` 负责补缺。 */
  readonly quotes?: ReadonlyMap<string, WatchlistQuote>;
  /** 按需读行情;缺席时行里没有价格。目标带市场轴,宿主据此选市场规则。 */
  readonly loadQuotes?: (targets: readonly SymbolQuoteTarget[]) => Promise<ReadonlyMap<string, WatchlistQuote>>;
  /** `multiple` 是多选添加(自选页);`single` 是选中一个(首页搜索)。 */
  readonly selection?: 'multiple' | 'single';
  /** `dialog` 是带遮罩的弹窗;`panel` 嵌进页面栈的整页。 */
  readonly mode?: 'dialog' | 'panel';
  /** 已在自选里的标的(多选模式;单选可省)。 */
  readonly existingIds?: ReadonlySet<string>;
  /** 自选集合(星标筛选;仅多选模式)。 */
  readonly watchlistIds?: ReadonlySet<string>;
  /** 多选模式:确认添加。 */
  readonly onAdd?: (items: ReadonlyArray<SymbolSearchAddItem>) => Promise<boolean>;
  /** 行内星标可写回的自选分组；缺席时不画分割按钮。 */
  readonly groups?: readonly SymbolSearchGroup[];
  /** 行内星标/分组下拉的写入入口；`items` 已带结构化字段。 */
  readonly onAddToGroup?: (
    items: readonly SymbolSearchAddItem[],
    groupId: string,
  ) => Promise<boolean>;
  /** 多选模式的添加目标分组;缺席时添加按钮禁用。 */
  readonly groupId?: string;
  /** 单选模式:选中一个标的。 */
  readonly onPick?: (entry: SymbolSearchEntry) => void;
  /** 打开时已经选中的标的(多选模式);可传 `venue:ticker` 或裸 ticker。 */
  readonly initialSelected?: readonly string[];
  /** 通用多选确认;给定时不写自选,只把选中的目录行交回调用方。 */
  readonly onConfirm?: (entries: readonly SymbolSearchEntry[]) => void;
  /** 通用确认按钮文案;缺省用「加入」的计数文案。 */
  readonly confirmLabel?: string;
  /**
   * 只保留匹配的候选。叠加面板用它把列表限制在可叠加的价格 K 线上；
   * 不传时不过滤。过滤发生在候选进入列表之前，所以分页/去重看到的都是过滤后的集合。
   */
  readonly acceptEntry?: (entry: SymbolSearchEntry) => boolean;
  /** 行图标(HTML logo);缺席时用首字母。 */
  readonly iconFor?: (base: string) => string | undefined;
  /** 迷你走势的 data URI;缺席时不画。 */
  readonly sparkFor?: (quote: WatchlistQuote | undefined) => string | undefined;
  /** 价格格式化;缺席时 `String(value)`。 */
  readonly formatPrice?: (value: number) => string;
  /** 手动输入解析器;缺席时隐藏手动输入(首页不需要)。 */
  readonly manual?: SymbolManualParser;
  readonly onClose: () => void;
}

/**
 * 通用搜索面板入参。
 *
 * 目录端口与「限定 venue + 搜索回调」二选一；后者把查询交给回调（服务端），
 * 面板不预先拉全量目录。
 */
export type SymbolSearchPanelProps = SymbolSearchPanelBaseProps & (
  | {
    readonly api: SymbolCatalogPort;
    readonly search?: undefined;
    readonly venues?: undefined;
    readonly venueLabels?: undefined;
  }
  | {
    /** 限定这些 venue；面板把它们当作唯一的源集合。 */
    readonly venues: readonly string[];
    /** venue 的显示名；缺省用 id。 */
    readonly venueLabels?: Readonly<Record<string, string>>;
    /** 每次查询的搜索回调；过滤交给它。 */
    readonly search: SymbolScopedSearch;
    readonly api?: undefined;
  }
);

/** 资产类别标记:列表里没有真实 logo 时,显示「A / HK / ETF」而不是代码首字。 */
export interface CategoryMark {
  readonly key: string;
  readonly label: string;
}

/**
 * 从目录行推类别。
 *
 * 资产类别先看 `sourceAssetClass` / `type`；股票的地区交给 `regionOfEntry` ——
 * 与结果分页、跨源聚合同一个判据。目录里的市场键对股票一律是通用的 `stock`，
 * 直接拿它拼标记会得到「ST」（那是 A 股的特别处理标识，不是地区）。
 */
export type CategoryMarkEntry = Pick<
  SymbolSearchEntry,
  'venue' | 'ticker' | 'market' | 'region' | 'type' | 'sourceAssetClass'
>;

export function categoryMarkOf(entry: CategoryMarkEntry, source?: SymbolSourceInfo): CategoryMark {
  const region = entry.region ?? regionOfEntry(entry, source);
  const mark = markOfInstrument({
    venue: entry.venue,
    ...(entry.market === undefined ? {} : { market: entry.market }),
    ...(entry.type === undefined ? {} : { type: entry.type }),
    ...(entry.sourceAssetClass === undefined ? {} : { assetClass: entry.sourceAssetClass }),
    region,
  });
  return { key: mark.key, label: mark.label };
}

/** 标记字号:两三个字母要缩一档,否则圆形里放不下。 */
export function markGlyphSize(size: number, label: string): number {
  return size * (label.length >= 3 ? 0.3 : label.length === 2 ? 0.38 : 0.48);
}

/** 资产图标(真实 logo 资源未随包分发时的稳定替代)。 */
function AssetMark({ entry, source, base, size = 28, iconFor }: {
  entry?: SymbolSearchEntry;
  source?: SymbolSourceInfo;
  base?: string;
  size?: number;
  iconFor?: (base: string) => string | undefined;
}): ReactElement {
  const key = entry?.base ?? base ?? '';
  const logo = iconFor?.(key);
  if (logo !== undefined) {
    return (
      <span
        className="dsh-invest-watchlist-asset-icon is-logo"
        style={{ width: size, height: size }}
        aria-hidden="true"
        dangerouslySetInnerHTML={{ __html: logo }}
      />
    );
  }
  const mark = entry === undefined
    ? { key: 'other', label: key.slice(0, 1).toUpperCase() || '?' }
    : categoryMarkOf(entry, source);
  const glyphSize = markGlyphSize(size, mark.label);
  return (
    <span
      className={`dsh-invest-watchlist-asset-icon is-mark dsh-invest-asset-mark mark-${mark.key}`}
      style={{ width: size, height: size, fontSize: glyphSize }}
      aria-hidden="true"
    >
      {mark.label}
    </span>
  );
}

/** 一行迷你走势。 */
function Spark({ quote, sparkFor }: {
  quote?: WatchlistQuote;
  sparkFor?: (quote: WatchlistQuote | undefined) => string | undefined;
}): ReactElement {
  const uri = sparkFor?.(quote);
  return (
    <span
      className="dsh-invest-watchlist-add-spark"
      style={uri === undefined ? undefined : { backgroundImage: uri }}
      aria-hidden="true"
    />
  );
}

/** 数据源 label 按当前语言折平;形状不认识时退回 id。 */
function sourceLabelOf(source: SymbolSourceInfo, locale: string | undefined): string {
  return (locale === 'zh' ? source.label.zh : source.label.en) || source.id;
}

type MarketKey = MarketOrderKey | 'all';

/** 一个源/一段文本里出现的股票地区；`港美股` 就是一种同时包含港股与美股的写法。 */
const COMBINED_EQUITY = /(港美股|hk\s*\/\s*us)/u;

/** 期货源的说明里出现这些词，说明它同时供大宗商品：商品行与股指/国债行要分席。 */
const COMMODITY_TEXT = /(商品|commodit)/u;

/** 行自己的品种类别：同一个源里商品与股指/国债是两种行。 */
const COMMODITY_ROW = 'commodity';

/** 地区关键词按优先级排列：同一个名字里出现多个词时先认靠前的（`hkUs` 另行先认）。 */
const REGION_PATTERNS: ReadonlyArray<{ readonly key: MarketOrderKey; readonly pattern: RegExp }> = [
  { key: 'hk', pattern: /(港股|hong\s*kong|\bhk\b)/u },
  { key: 'us', pattern: /(美股|us\s+equities|united\s+states|\bus\b|nasdaq|nyse)/u },
  { key: 'cn', pattern: /(a\s*股|a-shares|china\s+a|沪市|深市|沪股|深股|沪深|北交所|\bcn\b|\bsse\b|\bszse\b|\bbse\b|tencent|eastmoney|cninfo|tushare)/u },
  { key: 'jp', pattern: /(日股|japan|\bjp\b|tse)/u },
  { key: 'in', pattern: /(印股|india|\bin\b|nse)/u },
  { key: 'kr', pattern: /(韩股|korea|\bkr\b|krx)/u },
  { key: 'tw', pattern: /(台股|taiwan|\btw\b|twse)/u },
  { key: 'sg', pattern: /(新加坡|singapore|\bsg\b)/u },
];

const REGION_KEYS: ReadonlySet<string> = new Set([
  'cn', 'hk', 'us', 'hkUs', 'jp', 'in', 'kr', 'tw', 'sg',
]);

/**
 * 下推之后还要按行自己的 region 筛的 tab。
 *
 * 这些 tab 的源可能同时产出两种行：跨市场源的港股/美股行，期货源的商品/
 * 股指国债行。其余 tab 一个源只产一种行，venue 子集已经够用。
 */
const ROW_SPLIT_TABS: ReadonlySet<string> = new Set([...REGION_KEYS, 'futures', 'commodity']);

/** 源 id + 展示名 + alias,用于认市场;统一小写。 */
function sourceTextOf(source: SymbolSourceInfo): string {
  const markets = (source.venue?.marketNames ?? []).flatMap((name) => [name.zh, name.en]);
  return [source.id, source.label.zh, source.label.en, ...(source.aliases ?? []), ...markets]
    .join(' ').toLowerCase();
}

/** 源的说明文字：展示名认不出地区时（`通达信盘后包`）用它兜底。 */
function sourceDescriptionOf(source: SymbolSourceInfo): string {
  return source.description === undefined
    ? ''
    : `${source.description.zh} ${source.description.en}`.toLowerCase();
}

/**
 * 一段文本能认出的市场 tab。
 *
 * `hkUs` 先认：一个源同时写「港股/美股」时，先被当成跨市场源，再由
 * {@link marketKeysOfSource} 拆成两席，而不是留在「港美股」这一席里重复。
 * @param text - 已小写的源文本。
 * @returns 市场键；认不出时 undefined。
 */
function marketKeyOfText(text: string): Exclude<MarketKey, 'all'> | undefined {
  if (COMBINED_EQUITY.test(text)) return 'hkUs';
  for (const { key, pattern } of REGION_PATTERNS) {
    if (pattern.test(text)) return key;
  }
  // 没声明 assetClass 的指数源（旧宿主）：展示名里的「指数」是最后一档。
  if (/(指数|indices|index)/u.test(text)) return 'index';
  return undefined;
}

/**
 * 一个源归到哪个市场 tab。
 *
 * 先看 `assetClass`(ETF / 加密 / 期货…),股票再按源 id、展示名与 alias 认
 * A 股 / 港股 / 美股 / 日股…；展示名认不出时才读说明文字（`通达信盘后包` 的
 * 「沪深京 A 股」在那里）。两处都认不出的股票落到「股票」。
 */
function marketKeyOfSource(source: SymbolSourceInfo): Exclude<MarketKey, 'all'> {
  const asset = (source.assetClass ?? '').toLowerCase();
  const marketType = (source.marketType ?? '').toLowerCase();
  if (asset === 'etf') return 'etf';
  if (asset === 'crypto') return 'crypto';
  if (asset === 'future' || asset === 'option') return 'futures';
  if (asset === 'fx' || marketType === 'fx') return 'fx';
  if (asset === 'prediction') return 'prediction';
  if (asset === 'macro') return 'macro';
  if (asset === 'bond' || asset === 'convertible') return 'bond';
  if (asset === 'fund') return 'fund';
  if (asset === 'index') return 'index';
  return marketKeyOfText(sourceTextOf(source))
    ?? marketKeyOfText(sourceDescriptionOf(source))
    ?? 'equity';
}

/**
 * 一个源占哪几个市场 tab。
 *
 * 单市场源占一席；跨市场的源按它自己声明的地区/品种拆开：
 *  · `港美股` 按展示名里的港股/美股各占一席；
 *  · 同时供商品与股指/国债的期货源（`国内商品…`）拆出大宗商品一席。
 * 拆不出时保留它自己的市场键（至少不丢内容）。
 * @param source - `/sources` 的一条源。
 * @returns 至少一项的市场键。
 */
function marketKeysOfSource(source: SymbolSourceInfo): readonly Exclude<MarketKey, 'all'>[] {
  const key = marketKeyOfSource(source);
  if (key === 'hkUs') {
    const text = sourceTextOf(source);
    const keys = new Set<MarketOrderKey>();
    if (COMBINED_EQUITY.test(text)) {
      keys.add('hk');
      keys.add('us');
    }
    for (const { key: region, pattern } of REGION_PATTERNS) {
      if (pattern.test(text)) keys.add(region);
    }
    return keys.size === 0
      ? ['hkUs']
      : MARKET_ORDER.filter((region) => keys.has(region));
  }
  if (key === 'futures' && COMMODITY_TEXT.test(`${sourceTextOf(source)} ${sourceDescriptionOf(source)}`)) {
    return ['futures', 'commodity'];
  }
  return [key];
}

/** 从文本认地区;港美股先认,避免被「港股」抢先。 */
function regionOfText(text: string): string | undefined {
  if (COMBINED_EQUITY.test(text)) return 'hkUs';
  for (const { key, pattern } of REGION_PATTERNS) {
    if (pattern.test(text)) return key;
  }
  return undefined;
}

/** 代码自身带的市场:前缀(`hk09988`)或后缀(`000002.SZ`)。 */
function regionOfTicker(ticker: string): string | undefined {
  const prefix = /^(HK|SH|SZ|BJ)(?=\d)/iu.exec(ticker);
  if (prefix !== null) {
    const key = prefix[1]!.toUpperCase();
    return key === 'HK' ? 'hk' : key === 'US' ? 'us' : 'cn';
  }
  const suffix = /\.(HK|SZ|SS|SH|BJ|US|T|KS|KQ|TW|NS|BO|SG)$/iu.exec(ticker);
  if (suffix === null) return undefined;
  const key = suffix[1]!.toUpperCase();
  if (key === 'HK') return 'hk';
  if (key === 'SZ' || key === 'SS' || key === 'SH' || key === 'BJ') return 'cn';
  if (key === 'US') return 'us';
  if (key === 'T') return 'jp';
  if (key === 'KS' || key === 'KQ') return 'kr';
  if (key === 'TW') return 'tw';
  if (key === 'NS' || key === 'BO') return 'in';
  if (key === 'SG') return 'sg';
  return undefined;
}

/** 一条候选属于哪个市场:行自己的品种类别 → 代码前缀/后缀 → 行 market → 源文本 → 源的资产类别。 */
function regionOfEntry(entry: CategoryMarkEntry, source: SymbolSourceInfo | undefined): string {
  // 商品行优先于源的 `future`：新浪期货一个源里既有商品也有股指/国债。
  if ((entry.type ?? '').trim().toLowerCase() === COMMODITY_ROW) return COMMODITY_ROW;
  // ETF / 指数 / 期货 / 加密等按资产类别分桶;股票再按代码与地区分。
  const sourceMarket = source === undefined ? undefined : marketKeyOfSource(source);
  if (sourceMarket !== undefined && !REGION_KEYS.has(sourceMarket)
    && sourceMarket !== 'equity' && sourceMarket !== 'other') return sourceMarket;
  const byTicker = regionOfTicker(entry.ticker);
  if (byTicker !== undefined) return byTicker;
  const market = (entry.market ?? '').toLowerCase();
  if (REGION_KEYS.has(market)) return market;
  if (market === 'ashare' || market === 'a-share' || market === 'sh' || market === 'sz'
    || market === 'bj' || market === 'sse' || market === 'szse') return 'cn';
  if (source === undefined) return 'other';
  const byText = regionOfText(sourceTextOf(source));
  if (byText !== undefined) return byText;
  return marketKeyOfSource(source);
}

/**
 * 同一只股票在不同源里的代码规范化。
 *
 * 港交所代码统一去前导零(`00005` / `0005` / `hk09988` → `5` / `9988`);
 * A 股保留六位(`000002` / `000002.SZ` → `000002`);交易所前后缀先剥掉。
 */
function canonicalCode(base: string, region: string): string {
  let code = base.trim().toUpperCase();
  code = code.replace(/^(HK|SH|SZ|BJ)(?=\d)/u, '');
  code = code.replace(/\.(HK|SZ|SS|SH|BJ|US|T|KS|KQ|TW|NS|BO|SG)$/u, '');
  if (region === 'hk') {
    const digits = code.replace(/^0+(?=\d)/u, '');
    return digits === '' ? code : digits;
  }
  if (region === 'cn' && /^\d+$/u.test(code)) return code.padStart(6, '0');
  return code;
}

/** 跨源聚合键:预测市场按事件,其余按「市场 + 规范代码」。 */
function identityOf(entry: SymbolSearchEntry, source: SymbolSourceInfo | undefined): string {
  if (entry.eventId !== undefined) return `event:${entry.venue}:${entry.eventId}`;
  const region = regionOfEntry(entry, source);
  return `${region}:${canonicalCode(entry.base, region)}`;
}

/**
 * 一个源的目录行 → 一条候选。
 *
 * 宿主目录索引会给 `base` / `quote` / `name`(在写索引时拆好);旧宿主没有这三项,
 * 才在客户端按描述里的 `BASE / QUOTE` 拆 —— 两条路径给出同一个形状。
 */
function entryOf(
  source: SymbolSourceInfo,
  locale: string | undefined,
  row: {
    readonly ticker: string;
    readonly market?: string;
    readonly type?: string;
    readonly assetClass?: string;
    readonly description?: string;
    readonly base?: string;
    readonly quote?: string;
    readonly name?: string;
    readonly eventId?: string;
    readonly eventTitle?: string;
    readonly outcomeIndex?: number;
    readonly price?: number;
    readonly marketCap?: number;
    readonly floatMarketCap?: number;
    readonly turnover?: number;
    readonly volume?: number;
    readonly changePct?: number;
  },
): SymbolSearchEntry {
  const description = row.description?.trim() ?? '';
  const paired = description.includes('/');
  const [pairBase = '', pairQuote = ''] = description.split('/').map((part) => part.trim());
  const base = row.base !== undefined && row.base.trim() !== ''
    ? row.base.trim()
    : paired && pairBase !== '' ? pairBase : row.ticker;
  const quote = row.quote !== undefined ? row.quote.trim() : paired ? pairQuote : '';
  const name = row.name?.trim();
  const rowAssetClass = row.assetClass?.trim();
  const assetClass = rowAssetClass !== undefined && rowAssetClass !== '' ? rowAssetClass : source.assetClass;
  const entry: SymbolSearchEntry = {
    key: instrumentRefKey({
      venue: source.id,
      ticker: row.ticker,
      ...(row.market === undefined || row.market.trim() === '' ? {} : { market: row.market }),
    }),
    venue: source.id,
    provider: source.id,
    ...(row.market === undefined ? {} : { market: row.market }),
    ...(row.type === undefined || row.type.trim() === '' ? {} : { type: row.type.trim() }),
    venueLabel: sourceLabelOf(source, locale),
    ...(assetClass === undefined ? {} : { sourceAssetClass: assetClass }),
    ...(source.marketType === undefined ? {} : { sourceMarketType: source.marketType }),
    ticker: row.ticker,
    base,
    quote,
    ...(name !== undefined && name !== ''
      ? { name }
      : paired || description === '' ? {} : { name: description }),
    ...(row.eventId === undefined ? {} : { eventId: row.eventId }),
    ...(row.eventTitle === undefined ? {} : { eventTitle: row.eventTitle }),
    ...(row.outcomeIndex === undefined ? {} : { outcomeIndex: row.outcomeIndex }),
    ...(row.price === undefined ? {} : { price: row.price }),
    ...(row.marketCap === undefined ? {} : { marketCap: row.marketCap }),
    ...(row.floatMarketCap === undefined ? {} : { floatMarketCap: row.floatMarketCap }),
    ...(row.turnover === undefined ? {} : { turnover: row.turnover }),
    ...(row.volume === undefined ? {} : { volume: row.volume }),
    ...(row.changePct === undefined ? {} : { changePct: row.changePct }),
    ...(source.order === undefined ? {} : { sourceOrder: source.order }),
  };
  return { ...entry, region: regionOfEntry(entry, source) };
}

/** 把服务端目录索引的一行折成候选;源不在当前 `/sources` 里时跳过。 */
function entryFromIndexRow(
  row: SymbolCatalogRow,
  source: SymbolSourceInfo,
  locale: string | undefined,
): SymbolSearchEntry {
  return entryOf(source, locale, row);
}

/**
 * 一条目录候选 → 报价目标。
 *
 * 市场轴必须随行带上:同名 ticker 在不同市场是两套规则(现货/永续/A 股),
 * 只给 `venue:ticker` 时宿主只能猜。
 * @param entry - 目录候选。
 * @returns 结构化报价目标。
 */
function quoteTargetOf(entry: SymbolSearchEntry): SymbolQuoteTarget {
  return {
    venue: entry.venue,
    ticker: entry.ticker,
    ...(entry.market === undefined || entry.market === '' ? {} : { market: entry.market }),
  };
}

/** 限定 venue 的面板端口：把面板的目录查询折成调用方的搜索回调。 */
function scopedCatalogPort(
  venues: readonly string[],
  labels: Readonly<Record<string, string>> | undefined,
  search: SymbolScopedSearch,
): SymbolCatalogPort {
  const sources: readonly SymbolSourceInfo[] = venues.map((venue) => ({
    id: venue,
    label: { zh: labels?.[venue] ?? venue, en: labels?.[venue] ?? venue },
    venue: { id: venue, capabilities: { enumerate: true } },
  }));
  return {
    async sources() { return sources; },
    async catalogSearch(q, limit, offset, selected) {
      const pageLimit = limit ?? 500;
      const pageOffset = offset ?? 0;
      try {
        const page = await search({
          q,
          venues: selected === undefined || selected.length === 0 ? venues : selected,
          limit: pageLimit,
          offset: pageOffset,
        });
        return { ok: true, q, rows: page.rows, total: page.total, limit: pageLimit };
      } catch (error) {
        return {
          ok: false,
          code: 'unavailable',
          message: error instanceof Error ? error.message : String(error),
        };
      }
    },
    async catalogStatus() { return { ok: true, index: { available: true } }; },
    async catalogWarm() {
      return {
        ok: true,
        warming: { running: false, total: sources.length, done: sources.length, failed: 0, pending: 0, active: 0 },
      };
    },
  };
}

/** 通用 symbol search 面板:多选添加(自选页)或单选(首页搜索)。 */
export function SymbolSearchPanel(props: SymbolSearchPanelProps): ReactElement {
  const { t } = props;
  const api = useMemo<SymbolCatalogPort>(
    () => props.api ?? scopedCatalogPort(props.venues, props.venueLabels, props.search),
    [props.api, props.venues, props.venueLabels, props.search],
  );
  const priceText = (value: number): string => props.formatPrice?.(value) ?? String(value);
  const pick = (props.selection ?? 'multiple') === 'single';
  const panel = props.mode === 'panel';
  const existingIds = props.existingIds ?? EMPTY_IDS;
  const watchlistIds = props.watchlistIds ?? EMPTY_IDS;
  const onAdd = props.onAdd;
  /** 父级没给 `/sources` 时(首页搜索)自己读;自选页由父级拥有并负责刷新。 */
  const [ownSources, setOwnSources] = useState<readonly SymbolSourceInfo[] | undefined>(undefined);
  const [ownSourcesFailed, setOwnSourcesFailed] = useState(false);
  const sources = props.sources ?? ownSources;
  const sourcesFailed = props.sourcesFailed ?? ownSourcesFailed;
  const parentOwnsSources = props.sources !== undefined || props.onReloadSources !== undefined;
  const loadSources = useCallback(async (): Promise<void> => {
    try {
      const rows = await api.sources();
      setOwnSources(rows);
      setOwnSourcesFailed(false);
    } catch {
      setOwnSourcesFailed(true);
    }
  }, [api]);
  useEffect(() => {
    if (!parentOwnsSources && ownSources === undefined) void loadSources();
  }, [parentOwnsSources, ownSources, loadSources]);
  const reloadSources = props.onReloadSources ?? loadSources;
  const [catalog, setCatalog] = useState<readonly SymbolSearchEntry[]>([]);
  /*
   * 跨搜索记住已经出现过的目录行：多选时用户会分几次搜不同的代码，确认那一步
   * 需要把已选 id 映射回 ticker，而 catalog 只保留当前这一次查询的结果。
   */
  const seenEntries = useRef(new Map<string, SymbolSearchEntry>());
  const rememberEntries = useCallback((entries: readonly SymbolSearchEntry[]): void => {
    for (const entry of entries) seenEntries.current.set(entry.key, entry);
  }, []);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogFailed, setCatalogFailed] = useState(false);
  const [retryToken, setRetryToken] = useState(0);
  const [query, setQuery] = useState(props.initialQuery ?? '');
  const [tab, setTab] = useState('all');
  const [star, setStar] = useState(false);
  const [venueFilter, setVenueFilter] = useState('all');
  const [focused, setFocused] = useState('');
  const [selected, setSelected] = useState<Set<string>>(() => new Set(props.initialSelected ?? []));
  const [saveMenuFor, setSaveMenuFor] = useState<string | undefined>(undefined);
  const [savedIds, setSavedIds] = useState<ReadonlySet<string>>(new Set());
  const [quotes, setQuotes] = useState<Map<string, WatchlistQuote>>(new Map());
  const [manual, setManual] = useState('');
  const [manualError, setManualError] = useState<string | undefined>(undefined);
  /** 合并窗口里待取的报价目标(按 key 去重)。 */
  const pendingQuotes = useRef<Map<string, SymbolQuoteTarget>>(new Map());
  const quoteTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const loadQuotesRef = useRef(props.loadQuotes);
  loadQuotesRef.current = props.loadQuotes;
  /** 索引刷新的最后时点与最后一次看到的行数(见 revision 监听)。 */
  const lastRefreshAt = useRef(0);
  const lastRefreshRows = useRef(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  /** 目录来源:只能读宿主索引;`unavailable` 表示索引打不开。 */
  const [mode, setMode] = useState<'checking' | 'index' | 'unavailable'>('checking');
  const [warming, setWarming] = useState<SymbolWarmInfo | undefined>(undefined);
  /**
   * 渲染窗口(已加载列表里的半开区间)。
   *
   * 列表只画这一小段,上下用留白撑出整份已加载数据的高度;滚动时按视口重算。
   * 窗口与「已加载多少行」解耦:翻一页不等于多画几百行。
   */
  const [win, setWin] = useState({ first: 0, last: INITIAL_RENDER });
  const winRef = useRef(win);
  const listRef = useRef<HTMLElement | null>(null);
  const rowsRef = useRef<HTMLDivElement | null>(null);
  /** 行高 / 行块在滚动内容里的起点 / 视口高:渲染后量一次,滚动时只读这份。 */
  const metricsRef = useRef({ rowHeight: ADD_ROW_HEIGHT, blockTop: 0, viewport: 0 });
  /** 键盘挪动高亮时才把列表滚到那一行;点选/悬停不滚。 */
  const keyScrollRef = useRef(false);
  /** 上一次渲染窗口对应的筛选键;变了就先按表头画,不等 effect。 */
  const layoutKeyRef = useRef('');
  /** 宿主/旧路径的目录已经取完,再滚也没有更多。 */
  const [exhausted, setExhausted] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreFailed, setLoadMoreFailed] = useState(false);
  const modeRef = useRef<'checking' | 'index' | 'unavailable'>('checking');
  const primaryRef = useRef<readonly SymbolSourceInfo[]>([]);
  const longTailRef = useRef<readonly SymbolSourceInfo[]>([]);
  const allIdsRef = useRef<readonly string[]>([]);
  const searchSeq = useRef(0);
  const queryRef = useRef('');
  const fingerprintRef = useRef('');
  const warmingRef = useRef<SymbolWarmInfo | undefined>(undefined);
  /** 长尾源是否已经排进过预热队列(每次打开/重试只排一次)。 */
  const longTailAsked = useRef(false);
  /** 预热结束的刷新撞上正在取页时,记下来等这一页回来再跑。 */
  const refreshWanted = useRef(false);
  const refreshRef = useRef<() => void>(() => { /* 首次渲染前挂上 */ });
  /**
   * 上一页的行标识(venue:ticker)。
   *
   * 旧宿主不认识 `offset`,对任何偏移都回同一页;靠「这一页和上一页一模一样」
   * 认出来,把它当作到底,而不是让用户对着一个永远不动的「加载更多」反复点。
   */
  const lastPageIds = useRef<readonly string[]>([]);
  /**
   * 当前查询的分页游标。
   *
   * `key` 把「查询词 + 语言」绑在一起:换查询词就从第 0 行重来,而索引预热期间
   * 的刷新**不重置**它 —— 用户翻到的深度不能被后台刷新吃掉。
   */
  const pageRef = useRef({
    key: '', offset: 0, started: false, exhausted: false, busy: false,
  });
  const alive = useRef(true);
  const generation = useRef(0);
  queryRef.current = query;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      // 合并窗口里的那批还没发出去:卸载后不该再打上游,也不该 setState。
      pendingQuotes.current.clear();
      if (quoteTimer.current !== undefined) {
        clearTimeout(quoteTimer.current);
        quoteTimer.current = undefined;
      }
    };
  }, []);

  useEffect(() => {
    // 面板模式的 Esc 归页面栈;弹窗模式自己关。
    if (panel) return undefined;
    inputRef.current?.focus();
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      // 弹窗自己吃掉 Esc，页面栈看到 defaultPrevented 就不会把整页也退了。
      event.preventDefault();
      props.onClose();
    };
    document.addEventListener('keydown', onKey, true);
    return () => { document.removeEventListener('keydown', onKey, true); };
  }, [panel, props.onClose]);

  useEffect(() => {
    if (!panel) return undefined;
    // 触屏不自动聚焦(避免键盘弹出);桌面面板仍把焦点放进搜索框。
    const coarse = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      && window.matchMedia('(pointer: coarse)').matches;
    if (!coarse) inputRef.current?.focus();
    return undefined;
  }, [panel]);

  /** venue id → 当前 `/sources` 投影;服务端索引行要靠它补 label/assetClass。 */
  const sourceById = useMemo(() => new Map((sources ?? []).map((source) => [source.id, source])), [sources]);

  /**
   * 扁平市场 tab:由当前源列表直接生成(A 股 / 港股 / 美股 / ETF / 加密…)。
   *
   * 一个市场可以对应多个源;跨市场/跨品种的源（长桥的「港股/美股」、新浪期货的
   * 商品+股指）按标题或说明里写明的类别各占一席，而不是集中到一个混合 tab。
   * tab 的源子集必须下推给宿主索引,不能在已加载的几百行里筛,否则目标源排在
   * 字母序后面时永远看不到内容;混合源下推后还要按行自己的 region 筛一次
   * （见 `filtered`）。
   */
  const marketTabs = useMemo((): ReadonlyArray<{
    readonly id: string;
    readonly venues: readonly string[];
  }> => {
    const byMarket = new Map<string, string[]>();
    for (const source of sources ?? []) {
      if (source.venue?.capabilities?.enumerate !== true) continue;
      for (const key of marketKeysOfSource(source)) {
        const list = byMarket.get(key) ?? [];
        list.push(source.id);
        byMarket.set(key, list);
      }
    }
    const tabs = MARKET_ORDER
      .filter((key) => byMarket.has(key))
      .map((key) => ({
        id: key,
        venues: [...new Set(byMarket.get(key)!)].sort(),
      }));
    return [{ id: 'all', venues: [] }, ...tabs];
  }, [sources]);

  const selectedMarket = marketTabs.find((one) => one.id === tab) ?? marketTabs[0]!;
  const tabVenues = selectedMarket.id === 'all' ? undefined : selectedMarket.venues;

  // 源重载后当前市场 tab 消失了:回到 All。
  useEffect(() => {
    if (marketTabs.some((one) => one.id === tab)) return;
    setTab('all');
  }, [marketTabs, tab]);

  /** 可选的 venue(只列可枚举的源);当前市场 tab 下只列该市场的源。 */
  const venueOptions = useMemo(() => (sources ?? [])
    .filter((source) => source.venue?.capabilities?.enumerate === true)
    .filter((source) => tabVenues === undefined || tabVenues.includes(source.id))
    .sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER)
      || a.id.localeCompare(b.id)), [sources, tabVenues]);

  // tab 换了、当前 venue 不在新列表里:回到 All,避免「选了但查不到」。
  useEffect(() => {
    if (venueFilter === 'all') return;
    if (venueOptions.some((source) => source.id === venueFilter)) return;
    setVenueFilter('all');
  }, [venueFilter, venueOptions]);

  /** 下推到宿主的源子集:venue 单选优先,否则按市场 tab。 */
  const queryVenues = useMemo((): readonly string[] | undefined => (
    venueFilter === 'all' ? tabVenues : [venueFilter]
  ), [tabVenues, venueFilter]);
  /** 回调里读当前源子集(不把 tab/venue 塞进每个回调的依赖)。 */
  const queryVenuesRef = useRef<readonly string[] | undefined>(queryVenues);
  queryVenuesRef.current = queryVenues;

  /** 数据集键里的 tab 段:`*` = 全部,空串 = 这个 tab 一个源都没有。 */
  const venueKeyOf = (venues: readonly string[] | undefined): string =>
    venues === undefined ? '*' : venues.join(',');

  /** 一次目录查询的数据集键:查询词 + 语言 + tab 的源子集。 */
  const datasetKeyOf = useCallback((q: string): string =>
    `${q}\u0000${props.locale ?? ''}\u0000${venueKeyOf(queryVenuesRef.current)}`, [props.locale]);

  /** 服务端索引行 → 候选;源已从 `/sources` 消失时跳过。 */
  const rowsToEntries = useCallback((rows: readonly SymbolCatalogRow[]): SymbolSearchEntry[] => {
    const byId = new Map<string, SymbolSearchEntry>();
    for (const row of rows) {
      const source = sourceById.get(row.venue);
      if (source === undefined) continue;
      const entry = entryFromIndexRow(row, source, props.locale);
      if (props.acceptEntry !== undefined && !props.acceptEntry(entry)) continue;
      byId.set(entry.key, entry);
    }
    return [...byId.values()];
  }, [props.acceptEntry, props.locale, sourceById]);

  /** 逐源结果追加进当前列表(不覆盖已经显示的源)。 */
  const appendEntries = useCallback((entries: readonly SymbolSearchEntry[]): void => {
    if (entries.length === 0) return;
    const accepted = props.acceptEntry === undefined ? entries : entries.filter(props.acceptEntry);
    if (accepted.length === 0) return;
    rememberEntries(accepted);
    setCatalog((current) => {
      const seen = new Set(current.map((entry) => entry.key));
      const next = [...current];
      for (const entry of accepted) {
        if (seen.has(entry.key)) continue;
        seen.add(entry.key);
        next.push(entry);
      }
      return next;
    });
  }, [props.acceptEntry, rememberEntries]);

  /**
   * 手动输入的一行 → 已聚合的候选。
   *
   * 名字/市场键的归一只有 `rowsToEntries` 一条路径:搜索里已经见过的候选直接复用
   * (不重复请求),没见过才按结构化 (venue, ticker) 查一次索引。
   */
  const manualEntryOf = useCallback(async (venue: string, ticker: string, market?: string): Promise<SymbolSearchEntry | undefined> => {
    const wanted = ticker.trim().toUpperCase();
    const matches = (entry: SymbolSearchEntry): boolean => entry.venue === venue
      && entry.ticker.trim().toUpperCase() === wanted
      && (market === undefined || (entry.market ?? '') === market);
    const known = [...seenEntries.current.values()].find(matches);
    if (known !== undefined) return known;
    try {
      const result = await api.catalogSearch(ticker, 8, 0, [venue]);
      if (!result.ok) return undefined;
      return rowsToEntries(result.rows).find(matches);
    } catch {
      return undefined;
    }
  }, [api, rowsToEntries]);

  /** 预热进度存两份:轮询要比较上一刻的 running,不能等下一次渲染。 */
  const applyWarming = useCallback((info: SymbolWarmInfo | undefined): void => {
    warmingRef.current = info;
    setWarming(info);
  }, []);

  /**
   * 索引模式的长尾预热。
   *
   * 主源预热完(或本来就新鲜)之后自动排一次:只预热前 20 个源时,浏览列表
   * 永远只有这几个源,往下翻也翻不出别的交易所 —— 这正是「索引没把标的加载完」
   * 的来源。每次打开只排一次;用户提前输入两个字符会先排全部源。
   */
  const warmLongTail = useCallback((): void => {
    if (modeRef.current !== 'index' || longTailAsked.current) return;
    if (longTailRef.current.length === 0) return;
    longTailAsked.current = true;
    void api.catalogWarm(longTailRef.current.map((source) => source.id)).then((result) => {
      if (!alive.current) return;
      if (!result.ok) { longTailAsked.current = false; return; }
      applyWarming(result.warming);
    }).catch(() => { longTailAsked.current = false; });
  }, [applyWarming, api]);

  /** 取下一页目录行。偏移由 `pageRef` 记住,重复调用不会取到同一页。 */
  const loadNextPage = useCallback(async (): Promise<void> => {
    const q = queryRef.current.trim();
    const venues = queryVenuesRef.current;
    const key = datasetKeyOf(q);
    const page = pageRef.current;
    if (modeRef.current !== 'index' || page.busy || page.exhausted || !page.started || page.key !== key) return;
    const gen = generation.current;
    page.busy = true;
    setLoadingMore(true);
    setLoadMoreFailed(false);
    const offset = page.offset;
    try {
      const result = await api.catalogSearch(q, PAGE_LIMIT, offset, venues);
      if (!alive.current || gen !== generation.current || pageRef.current !== page || pageRef.current.key !== key) return;
      if (!result.ok) { setLoadMoreFailed(true); return; }
      const pageIds = result.rows.map((row) => `${row.venue}:${row.ticker}`);
      const repeated = offset > 0 && pageIds.length > 0
        && pageIds.length === lastPageIds.current.length
        && pageIds.every((id, position) => id === lastPageIds.current[position]);
      applyWarming(result.warming);
      appendEntries(rowsToEntries(result.rows));
      if (repeated) {
        // 旧宿主不认 offset:同一页反复回来。别再推进游标,当作到底。
        page.exhausted = true;
        setExhausted(true);
        return;
      }
      lastPageIds.current = pageIds;
      page.offset = offset + result.rows.length;
      page.exhausted = result.rows.length === 0 || page.offset >= result.total;
      setExhausted(page.exhausted);
    } finally {
      page.busy = false;
      if (alive.current) setLoadingMore(false);
      if (refreshWanted.current) { refreshWanted.current = false; refreshRef.current(); }
    }
  }, [appendEntries, applyWarming, datasetKeyOf, api, rowsToEntries]);

  /**
   * 预热期间只重取表头一页。
   *
   * 索引边写边长,新行按 base 顺序插入,表头一页的变化足以让新行出现在列表里。
   * 重取所有已加载页会把「一个 revision 事件」放大成「一页一个请求 + 每页整份
   * 合并」;预热期事件按 slot 连续来,列表就会一直在重画。
   *
   * 翻页游标不动:合并按 key 去重,用户已经翻到的位置不受影响。
   */
  const refreshHead = useCallback(async (): Promise<void> => {
    const q = queryRef.current.trim();
    const venues = queryVenuesRef.current;
    const key = datasetKeyOf(q);
    const page = pageRef.current;
    if (modeRef.current !== 'index' || page.key !== key) return;
    if (page.busy) { refreshWanted.current = true; return; }
    const gen = generation.current;
    page.busy = true;
    try {
      const result = await api.catalogSearch(q, FIRST_PAGE_LIMIT, 0, venues);
      if (!alive.current || gen !== generation.current || pageRef.current !== page || pageRef.current.key !== key) return;
      if (!result.ok) return;
      appendEntries(rowsToEntries(result.rows));
      applyWarming(result.warming);
    } finally {
      page.busy = false;
      if (refreshWanted.current) { refreshWanted.current = false; refreshRef.current(); }
    }
  }, [appendEntries, applyWarming, datasetKeyOf, api, rowsToEntries]);

  refreshRef.current = () => { void refreshHead(); };

  /** 重试预热失败的源(它们没成功过,不需要 force)。 */
  const retryFailedSources = useCallback((venues: readonly string[]): void => {
    if (venues.length === 0) return;
    void api.catalogWarm(venues).then((result) => {
      if (!alive.current) return;
      if (result.ok) applyWarming(result.warming);
    }).catch(() => { /* 下一次预热还会再试 */ });
  }, [applyWarming, api]);

  /** 「加载更多」按钮与滚动到底共用的入口。 */
  const requestMore = useCallback((): void => {
    void loadNextPage();
  }, [loadNextPage]);

  /**
   * 新路径:一次服务端索引查询(第 0 页)。
   *
   * 索引不可用(旧宿主/数据库坏了)时退回逐源加载;索引还在预热时先显示已有行,
   * 轮询到进度后自动刷新。翻页由 `loadNextPage` 负责,这里只重置/接管游标。
   */
  const runIndexSearch = useCallback(async (q: string): Promise<void> => {
    const gen = generation.current;
    const seq = ++searchSeq.current;
    const venues = queryVenuesRef.current;
    const key = datasetKeyOf(q);
    const cached = searchCacheFor(api).get(key);
    const at = Date.now();
    if (cached !== undefined && at - cached.at < SEARCH_CACHE_TTL_MS && alive.current && gen === generation.current) {
      rememberEntries(rowsToEntries(cached.rows));
      setCatalog(rowsToEntries(cached.rows));
      setCatalogFailed(false);
      setCatalogLoading(false);
    }
    const result = await api.catalogSearch(q, FIRST_PAGE_LIMIT, 0, venues);
    if (!alive.current || gen !== generation.current || seq !== searchSeq.current) return;
    if (!result.ok) {
      setCatalogFailed(true);
      setCatalogLoading(false);
      return;
    }
    const entries = rowsToEntries(result.rows);
    rememberEntries(entries);
    setCatalog(entries);
    lastPageIds.current = result.rows.map((row) => `${row.venue}:${row.ticker}`);
    {
      const page = pageRef.current;
      page.offset = result.rows.length;
      page.started = true;
      page.exhausted = result.rows.length === 0 || page.offset >= result.total;
      setExhausted(page.exhausted);
    }
    {
      const cache = searchCacheFor(api);
      cache.set(key, { at: Date.now(), rows: result.rows, total: result.total });
      while (cache.size > SEARCH_CACHE_MAX) {
        const oldest = cache.keys().next().value;
        if (oldest === undefined) break;
        cache.delete(oldest);
      }
    }
    applyWarming(result.warming);
    const stillWarming = result.warming?.running === true;
    setCatalogFailed(entries.length === 0 && !stillWarming && (result.warming?.failed ?? 0) > 0);
    // 索引还在补且一条都没有:继续显示 loading,别先闪一下「无结果」。
    setCatalogLoading(entries.length === 0 && stillWarming);
    if (!stillWarming) warmLongTail();
  }, [applyWarming, datasetKeyOf, api, rememberEntries, rowsToEntries, warmLongTail]);

  /*
   * 打开弹窗时探测宿主目录索引,并按需预热主源。
   *
   * 索引不可用 → 退回旧路径;可用 → 只发一条 `/catalog/warm` + 后续搜索请求,
   * 浏览器不再对 90 多个源逐个发 `/symbols`。
   */
  useEffect(() => {
    if (sources === undefined) { setCatalogLoading(true); return undefined; }
    let cancelled = false;
    const gen = ++generation.current;
    const catalogSources = sources
      .filter((source) => source.venue?.capabilities?.enumerate === true)
      .filter((source) => venueFilter === 'all' || source.id === venueFilter)
      .sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER)
        || a.id.localeCompare(b.id));
    primaryRef.current = catalogSources.slice(0, PRIMARY_SOURCE_LIMIT);
    longTailRef.current = catalogSources.slice(PRIMARY_SOURCE_LIMIT);
    allIdsRef.current = venueFilter === 'all' ? catalogSources.map((source) => source.id) : [venueFilter];
    longTailAsked.current = false;
    fingerprintRef.current = '';
    pageRef.current = { key: '', offset: 0, started: false, exhausted: false, busy: false };
    lastPageIds.current = [];
    modeRef.current = 'checking';
    setMode('checking');
    setCatalog([]);
    setCatalogFailed(false);
    setCatalogLoading(catalogSources.length > 0);
    applyWarming(undefined);
    setExhausted(false);
    setLoadingMore(false);
    setLoadMoreFailed(false);
    if (catalogSources.length === 0) {
      modeRef.current = 'unavailable';
      setMode('unavailable');
      setCatalogLoading(false);
      return () => { cancelled = true; };
    }
    void (async () => {
      const status = await api.catalogStatus();
      if (cancelled || generation.current !== gen) return;
      if (status.ok && status.index.available) {
        // 记住此刻的行数:同一个数字的 revision 事件不必再重取表头。
        lastRefreshRows.current = status.index.rows ?? -1;
        const warm = await api.catalogWarm(primaryRef.current.map((source) => source.id));
        if (cancelled || generation.current !== gen) return;
        modeRef.current = 'index';
        setMode('index');
        applyWarming(warm.ok ? warm.warming : undefined);
        // 主源本来就新鲜(或已经排完):直接补长尾,浏览列表才可能完整。
        if (!warm.ok || warm.warming.running !== true) warmLongTail();
        return;
      }
      // 索引打不开(库坏了/权限):给可重试的失败态,不再逐源枚举。
      modeRef.current = 'unavailable';
      setMode('unavailable');
      setCatalogFailed(true);
      setCatalogLoading(false);
    })();
    return () => { cancelled = true; };
  }, [applyWarming, api, props.locale, retryToken, sources, venueFilter, warmLongTail]);

  /* 索引模式:查询词或市场 tab 变化后从第 0 行重来,再去抖 200ms 发一次搜索。 */
  useEffect(() => {
    if (mode !== 'index') return undefined;
    const q = query.trim();
    const key = datasetKeyOf(q);
    if (pageRef.current.key !== key) {
      pageRef.current = { key, offset: 0, started: false, exhausted: false, busy: false };
      lastPageIds.current = [];
      setExhausted(false);
      setLoadMoreFailed(false);
      // 查询交给服务端；旧查询的行不能继续显示。
      setCatalog([]);
      setCatalogLoading(true);
    }
    const timer = setTimeout(() => { void runIndexSearch(q); }, 200);
    return () => { clearTimeout(timer); };
  }, [datasetKeyOf, mode, query, queryVenues, runIndexSearch, tab]);

  /* 索引模式:输入两个字符就把全部源排进预热队列;首屏不等它们。 */
  useEffect(() => {
    if (mode !== 'index' || query.trim().length < 2 || longTailAsked.current) return;
    longTailAsked.current = true;
    void api.catalogWarm(allIdsRef.current).then((result) => {
      if (!alive.current) return;
      if (result.ok) applyWarming(result.warming);
      else longTailAsked.current = false;
    });
  }, [applyWarming, mode, api, query]);

  /*
   * 索引模式:监听核心的 catalog DOM 事件。
   *
   * 预热期 revision 事件按 slot 连续来,所以这里不是「一个事件一次刷新」:
   *  · 有排队中的就不再排,一批提交合成一次;
   *  · 两次之间至少隔 REFRESH_MIN_INTERVAL_MS;
   *  · 状态里的索引行数与上次一样就只更新进度,不重取;
   *  · 页面不可见时不排(回来之后的下一个事件自然会补上)。
   */
  useEffect(() => {
    if (mode !== 'index') return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onEvent = (raw: Event): void => {
      const event = (raw as CustomEvent).detail as { type?: string } | undefined;
      if (event?.type !== 'revision') return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (timer !== undefined) return;
      const wait = Math.max(
        REVISION_DEBOUNCE_MS,
        lastRefreshAt.current + REFRESH_MIN_INTERVAL_MS - Date.now(),
      );
      timer = setTimeout(() => {
        timer = undefined;
        void (async () => {
          const status = await api.catalogStatus();
          if (!alive.current || modeRef.current !== 'index') return;
          lastRefreshAt.current = Date.now();
          if (!status.ok) return;
          applyWarming(status.warming);
          // 行数没变 = 索引没长;旧宿主不报行数(-1)时按「可能长了」处理。
          const rows = status.index.rows ?? -1;
          const unchanged = rows >= 0 && rows === lastRefreshRows.current;
          lastRefreshRows.current = rows;
          if (unchanged) return;
          void refreshHead();
        })();
      }, wait);
    };
    window.addEventListener('dsh-invest:catalog', onEvent);
    return () => {
      window.removeEventListener('dsh-invest:catalog', onEvent);
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [applyWarming, mode, api, refreshHead]);

  const symbols = useMemo(() => {
    const byBase = new Map<string, SymbolSearchEntry[]>();
    // 代表条目按源声明顺序选(而不是网络返回顺序/字母序):同一 base 优先落
    // Binance(order 0),不落注册更早的 Coinbase;同一源里优先常见计价币。
    const ordered = [...catalog].sort((a, b) => (a.sourceOrder ?? Number.MAX_SAFE_INTEGER)
      - (b.sourceOrder ?? Number.MAX_SAFE_INTEGER)
      || quoteRankOf(a.quote) - quoteRankOf(b.quote)
      || a.ticker.localeCompare(b.ticker));
    for (const entry of ordered) {
      const key = identityOf(entry, sourceById.get(entry.venue));
      const list = byBase.get(key);
      if (list === undefined) byBase.set(key, [entry]);
      else list.push(entry);
    }
    return [...byBase.values()]
      .map((entries): CatalogSymbol => {
        const event = entries.find((entry) => entry.eventId !== undefined);
        const name = event?.eventTitle ?? entries.find((entry) => entry.name !== undefined)?.name;
        return {
          base: event?.eventId === undefined ? entries[0]!.base : `event:${event.venue}:${event.eventId}`,
          ...(name === undefined ? {} : { name }),
          ...(event?.eventId === undefined ? {} : { eventId: event.eventId }),
          ...(event?.eventTitle === undefined ? {} : { eventTitle: event.eventTitle }),
          entries,
        };
      })
      .sort((a, b) => (a.name ?? a.base).localeCompare(b.name ?? b.base));
  }, [catalog, sourceById]);

  const filtered = useMemo(() => {
    const needle = foldSearchText(query);
    const tabVenueSet = new Set(tabVenues ?? []);
    /*
     * 跨市场/跨品种源（长桥的港股+美股、新浪期货的商品+股指）同时出现在
     * 两个 tab 的源子集里，下推之后还要按行自己的 region 筛一次，否则港股
     * tab 会混进美股行、期货 tab 会混进商品行。`hkUs` / `equity` 是拆不出
     * 地区的兜底席，不能按地区筛（那会把混合源整段筛掉）。
     */
    const regionTab = tab !== 'all' && tab !== 'hkUs' && tab !== 'equity' && ROW_SPLIT_TABS.has(tab)
      ? tab
      : undefined;
    const list = symbols.filter((symbol) => {
      if (star && !symbol.entries.some((entry) => watchlistIds.has(instrumentRefKey(entry)))) return false;
      if (tab !== 'all' && !symbol.entries.some((entry) =>
        tabVenueSet.has(entry.venue) && (regionTab === undefined || entry.region === regionTab))) return false;
      // 索引模式的服务端结果已经按 q 过滤；前端不再二次过滤，否则会丢掉
      // 只命中 description 的行。无索引回退仍然本地过滤。
      if (mode === 'index') return true;
      if (needle === '') return true;
      if (foldSearchText(symbol.name ?? '').includes(needle)) return true;
      if (foldSearchText(symbol.eventTitle ?? '').includes(needle)) return true;
      return symbol.entries.some((entry) =>
        foldSearchText(entry.ticker).includes(needle)
        || foldSearchText(entry.base).includes(needle)
        || foldSearchText(entry.name ?? '').includes(needle)
        || foldSearchText(entry.venueLabel).includes(needle));
    });
    return [...list].sort((left, right) => compareSymbolSearchRows(query, left, right));
  }, [mode, symbols, query, tab, tabVenues, star, watchlistIds]);

  const focusedSymbol = filtered.find((one) => one.base === focused) ?? filtered[0];
  const eventRows = focusedSymbol === undefined || focusedSymbol.eventId === undefined
    ? undefined
    : eventOutcomeRows(focusedSymbol.entries);
  const venueRows = focusedSymbol === undefined
    ? []
    : eventRows ?? [...focusedSymbol.entries].sort((a, b) => (a.outcomeIndex ?? 0) - (b.outcomeIndex ?? 0));
  /** 一个 event 下不同 market 的数量:大于 1 时每个 candidate 是一个 market。 */
  const eventMarketCount = focusedSymbol === undefined || focusedSymbol.eventId === undefined
    ? 0
    : new Set(focusedSymbol.entries.map(marketIdOf)).size;

  /*
   * 渲染窗口只跟视口走:已加载多少行不等于要画多少行。窗口上下用留白撑出整份
   * 已加载数据的高度,滚动时重算那一段。
   *
   * 筛选条件(词 / 市场 / 收藏 / 源)一变就先按表头画这一帧,滚动条在 layout
   * effect 里拉回顶部 —— 不先按旧位置渲染一遍,也不额外多一帧。
   */
  const layoutKey = `${query}\u0000${tab}\u0000${venueFilter}\u0000${star}`;
  const resetPending = layoutKeyRef.current !== layoutKey;
  const filteredRef = useRef(0);
  filteredRef.current = filtered.length;

  /**
   * 从当前滚动位置重算窗口;窗口没变就不 setState。
   * @param count - 当前可渲染的行数。
   */
  const syncWindow = useCallback((count: number): void => {
    const list = listRef.current;
    if (list === null) return;
    const { rowHeight, blockTop, viewport } = metricsRef.current;
    const top = Math.max(0, list.scrollTop - blockTop);
    const first = Math.min(
      Math.max(0, Math.floor(top / rowHeight) - ROW_OVERSCAN),
      Math.max(0, count - 1),
    );
    const visible = viewport > 0
      ? Math.ceil(viewport / rowHeight) + ROW_OVERSCAN * 2
      : INITIAL_RENDER;
    const last = Math.min(count, first + visible);
    if (winRef.current.first === first && winRef.current.last === last) return;
    winRef.current = { first, last };
    setWin(winRef.current);
  }, []);

  /*
   * 每次提交后量一次行高、行块起点与视口高。行高由 CSS 定死(宽弹窗 58 /
   * 窄容器 48),所以这里量的是真实值,不用在 JS 里再维护一份断点。
   */
  useLayoutEffect(() => {
    const list = listRef.current;
    const rows = rowsRef.current;
    if (list !== null && rows !== null) {
      const firstRow = rows.firstElementChild;
      if (firstRow instanceof HTMLElement) {
        const height = firstRow.getBoundingClientRect().height;
        if (height > 0) metricsRef.current.rowHeight = height;
      }
      metricsRef.current.blockTop = rows.getBoundingClientRect().top
        - list.getBoundingClientRect().top + list.scrollTop;
      metricsRef.current.viewport = list.clientHeight;
    }
    if (layoutKeyRef.current !== layoutKey) {
      layoutKeyRef.current = layoutKey;
      if (list !== null) list.scrollTop = 0;
    }
    syncWindow(filtered.length);
  });

  /* 容器宽度变了(窄屏断点换行高)要重新量,否则窗口会多画或少画几行。 */
  useEffect(() => {
    const list = listRef.current;
    if (list === null || typeof ResizeObserver !== 'function') return undefined;
    const observer = new ResizeObserver(() => {
      const rows = rowsRef.current;
      const firstRow = rows?.firstElementChild;
      if (firstRow instanceof HTMLElement) {
        const height = firstRow.getBoundingClientRect().height;
        if (height > 0) metricsRef.current.rowHeight = height;
      }
      metricsRef.current.viewport = list.clientHeight;
      syncWindow(filteredRef.current);
    });
    observer.observe(list);
    return () => { observer.disconnect(); };
  }, [syncWindow]);

  /**
   * 自动加载:已加载的标的全渲染完了(列表还撑不满一屏)就接着取下一页。
   *
   * 只看「渲染窗口是否吃掉了全部已加载数据」,不看请求状态:`loadingMore` 变化
   * 不进依赖,否则每一页回来都会再触发一次,一个筛不出东西的 tab 会把整个索引
   * 在后台翻一遍。
   */
  useEffect(() => {
    if (mode === 'checking' || catalogLoading) return;
    if (exhausted || loadMoreFailed) return;
    if (filtered.length === 0 || filtered.length > win.last) return;
    if (mode === 'index' && !pageRef.current.started) return;
    requestMore();
  }, [catalogLoading, exhausted, filtered.length, loadMoreFailed, mode, requestMore, win.last]);

  /**
   * 滚动:重算窗口,接近已加载末尾时预取下一页。
   *
   * 不靠「加载更多」按钮驱动,是因为目录有上万行 —— 滚到哪看到哪才是浏览。
   * 上一页失败时把重试留给按钮;滚动不该悄悄重试一个失败的上游。
   */
  const onListScroll = (event: UIEvent<HTMLElement>): void => {
    const element = event.currentTarget;
    syncWindow(filtered.length);
    if (loadMoreFailed) return;
    // 两条判据取其一:视觉上到底,或渲染窗口离已加载末尾只剩一截。
    if (element.scrollTop + element.clientHeight < element.scrollHeight - PRELOAD_PX
      && filtered.length - winRef.current.last > PREFETCH_ROWS) return;
    requestMore();
  };

  /* 键盘 ↑↓ 走到渲染窗口之外时把列表滚到那一行,别让高亮停在看不见的地方。 */
  useLayoutEffect(() => {
    if (!keyScrollRef.current) return;
    keyScrollRef.current = false;
    if (focused === '') return;
    const index = filtered.findIndex((symbol) => symbol.base === focused);
    if (index < 0) return;
    const list = listRef.current;
    if (list === null) return;
    const { rowHeight, blockTop, viewport } = metricsRef.current;
    const top = blockTop + index * rowHeight;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (top + rowHeight > list.scrollTop + viewport) {
      list.scrollTop = top + rowHeight - Math.max(viewport, 0);
    }
    syncWindow(filtered.length);
  }, [filtered, focused, syncWindow]);

  /**
   * 一行(按 base 聚合)的代表条目。
   *
   * 用户输入了完整 ticker 时,精确命中的条目优先:`BTCUSDT` 是 Binance 的现货写法,
   * 而 Coinbase 的目录里只有 `BTC/USDT`。两者 base 相同,不能让「来源注册顺序」
   * 把用户点到的行换成另一个交易所。
   */
  const primaryOf = useCallback((symbol: CatalogSymbol): SymbolSearchEntry | undefined => {
    const needle = foldSearchText(query);
    if (needle !== '') {
      const exact = symbol.entries.find((entry) => foldSearchText(entry.ticker) === needle);
      if (exact !== undefined) return exact;
    }
    return symbol.entries[0];
  }, [query]);

  /** 按 id 取回完整候选（含 provider/ticker/market），调用方不必再拆 id。 */
  const entriesOf = useCallback((ids: readonly string[]): SymbolSearchEntry[] => {
    const byId = new Map(seenEntries.current);
    return ids.flatMap((id) => {
      const entry = byId.get(id);
      return entry === undefined ? [] : [entry];
    });
  }, [catalog]);

  const addToGroup = useCallback(async (symbol: CatalogSymbol, groupId: string): Promise<void> => {
    const onAddToGroup = props.onAddToGroup;
    const primary = primaryOf(symbol);
    if (onAddToGroup === undefined || primary === undefined) return;
    const ids = selected.size > 0 ? [...selected] : [primary.key];
    const entries = entriesOf(ids);
    if (entries.length === 0) return;
    const ok = await onAddToGroup(entries.map((entry) => addItemOf(entry, groupId)), groupId);
    if (ok) setSavedIds((current) => new Set([...current, ...entries.map((entry) => entry.key)]));
    setSaveMenuFor(undefined);
  }, [entriesOf, primaryOf, props.onAddToGroup, selected]);

  const rowSaveControl = (symbol: CatalogSymbol, primary: SymbolSearchEntry): ReactElement | null => {
    const groups = props.groups;
    if (groups === undefined || groups.length === 0 || props.onAddToGroup === undefined) return null;
    const ids = selected.size > 0 ? [...selected] : [primary.key];
    const saved = ids.every((id) => {
      const entry = id === primary.key ? primary : undefined;
      return savedIds.has(id) || (entry !== undefined && watchlistIds.has(instrumentRefKey(entry)));
    });
    const menuOpen = saveMenuFor === symbol.base;
    const defaultGroup = groups[0]!;
    return (
      <span className="dsh-invest-watchlist-add-save" onClick={(event) => { event.stopPropagation(); }}>
        <button
          type="button"
          className={`dsh-invest-watchlist-add-save-star${saved ? ' is-saved' : ''}`}
          aria-label={t('add.save')}
          title={t('add.save')}
          disabled={saved}
          data-testid="add-row-save"
          onClick={() => { void addToGroup(symbol, defaultGroup.id); }}
        >
          <Star size={14} strokeWidth={1.8} aria-hidden="true" />
        </button>
        <Menu
          open={menuOpen}
          portal
          align="end"
          autoFocus
          listClassName="dsh-invest-watchlist-add-save-menu"
          items={groups.map((group) => ({
            id: group.id,
            label: <span data-testid={`add-row-save-group-${group.id}`}>{group.label}</span>,
          }))}
          onSelect={(id) => { void addToGroup(symbol, id); }}
          onClose={() => { setSaveMenuFor(undefined); }}
          anchor={(
            <button
              type="button"
              className="dsh-invest-watchlist-add-save-more"
              aria-label={t('add.chooseGroup')}
              title={t('add.chooseGroup')}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              data-testid="add-row-save-menu"
              onClick={() => { setSaveMenuFor(menuOpen ? undefined : symbol.base); }}
            >
              <ChevronDown size={12} strokeWidth={2} aria-hidden="true" />
            </button>
          )}
        />
      </span>
    );
  };

  const quoteOf = useCallback(
    (key: string): WatchlistQuote | undefined =>
      quotes.get(key) ?? props.quotes?.get(key) ?? cachedQuote(key),
    [quotes, props.quotes],
  );

  /**
   * 把合并窗口里的报价一次发出去。
   *
   * 命中的写缓存,没回的进「没有」名单(冷却期内不再问),失败进「失败」名单
   * (冷却短一些)。名单都在模块级,面板重开也不会重新打一遍。
   */
  const flushQuotes = useCallback((): void => {
    quoteTimer.current = undefined;
    const load = loadQuotesRef.current;
    const targets = [...pendingQuotes.current.values()];
    pendingQuotes.current.clear();
    if (load === undefined || targets.length === 0) return;
    for (const target of targets) QUOTE_INFLIGHT.add(instrumentRefKey(target));
    void load(targets).then((next) => {
      const now = Date.now();
      for (const target of targets) {
        const key = instrumentRefKey(target);
        QUOTE_INFLIGHT.delete(key);
        const quote = next.get(key);
        if (quote === undefined) {
          QUOTE_MISSED.set(key, now);
          capNames(QUOTE_MISSED);
        } else {
          rememberQuote(key, quote);
        }
      }
      if (!alive.current || next.size === 0) return;
      setQuotes((current) => {
        const merged = new Map(current);
        for (const [id, quote] of next) merged.set(id, quote);
        return merged;
      });
    }).catch(() => {
      const now = Date.now();
      for (const target of targets) {
        const key = instrumentRefKey(target);
        QUOTE_INFLIGHT.delete(key);
        QUOTE_FAILED.set(key, now);
      }
      capNames(QUOTE_FAILED);
    });
  }, []);

  /**
   * 请求一批报价;只看还缺的那几条。
   *
   * 调用方每帧都可能调(可见行变化),所以这里必须先筛掉缓存/在途/冷却中的 id,
   * 真的还有剩的才开合并窗口。
   * @param targets - 结构化标的(带市场轴)。
   */
  const requestQuotes = useCallback((targets: readonly SymbolQuoteTarget[]): void => {
    if (loadQuotesRef.current === undefined) return;
    const now = Date.now();
    for (const target of targets) {
      const id = instrumentRefKey(target);
      if (pendingQuotes.current.has(id) || QUOTE_INFLIGHT.has(id)) continue;
      if (quoteOf(id) !== undefined) continue;
      const missedAt = QUOTE_MISSED.get(id);
      if (missedAt !== undefined && now - missedAt < QUOTE_MISS_TTL_MS) continue;
      const failedAt = QUOTE_FAILED.get(id);
      if (failedAt !== undefined && now - failedAt < QUOTE_FAIL_TTL_MS) continue;
      pendingQuotes.current.set(id, target);
    }
    if (pendingQuotes.current.size === 0 || quoteTimer.current !== undefined) return;
    quoteTimer.current = setTimeout(flushQuotes, QUOTE_BATCH_MS);
  }, [flushQuotes, quoteOf]);

  const toggle = (key: string): void => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  };
  const toggleSymbol = (symbol: CatalogSymbol): void => {
    const chosen = symbol.entries.find((entry) => selected.has(entry.key));
    if (chosen !== undefined) {
      setSelected((current) => {
        const next = new Set(current);
        next.delete(chosen.key);
        return next;
      });
    } else {
      const primary = primaryOf(symbol);
      if (primary !== undefined) toggle(primary.key);
    }
  };

  /** 预测事件行:勾选/取消该 event 的全部 outcome。 */
  const toggleEvent = (symbol: CatalogSymbol): void => {
    const entries = eventOutcomeRows(symbol.entries);
    const allSelected = entries.every((entry) => selected.has(entry.key)
      || existingIds.has(instrumentRefKey(entry)));
    setSelected((current) => {
      const next = new Set(current);
      for (const entry of entries) {
        if (allSelected) next.delete(entry.key);
        else if (!existingIds.has(instrumentRefKey(entry))) next.add(entry.key);
      }
      return next;
    });
  };

  /** 单选模式:把一行交给调用方(首页打开详情,不在这里退栈/关窗)。 */
  const pickEntry = useCallback((entry: SymbolSearchEntry): void => {
    props.onPick?.(entry);
  }, [props.onPick]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      // Esc 由上面的弹窗监听处理;面板模式归页面栈,这里不重复关。
      if (event.key === 'Escape') return;
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Enter') return;
      event.preventDefault();
      const index = focusedSymbol === undefined
        ? -1
        : filtered.findIndex((symbol) => symbol.base === focusedSymbol.base);
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        if (filtered.length === 0) return;
        const delta = event.key === 'ArrowDown' ? 1 : -1;
        const next = (index + delta + filtered.length) % filtered.length;
        keyScrollRef.current = true;
        setFocused(filtered[next]!.base);
        return;
      }
      if (focusedSymbol === undefined) return;
      if (pick) {
        const primary = primaryOf(focusedSymbol);
        if (primary !== undefined) pickEntry(primary);
      } else {
        toggleSymbol(focusedSymbol);
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => { document.removeEventListener('keydown', onKey, true); };
  }, [filtered, focusedSymbol, panel, pick, pickEntry, props.onClose, selected]);

  const count = selected.size;
  /** 空态的重试:既重读源列表,也重读目录。 */
  const retry = (): void => {
    void reloadSources();
    searchCacheFor(api).clear();
    longTailAsked.current = false;
    fingerprintRef.current = '';
    pageRef.current = { key: '', offset: 0, started: false, exhausted: false, busy: false };
    applyWarming(undefined);
    setRetryToken((value) => value + 1);
  };
  const submit = async (): Promise<void> => {
    if (count === 0) return;
    const byId = new Map(seenEntries.current);
    /*
     * `initialSelected` 允许裸 ticker；它不是目录的 key，直接查表会丢掉
     * 用户打开面板前已经选中的标的。按 ticker 再对一次。
     */
    const entryOfId = (id: string): SymbolSearchEntry | undefined =>
      byId.get(id) ?? [...byId.values()].find((entry) => entry.ticker === id);
    if (props.onConfirm !== undefined) {
      props.onConfirm(
        [...selected].flatMap((id) => {
          const entry = entryOfId(id);
          return entry === undefined ? [] : [entry];
        }),
      );
      props.onClose();
      return;
    }
    if (props.groupId === undefined || onAdd === undefined) return;
    const items = [...selected].flatMap((id) => {
      const entry = byId.get(id);
      return entry === undefined ? [] : [addItemOf(entry, props.groupId!)];
    });
    if (items.length === 0) return;
    const ok = await onAdd(items);
    if (ok) props.onClose();
  };

  /**
   * 手动输入一行直接加入当前分组。
   *
   * 不关弹窗:用户经常一次加几只。失败**不**清空输入,用户可以就地改一个字符重试。
   */
  const addManual = async (): Promise<void> => {
    // 源还没到 / 一个源都没注册：连「这是哪个交易所」都无法回答，先给可重试提示。
    if (sources === undefined || sources.length === 0) {
      setManualError(t('add.manualSources'));
      return;
    }
    const parsed = props.manual?.(manual, sources);
    if (parsed === undefined) {
      setManualError(t('add.manualInvalid'));
      return;
    }
    if (!parsed.ok) {
      // 三种失败的原因不同、下一步也不同：源没到要重试，前缀不认识要改字，
      // 形状不对是输入本身的问题。合成一句「格式不对」会让用户改错地方。
      setManualError(parsed.reason === 'sources-unavailable'
        ? t('add.manualSources')
        : parsed.reason === 'unknown-venue'
          ? t('add.manualUnknownVenue', { venue: parsed.venue })
          : t('add.manualInvalid'));
      return;
    }
    if (props.groupId === undefined || onAdd === undefined) {
      setManualError(t('add.manualNoGroup'));
      return;
    }
    // 目录里认识它就把聚合后的候选一起写进去(名字/市场键);不认识照常加入。
    const entry = await manualEntryOf(parsed.venue, parsed.ticker, parsed.market);
    const ok = await onAdd([entry === undefined
      ? {
        venue: parsed.venue,
        ticker: parsed.ticker,
        ...(parsed.market === undefined ? {} : { market: parsed.market }),
        groupId: props.groupId,
      }
      : addItemOf(entry, props.groupId)]);
    if (!ok) {
      setManualError(t('add.manualFailed'));
      return;
    }
    setManual('');
    setManualError(undefined);
  };

  const sourcesReady = sources !== undefined;
  const noSources = sourcesReady && sources!.length === 0;
  // 还没跑完的 slot 也算「在准备」:首轮刷新是后台排期,`running` 只说明此刻有没有
  // 任务在跑,不能拿它当「索引已经齐了」。
  const indexing = warming !== undefined && (warming.running === true || warming.done < warming.total);
  const indexingText = indexing
    ? t('add.indexing', { done: warming.done, total: warming.total })
    : '';
  /** 预热失败的源(宿主新字段;旧宿主没有就是空)。 */
  const allFailures = warming?.failures ?? [];
  // 缺凭据/无权限的源已暂停自动刷新；重试不会变好，单独说。
  const blockedFailures = allFailures.filter((one) => one.blocked === true);
  const warmFailures = allFailures.filter((one) => one.blocked !== true);
  const failedVenues = warmFailures.map((one) => one.venue);
  /** 本次要画的那一段。筛选刚变时先按表头画,滚动条在同一帧的 layout effect 里归零。 */
  const rendered = resetPending
    ? { first: 0, last: Math.min(INITIAL_RENDER, filtered.length) }
    : win;
  /*
   * 结果被服务端换成更短的一页时,上一次的窗口可能已经越界;这里先夹住,
   * 不让列表空着一帧再等 layout effect 修正。
   */
  const rowStart = Math.min(rendered.first, Math.max(0, filtered.length - 1));
  const rowEnd = Math.max(rowStart, Math.min(rendered.last, filtered.length));
  const visible = filtered.slice(rowStart, rowEnd);
  const rowHeight = metricsRef.current.rowHeight;
  const spacerTop = rowStart * rowHeight;
  const spacerBottom = Math.max(0, filtered.length - rowEnd) * rowHeight;
  const listReady = sourcesReady && !noSources && sourcesFailed !== true && !catalogFailed && !catalogLoading;

  /*
   * 只为画出来的行取报价:滑到哪取到哪,右栏只取首屏那一截。
   *
   * 预测市场不走报价/迷你走势：同一个事件的候选会有上百个，而 spark 每个标的
   * 都要单独打一次价格历史（Polymarket 的 CLOB 历史被 2.2s 一条的全局节流串行化），
   * 结果是把随后图表自己的历史请求排到几分钟之后。事件行的价格已经有目录数据。
   */
  useEffect(() => {
    const targets: SymbolQuoteTarget[] = [];
    for (const symbol of visible) {
      if (symbol.eventId !== undefined) continue;
      const primary = primaryOf(symbol);
      if (primary !== undefined) targets.push(quoteTargetOf(primary));
    }
    requestQuotes(targets);
  }, [primaryOf, requestQuotes, visible]);

  useEffect(() => {
    requestQuotes(venueRows
      .filter((row) => row.eventId === undefined)
      .slice(0, ASIDE_QUOTE_LIMIT)
      .map(quoteTargetOf));
  }, [requestQuotes, venueRows]);

  const dialog = (
      <div
        className={`dsh-invest-watchlist-adddialog${panel ? ' is-panel' : ''}`}
        {...(panel ? { role: 'region' } : { role: 'dialog', 'aria-modal': true })}
        aria-label={t(pick ? 'pick.title' : 'add.title')}
        data-testid="batch-dialog"
      >
        <header className="dsh-invest-watchlist-add-search">
          {panel ? (
            <button
              type="button"
              className="dsh-invest-watchlist-add-back"
              aria-label={t('pageStack.back')}
              onClick={props.onClose}
            >
              <ArrowLeft size={18} strokeWidth={1.8} aria-hidden="true" />
            </button>
          ) : null}
          <span className="dsh-invest-watchlist-add-search-icon" aria-hidden="true"><Search size={18} strokeWidth={1.8} /></span>
          {focusedSymbol === undefined ? null : (
            <span className="dsh-invest-watchlist-add-chip">{focusedSymbol.base}</span>
          )}
          <input
            ref={inputRef}
            data-testid="batch-input"
            value={query}
            placeholder={t('add.searchPlaceholder')}
            aria-label={t('add.searchPlaceholder')}
            onChange={(event) => setQuery(event.target.value)}
          />
          <span className="dsh-invest-watchlist-add-results">
            {t('add.results', { n: exhausted ? filtered.length : `${filtered.length}+` })}
            {indexingText === '' ? null : <small className="dsh-invest-watchlist-add-indexing">{indexingText}</small>}
          </span>
          {pick && !panel ? (
            <button
              type="button"
              className="dsh-invest-watchlist-add-close"
              aria-label={t('symbolSearch.close')}
              onClick={props.onClose}
            >×</button>
          ) : null}
        </header>

        {pick || props.manual === undefined ? null : (
          <div className="dsh-invest-watchlist-add-manual">
            <input
              data-testid="batch-manual-input"
              value={manual}
              placeholder={t('add.manualPlaceholder')}
              aria-label={t('add.manualPlaceholder')}
              spellCheck={false}
              onChange={(event) => {
                setManual(event.target.value);
                setManualError(undefined);
              }}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return;
                event.preventDefault();
                // 弹窗的全局键处理也听 Enter:不拦住会把焦点里的标的也选上。
                event.stopPropagation();
                void addManual();
              }}
            />
            <button
              type="button"
              data-testid="batch-manual-add"
              className="dsh-invest-watchlist-add-manual-action"
              onClick={() => { void addManual(); }}
            >
              {t('add.manualAction')}
            </button>
          </div>
        )}
        {pick || manualError === undefined ? null : (
          <p className="dsh-invest-watchlist-add-manual-error" role="alert">{manualError}</p>
        )}

        <div className="dsh-invest-watchlist-add-tabs">
          <div className="dsh-invest-watchlist-add-tab-scroll">
            {pick ? null : (
              <button
                type="button"
                className={`dsh-invest-watchlist-add-star${star ? ' is-active' : ''}`}
                aria-label={t('add.favourites')}
                title={t('add.favourites')}
                onClick={() => setStar((value) => !value)}
              >☆</button>
            )}
            {marketTabs.map(({ id }) => (
              <button
                key={id}
                type="button"
                className={`dsh-invest-watchlist-add-tab${tab === id ? ' is-active' : ''}`}
                onClick={() => setTab(id)}
              >{id === 'all' ? t('add.tabAll') : t(`add.market.${id}`)}</button>
            ))}
          </div>
          <select
            className="dsh-invest-watchlist-add-market"
            value={venueFilter}
            aria-label={t('add.venueFilter')}
            onChange={(event) => setVenueFilter(event.target.value)}
          >
            <option value="all">{t('add.venueAll')}</option>
            {venueOptions.map((source) => (
              <option key={source.id} value={source.id}>{sourceLabelOf(source, props.locale)}</option>
            ))}
          </select>
        </div>

        <div className="dsh-invest-watchlist-add-body">
          <section
            ref={listRef}
            className="dsh-invest-watchlist-add-list"
            data-testid="add-list"
            onScroll={onListScroll}
          >
            <div className="dsh-invest-watchlist-add-section">{t('add.sourcesSection')}</div>
            {blockedFailures.length > 0 && warming?.running !== true ? (
              <p className="dsh-invest-watchlist-add-end" data-testid="add-index-blocked">
                {t('add.indexBlocked', { n: blockedFailures.length })}
              </p>
            ) : null}
            {warmFailures.length > 0 && warming?.running !== true ? (
              <p className="dsh-invest-watchlist-add-end" data-testid="add-index-failed">
                {t('add.indexFailed', {
                  n: warmFailures.length,
                  venues: failedVenues.slice(0, 3).join(', '),
                })}
                {' '}
                <button
                  type="button"
                  className="dsh-invest-watchlist-add-more"
                  data-testid="add-index-retry"
                  onClick={() => retryFailedSources(failedVenues)}
                >{t('symbolSearch.retry')}</button>
              </p>
            ) : null}
            {sourcesFailed === true ? (
              <p className="dsh-invest-watchlist-add-empty" data-testid="add-sources-unavailable">
                {t('add.sourcesReadFailed')}
                {' '}
                <button type="button" className="dsh-invest-watchlist-add-more" onClick={retry}>{t('symbolSearch.retry')}</button>
              </p>
            ) : !sourcesReady || catalogLoading || (loadingMore && filtered.length === 0) ? (
              <p className="dsh-invest-watchlist-add-empty">
                {t('symbolSearch.loading')}
                {indexingText === '' ? null : <small className="dsh-invest-watchlist-add-indexing">{indexingText}</small>}
              </p>
            ) : noSources ? (
              <p className="dsh-invest-watchlist-add-empty" data-testid="add-no-sources">
                {t('symbolSearch.noSources')}
                {' '}
                <button type="button" className="dsh-invest-watchlist-add-more" onClick={retry}>{t('symbolSearch.retry')}</button>
              </p>
            ) : catalogFailed ? (
              <p className="dsh-invest-watchlist-add-empty" data-testid="add-sources-failed">
                {t('add.sourcesUnavailable')}
                {' '}
                <button type="button" className="dsh-invest-watchlist-add-more" onClick={retry}>{t('symbolSearch.retry')}</button>
              </p>
            ) : filtered.length === 0 && catalog.length === 0 && indexingText !== '' ? (
              <p className="dsh-invest-watchlist-add-empty" data-testid="add-indexing">
                {t('symbolSearch.loading')}
                <small className="dsh-invest-watchlist-add-indexing">{indexingText}</small>
              </p>
            ) : filtered.length === 0 ? (
              <p className="dsh-invest-watchlist-add-empty" data-testid="add-empty">{t('add.empty')}</p>
            ) : (
              <div
                ref={rowsRef}
                className="dsh-invest-watchlist-add-rows"
                style={{ paddingTop: spacerTop, paddingBottom: spacerBottom }}
              >
                {visible.map((symbol) => {
                  const primary = primaryOf(symbol);
                  if (primary === undefined) return null;
                  const quote = symbol.eventId === undefined ? quoteOf(instrumentRefKey(primary)) : undefined;
                  const checked = symbol.eventId === undefined
                    ? symbol.entries.some((entry) => selected.has(entry.key))
                    : eventOutcomeRows(symbol.entries).every((entry) => selected.has(entry.key) || existingIds.has(instrumentRefKey(entry)));
                  const rowCount = symbol.eventId === undefined
                    ? symbol.entries.length
                    : eventOutcomeRows(symbol.entries).length;
                  const topPrice = symbol.eventId === undefined
                    ? undefined
                    : symbol.entries.reduce<number | undefined>((best, entry) => {
                      const value = priceOf(entry);
                      return value !== undefined && (best === undefined || value > best) ? value : best;
                    }, undefined);
                  return (
                    <div
                      key={symbol.base}
                      className={`dsh-invest-watchlist-add-row${focusedSymbol?.base === symbol.base ? ' is-focused' : ''}`}
                      onClick={() => setFocused(symbol.base)}
                    >
                      {pick ? null : (
                        <input
                          type="checkbox"
                          checked={checked || existingIds.has(instrumentRefKey(primary)) || selected.has(primary.ticker)}
                          disabled={existingIds.has(instrumentRefKey(primary))}
                          aria-label={primary.ticker}
                          onClick={(event) => event.stopPropagation()}
                          onChange={() => symbol.eventId === undefined ? toggleSymbol(symbol) : toggleEvent(symbol)}
                        />
                      )}
                      <AssetMark entry={primary} source={sourceById.get(primary.venue)} iconFor={props.iconFor} />
                      <span className="dsh-invest-watchlist-add-name">
                        <strong>{displayNameOf(symbol)}</strong>
                        <small>
                          {symbol.eventId === undefined
                            ? `${displayNameOf(symbol) === symbol.base ? '' : `${symbol.base} · `}${primary.venueLabel} · ${t('add.venues', { n: rowCount })}`
                            : t('add.outcomes', { n: rowCount })}
                        </small>
                      </span>
                      <Spark quote={quote} sparkFor={props.sparkFor} />
                      <span className="dsh-invest-watchlist-add-price">
                        <strong>
                          {quote !== undefined
                            ? priceText(quote.price)
                            : topPrice === undefined ? '—' : predictionPriceText(topPrice)}
                        </strong>
                        <small className={quote === undefined ? 'is-flat' : quote.pct >= 0 ? 'is-up' : 'is-down'}>
                          {quote !== undefined
                            ? `${quote.pct >= 0 ? '↑' : '↓'} ${Math.abs(quote.pct).toFixed(2)}%`
                            : topPrice === undefined ? '—' : t('add.chance')}
                        </small>
                      </span>
                      {rowSaveControl(symbol, primary)}
                      <span className="dsh-invest-watchlist-add-chevron" aria-hidden="true">›</span>
                    </div>
                  );
                })}
              </div>
            )}
            {!listReady ? null : loadMoreFailed ? (
              <p className="dsh-invest-watchlist-add-end" data-testid="add-load-more-failed">
                {t('add.loadMoreFailed')}
                {' '}
                <button
                  type="button"
                  className="dsh-invest-watchlist-add-more"
                  onClick={() => { setLoadMoreFailed(false); setExhausted(false); requestMore(); }}
                >{t('symbolSearch.retry')}</button>
              </p>
            ) : loadingMore ? (
              <p className="dsh-invest-watchlist-add-end" data-testid="add-loading-more">{t('add.loadingMore')}</p>
            ) : exhausted ? (
              filtered.length === 0
                ? null
                : <p className="dsh-invest-watchlist-add-end" data-testid="add-loaded-all">{t('add.loadedAll', { n: filtered.length })}</p>
            ) : (
              <button type="button" className="dsh-invest-watchlist-add-more" data-testid="add-load-more" onClick={requestMore}>
                {t('add.loadMore')} ›
              </button>
            )}
          </section>

          <aside className="dsh-invest-watchlist-add-detail">
            {focusedSymbol === undefined ? (
              <p className="dsh-invest-watchlist-add-empty">{t('add.empty')}</p>
            ) : (
              <>
                <header className="dsh-invest-watchlist-add-detail-head">
                  <AssetMark entry={primaryOf(focusedSymbol)} source={sourceById.get(primaryOf(focusedSymbol)?.venue ?? '')} base={focusedSymbol.base} size={44} iconFor={props.iconFor} />
                  <span>
                    <strong>{displayNameOf(focusedSymbol)}</strong>
                    <small>
                      {focusedSymbol.eventId === undefined
                        ? `${focusedSymbol.base} · ${primaryOf(focusedSymbol)?.venueLabel ?? ''}`
                        : primaryOf(focusedSymbol)?.venueLabel ?? ''}
                    </small>
                  </span>
                </header>
                <div className="dsh-invest-watchlist-add-detail-meta">
                  <span>{t(focusedSymbol.eventId === undefined ? 'add.venues' : 'add.outcomes', { n: venueRows.length })}</span>
                  <span>{t(focusedSymbol.eventId === undefined
                    ? pick ? 'pick.venuesHint' : 'add.venuesHint'
                    : pick ? 'pick.outcomesHint' : 'add.outcomesHint')}</span>
                </div>
                <div className="dsh-invest-watchlist-add-venues">
                  {venueRows.map((row) => {
                    const quote = row.eventId === undefined ? quoteOf(instrumentRefKey(row)) : undefined;
                    const checked = selected.has(row.key);
                    const price = row.eventId === undefined ? undefined : priceOf(row);
                    return (
                      <label
                        key={row.key}
                        className={`dsh-invest-watchlist-add-venue${pick ? ' is-pick' : ''}`}
                        data-instrument-id={row.key}
                        {...(pick
                          ? {
                            role: 'button',
                            tabIndex: 0,
                            onClick: () => pickEntry(row),
                            onKeyDown: (event: ReactKeyboardEvent<HTMLLabelElement>) => {
                              if (event.key !== 'Enter' && event.key !== ' ') return;
                              event.preventDefault();
                              pickEntry(row);
                            },
                          }
                          : {})}
                      >
                        {pick ? null : (
                          <input
                            type="checkbox"
                            checked={checked || existingIds.has(instrumentRefKey(row))}
                            disabled={existingIds.has(instrumentRefKey(row))}
                            onChange={() => toggle(row.key)}
                          />
                        )}
                        <span className="dsh-invest-watchlist-add-venue-mark" aria-hidden="true">◆</span>
                        <span className="dsh-invest-watchlist-add-venue-name">
                          <strong>
                            {row.eventId === undefined
                              ? row.ticker
                              : eventMarketCount > 1 ? marketQuestionOf(row) : outcomeLabelOf(row)}
                          </strong>
                          <small>{row.venueLabel}{row.quote === '' ? null : <em>{row.quote}</em>}</small>
                        </span>
                        <Spark quote={quote} sparkFor={props.sparkFor} />
                        <span className="dsh-invest-watchlist-add-price">
                          <strong>
                            {price !== undefined
                              ? predictionPriceText(price)
                              : quote !== undefined ? priceText(quote.price) : '—'}
                          </strong>
                          <small className={price !== undefined || quote === undefined ? 'is-flat' : quote.pct >= 0 ? 'is-up' : 'is-down'}>
                            {price !== undefined
                              ? t('add.chance')
                              : quote !== undefined ? `${quote.pct >= 0 ? '↑' : '↓'} ${Math.abs(quote.pct).toFixed(2)}%` : '—'}
                          </small>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </>
            )}
          </aside>
        </div>

        {pick ? null : (
          <footer className="dsh-invest-watchlist-add-footer">
            <span className="dsh-invest-watchlist-add-hints">
              <kbd>↑↓</kbd> {t('add.nav')} <kbd>Enter</kbd> {t('add.select')} <kbd>Esc</kbd> {t('add.close')}
            </span>
            <span className="dsh-invest-watchlist-add-summary">
              {count === 0 ? t('add.chooseHint') : t('add.selected', { n: count })}
            </span>
            <button type="button" className="dsh-invest-watchlist-add-reset" onClick={() => setSelected(new Set())}>
              {t('add.reset')}
            </button>
            <button type="button" className="dsh-invest-watchlist-add-cancel" onClick={props.onClose}>
              {t('add.cancel')}
            </button>
            <button type="submit" className="dsh-invest-watchlist-add-submit" data-testid="batch-submit" disabled={count === 0 || (props.onConfirm === undefined && props.groupId === undefined)} onClick={() => { void submit(); }}>
              {props.confirmLabel ?? t('add.add', { n: count })}
            </button>
          </footer>
        )}
      </div>
  );
  if (panel) return dialog;
  return (
    <div
      className="dsh-invest-watchlist-add-backdrop"
      onMouseDown={(event) => { if (event.target === event.currentTarget) props.onClose(); }}
    >
      {dialog}
    </div>
  );
}
