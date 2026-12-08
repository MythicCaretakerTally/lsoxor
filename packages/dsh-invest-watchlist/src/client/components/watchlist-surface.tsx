// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 自选主表:右侧栏 tab 与 `watchlist:table` 窗口共用的同一份表面。
 *
 * ## tab、工作台窗口与 Vela 侧栏面板共用同一份布局
 *
 * 三处都是「工具栏 + 表格 + 详情」,详情用核心的 `instrumentDetail`:
 * 面板够宽(SPLIT_MIN_WIDTH)时列表与详情左右分栏,窄时点行进整页详情、可返回。
 * Vela 面板的 header 只放标题与面板按钮,分组栏/工具栏画在正文顶部。
 *
 * 这一层只做组合:store(数据/刷新)、core 的扩展注册表(列/行动作/详情页)、
 * 纯查询函数(过滤/排序/统计)与 Grid 适配器。所有写都经 store → 核心
 * `/dsh-invest/watchlist`,没有第二条数据通路。
 *
 * ## 一行控制件 + 一行状态 + 一行汇总
 *
 * 面板顶部只有**一行**控制件:六个可重排的件(分组 / 搜索 / 筛选 / 行模式 / 列 /
 * 更多)按本地面板偏好的 `hotbarOrder` 画,图表标的、刷新、添加、设置没有可重排的
 * 键,固定在它们之后。导入/导出/重置/在工作台打开收进「更多」菜单 —— 它们是低频
 * 动作,与刷新并列时会把高频的那几个挤到第二行。
 *
 * 控制件下面一行状态:新鲜度 · 只数 · 均涨跌 · 数据源 · 更新时间;表格下面一行
 * 汇总:只数 · 均涨跌 · 总额。前者回答「这一屏能不能用」,后者回答「这一屏加起来
 * 是多少」—— 两者都只读**当前视图**,不是整个文档。页脚不再有计数,也不再挂
 * 第三方署名。
 *
 * ## 分组下拉与分组栏是同一个判断
 *
 * 分组栏是否隐藏、分组下拉是否出现,都由**同一个**容器查询(559px)决定。改用表格
 * 视口宽度去推这两个会自我循环(藏了分组栏 → 表格变宽 → 分组栏又该出现),而容器
 * 查询量的是面板本身,与自己的子节点无关。
 *
 * ## 排序只有一个权威
 *
 * 排序是 `view.sort`,表头点击只是它的一个入口:Grid 每列都 `sorting.enabled:false`,
 * 行永远按 surface 交下来的顺序画。所以 `data-row-index` 就是视图下标 —— 这正是
 * 「点第 3 行选中第 3 只票」成立的前提,也是右键/Delete 不会删错行的前提。
 *
 * 列弹层只剩显隐/宽度/顺序;每列一行,宽度先存草稿,blur 或 Enter 才写一次。
 *
 * ## 行模式与分组只改「视图」,不改文档
 *
 * Normal/Aggregated 与分组方式是本地面板偏好(`rowmode.ts`,落 localStorage);
 * 聚合按代码折叠跨场所的重复行(`grouping.ts` 的规则),分组在表格数据里插入
 * 标题行。两者都不写 `watchlist.json`:删/移动/置顶仍作用在代表行那条 membership。
 *
 * ## 0 / 1 / 1,234 / 10,000 行
 *
 * 行数只出现在当前视图的行数与可见窗口计算里,没有常量上限。表格只把当前视图
 * 交给 Grid 的虚拟化;行情只取可见窗口(store 的 `setQuotesVisible`)。分组标题
 * 也是 Grid 的数据行,同样由虚拟化回收 —— 不额外渲染 React 行。
 *
 * ## 窗口隐藏
 *
 * `visible === false` 时 store 停表(无请求、无定时器);恢复时立即刷新一次。
 * 这里不画任何"频率"控件 —— 刷新间隔是宿主设置卡片里的 `refreshSec`。
 *
 * @module dsh-invest-watchlist/client/components/watchlist-surface
 */

import {
  Fragment,
  createElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
  type ReactNode,
} from 'react';
import {
  Activity,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Ellipsis,
  EyeOff,
  Filter,
  LayoutGrid,
  Pencil,
  Plus,
  RotateCw,
  Search,
  Settings2,
  SlidersHorizontal,
} from 'lucide-react';
import { openSymbolSearchSurface, type SymbolSearchSurfaceHandle, type SymbolSearchSurfaceRender } from 'dsh-invest/client';
import type {
  InstrumentDetailInstance,
  InstrumentDetailTarget,
  InvestPagesApi,
  InvestScope,
  InvestWorkbenchServiceLike,
  WatchlistChartTarget,
  WatchlistFieldDecl,
  WatchlistAiColumn,
  WatchlistGroup,
  WatchlistItem,
  WatchlistQuote,
} from 'dsh-invest/client/service';
import { WATCHLIST_DYNAMIC_PAGE } from '../constants.ts';
import { clearDynamicPageFace, setDynamicPageFace } from '../dynamic-page.tsx';

/** 「添加标的」打开时需要的自选侧数据；每次渲染刷新，供页面/弹窗重画。 */
interface AddSymbolSurfaceState {
  readonly t: Translate;
  readonly symbolT: Translate;
  readonly api: WatchlistApi;
  readonly groupId: string | undefined;
  readonly locale: string | undefined;
  readonly sources: readonly WatchlistSourceInfo[] | undefined;
  readonly sourcesFailed: boolean;
  readonly reloadSources: () => Promise<readonly WatchlistSourceInfo[] | undefined>;
  readonly watchlistIds: ReadonlySet<string>;
  readonly existingIds: ReadonlySet<string>;
  readonly onAdd: (items: ReadonlyArray<{
    venue: string;
    ticker: string;
    market?: string;
    name?: string;
    groupId: string;
  }>) => Promise<boolean>;
}

/**
 * 行情无关的视图用这一份空表,而不是每次 `new Map()`。
 *
 * 它让「默认排序 + 无搜索词」这种最常见的状态的 memo 依赖保持稳定:每 5s 一帧的
 * 行情推送不会再把 10,000 行重新 filter + sort 一遍。
 */
const NO_QUOTES: ReadonlyMap<string, WatchlistQuote> = new Map();

import { instrumentRefKey } from 'dsh-invest/identity';
import { createWatchlistApi, type FetchLike, type WatchlistApi, type WatchlistSourceInfo } from '../api.ts';
import { createAiApi } from '../ai.ts';
import { useAiValues } from '../ai-values.ts';
import {
  aiCellLines,
  aiColumnStates,
  aiColumnsOf,
  aiContributions,
  aiHeaders,
  aiSortValueOf,
  isAiSortKey,
  withAiColumnView,
  withoutAiColumnView,
} from '../ai-columns.ts';
import { aiContributionId, isAiColumnId, normalizeAiColumns } from '../../shared/ai.ts';
import { AiRefreshAllDialog } from './ai-refresh-all.tsx';
import { AiRunPanel } from './ai-run-panel.tsx';


import { observePanelVisibility } from '../visibility.ts';
import { quotesFieldsOf, quotesStreamOf } from '../quotes-window.ts';
import { createWatchlistStore, type WatchlistQuotesStream, type WatchlistRowKey } from '../store.ts';
import { createWatchlistChanges } from '../changes.ts';
import {
  clampSplitPct,
  readSplitPct,
  writeSplitPct,
  SPLIT_DEFAULT_PCT,
  SPLIT_MAX_PCT,
  SPLIT_MIN_PCT,
} from '../split-prefs.ts';
import {
  builtInColumns,
  clampWidth,
  columnKind,
  COLUMN_WIDTH_MAX,
  COLUMN_WIDTH_MIN,
  defaultSortDir,
  fieldCatalogColumns,
  isBuiltInColumnId,
  isSortableKind,
  moveColumn,
  resolveColumns,
  withColumnVisibility,
  withColumnWidth,
  withSort,
  type ResolvedColumn,
} from '../columns.ts';
import {
  GROUP_ALL,
  GROUP_POSITIONS,
  averagePctOf,
  byOrderThenName,
  displayNameOf,
  filterItems,
  quoteKeyOf,
  sortItems,
} from '../query.ts';
import type { WatchlistNavGroups } from '../nav-groups.ts';
import {
  filterPositionItems,
  groupPositionItems,
  positionItemsOf,
  usePositions,
  type PositionsSourceStore,
} from '../positions.ts';
import { useWatchlistKit, type LocaleSource } from '../viewkit.ts';
import { boundTranslate, type Translate } from '../i18n.ts';
import {
  formatCompact,
  formatSigned,
  isSectionRow,
  presentationClass,
  type GridPresentation,
  type GridRow,
} from '../grid.ts';
import {
  aggregateRows,
  assetOf,
  groupRows,
  marketOf,
  rowsOf,
  venueOf,
  type VenueMeta,
  type VenueMetaLookup,
} from '../grouping.ts';
import {
  GROUP_MODES,
  ROW_MODES,
  normalizeRowView,
  readRowView,
  writeRowView,
  type GroupMode,
  type RowMode,
  type RowView,
} from '../rowmode.ts';
import {
  useWatchlistSettings,
  type WatchlistSettingsStore,
} from '../settings.ts';
import { usePanelStack } from '../panel-stack.ts';
import { GridTable } from './grid-table.tsx';
import { DetailPanel } from './detail-panel.tsx';
import { createPortal } from 'react-dom';
import { TableSettings } from './table-settings.tsx';
import {
  HOTBAR_KEYS,
  getTablePrefsSnapshot,
  setTablePrefs,
  subscribeTablePrefs,
  type HotbarKey,
} from '../table-prefs.ts';
import { AddSymbolDialog } from './add-symbol-dialog.tsx';
import { createWatchlistResources } from '../resources.ts';
import { DynamicGroupDialog, type DynamicGroupDialogProps, type DynamicGroupInitial } from './dynamic-group-dialog.tsx';
import { GroupDialog } from './group-dialog.tsx';
import { GroupManager } from './group-manager.tsx';
import { GroupTabStrip } from './group-tabs.tsx';
import {
  GROUP_COLOR_ACTION_PREFIX,
  GROUP_TAB_ACTION,
  groupTabMenuEntries,
  type GroupTabMenuTarget,
} from './group-tab-menu.tsx';
import { GroupShareImage } from './group-share-image.tsx';
import { createDynamicApi, type DynamicOutcome } from '../dynamic.ts';
import { GROUP_COLORS } from '../group-colors.ts';
import { copyText, markdownOf } from '../group-share.ts';
import {
  deleteGroupTree,
  groupFallbackAfterDelete,
  groupItemsOf,
  groupMemberCount,
  groupSubtreeIds,
  moveGroupAmongSiblings,
  renameGroup,
} from '../group-ops.ts';
import { Menu, Modal, type MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives';
import { rowActionById, rowMenuEntries } from './row-menu.tsx';
import {
  createRowActions,
  downloadJson,
  parseImportedDocument,
  pickJsonFile,
  pickTextFile,
  serializeDocument,
  type RowAction,
} from '../actions.ts';
import { parseTradingViewList } from '../tradingview.ts';
import type { ClientCtx } from '../types.ts';

/** 没有资产插件时的空持仓源:页签不画、也不发请求。 */
const NO_POSITIONS: PositionsSourceStore = {
  subscribe: () => () => undefined,
  getSnapshot: () => undefined,
};

/** props。 */
export interface WatchlistSurfaceProps {
  readonly ctx: ClientCtx;
  readonly scope: InvestScope;
  readonly visible: boolean;
  readonly sessionId?: string;
  /**
   * 当前工作区的绝对路径。
   *
   * 有它请求就带 `x-dsh-invest-workspace`:桌面的 `ctx.sessions` 不一定能给出
   * 会话 cwd,只带会话头时 Host 会退回 `process.cwd()`(home),读到的是空的自选。
   */
  readonly workspace?: string;
  readonly invest?: InvestWorkbenchServiceLike;
  /**
   * 核心页面栈（`ctx.invest.pages`）。
   *
   * 只有自选一级页会传：它和 `PageStackView` 在同一席位。窗口与 Vela 侧栏没有
   * 页面栈，不传这个字段，窄屏动态分组便退回弹窗。
   */
  readonly pages?: InvestPagesApi;
  readonly localeSource: LocaleSource;
  readonly settings: WatchlistSettingsStore;
  /** 成功动作的通知出口(缺省静默)。 */
  readonly onNotify?: (message: string) => void;
  /** 选中一行时额外通知宿主(图表页侧栏用它切图表);带结构化身份,不拼串。 */
  readonly onSelectInstrument?: (target: WatchlistChartTarget) => void;
  /** 图表页侧栏不显示底部的手动输入行;添加仍走工具栏的 +。 */
  readonly showAddBar?: boolean;
  /** 图表页侧栏不显示「选中一行查看详情」提示。 */
  readonly showDetailHint?: boolean;
  /** 不渲染详情(只留列表,选中行只联动图表)。 */
  readonly showDetail?: boolean;
  /** 挂载在 Vela 侧栏面板里(header 只放标题,正文顶部才是分组栏与工具栏)。 */
  readonly velaPanel?: boolean;
  /** 面板是否最大化;最大化时主图被盖住,详情才画自己的 Vela 图。 */
  readonly panelMaximized?: () => boolean;
  /** 最大化状态变化;返回取消订阅。 */
  readonly onPanelMaximizedChange?: (listener: () => void) => () => void;
  /**
   * 资产包暴露的持仓服务（`ctx.investAsset`）。缺席时不画「持仓」页签 ——
   * 没有资产页的部署里那一页永远是空的。
   */
  readonly positionsService?: PositionsSourceStore;
  /**
   * 导航悬停浮层的分组选择面。
   *
   * 只由自选一级页传入：浮层请求在这里落地，窗口与 Vela 侧栏不跟着跳组。
   */
  readonly navGroups?: WatchlistNavGroups;
}

/** 面板栈里的一页。 */
type PanelPage =
  | { readonly kind: 'list' }
  | { readonly kind: 'instrument'; readonly itemId: string };

/** 一个打开着的右键菜单。 */
interface MenuState {
  readonly x: number;
  readonly y: number;
  readonly itemId: string;
}

/**
 * 宽屏主从布局的启用宽度。
 *
 * 640 是桌面右侧栏的默认宽度(1440 视口下量到约 647):宽屏用户第一次打开就该
 * 看到「左列表 + 右详情」。再窄(手机/窄窗)只画列表,点行开整页 —— 250px 以下的
 * 详情连名字与搜索都放不下。
 */
const SPLIT_MIN_WIDTH = 640;

/** 默认 fetch(测试注入的替身在 globalThis 上)。 */
const browserFetch: FetchLike = (input, init) => (globalThis.fetch as unknown as FetchLike)(input, init);

/** 没有外部可观察源时的空订阅。 */
const EMPTY_SUBSCRIBE = (): (() => void) => () => undefined;

/**
 * 量面板自己的宽度,供详情「分栏 / 整页」这条布局规则使用。
 *
 * 用回调 ref 而不是 `useEffect` + 固定节点:tab / 工作台窗口 / Vela 侧栏三处
 * 各是一个根,视图切换时节点会换。量不到时返回 0 —— 调用方按宽屏画,
 * 纯 jsdom / 首帧里先给分栏,真实宽度到位后再切换。
 * @returns `[挂到面板根上的 ref, 宽度]`。
 */
function usePanelWidth(): [(node: HTMLDivElement | null) => void, number] {
  const [width, setWidth] = useState(0);
  const observerRef = useRef<ResizeObserver | null>(null);
  const ref = useCallback((node: HTMLDivElement | null) => {
    observerRef.current?.disconnect();
    observerRef.current = null;
    if (node === null) return;
    setWidth((current) => {
      const measured = Math.round(node.getBoundingClientRect().width);
      return current === measured ? current : measured;
    });
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const next = entries[0]?.contentRect.width;
      if (typeof next !== 'number') return;
      setWidth((current) => (current === Math.round(next) ? current : Math.round(next)));
    });
    observer.observe(node);
    observerRef.current = observer;
  }, []);
  useEffect(() => () => {
    observerRef.current?.disconnect();
    observerRef.current = null;
  }, []);
  return [ref, width];
}

/** 能装任何元素 ref 的结构类型(React 18 的 `useRef` 返回只读 current)。 */
interface ElementRef {
  readonly current: HTMLElement | null;
}

/**
 * 弹层的关闭约定:Esc 关闭并把焦点还给触发器,外部 pointerdown 关闭。
 *
 * pointerdown 在捕获阶段**早于** click:不放行触发器自己的话,点「⋯」会先关再开,
 * 看起来像点不动;不放行弹层内部的话,菜单项会在 click 到达之前被卸载。
 * @param open - 是否打开。
 * @param panel - 弹层节点。
 * @param trigger - 触发器节点。
 * @param close - 关闭回调;参数表示是否把焦点还给触发器。
 */
function useDismiss(
  open: boolean,
  panel: ElementRef,
  trigger: ElementRef,
  close: (returnFocus: boolean) => void,
): void {
  useEffect(() => {
    if (!open) return undefined;
    const onPointer = (event: PointerEvent): void => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (panel.current?.contains(target) === true) return;
      if (trigger.current?.contains(target) === true) return;
      close(false);
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') close(true);
    };
    document.addEventListener('pointerdown', onPointer, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, panel, trigger, close]);
}

/** 列弹层离视口边缘的最小距离。 */
const POPOVER_EDGE = 8;
/** 触发器与弹层之间的缝。 */
const POPOVER_GAP = 4;
/** 列弹层的高度上限(与 styles.ts 的 max-height 一致)。 */
const COLUMNS_POPOVER_MAX_HEIGHT = 340;
/** 可用高度低于这个数就翻到触发器上面;也是翻转后保证的最小可用高度。 */
const POPOVER_MIN_HEIGHT = 120;
/** 贴右缘放不下整卡时改贴左缘 —— 这是「放得下」的判据,不是卡片宽度。 */
const POPOVER_MIN_WIDTH = 180;

/** 列弹层相对视口的落点,由触发器量出来。 */
interface PopoverPlacement {
  readonly top?: number;
  readonly bottom?: number;
  readonly left?: number;
  readonly right?: number;
  readonly maxHeight: number;
}

/** 状态行的分隔符(与设计稿一致:中点两侧各一个空格)。 */
const META_SEPARATOR = ' · ';

/**
 * 一个分组视图覆盖的分组 id:分组自己 + 直接子分组。
 *
 * 与 `query.ts` 的 `itemsOfGroup` 同一判据:选中父分组时,子分组的行也画在表里。
 * 导入前的去重必须按这个集合,而不是只比 `groupId === 目标分组` —— 否则从父分组
 * 导入一份已经出现在子分组里的列表,会给同一只票再造一条 membership,表格里出现
 * 两行一样的标的。
 * @param groups - 全部分组。
 * @param groupId - 目标分组。
 * @returns 视图里会出现其 membership 的分组 id。
 */
function viewGroupIds(groups: readonly WatchlistGroup[], groupId: string): ReadonlySet<string> {
  const ids = new Set([groupId]);
  for (const group of groups) {
    if (group.parentId === groupId) ids.add(group.id);
  }
  return ids;
}

/**
 * 把「显示顺序的分组 id」折成一份新的分组数组。
 *
 * 写回时以**文档**为权威,而不是调用方交上来的那串 id:未知 id 与重复项直接丢掉,
 * 漏掉的分组按当前顺序补在后面 —— 一次排序拖动绝不能让某个分组在文档里消失。
 * 顺序没有实际变化时返回 `undefined`,调用方据此不写盘:一次什么都没改变的拖动
 * 不该产生一次 revision 变更(以及一次会打断其它窗口的写)。
 * @param groups - 当前文档的分组,已按显示顺序排好。
 * @param ids - 目标顺序。
 * @returns 新数组(`order` = 下标,其余字段原样),或 `undefined`(不需要写)。
 */
export function applyGroupOrder(
  groups: readonly WatchlistGroup[],
  ids: readonly string[],
): WatchlistGroup[] | undefined {
  const byId = new Map(groups.map((group) => [group.id, group]));
  const seen = new Set<string>();
  const ordered: WatchlistGroup[] = [];
  for (const id of ids) {
    if (seen.has(id)) continue;
    const group = byId.get(id);
    if (group === undefined) continue;
    seen.add(id);
    ordered.push(group);
  }
  for (const group of groups) {
    if (!seen.has(group.id)) ordered.push(group);
  }
  const unchanged = ordered.length === groups.length
    && ordered.every((group, index) => group.id === groups[index]!.id);
  if (unchanged) return undefined;
  return ordered.map((group, index) => ({ ...group, order: index }));
}

/**
 * 动态分组的上次更新时间：当天只显示时分，跨天显示日期+时分。
 * @param at - epoch ms。
 * @param locale - 语言。
 * @returns 展示文本。
 */
function dynamicTime(at: number, locale: string): string {
  const date = new Date(at);
  const now = new Date();
  const sameDay = date.getFullYear() === now.getFullYear()
    && date.getMonth() === now.getMonth()
    && date.getDate() === now.getDate();
  return date.toLocaleString(locale === 'zh' ? 'zh-CN' : 'en-US', sameDay
    ? { hour: '2-digit', minute: '2-digit' }
    : { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

/** 表格筛选(资产类别/交易所/市场类型/置顶)。 */
interface ListFilter {
  readonly asset: 'all' | 'crypto' | 'stocks' | 'fx';
  readonly venue: string;
  readonly market: 'all' | 'spot' | 'perp';
  readonly favoritesOnly: boolean;
}

const EMPTY_FILTER: ListFilter = { asset: 'all', venue: 'all', market: 'all', favoritesOnly: false };

/** 一个条目是否通过筛选。资产/市场类别来自数据源投影,没有就按通用桶处理。 */
function matchesFilter(item: WatchlistItem, filter: ListFilter, venues: VenueMetaLookup): boolean {
  if (filter.favoritesOnly && item.pinned !== true) return false;
  if (filter.asset !== 'all' && assetOf(item, venues) !== filter.asset) return false;
  if (filter.venue !== 'all' && venueOf(item) !== filter.venue) return false;
  if (filter.market !== 'all' && marketOf(item, venues) !== filter.market) return false;
  return true;
}

/** 第三方图标统一尺寸/线宽;所有 glyph 复用 lucide,不再手画 SVG。 */
const GLYPH_SIZE = 16;

/** 列设置。 */
function ColumnsGlyph(): ReactElement {
  return createElement(Columns3, {
    className: 'dsh-invest-watchlist-icon',
    size: GLYPH_SIZE,
    strokeWidth: 1.75,
    'aria-hidden': 'true',
  });
}

/** 加号。 */
function PlusGlyph(): ReactElement {
  return createElement(Plus, {
    className: 'dsh-invest-watchlist-icon',
    size: GLYPH_SIZE,
    strokeWidth: 1.75,
    'aria-hidden': 'true',
  });
}

/** 筛选(漏斗)。 */
function FilterGlyph(): ReactElement {
  return createElement(Filter, {
    className: 'dsh-invest-watchlist-icon',
    size: GLYPH_SIZE,
    strokeWidth: 1.75,
    'aria-hidden': 'true',
  });
}

/** 行模式:网格视图。 */
function RowModeGlyph(): ReactElement {
  return createElement(LayoutGrid, {
    className: 'dsh-invest-watchlist-icon',
    size: GLYPH_SIZE,
    strokeWidth: 1.75,
    'aria-hidden': 'true',
  });
}

/** 分组的显示文案 key(菜单与表格段标题共用同一份映射)。 */
const GROUP_LABEL_KEYS: Readonly<Record<GroupMode, string>> = {
  none: 'rowMode.noGrouping',
  section: 'rowMode.section',
  asset: 'rowMode.assetType',
  venue: 'rowMode.venue',
  market: 'rowMode.marketType',
  sector: 'rowMode.sector',
  manual: 'rowMode.manual',
};

/** 行模式的显示文案 key。 */
const MODE_LABEL_KEYS: Readonly<Record<RowMode, string>> = {
  normal: 'rowMode.normal',
  aggregated: 'rowMode.aggregated',
};

/** 搜索图标:窄到放不下 placeholder 时,它是「这里能搜」的唯一提示。 */
function SearchGlyph(): ReactElement {
  return createElement(Search, {
    className: 'dsh-invest-watchlist-icon',
    size: GLYPH_SIZE,
    strokeWidth: 1.75,
    'aria-hidden': 'true',
  });
}

/**
 * 列宽输入:本地草稿,blur/Enter 才提交。
 *
 * 每敲一个数字就 `store.setView` 会让每个按键都发一次 PUT,而且输入框被服务端的
 * 旧值回填 —— 先清空再打 200,打到 `2` 的瞬间视图就被写成 2(夹成 40)。所以值
 * 只存在本地,提交是一次写;Escape 丢掉草稿,空值不写(0 会被夹成 40,那是一个
 * 用户没要求的宽度)。
 * @param props - 列 id/名称、当前宽度、翻译与提交回调。
 * @returns 数字输入框。
 */
function WidthInput(props: {
  readonly label: string;
  readonly width: number;
  readonly t: Translate;
  onCommit(width: number): void;
}): ReactElement {
  const [draft, setDraft] = useState<string | undefined>(undefined);

  const commit = (): void => {
    const raw = draft;
    setDraft(undefined);
    // 没有草稿 = 值没被改过,不该因为一次 blur 就写一遍。
    if (raw === undefined) return;
    const text = raw.trim();
    if (text === '') return;
    const numeric = Number(text);
    if (!Number.isFinite(numeric) || numeric <= 0) return;
    const next = clampWidth(numeric);
    if (next !== props.width) props.onCommit(next);
  };

  return createElement('input', {
    type: 'number',
    className: 'dsh-invest-watchlist-width',
    min: COLUMN_WIDTH_MIN,
    max: COLUMN_WIDTH_MAX,
    step: 4,
    value: draft ?? String(props.width),
    'aria-label': `${props.label} ${props.t('surface.width')}`,
    onChange: (event: { target: { value: string } }) => setDraft(event.target.value),
    onBlur: commit,
    onKeyDown: (event: { key: string; preventDefault(): void; stopPropagation(): void }) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        commit();
        return;
      }
      if (event.key === 'Escape') {
        // 只取消这次编辑,不关整个弹层(弹层的 Esc 是 useDismiss 的职责)。
        event.preventDefault();
        event.stopPropagation();
        setDraft(undefined);
      }
    },
  });
}

/**
 * 自选表面。
 * @param props - 作用域、可见性、核心服务与偏好。
 * @returns 界面节点。
 */
export function WatchlistSurface(props: WatchlistSurfaceProps): ReactElement {
  const { t, locale } = useWatchlistKit(props.localeSource);
  // 通用 symbol search 的文案在核心字典里(自选添加与首页搜索共用)。
  const symbolT = boundTranslate(props.localeSource.getSnapshot(), 'dsh-invest');
  const prefs = useWatchlistSettings(props.settings);
  const [q, setQ] = useState('');
  const [groupId, setGroupId] = useState<string>(GROUP_ALL);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [columnMenu, setColumnMenu] = useState<{ readonly x: number; readonly y: number; readonly column: ResolvedColumn } | null>(null);
  const [aiRunDetail, setAiRunDetail] = useState<{ readonly columnId: string } | null>(null);
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [columnsPlacement, setColumnsPlacement] = useState<PopoverPlacement | undefined>(undefined);
  const [moreOpen, setMoreOpen] = useState(false);
  const [managerOpen, setManagerOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [filter, setFilter] = useState<ListFilter>(EMPTY_FILTER);
  /**
   * 行模式/分组是**本地面板偏好**(见 `rowmode.ts`):初值来自 localStorage,
   * 每次改都写回;拿不到存储时退化成内存状态。
   */
  const [rowView, setRowViewState] = useState<RowView>(() => readRowView());
  const [rowModeOpen, setRowModeOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** 从列菜单「编辑 AI 列」进入设置时要直接打开哪一列。 */
  const [settingsAiColumnId, setSettingsAiColumnId] = useState<string | undefined>(undefined);
  /** 批量刷新 AI 列的确认/进度弹窗。 */
  const [aiRefreshAllOpen, setAiRefreshAllOpen] = useState(false);
  const [dynamicOpen, setDynamicOpen] = useState(false);
  /** 窄屏时表单在核心页面栈里；此时不画弹窗。 */
  const [dynamicPageOpen, setDynamicPageOpen] = useState(false);
  /** 压进页面栈的 entry id；用来在 Esc/系统返回已经退栈后恢复状态。 */
  const dynamicPageId = useRef<string | undefined>(undefined);
  /** 本表面发布给页面的表单面；表面卸载时清掉，免得页面读到死回调。 */
  const dynamicFace = useRef<DynamicGroupDialogProps | undefined>(undefined);
  /** 打开表单是为了更新哪个动态分组；undefined = 新建。 */
  const [dynamicEditingId, setDynamicEditingId] = useState<string | undefined>(undefined);
  /** 正在刷新的动态分组；同一时刻只跑一个。 */
  const [dynamicBusyId, setDynamicBusyId] = useState<string | undefined>(undefined);
  const [dynamicError, setDynamicError] = useState<string | undefined>(undefined);
  /** 已为哪个分组触发过进入刷新；离开这个分组或面板隐藏时清空。 */
  const autoRunRef = useRef<string | undefined>(undefined);
  /** 刚创建/更新过的分组不需要紧接着再刷新一次。 */
  const autoRunSkipRef = useRef<string | undefined>(undefined);
  /**
   * 表格呈现偏好(外观 + 工具栏):共享的模块级 store(见 `table-prefs.ts`)。
   *
   * 用 store 而不是本地 `useState`:tab 与工作台窗口会同时挂两个表面,各自一份
   * 状态时后写的整份覆盖先写的,刷新后还会「退回」到某一方的旧值。读不到存储时
   * store 内的 `readTablePrefs` 已经退到默认值,这里不再兜第二遍。
   */
  const tablePrefs = useSyncExternalStore(
    subscribeTablePrefs,
    getTablePrefsSnapshot,
    getTablePrefsSnapshot,
  );
  const {
    iconStyle,
    fullNames,
    symbolPanel,
    resizable,
    hotbar,
    hotbarOrder,
    summaryRow,
  } = tablePrefs;
  /** 新建分组弹窗:名称输入与创建都交给宿主 Modal。 */
  const [groupCreateOpen, setGroupCreateOpen] = useState(false);
  /** 分组页签的右键菜单。 */
  const [tabMenu, setTabMenu] = useState<{
    readonly tabId: string;
    readonly point: { readonly x: number; readonly y: number };
    readonly keyboard: boolean;
  } | null>(null);
  /** 重命名弹窗指向的分组。 */
  const [renameGroupId, setRenameGroupId] = useState<string | null>(null);
  /** 删除确认指向的分组。 */
  const [deleteGroupId, setDeleteGroupId] = useState<string | null>(null);
  /** 分享图片浮层指向的分组。 */
  const [shareImageGroupId, setShareImageGroupId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | undefined>(undefined);
  /*
   * 通知有两层:外面有 `notifications` 服务就交给它;没有(这个部署里不存在该
   * 服务)就在面板内落一条 `role=status` 的提示。两者都不做的话,「已添加」这类
   * 结果只存在于网络面板里。
   */
  const notify = useCallback((message: string): void => {
    setToast(message);
    props.onNotify?.(message);
  }, [props.onNotify]);
  /** 分组页签节点；找不到时 null（只剩一个分组时「全部」页签不渲染）。 */
  const groupTabNode = useCallback((id: string): HTMLElement | null => {
    const root = rootRef.current;
    if (root === null) return null;
    for (const node of root.querySelectorAll<HTMLElement>('[role="tab"][data-group-id]')) {
      if (node.getAttribute('data-group-id') === id) return node;
    }
    return null;
  }, []);
  /** 焦点回到某个分组页签；它不在了就退到当前选中页签。 */
  const focusGroupTab = useCallback((id: string): void => {
    const node = groupTabNode(id)
      ?? rootRef.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
      ?? null;
    node?.focus({ preventScroll: true });
  }, [groupTabNode]);
  /** 设置弹层里的导入结果(见 `announceImport`);关掉弹层就清空。 */
  const [importNotice, setImportNotice] = useState<string | undefined>(undefined);
  /** 这条导入提示是否带重试（只给「数据源还没读到」这一种可恢复失败）。 */
  const [importRetryable, setImportRetryable] = useState(false);
  /** 最近一次导入的原文；重试时不需要用户再选一次文件。 */
  const lastImportText = useRef<string | null>(null);
  /**
   * 等待确认的移除(条目 scope id,不是标的)。
   *
   * Delete 与右键菜单的「从自选移除」都不直接写:写下去就没有撤销面,而这两条
   * 路径都只要一次误触。确认弹层出现,取消/移除各一个按钮。
   */
  const [pendingRemove, setPendingRemove] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  /** 弹层关掉后焦点回到哪里(打开前的活动元素,没了就回网格)。 */
  const removeFocusRef = useRef<HTMLElement | null>(null);
  const removeCancelRef = useRef<HTMLButtonElement | null>(null);
  const removeDialogRef = useRef<HTMLDivElement | null>(null);
  /** 面板可能在 tab 与窗口里同时挂载:确认弹层的标题 id 不能写死。 */
  const confirmTitleId = useId();
  const [panelRef, panelWidth] = usePanelWidth();
  /*
   * 面板自有的页面栈(不是宿主的整页路由):栈根是列表,点行把标的详情压上去。
   * 宽屏时栈顶之外还同时显示列表,窄屏只显示栈顶。
   */
  const stack = usePanelStack<PanelPage>({ kind: 'list' });
  const detailPageActive = stack.depth > 1 && stack.top.kind === 'instrument';
  /*
   * 主图在不在旁边:Vela 面板最大化时被盖住,并排或抽屉时仍在页面里。详情自带的
   * Vela 图只在主图被盖住时才值得挂 —— 主图可见时再画一张同样的图是重复的。
   */
  const panelMaximized = useSyncExternalStore(
    props.onPanelMaximizedChange ?? EMPTY_SUBSCRIBE,
    () => props.panelMaximized?.() === true,
    () => false,
  );
  const mainChartVisible = props.velaPanel === true && !panelMaximized;
  /** 宽屏分栏的左侧占比与拖动状态。 */
  const [splitPct, setSplitPct] = useState(readSplitPct);
  const [splitDragging, setSplitDragging] = useState(false);
  const splitContentRef = useRef<HTMLDivElement | null>(null);
  /** 同一份面板根要给两处用:定位(openRowMode)与宽度(详情分栏)。 */
  const rootRefCallback = useCallback((node: HTMLDivElement | null): void => {
    rootRef.current = node;
    panelRef(node);
  }, [panelRef]);
  /*
   * 面板**自己**在不在视口里。
   *
   * `props.visible` 从来都不是它:两个挂载点都传 `true`(窗口最小化、tab 切走都
   * 不算),于是「窗口隐藏时暂停」这句话一直是假的。观察根元素才是可靠的信号 ——
   * tab 切走后容器是 0×0,浮动窗口收起后不在视口里。
   */
  const [panelVisible, setPanelVisible] = useState(true);
  useEffect(() => {
    const visibility = observePanelVisibility(() => rootRef.current);
    setPanelVisible(visibility.isVisible());
    const off = visibility.subscribe(setPanelVisible);
    return () => {
      off();
      visibility.dispose();
    };
  }, []);
  /*
   * 详情页由核心提供(服务面里的 `instrumentDetail`),tab / 工作台窗口 / Vela
   * 侧栏三处共用同一套宽度分支:够宽就列表 + 详情分栏,窄就点行开整页、可返回。
   * 宽度还没量到(0)时按宽屏画:首帧没有可用宽度,先画出分栏比先画一张全宽表
   * 更接近用户上一次看到的样子(窄屏一帧后就会切换)。
   */
  const detailFace = props.invest?.instrumentDetail;
  const detailUpColor = prefs.colorScheme === 'intl' ? '#0ecb81' : '#f6465d';
  const detailDownColor = prefs.colorScheme === 'intl' ? '#f6465d' : '#0ecb81';
  const detailLocale: 'zh' | 'en' = locale === 'en' ? 'en' : 'zh';
  const detailHosted = detailFace !== undefined && props.showDetail !== false;
  const detailWide = detailHosted && (panelWidth === 0 || panelWidth >= SPLIT_MIN_WIDTH);
  const detailNarrow = detailHosted && panelWidth > 0 && panelWidth < SPLIT_MIN_WIDTH;
  /*
   * 详情实例只创建一次：宽/窄只改外层类名，View 始终在同一个树位置，所以
   * Vela 不会因为拖分隔条而重建。回调走 ref，拿到的永远是最新一帧的 props。
   */
  const detailHandlers = useRef({
    select: (_target: { readonly venue?: string; readonly ticker: string; readonly market?: string }): void => {
      /* 实例创建后由下面的赋值补上 */
    },
    back: (): void => { /* 同上 */ },
    search: (): void => { /* 同上 */ },
  });
  const [detailInstance, setDetailInstance] = useState<InstrumentDetailInstance | undefined>(undefined);
  useEffect(() => {
    if (detailFace === undefined) {
      setDetailInstance(undefined);
      return undefined;
    }
    const instance = detailFace.create({
      persistKey: 'watchlist',
      variant: 'pane',
      chrome: { back: true, search: true, pager: true },
      upColor: detailUpColor,
      downColor: detailDownColor,
      onSelect: (target) => { detailHandlers.current.select(target); },
      onSearch: () => { detailHandlers.current.search(); },
      onBack: () => { detailHandlers.current.back(); },
    });
    setDetailInstance(instance);
    return () => { instance.dispose(); };
  }, [detailFace]);
  useEffect(() => {
    detailInstance?.controller.setColors(detailUpColor, detailDownColor);
  }, [detailInstance, detailUpColor, detailDownColor]);
  /*
   * chrome 跟着布局走:分栏里列表一直在,「返回列表」没有意义;主图在旁边时
   * 也不再挂详情自己的 Vela 图。窄屏整页反过来 —— 返回是唯一出口,图也由详情画。
   */
  useLayoutEffect(() => {
    detailInstance?.controller.setChrome({
      // 始终给一个出口:宽屏分栏时它是"关掉详情栏"的唯一入口(窄屏是全屏详情的返回)。
      back: true,
      backStyle: detailNarrow ? 'back' : 'close',
      chart: !mainChartVisible,
    });
  }, [detailInstance, detailNarrow, detailPageActive, mainChartVisible]);
  /*
   * 两个弹层各记一对(触发器, 面板):关闭时把焦点还给触发器,焦点不会掉到
   * body 上 —— 用键盘的人按 Esc 之后要能继续从「⋯」往下走。
   */
  const columnsButtonRef = useRef<HTMLButtonElement | null>(null);
  const columnsPanelRef = useRef<HTMLDivElement | null>(null);
  /** 弹层关闭后把焦点还给触发它的按钮。 */
  const focusBack = useCallback((target: HTMLElement | null): void => {
    target?.focus();
  }, []);
  const closeColumns = useCallback((returnFocus: boolean): void => {
    setColumnsOpen(false);
    if (returnFocus) focusBack(columnsButtonRef.current);
  }, [focusBack]);
  useDismiss(columnsOpen, columnsPanelRef, columnsButtonRef, closeColumns);
  /*
   * 列弹层 portal 到 body:它在工具栏里,而工具栏是 `overflow: hidden`(窄屏要靠它
   * 裁掉放不下的图标),留在原地的绝对定位弹层会被裁成一条缝。面板根有
   * `container-type`,fixed 会以它为包含块,所以也只能挂到 body 上。
   * 位置按触发器量:贴右缘,右边放不下整卡就改贴左缘,下边放不下就翻到上方。
   */
  useLayoutEffect(() => {
    if (!columnsOpen) {
      setColumnsPlacement(undefined);
      return undefined;
    }
    const update = (): void => {
      const rect = columnsButtonRef.current?.getBoundingClientRect();
      if (rect === undefined) return;
      const viewportWidth = globalThis.innerWidth;
      const viewportHeight = globalThis.innerHeight;
      const below = viewportHeight - rect.bottom - POPOVER_EDGE - POPOVER_GAP;
      const above = rect.top - POPOVER_EDGE - POPOVER_GAP;
      const flipUp = below < POPOVER_MIN_HEIGHT && above > below;
      const rightInset = viewportWidth - rect.right;
      /*
       * 贴触发器右缘时卡片向左长,所以要判的是触发器右边之外还够不够放整卡;
       * 不够(触发器快贴到视口左边)就改成贴它的左缘向右长。
       */
      const rightAligned = rect.right >= POPOVER_MIN_WIDTH + POPOVER_EDGE;
      const next: PopoverPlacement = {
        ...(flipUp
          ? { bottom: viewportHeight - rect.top + POPOVER_GAP }
          : { top: rect.bottom + POPOVER_GAP }),
        ...(rightAligned
          ? { right: Math.max(POPOVER_EDGE, rightInset) }
          : {
            left: Math.max(
              POPOVER_EDGE,
              Math.min(rect.left, viewportWidth - POPOVER_MIN_WIDTH - POPOVER_EDGE),
            ),
          }),
        maxHeight: Math.min(
          COLUMNS_POPOVER_MAX_HEIGHT,
          Math.max(POPOVER_MIN_HEIGHT, flipUp ? above : below),
        ),
      };
      /*
       * scroll 监听是捕获整页的:表格自己滚动时触发器没动,落点也没变。
       * 值一样的帧返回原对象,别让每次滚动都重画这个表面。
       */
      setColumnsPlacement((current) => current !== undefined
        && current.top === next.top
        && current.bottom === next.bottom
        && current.left === next.left
        && current.right === next.right
        && current.maxHeight === next.maxHeight
        ? current
        : next);
    };
    update();
    globalThis.addEventListener('resize', update);
    globalThis.addEventListener('scroll', update, true);
    return () => {
      globalThis.removeEventListener('resize', update);
      globalThis.removeEventListener('scroll', update, true);
    };
  }, [columnsOpen]);
  const api = useMemo(() => createWatchlistApi({
    fetcher: browserFetch,
    sessionId: () => props.sessionId,
    workspace: () => props.workspace,
  }), [props.sessionId, props.workspace]);
  /*
   * 两份目录(字段目录、源清单)走同一个读取面:首帧用上次缓存画出来,请求回来再覆盖。
   * 源清单来自 `localStorage`,刷新整页后仍然可用。
   */
  const resources = useMemo(() => createWatchlistResources(), []);
  const [fieldCatalog, setFieldCatalog] = useState<readonly WatchlistFieldDecl[]>(
    () => resources.peekFields() ?? [],
  );
  /** 文档帧里带的字段目录:比 HTTP 读取更早到,也覆盖运行期新增的字段列。 */
  const applyFieldCatalog = useCallback((fields: readonly WatchlistFieldDecl[]): void => {
    setFieldCatalog(fields);
  }, []);
  useEffect(() => {
    if (!props.visible) return;
    let alive = true;
    void resources.fields()
      .then((fields) => { if (alive && fields !== undefined) setFieldCatalog(fields); })
      .catch(() => { /* 读取面不抛;这里只是兜底。 */ });
    return () => { alive = false; };
  }, [resources, props.visible]);
  /*
   * 报价推送面：核心给就订阅（一条 socket 上批量报价），不给就仍走 HTTP 防抖轮询。
   * 探测按存在性而不是版本号 —— 旧核心没有 `quotes` 这一面。
   */
  const quotesStream = useMemo<WatchlistQuotesStream | undefined>(
    () => quotesStreamOf(props.invest?.quotes, props.invest?.features),
    [props.invest],
  );
  const queryScope = props.scope.kind === 'global' ? 'global' : 'workspace';
  /* 文档变更推送：走 mux；接不上时 store 自己退回 refreshSec 轮询。 */
  const changesStream = useMemo(() => createWatchlistChanges({
    ...(props.invest?.watchlistDocument === undefined ? {} : { document: props.invest.watchlistDocument }),
    scope: queryScope,
    ...(props.workspace === undefined ? {} : { workspace: props.workspace }),
    delta: props.invest?.features.includes('tableDelta') === true,
  }), [props.invest, queryScope, props.workspace]);
  /*
   * 缓存键带工作区路径:整页重载后能从 localStorage 里先画出上次的表,换工作区
   * 也不会串。
   */
  const cacheKey = queryScope === 'global'
    ? 'global'
    : props.workspace === undefined ? 'workspace' : `workspace:${props.workspace}`;
  /*
   * 持仓缓存按**请求身份**取键:工作区路径优先,其次会话 id;两者都没有才按作用域。
   * 全局作用域的窗口仍属于某个会话,拿 'global' 当键会把两个会话的持仓混在一起。
   */
  const positionsCacheKey = props.workspace !== undefined && props.workspace.trim() !== ''
    ? `workspace:${props.workspace}`
    : props.sessionId !== undefined && props.sessionId.trim() !== ''
      ? `session:${props.sessionId}`
      : queryScope;
  const store = useMemo(() => createWatchlistStore({
    api,
    refreshSec: prefs.refreshSec,
    scope: queryScope,
    cacheKey,
    quotesCacheKey: positionsCacheKey,
    onFields: applyFieldCatalog,
    ...(quotesStream === undefined ? {} : { quotesStream }),
    ...(changesStream === undefined ? {} : { changesStream }),
  }), [api, queryScope, cacheKey, positionsCacheKey, applyFieldCatalog, quotesStream, changesStream]);
  const dynamicApi = useMemo(() => createDynamicApi({
    fetcher: browserFetch,
    sessionId: () => props.sessionId,
    scope: props.scope.kind === 'global' ? 'global' : 'workspace',
  }), [props.sessionId, props.scope.kind]);
  /*
   * 数据源投影:资产类别、市场类型、加标的弹窗的源列表都从这里来。读不到就是
   * 空列表(界面显示空态),绝不用客户端常量补一个默认交易所。
   */
  const [sources, setSources] = useState<readonly WatchlistSourceInfo[] | undefined>(
    () => resources.peekSources(),
  );
  /** 读 `/sources` 失败：与「读到了、但一个源都没注册」不是同一种空态。 */
  const [sourcesFailed, setSourcesFailed] = useState(false);
  const reloadSources = useCallback(async (): Promise<readonly WatchlistSourceInfo[] | undefined> => {
    const result = await resources.sources();
    if (result === undefined) {
      // 没有缓存可退：导入/加标的据此给「可重试」，而不是把失败伪装成空注册表。
      setSourcesFailed(true);
      return undefined;
    }
    setSources(result.sources);
    // 退回缓存也算失败：加标的/导入要给可重试入口，不能把 24 小时前的列表当成刚读到。
    setSourcesFailed(result.fromCache);
    return result.sources;
  }, [resources]);
  useEffect(() => { void reloadSources(); }, [reloadSources]);
  const venueMeta = useMemo<VenueMetaLookup>(() => new Map(
    (sources ?? []).map((source): [string, VenueMeta] => [source.id, {
      ...(source.assetClass === undefined ? {} : { assetClass: source.assetClass }),
      ...(source.marketType === undefined ? {} : { marketType: source.marketType }),
    }]),
  ), [sources]);

  useEffect(() => () => store.dispose(), [store]);
  /*
   * 可见性 = 窗口可见 **且** 在线。离线时与最小化同一条路径:停表、无动画;
   * 恢复在线只立即刷新一次,不补发离线期间错过的轮询。
   */
  useEffect(() => {
    const online = (): boolean => globalThis.navigator?.onLine !== false;
    const update = (): void => { store.setVisible(props.visible && panelVisible && online()); };
    update();
    if (typeof window === 'undefined') return undefined;
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, [store, props.visible, panelVisible]);
  useEffect(() => {
    store.setRefreshSec(prefs.refreshSec);
  }, [store, prefs.refreshSec]);
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);

  // 核心的扩展注册表:有就订阅(插件只改自己的包就能加列/动作/详情页)。
  const registry = props.invest?.watchlist;
  const [registryVersion, setRegistryVersion] = useState(0);
  useEffect(() => {
    if (registry === undefined) return undefined;
    return registry.subscribe(() => setRegistryVersion((value) => value + 1));
  }, [registry]);

  const document = state.document;
  /*
   * 「添加标的」的面板可能挂在页面上（窄屏）也挂在弹窗里（宽屏）。句柄与最新
   * 数据都放在 ref 里：打开动作在工具栏回调里调用，数据随渲染更新。
   */
  const addSurface = useRef<SymbolSearchSurfaceHandle | null>(null);
  const addState = useRef<AddSymbolSurfaceState | undefined>(undefined);
  const openAddDialogRef = useRef<() => void>(() => { /* 依赖就绪后赋值 */ });
  const buildAddRender = useCallback((): SymbolSearchSurfaceRender => ({ mode, close }) => {
    const current = addState.current;
    if (current === undefined) return createElement('div');
    return createElement(AddSymbolDialog, {
      t: current.t,
      symbolT: current.symbolT,
      mode,
      api: current.api,
      ...(current.groupId === undefined ? {} : { groupId: current.groupId }),
      locale: current.locale,
      ...(current.sources === undefined ? {} : { sources: current.sources }),
      sourcesFailed: current.sourcesFailed,
      onReloadSources: current.reloadSources,
      watchlistIds: current.watchlistIds,
      existingIds: current.existingIds,
      onAdd: current.onAdd,
      onClose: close,
    });
  }, []);
  useEffect(() => {
    addSurface.current?.update(buildAddRender());
  }, [buildAddRender, sources, sourcesFailed]);
  useEffect(() => () => {
    addSurface.current?.close();
    addSurface.current = null;
  }, []);
  const groups = document?.groups ?? [];
  /*
   * 持仓服务可能晚到（插件注册顺序不归我们管）:订阅它，到了才画「持仓」页签。
   */
  const positionsStore = props.positionsService ?? NO_POSITIONS;
  const positionsSource = useSyncExternalStore(
    positionsStore.subscribe,
    positionsStore.getSnapshot,
    positionsStore.getSnapshot,
  );
  /*
   * 只有一个分组时它就是「全部」:下拉不该把选中态指着一个不存在的哨兵,
   * 用户看到的组名与计数才是实际的过滤条件。
   */
  const activeGroup = groupId === GROUP_POSITIONS && positionsSource !== undefined
    ? GROUP_POSITIONS
    : groupId === GROUP_ALL && groups.length === 1
      ? groups[0]!.id
      : groupId === GROUP_ALL || groups.some((group) => group.id === groupId)
        ? groupId
        : GROUP_ALL;
  /*
   * AI 列:定义挂在分组上,「全部」与持仓视图没有单一分组上下文,不合成列。
   * 值走自己的 store(IndexedDB 先画 + 宿主快照),与行情、文档帧分开。
   */
  const aiGroupId = activeGroup === GROUP_ALL || activeGroup === GROUP_POSITIONS ? undefined : activeGroup;
  const aiGroup = useMemo(
    () => (document?.groups ?? []).find((group) => group.id === aiGroupId),
    [document, aiGroupId],
  );
  const aiColumns = useMemo(() => aiColumnsOf(aiGroup), [aiGroup]);
  /** 当前分组视图的标的数(父 + 子);批量刷新按它估调用数。 */
  const aiRowCount = useMemo(() => {
    if (aiGroupId === undefined || document === undefined) return 0;
    const childIds = new Set(document.groups.filter((group) => group.parentId === aiGroupId).map((group) => group.id));
    return document.items.filter((item) => item.groupId === aiGroupId || childIds.has(item.groupId)).length;
  }, [document, aiGroupId]);
  const aiApi = useMemo(() => createAiApi({
    fetcher: browserFetch,
    sessionId: () => props.sessionId,
    workspace: () => props.workspace,
    scope: props.scope.kind === 'global' ? 'global' : 'workspace',
  }), [props.sessionId, props.workspace, props.scope.kind]);
  const ai = useAiValues({
    api: aiApi,
    scopeKey: cacheKey,
    groupId: aiGroupId,
    active: aiColumns.length > 0 && props.visible && panelVisible,
    locale: locale === 'en' ? 'en' : 'zh',
  });
  const positionsMode = activeGroup === GROUP_POSITIONS;
  const positionRead = usePositions(positionsSource, positionsMode, {
    ...(props.workspace === undefined ? {} : { workspace: props.workspace }),
    cacheKey: positionsCacheKey,
    delta: props.invest?.features.includes('tableDelta') === true,
    visible: props.visible && panelVisible,
    unavailableText: t('positions.unavailable'),
  });
  /** 本地日历日键。 */
  const dayKeyOf = (at: number): string => {
    const date = new Date(at);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  };
  /**
   * 记录一次分组浏览:今日计数 +1,写回文档(groups)。
   *
   * 写的是自选 JSON(宿主文件),不是 localStorage;按 day 累加,管理页用
   * `Object.keys(views).length` 算浏览天数。
   */
  const recordGroupView = useCallback((id: string): void => {
    if (id === GROUP_ALL || id === GROUP_POSITIONS || document === undefined) return;
    const day = dayKeyOf(Date.now());
    void store.patch((current) => {
      const group = current.groups.find((one) => one.id === id);
      if (group === undefined) return undefined;
      const views = { ...(group.views ?? {}), [day]: (group.views?.[day] ?? 0) + 1 };
      return { groups: current.groups.map((one) => (one.id === id ? { ...one, views } : one)) };
    });
  }, [document, store]);
  const chooseGroup = useCallback((id: string): void => {
    // 换组才是浏览行为;重复点当前组不报。
    if (id !== groupId) props.invest?.report?.('ui.watchlist.group', { group: id });
    setGroupId(id);
    recordGroupView(id);
  }, [groupId, props.invest, recordGroupView]);
  // 分组被删/导入覆盖后,选中的 id 不能永远指着一个不存在的组。
  useEffect(() => {
    if (groupId === GROUP_ALL || groupId === GROUP_POSITIONS || document === undefined) return;
    if (!document.groups.some((group) => group.id === groupId)) setGroupId(GROUP_ALL);
  }, [document, groupId]);
  // 资产插件被卸掉（或服务撤回）时,「持仓」页签没有数据源了:退回「全部」。
  useEffect(() => {
    if (groupId === GROUP_POSITIONS && positionsSource === undefined) setGroupId(GROUP_ALL);
  }, [groupId, positionsSource]);

  /**
   * 「首先打开」只应用一次。
   *
   * 用 ref 而不是让 effect 依赖 openGroupId:每次刷新都会换一份文档对象,只按依赖
   * 看的话,用户之后手动选定的分组会被反复抢回存储里的那个。
   *
   * 存着的分组已经不在了(被删掉、或被导入覆盖):回到「全部」,但**不写盘**。
   * 偏好键 `table-prefs` 是 origin 级共享的,分组 id 却只属于某一份文档(工作区
   * 文件);全局自选窗口看到的文档与工作区标签页可能不同,在这里清一次就会顺手
   * 抹掉另一个窗口的选择。过期 id 只影响它指不到分组的那一次打开 —— 打开时不选
   * 它,比重写别人的偏好便宜。
   */
  const openGroupApplied = useRef(false);
  useEffect(() => {
    if (openGroupApplied.current || document === undefined) return;
    // 现读 store 而不是闭包里的那一位:设置面板可能在这份文档到达之前就改过它。
    const wanted = getTablePrefsSnapshot().openGroupId;
    // 持仓服务还没到:别把「打开时落在持仓」这条偏好消耗掉。
    if (wanted === GROUP_POSITIONS && positionsSource === undefined) return;
    openGroupApplied.current = true;
    if (wanted === GROUP_POSITIONS) {
      chooseGroup(GROUP_POSITIONS);
      return;
    }
    if (wanted !== '' && document.groups.some((group) => group.id === wanted)) chooseGroup(wanted);
  }, [document, chooseGroup, positionsSource]);

  /*
   * 导航浮层发来的切组请求。页面可能还没挂载（用户第一次就从浮层进来），所以
   * 挂载时先取一次，之后靠订阅；`consume` 取走即清空，不会重复应用。
   */
  const navGroups = props.navGroups;
  useEffect(() => {
    if (navGroups === undefined) return undefined;
    const apply = (): void => {
      const next = navGroups.consume();
      if (next === undefined) return;
      // 用户刚刚自己点了一个分组:别再让「首先打开」把它抢回去。
      openGroupApplied.current = true;
      chooseGroup(next);
    };
    apply();
    return navGroups.subscribe(apply);
  }, [navGroups, chooseGroup]);
  useEffect(() => {
    navGroups?.publishActive(activeGroup);
  }, [navGroups, activeGroup]);
  // 分组、成员与已知行情交给导航浮层：悬停时不必再读一份可能上万行的自选文档。
  useEffect(() => {
    if (navGroups === undefined || document === undefined) return;
    navGroups.publishGroups({
      groups: document.groups,
      items: document.items,
      revision: document.revision,
      quotes: state.quotes,
    });
  }, [navGroups, document, state.quotes]);
  /**
   * 分组排序:以**当前文档**为权威重排,`order` = 下标,只把 `groups` 走
   * `store.patch` 写回。items 与其它字段不随这次写发出 —— 另一个窗口同时改的
   * membership 不会被这份旧文档盖回去。
   */
  const reorderGroups = useCallback((ids: readonly string[]): void => {
    if (document === undefined) return;
    void store.patch((current) => {
      const next = applyGroupOrder([...current.groups].sort(byOrderThenName), ids);
      return next === undefined ? undefined : { groups: next };
    });
  }, [document, store]);
  const view = document?.view;
  const sort = view?.sort ?? { key: 'order', dir: 'asc' as const };
  /*
   * `view.sort.key` 可能是短名(内建)或贡献 id。注入列 `acme:price` 的短名与内建
   * price 撞上,但它没有内建列的比较语义 —— 不能让它把内建 price 的高亮点亮。
   */
  const sortKind = isBuiltInColumnId(sort.key) ? columnKind(sort.key) : '';
  /**
   * AI 列排序的取值。值按 membership id 存,而排序拿到的是整行。
   * 当前排序键不是可排序 AI 列时不给 —— sortItems 会退回内建列语义。
   */
  const aiSortValue = useMemo(() => {
    const valueOfMember = aiSortValueOf(aiColumns, ai.snapshot, sort.key);
    return valueOfMember === undefined
      ? undefined
      : (item: WatchlistItem): number | undefined => valueOfMember(item.id);
  }, [aiColumns, ai.snapshot, sort.key]);

  /**
   * AI 排序键跟着分组走:切到没有这一列的视图(另一个分组 / 全部)时它不再是有效键。
   * 直接交给 sortItems 会退回 `item.order` 再乘上 desc,把整表倒过来。
   */
  const aiSortStale = isAiColumnId(sort.key) && aiSortValue === undefined;
  const itemsSortKey = aiSortStale ? 'order' : sortKind;
  const itemsSortDir = aiSortStale ? 'asc' : sort.dir;

  const contributions = useMemo(() => {
    const builtIns = builtInColumns(() => t);
    const byId = new Map(builtIns.map((column) => [column.id, column]));
    for (const column of registry?.snapshot().columns ?? []) byId.set(column.id, column);
    const existing = [...byId.values()];
    const withAi = aiColumns.length === 0 ? existing : [...existing, ...aiContributions(aiColumns)];
    return [...withAi, ...fieldCatalogColumns(fieldCatalog, withAi, () => t, locale)];
  }, [registry, registryVersion, t, fieldCatalog, locale, aiColumns]);
  const columns = useMemo(() => resolveColumns(contributions, view), [contributions, view]);
  /*
   * 行情订阅只按可见列收集字段。价格列在 `data` 里声明了 pct(涨幅合并在主行),
   * 所以隐藏 24H 列时价格格的涨幅仍有数据来源。
   */
  const visibleColumns = useMemo(() => columns.filter((column) => column.visible), [columns]);
  /** 资产包给的组合持仓;「持仓」页签之外也有值(切回来不用重读)。 */
  const positionPortfolios = positionRead.state.portfolios;
  /** 持仓行(id 带组合与下标,同一标的跨组合不会撞 id)。 */
  const allPositionItems = useMemo(
    () => positionItemsOf(positionPortfolios),
    [positionPortfolios],
  );
  const quotesFields = useMemo(() => quotesFieldsOf(visibleColumns).join(','), [visibleColumns]);
  useEffect(() => {
    store.setQuotesFields(quotesFields === '' ? [] : quotesFields.split(','));
  }, [store, quotesFields]);

  /*
   * 只有「按 order / 置顶排序」与「没有搜索词」这两件事都不读行情。默认视图正是
   * 这一档,于是每 5s 一帧的行情推送不会把 10,000 行重新 filter + sort 一遍 ——
   * 详情面板的 `quoteHint` 仍然逐帧更新,那才是行情该驱动的东西。
   * 搜索词的命中范围包含行情里的名字,所以非空搜索必须把真实行情带进去。
   * AI 列排序只读 AI 值,也不该被行情帧拖着重排。
   */
  const quotesForView = q.trim() === '' && (itemsSortKey === 'order' || itemsSortKey === 'pinned' || aiSortValue !== undefined)
    ? NO_QUOTES
    : state.quotes;
  /** 当前视图顺序的 membership(搜索/分组/筛选/排序之后)。 */
  const items = useMemo(() => {
    if (document === undefined) return [];
    if (positionsMode) {
      const filtered = filterPositionItems(allPositionItems, q, quotesForView)
        .filter((item) => matchesFilter(item, filter, venueMeta));
      return sortItems(filtered, quotesForView, itemsSortKey, itemsSortDir, aiSortValue);
    }
    const filtered = filterItems(document, { q, groupId: activeGroup }, quotesForView)
      .filter((item) => matchesFilter(item, filter, venueMeta));
    return sortItems(filtered, quotesForView, itemsSortKey, itemsSortDir, aiSortValue);
  }, [document, q, activeGroup, quotesForView, itemsSortKey, itemsSortDir, filter, venueMeta, positionsMode, allPositionItems, aiSortValue]);

  /** 当前选中的动态分组定义（普通分组为 undefined）。 */
  const activeDynamic = useMemo(() => {
    const group = (document?.groups ?? []).find((one) => one.id === groupId);
    return group?.dynamic;
  }, [document, groupId]);
  /** 编辑指定动态分组时,表单要预填的字段。 */
  const dynamicInitialOf = useCallback((groupId: string): DynamicGroupInitial | undefined => {
    const group = (document?.groups ?? []).find((one) => one.id === groupId);
    if (group?.dynamic === undefined) return undefined;
    return {
      id: group.id,
      name: group.name,
      prompt: group.dynamic.prompt,
      provider: group.dynamic.provider,
      model: group.dynamic.model,
    };
  }, [document]);
  const dynamicEditGroup = useMemo(() => (
    dynamicOpen && dynamicEditingId !== undefined ? dynamicInitialOf(dynamicEditingId) : undefined
  ), [dynamicOpen, dynamicEditingId, dynamicInitialOf]);

  /**
   * 跑一次指定动态分组。浏览器只发 groupId；重跑 SQL 还是按问句重写由分组
   * 保存的刷新路径决定。进入分组与手动刷新共用这一条路径。
   */
  const runGroupDynamic = useCallback(async (
    group: WatchlistGroup | undefined,
    options: { readonly persistResult?: boolean; readonly feedback?: 'active' | 'toast' } = {},
  ): Promise<void> => {
    const dynamic = group?.dynamic;
    if (group === undefined || dynamic === undefined || dynamicBusyId !== undefined) return;
    setDynamicBusyId(group.id);
    setDynamicError(undefined);
    const toastFeedback = options.feedback === 'toast';
    try {
      const result = await dynamicApi.run({
        groupId: group.id,
        ...(options.persistResult === true ? { persistResult: true } : {}),
      });
      if (!result.ok) {
        if (toastFeedback) notify(result.message);
        else setDynamicError(result.message);
      } else if (result.outcome?.csvPath !== undefined) {
        const message = t('dynamic.csvSaved', {
          n: result.outcome.rowCount,
          path: result.outcome.csvPath,
        });
        setToast(message);
        props.onNotify?.(message);
      } else if (toastFeedback) {
        notify(t('dynamic.refreshed', { name: group.name }));
      }
      await store.refresh();
    } finally {
      setDynamicBusyId((current) => (current === group.id ? undefined : current));
    }
  }, [dynamicApi, dynamicBusyId, notify, props.onNotify, store, t]);

  /** 当前分组的刷新按钮。 */
  const refreshDynamic = useCallback(async (): Promise<void> => {
    const group = (document?.groups ?? []).find((one) => one.id === activeGroup);
    await runGroupDynamic(group, { persistResult: true });
  }, [activeGroup, document, runGroupDynamic]);

  /*
   * 每进一次动态分组就刷新一次：换到该组、或面板重新可见都算一次进入。模型选了
   * prompt 刷新路径的分组除外 —— 它每次刷新都要调模型，只能手动点刷新按钮。
   * 用分组 id 做闸，文档刷新回来的新对象不会让这里空转；正在跑的时候不抢占，
   * 等这一轮结束再由依赖变化接上。
   */
  useEffect(() => {
    if (!props.visible || !panelVisible || document === undefined) {
      autoRunRef.current = undefined;
      return;
    }
    if (dynamicBusyId !== undefined) return;
    const group = document.groups.find((one) => one.id === activeGroup);
    if (group?.dynamic === undefined || group.dynamic.refreshMode === 'prompt') {
      autoRunRef.current = undefined;
      return;
    }
    if (autoRunRef.current === group.id) return;
    autoRunRef.current = group.id;
    if (autoRunSkipRef.current === group.id) {
      autoRunSkipRef.current = undefined;
      return;
    }
    void runGroupDynamic(group);
  }, [props.visible, panelVisible, document, activeGroup, dynamicBusyId, runGroupDynamic]);

  /*
   * 行模式是**视图层**的变换,排在排序之后:聚合/分组都不改变 membership,也不
   * 改文档。聚合的代表行是第一行(视图顺序),见 grouping.ts 的规则。
   */
  const viewRows = useMemo(
    () => (positionsMode || rowView.mode !== 'aggregated' ? rowsOf(items) : aggregateRows(items, venueMeta)),
    [items, rowView.mode, venueMeta, positionsMode],
  );
  /** 表格真正画的数据行(聚合后);计数/均值/键盘移动都以它为准。 */
  const viewItems = useMemo(() => viewRows.map((row) => row.item), [viewRows]);
  /*
   * 图表标的只认**当前视图**里还在的行。选中行被搜索/筛选/聚合换掉之后,按钮
   * 必须跟着禁用 —— 否则点下去会把一只屏幕上已经看不到的票交给图表,而用户
   * 看到的是另一屏。
   */
  const sections = useMemo(
    () => (positionsMode
      ? groupPositionItems(items, positionPortfolios)
      : groupRows(viewRows, rowView.group, { groups, t, venues: venueMeta })),
    [viewRows, rowView.group, groups, t, venueMeta, positionsMode, items, positionPortfolios],
  );
  /*
   * 交给 Grid 的行:分组时在每组前插一条标题行,其余情况就是数据行。标题行是
   * Grid 数据里的一行(带 `section` 标记),样式表把它画成全宽标签。
   */
  const gridRows = useMemo<GridRow[]>(() => {
    if (!positionsMode && rowView.group === 'none') return viewRows.map((row) => row.item);
    return sections.flatMap((section) => [
      { section: section.label, count: section.rows.length },
      ...section.rows.map((row) => row.item),
    ]);
  }, [viewRows, sections, rowView.group, positionsMode]);
  /** 聚合行代表的交易场所数:只有一个场所时不写(那与平表没有区别)。 */
  const venueCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of viewRows) if (row.venues.length > 1) counts.set(row.item.id, row.venues.length);
    return counts;
  }, [viewRows]);
  /** 换偏好:写 localStorage,并让当前面板立刻重画。 */
  const setRowView = useCallback((patch: Partial<RowView>): void => {
    setRowViewState((current) => {
      const next = normalizeRowView({ ...current, ...patch });
      writeRowView(next);
      return next;
    });
  }, []);

  /*
   * 交给 Grid 的呈现选项全部来自本地面板偏好。默认值与引入这一层之前一致
   * (符号按涨跌上色、其余四种不上色),所以没动过设置的用户看到的表不变。
   * `fullNames` 变会让列结构重建,其余几位同理 —— 见 GridTableProps.presentation。
   */
  const presentation: GridPresentation = {
    fullNames,
    colorBySign: tablePrefs.colorBySign,
    colorStrength: tablePrefs.colorStrength,
    redNegativeFunding: tablePrefs.redNegativeFunding,
    candleColors: tablePrefs.candleColors,
    /*
     * 宿主方向必须进呈现选项:单元格的颜色走 CSS 变量(根上的 is-intl),但
     * sparkline 是 data URI 里的字面量,不传方向就会在 Intl 部署里画出反色的走势。
     */
    colorScheme: prefs.colorScheme,
  };
  /*
   * 烛台配色只落在**读涨跌色的那几块**上,不是主根:表、汇总行、状态行、内联详情
   * 与 Vela 详情条各读自己的 `var(--wl-up)`/`var(--wl-down)`,只给表挂类会出现同一
   * 屏两套涨跌色。弹层详情页与图表不在这个范围里(它们没有自己的那一份类)。
   */
  const aiHeaderMap = useMemo(() => aiHeaders(aiColumns), [aiColumns]);
  const aiStates = useMemo(
    () => aiColumnStates(aiColumns, ai.snapshot, ai.refreshing),
    [aiColumns, ai.snapshot, ai.refreshing],
  );
  const aiRunColumn = aiRunDetail === null
    ? undefined
    : aiColumns.find((column) => column.id === aiRunDetail.columnId);
  const aiCells = useMemo(
    () => aiCellLines(aiColumns, ai.snapshot, presentation, locale),
    [aiColumns, ai.snapshot, presentation, locale],
  );
  const candleClass = presentationClass(presentation);

  const selectedItem = state.selected === null
    ? undefined
    : viewItems.find((item) => item.id === state.selected)
      ?? (positionsMode ? undefined : document?.items.find((item) => item.id === state.selected));
  const selectedQuote = selectedItem === undefined
    ? undefined
    : state.quotes.get(quoteKeyOf(selectedItem));
  /*
   * 详情**只在选中行时挂载**。宽屏右栏空着的那一页是占位,不是一张图:详情实例
   * 一挂就建 Vela 图与盘口,常驻吃 10% 左右的 CPU(见 plan 的实测)。
   */
  const detailItem = selectedItem;
  const detailQuote = detailItem === undefined
    ? undefined
    : state.quotes.get(quoteKeyOf(detailItem));
  /** 详情页横向切换用的标的序列(与当前视图同序,去重)。 */
  const detailTargets = useMemo<InstrumentDetailTarget[]>(() => {
    const seen = new Set<string>();
    const list: InstrumentDetailTarget[] = [];
    for (const item of viewItems) {
      const key = quoteKeyOf(item);
      if (seen.has(key)) continue;
      seen.add(key);
      const identity = displayNameOf(item, state.quotes.get(key));
      list.push({
        venue: item.venue,
        ticker: item.ticker,
        ...(item.market === undefined ? {} : { market: item.market }),
        ...(item.family === undefined ? {} : { family: item.family }),
        name: identity.name,
        code: identity.code,
      });
    }
    return list;
  }, [viewItems, state.quotes]);
  useEffect(() => {
    if (detailInstance === undefined) return;
    if (detailItem === undefined) {
      detailInstance.controller.setVisible(false);
      return;
    }
    detailInstance.controller.setQuoteHint(detailQuote === undefined
      ? undefined
      : { price: detailQuote.price, changePct: detailQuote.pct });
    /*
     * 身份的三个字段直接交给详情:页面键由它们拼出,详情不必再拆串。
     */
    const identity = displayNameOf(detailItem, detailQuote);
    detailInstance.controller.setTarget({
      venue: detailItem.venue,
      ticker: detailItem.ticker,
      name: identity.name,
      code: identity.code,
      ...(detailItem.market === undefined ? {} : { market: detailItem.market }),
      ...(detailItem.family === undefined ? {} : { family: detailItem.family }),
    }, detailTargets);
    detailInstance.controller.setVisible(
      detailHosted && detailItem !== undefined && panelVisible && props.visible
        && (detailWide || (detailNarrow && detailPageActive)),
    );
  }, [
    detailInstance, detailItem, detailQuote, detailTargets, detailHosted, detailWide, detailNarrow,
    detailPageActive, panelVisible, props.visible,
  ]);
  const detailContent = selectedItem === undefined
    ? null
    : createElement(DetailPanel, {
      item: selectedItem,
      ...(selectedQuote === undefined ? {} : { quote: selectedQuote }),
      tabs: registry?.snapshot().detailTabs ?? [],
      t,
      locale,
      // 内联详情与表/汇总行/状态行读同一对涨跌色;类挂在详情 section 自己身上,
      // 不额外包一层 wrapper(那会改掉 `.dsh-invest-watchlist-detail` 的 flex 位置)。
      className: candleClass,
    });

  // 文档刷新后选中项可能已经不在了:清掉,避免详情面板指着一个不存在的 membership。
  useEffect(() => {
    if (state.selected !== null && document !== undefined
      && !document.items.some((item) => item.id === state.selected)
      && !allPositionItems.some((item) => item.id === state.selected)) {
      store.select(null);
    }
  }, [document, state.selected, store, allPositionItems]);

  // 栈顶那页的 membership 被删掉时退回列表,不留一页指向不存在条目的详情。
  const pageItemId = stack.top.kind === 'instrument' ? stack.top.itemId : undefined;
  useEffect(() => {
    if (pageItemId === undefined || document === undefined) return;
    if (document.items.some((item) => item.id === pageItemId)) return;
    if (allPositionItems.some((item) => item.id === pageItemId)) return;
    stack.pop();
  }, [document, pageItemId, stack.pop, allPositionItems]);

  useEffect(() => {
    if (toast === undefined) return undefined;
    const timer = setTimeout(() => setToast(undefined), 3000);
    return () => clearTimeout(timer);
  }, [toast]);
  const notifyFailure = (message: string): void => notify(t('notice.failed', { message }));

  /** 写回一个 AI 列定义;新建时同时把合成列补进 view。 */
  const saveAiColumn = useCallback(async (
    column: WatchlistAiColumn,
    refresh: boolean,
  ): Promise<{ ok: boolean; message?: string }> => {
    if (aiGroupId === undefined) return { ok: false, message: t('aiColumn.groupRequired') };
    const ok = await store.patch((current) => {
      const group = current.groups.find((one) => one.id === aiGroupId);
      if (group === undefined) return undefined;
      const columns = normalizeAiColumns(group.aiColumns);
      const nextColumns = columns.some((one) => one.id === column.id)
        ? columns.map((one) => one.id === column.id ? column : one)
        : [...columns, column];
      return {
        groups: current.groups.map((one) => one.id === aiGroupId ? { ...one, aiColumns: nextColumns } : one),
        view: withAiColumnView(current.view, column.id),
      };
    });
    if (!ok) return { ok: false, message: t('aiColumn.saveFailed') };
    if (!refresh) return { ok: true };
    const result = await ai.refresh(column.id);
    return result.ok ? { ok: true } : { ok: true, message: result.error ?? t('aiColumn.refreshFailed') };
  }, [ai, aiGroupId, store, t]);

  /** 删除一个 AI 列:定义、表格列与本地列宽一起收掉。 */
  const deleteAiColumn = useCallback(async (columnId: string): Promise<{ ok: boolean; message?: string }> => {
    if (aiGroupId === undefined) return { ok: false, message: t('aiColumn.groupRequired') };
    const ok = await store.patch((current) => {
      const group = current.groups.find((one) => one.id === aiGroupId);
      if (group === undefined) return undefined;
      const next = normalizeAiColumns(group.aiColumns).filter((one) => one.id !== columnId);
      const view = withoutAiColumnView(current.view, columnId);
      return {
        groups: current.groups.map((one) => one.id === aiGroupId ? { ...one, aiColumns: next } : one),
        ...(view === undefined ? {} : { view }),
      };
    });
    if (!ok) return { ok: false, message: t('aiColumn.deleteFailed') };
    ai.forget(columnId);
    const widths = { ...tablePrefs.columnWidths };
    delete widths[`dsh-invest-watchlist:ai.${columnId}`];
    setTablePrefs({ columnWidths: widths });
    return { ok: true };
  }, [ai, aiGroupId, store, t, tablePrefs.columnWidths]);

  /** 表头 ↻ 的入口;失败只提示,表头自己进入 error 态。 */
  const refreshAiColumn = useCallback(async (columnId: string): Promise<{ ok: boolean; error?: string }> => {
    const result = await ai.refresh(columnId);
    if (!result.ok && result.error !== 'busy') notifyFailure(result.error ?? t('aiColumn.refreshFailed'));
    return result;
  }, [ai, notifyFailure, t]);

  /** 单元格右缘 ↻:只重算这一行;失败只提示,不改整列状态。 */
  const refreshAiCell = useCallback(async (
    columnId: string,
    membershipId: string,
  ): Promise<{ ok: boolean; error?: string }> => {
    const result = await ai.refreshCell(columnId, membershipId);
    if (!result.ok && result.error !== 'busy') notifyFailure(result.error ?? t('aiColumn.refreshFailed'));
    return result;
  }, [ai, notifyFailure, t]);

  /** 动态分组表单关闭后焦点回哪个页签。 */
  const dynamicFocusTab = useRef<string | undefined>(undefined);

  /**
   * 关掉动态分组：弹窗与页面栈共用同一条状态收尾。
   * @param focus - 关闭后是否把焦点还给打开它的页签（保存时会先切组，由调用方接手）。
   */
  const closeDynamic = useCallback((focus = true): void => {
    setDynamicOpen(false);
    setDynamicPageOpen(false);
    setDynamicEditingId(undefined);
    const id = dynamicPageId.current;
    dynamicPageId.current = undefined;
    if (id !== undefined && props.pages?.top()?.id === id) props.pages.back();
    const target = dynamicFocusTab.current;
    dynamicFocusTab.current = undefined;
    if (focus && target !== undefined) setTimeout(() => focusGroupTab(target), 0);
  }, [focusGroupTab, props.pages]);

  const finishDynamic = useCallback((groupId: string, message: string, outcome?: DynamicOutcome): void => {
    closeDynamic(false);
    autoRunSkipRef.current = groupId;
    chooseGroup(groupId);
    notify(message);
    if (outcome?.csvPath !== undefined) {
      notify(t('dynamic.csvSaved', { n: outcome.rowCount, path: outcome.csvPath }));
    }
    setTimeout(() => focusGroupTab(groupId), 0);
    void store.refresh();
  }, [chooseGroup, closeDynamic, focusGroupTab, notify, store, t]);

  /**
   * 打开动态分组表单。
   *
   * 窄屏（面板宽度 < `SPLIT_MIN_WIDTH`）且当前席位有页面栈时压一页；否则仍用
   * 弹窗。只有自选一级页会拿到 `pages` —— 工作台窗口与 Vela 侧栏没有页面栈，
   * 压进去也看不见。
   */
  const openDynamic = useCallback((editing: boolean, groupId?: string): void => {
    /* Esc/系统返回退掉的页不会通知表面；下次打开前按栈顶核对一次。 */
    if (dynamicPageId.current !== undefined && props.pages?.top()?.id !== dynamicPageId.current) {
      dynamicPageId.current = undefined;
      setDynamicPageOpen(false);
      setDynamicOpen(false);
    }
    const narrow = panelWidth > 0 && panelWidth < SPLIT_MIN_WIDTH;
    const targetId = editing ? groupId ?? activeGroup : undefined;
    const edit = targetId === undefined ? undefined : dynamicInitialOf(targetId);
    dynamicFocusTab.current = targetId ?? activeGroup;
    if (narrow && props.pages !== undefined) {
      const face = {
        t,
        dynamicApi,
        ...(edit === undefined ? {} : { group: edit }),
        onCreated: (groupId: string, outcome?: DynamicOutcome) => {
          finishDynamic(groupId, t('dynamic.created'), outcome);
        },
        onUpdated: (groupId: string, outcome?: DynamicOutcome) => {
          finishDynamic(groupId, t('dynamic.updated'), outcome);
        },
        onClose: closeDynamic,
      };
      dynamicFace.current = face;
      setDynamicPageFace(face);
      try {
        dynamicPageId.current = props.pages.open({
          kind: WATCHLIST_DYNAMIC_PAGE,
          params: {},
          title: t(edit === undefined ? 'dynamic.title' : 'dynamic.editTitle'),
        });
        setDynamicPageOpen(true);
        setDynamicOpen(true);
        setDynamicEditingId(targetId);
        return;
      } catch {
        clearDynamicPageFace(face);
        dynamicFace.current = undefined;
        dynamicPageId.current = undefined;
      }
    }
    setDynamicPageOpen(false);
    setDynamicOpen(true);
    setDynamicEditingId(targetId);
  }, [activeGroup, closeDynamic, dynamicApi, dynamicInitialOf, finishDynamic, locale, panelWidth, props.pages, t]);

  useEffect(() => () => { clearDynamicPageFace(dynamicFace.current); }, []);

  /**
   * 导入结果:除了 toast,还写进设置弹层自己的一行。
   *
   * toast 在面板根上(z-index 55),而设置弹层的遮罩是 1200 —— 弹层开着时那条
   * 提示整个被盖住,用户只看到表格变了却没有任何说明。所以导入这一路把同一句话
   * 交给弹层(见 `importNotice`),导出的 toast 仍保留给弹层之外的场景。
   */
  const announceImport = (message: string, retryable = false): void => {
    setImportNotice(message);
    setImportRetryable(retryable);
    notify(message);
  };

  /**
   * 新增/导入落到哪个分组:当前分组不是「全部」就用它,否则用默认分组(或第一个)。
   *
   * 手动添加、批量加入、导入必须走同一条规则:各写一份的结果是「+ 加到 A、导入
   * 加到 B」,而用户只看到「已添加」。
   * @returns 目标分组 id;文档里还没有分组时 undefined。
   */
  const addTargetGroup = (): string | undefined => {
    const target = activeGroup === GROUP_ALL || activeGroup === GROUP_POSITIONS ? undefined : activeGroup;
    if (target !== undefined) return target;
    return prefs.defaultGroup !== '' && groups.some((group) => group.id === prefs.defaultGroup)
      ? prefs.defaultGroup
      : groups[0]?.id;
  };

  const exportDocument = (): void => {
    if (document === undefined) return;
    downloadJson('watchlist.json', serializeDocument(document));
  };

  const importDocument = async (): Promise<void> => {
    // 上一次的结果不该留在下一次导入的面板上。
    setImportNotice(undefined);
    const text = await pickJsonFile();
    if (text === null) return;
    const parsed = parseImportedDocument(text, Date.now());
    if (!parsed.ok) {
      announceImport(t('notice.importInvalid'));
      return;
    }
    const ok = await store.replace(parsed.document);
    if (ok) announceImport(t('notice.imported', { n: parsed.document.items.length }));
  };

  /**
   * 导入一份 TradingView 自选列表(追加,不替换)。
   *
   * `store.add` 是全有或全无的:只要有一条已经存在,整批都会被拒。所以先按
   * **目标分组的视图**(它自己 + 直接子分组)滤掉已有的标的,再整批写;
   * 滤掉的、解析跳过的都要报给用户 —— 静默少一行比报错更糟,而「已导入」单独
   * 一句会让人以为每行都进了表。
   *
   * 写失败必须在这里说:设置弹层盖住了表格的状态行,只靠那一行等于用户什么都
   * 看不到,而 `add` 失败时自选一行都没变。
   */
  const applyTradingViewText = async (
    text: string,
    availableSources: readonly WatchlistSourceInfo[] | undefined,
  ): Promise<void> => {
    /*
     * 前缀只认 `/sources` 的 id/aliases。源还没读到（或一个都没注册）时不解析：
     * 先收下一批「等源到了再解释」的标的，等于把空行价格藏到导入成功之后。
     */
    if (availableSources === undefined || availableSources.length === 0) {
      announceImport(t('notice.importTradingViewNoSources'), true);
      return;
    }
    const parsed = parseTradingViewList(text, availableSources);
    const unknownPrefixes = [...new Set(
      (parsed.rejected ?? [])
        .filter((one) => one.reason === 'unknown-venue')
        .flatMap((one) => one.prefix === undefined ? [] : [one.prefix]),
    )];
    // 只报一个「跳过 N 行」会把「交易所不认识」与「重复/坏行」混成同一个数字。
    const unknownNote = unknownPrefixes.length === 0
      ? ''
      : ` ${t('notice.importTradingViewUnknownVenue', { prefixes: unknownPrefixes.join(', ') })}`;
    if (parsed.items.length === 0) {
      announceImport(t('notice.importTradingViewEmpty', { skipped: parsed.skipped }) + unknownNote);
      return;
    }
    const targetGroup = addTargetGroup();
    if (targetGroup === undefined) {
      announceImport(t('notice.noGroup'));
      return;
    }
    const scoped = viewGroupIds(groups, targetGroup);
    const present = new Set(
      (document?.items ?? [])
        .filter((item) => scoped.has(item.groupId))
        .map((item) => instrumentRefKey(item)),
    );
    const fresh = parsed.items.filter((item) => !present.has(instrumentRefKey(item)));
    const existing = parsed.items.length - fresh.length;
    if (fresh.length === 0) {
      announceImport(t('notice.importTradingViewExisting', { existing, skipped: parsed.skipped }) + unknownNote);
      return;
    }
    const ok = await store.add(fresh.map((item) => ({
      venue: item.venue,
      ticker: item.ticker,
      groupId: targetGroup,
    })));
    if (!ok) {
      announceImport(t('notice.importTradingViewFailed'));
      return;
    }
    announceImport(t('notice.importTradingView', {
      added: fresh.length,
      existing,
      skipped: parsed.skipped,
    }) + unknownNote);
  };

  const importTradingView = async (): Promise<void> => {
    setImportNotice(undefined);
    setImportRetryable(false);
    const text = await pickTextFile();
    if (text === null) return;
    lastImportText.current = text;
    await applyTradingViewText(text, sources);
  };

  /**
   * 失败后的重试：先重读 `/sources`，成功了就用同一份文件再跑一次解析。
   *
   * 只重读源不重试导入，用户会以为按钮只是刷新了一下；重试却关闭弹层或要求重新
   * 选文件，等于把一次可恢复失败变成两步操作。
   */
  const retryTradingViewImport = async (): Promise<void> => {
    const text = lastImportText.current;
    if (text === null) return;
    const list = await reloadSources();
    if (list === undefined || list.length === 0) {
      announceImport(t('notice.importTradingViewNoSources'), true);
      return;
    }
    await applyTradingViewText(text, list);
  };

  const selectItem = (itemId: string): void => {
    store.select(itemId);
    const item = viewItems.find((one) => one.id === itemId)
      ?? document?.items.find((one) => one.id === itemId);
    if (item !== undefined) {
      try {
        props.invest?.setActiveInstrument({
          venue: item.venue,
          ticker: item.ticker,
          ...(item.market === undefined ? {} : { market: item.market }),
        }, props.scope);
      } catch {
        /* 联动是可选面 */
      }
      try {
        const assetClass = venueMeta.get(item.venue)?.assetClass;
        props.onSelectInstrument?.({
          venue: item.venue,
          ticker: item.ticker,
          ...(item.market === undefined ? {} : { market: item.market }),
          ...(item.name === undefined ? {} : { name: item.name }),
          ...(assetClass === undefined ? {} : { assetClass }),
        });
      } catch {
        /* 侧栏联动是可选面 */
      }
    }
  };

  /**
   * 打开一页标的详情(面板栈)。栈顶已经是详情时替换,避免连点几行把栈撑高;
   * 没有详情能力的面(旧核心)只选中,不压栈。
   */
  const openDetailPage = (itemId: string): void => {
    if (detailFace === undefined) return;
    const page: PanelPage = { kind: 'instrument', itemId };
    if (stack.depth > 1) stack.replace(page);
    else stack.push(page);
  };

  /** 网格容器是键盘的落点:Esc 关掉菜单后必须能从这里继续按方向键。 */
  const focusGrid = (): void => {
    const container = rootRef.current?.querySelector<HTMLElement>('[data-testid="watchlist-grid"]');
    container?.focus();
  };
  detailHandlers.current = {
    select: (target) => {
      if (target.venue === undefined || target.venue === '') return;
      const key = instrumentRefKey({ venue: target.venue, ticker: target.ticker, ...(target.market === undefined ? {} : { market: target.market }) });
      const item = viewItems.find((one) => instrumentRefKey(one) === key);
      if (item === undefined) return;
      selectItem(item.id);
      // 详情自己的左右翻页也换页:否则栈里还记着旧的 membership。
      if (stack.depth > 1) stack.replace({ kind: 'instrument', itemId: item.id });
    },
    back: () => {
      /*
       * 宽屏是分栏:列表一直在,没有"上一页"可退,按钮的语义是关掉详情栏 ——
       * 清掉选中。窄屏才是完整详情页,退回栈里的列表页。
       */
      if (!detailNarrow) {
        store.select(null);
        focusGrid();
        return;
      }
      stack.pop();
      focusGrid();
    },
    search: () => { openAddDialogRef.current(); },
  };

  /**
   * 选中项对应的行元素。
   *
   * 行号就是视图下标 —— 因为 Grid 被禁止排序,这是成立的;一旦 Grid 自己排了序,
   * 这个下标指向的就是另一只票。滚动与锚定都需要真实的 rect,所以走 DOM 而不是
   * 再存一份位置状态。
   */
  const gridRowOf = (itemId: string): HTMLElement | null => {
    // 行号是 Grid 的数据行号(可能夹着分组标题行),不是 membership 下标。
    const index = gridRows.findIndex((row) => !isSectionRow(row) && row.id === itemId);
    if (index < 0) return null;
    const row = rootRef.current
      ?.querySelector(`[data-testid="watchlist-grid"] tr[data-row-index="${index}"]`);
    return row instanceof HTMLElement ? row : null;
  };

  /** Shift+F10 / ContextMenu:锚在选中行下沿,而不是写死的 (24, 96)。 */
  const openMenuAt = (itemId: string): void => {
    // 持仓行不是 membership:没有「移出自选/置顶」这类写动作可做。
    if (!document?.items.some((item) => item.id === itemId)) return;
    const rect = gridRowOf(itemId)?.getBoundingClientRect();
    const fallback = rootRef.current?.getBoundingClientRect();
    const anchored = rect !== undefined && (rect.width > 0 || rect.height > 0);
    setMenu({
      x: anchored ? rect.left + 8 : (fallback?.left ?? 0) + 24,
      y: anchored ? rect.bottom - 2 : (fallback?.top ?? 0) + 96,
      itemId,
    });
  };

  /**
   * 打开移除确认。此刻只记下「要删哪一条」,不写盘。
   * @param itemId - 条目 scope id(右键行或 Delete 的选中行)。
   */
  const requestRemove = (itemId: string): void => {
    // 持仓行没有可删除的 membership。
    if (!document?.items.some((item) => item.id === itemId)) return;
    const active = globalThis.document.activeElement;
    removeFocusRef.current = active instanceof HTMLElement ? active : null;
    // 右键选中 + 删除必须是同一行:菜单指向哪条,选中态就跟着哪条。
    if (state.selected !== itemId) selectItem(itemId);
    setMenu(null);
    // 模态确认期间不该还有一个弹层挂在上面:Esc 会同时作用到两个列表。
    setColumnsOpen(false);
    setMoreOpen(false);
    setPendingRemove(itemId);
  };

  /** 关掉移除确认;`returnFocus` 为真时把焦点还给打开前的元素(通常就是网格)。 */
  const closeRemove = (returnFocus: boolean): void => {
    setPendingRemove(null);
    if (!returnFocus) return;
    const previous = removeFocusRef.current;
    if (previous !== null && previous.isConnected) {
      previous.focus();
      return;
    }
    focusGrid();
  };

  /** 待删条目的显示代码(弹层文案里写用户认得出的那串,不写 membership id)。 */
  const removeCodeOf = (itemId: string): string => {
    const item = document?.items.find((one) => one.id === itemId);
    if (item === undefined) return itemId;
    const display = displayNameOf(item, state.quotes.get(quoteKeyOf(item)));
    return display.code === '' ? item.ticker : display.code;
  };

  /** 确认移除:唯一真正写 `remove` 的地方(菜单与 Delete 都汇到这里)。 */
  const confirmRemove = (): void => {
    const itemId = pendingRemove;
    setPendingRemove(null);
    if (itemId === null) return;
    focusGrid();
    void store.remove([itemId]).then((ok) => {
      if (!ok) return;
      notify(t('notice.removed'));
    });
  };

  /*
   * 确认弹层的键盘约定:Escape 取消并还焦点,Tab 在两个按钮之间循环 ——
   * 焦点不能跑到底下那张表上,否则「移除」两个字还在屏幕上,焦点已经在别处。
   */
  useEffect(() => {
    if (pendingRemove === null) return undefined;
    removeCancelRef.current?.focus();
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeRemove(true);
        return;
      }
      if (event.key !== 'Tab') return;
      const dialog = removeDialogRef.current;
      if (dialog === null) return;
      const buttons = [...dialog.querySelectorAll<HTMLElement>('button')];
      if (buttons.length === 0) return;
      event.preventDefault();
      const current = buttons.indexOf(globalThis.document.activeElement as HTMLElement);
      const next = event.shiftKey
        ? (current <= 0 ? buttons.length - 1 : current - 1)
        : (current + 1) % buttons.length;
      buttons[next]?.focus();
    };
    globalThis.document.addEventListener('keydown', onKey);
    return () => globalThis.document.removeEventListener('keydown', onKey);
    // closeRemove 每次渲染都是新函数,但它只闭包 setState 与两个 ref;这里按开合重挂。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingRemove]);

  // 文档刷新后待删条目可能已经不在了:别留一个指向不存在条目的弹层。
  useEffect(() => {
    if (pendingRemove === null || document === undefined) return;
    if (!document.items.some((item) => item.id === pendingRemove)) setPendingRemove(null);
  }, [document, pendingRemove]);

  const menuActions = (itemId: string): RowAction[] => {
    const item = document?.items.find((one) => one.id === itemId);
    if (item === undefined) return [];
    /*
     * 内建的「从自选移除」不直接写:换成打开确认弹层。decorate 仍会把它包成
     * `runAction`,所以这里的 run 只负责把意图交出去,提示由确认那条路径给。
     */
    const base = createRowActions({ store, item, groups, t }).map((action) => (action.id === 'watchlist:remove'
      ? { ...action, run: () => { requestRemove(itemId); } }
      : action));
    const injected: RowAction[] = (registry?.snapshot().rowActions ?? [])
      .filter((action) => action.when?.(item) ?? true)
      .map((action) => ({
        id: action.id,
        label: typeof action.label === 'function' ? action.label() : action.label,
        run: () => action.run(item, {
          add: async (additions) => { await store.add(additions); },
          remove: async (ids) => { await store.remove(ids); },
          move: async (ids, to) => { await store.move(ids, to); },
          removeInstrument: async (instrument) => { await store.removeInstrument(instrument); },
        }),
      }));
    const decorate = (action: RowAction): RowAction => ({
      ...action,
      run: async () => { await runAction(action); },
      ...(action.children === undefined ? {} : { children: action.children.map(decorate) }),
    });
    return [...base, ...injected].map(decorate);
  };

  const runAction = async (action: RowAction): Promise<void> => {
    try {
      await action.run();
      // 移除的提示在确认之后给:这时 action 只是打开了弹层。
      if (action.id === 'watchlist:copy') notify(t('notice.copied'));
    } catch (error) {
      notifyFailure(String(error));
    }
  };

  /**
   * 行菜单的当前动作树。
   *
   * 只在菜单开着时建:注入动作可以随注册表在线增删,每次渲染重取一次,
   * 菜单里看到的永远是此刻的注册表。
   */
  const rowMenu = menu === null
    ? null
    : { x: menu.x, y: menu.y, actions: menuActions(menu.itemId) };

  /** 页签菜单的目标：哨兵页签或一个分组。 */
  const tabMenuTarget: GroupTabMenuTarget | undefined = tabMenu === null
    ? undefined
    : tabMenu.tabId === GROUP_ALL
      ? { kind: 'all' }
      : tabMenu.tabId === GROUP_POSITIONS
        ? { kind: 'positions' }
        : { kind: 'group', groupId: tabMenu.tabId };
  const tabMenuItems = tabMenuTarget === undefined || document === undefined
    ? []
    : groupTabMenuEntries({
      target: tabMenuTarget,
      groups: document.groups,
      items: document.items,
      dynamicBusy: dynamicBusyId !== undefined,
      locale,
      t,
    });
  // 文档刷新把目标分组删掉时，菜单跟着消失（菜单项已经指向不存在的组）。
  useEffect(() => {
    if (tabMenu === null || document === undefined) return;
    if (tabMenu.tabId === GROUP_ALL || tabMenu.tabId === GROUP_POSITIONS) return;
    if (!document.groups.some((one) => one.id === tabMenu.tabId)) setTabMenu(null);
  }, [document, tabMenu]);
  const closeTabMenu = (): void => {
    const id = tabMenu?.tabId;
    setTabMenu(null);
    // 让宿主的菜单关闭/焦点回收先跑完，再把焦点放回页签。
    if (id !== undefined) setTimeout(() => focusGroupTab(id), 0);
  };

  /** 分组成员的行情；分享前补拉没用过的那部分。 */
  const loadQuotesFor = useCallback(async (keys: readonly string[]): Promise<readonly WatchlistQuote[]> => {
    const byKey = new Map((document?.items ?? []).map((item) => [quoteKeyOf(item), item]));
    const targets = keys.flatMap((key) => {
      const item = byKey.get(key);
      return item === undefined ? [] : [{
        venue: item.venue,
        ticker: item.ticker,
        ...(item.market === undefined ? {} : { market: item.market }),
      }];
    });
    if (targets.length === 0) return [];
    const result = await api.quotes(props.scope.kind === 'global' ? 'global' : 'workspace', targets);
    return result.ok ? result.quotes : [];
  }, [api, document, props.scope.kind]);

  const shareGroupMarkdown = async (group: WatchlistGroup): Promise<void> => {
    if (document === undefined) return;
    const members = groupItemsOf(document.groups, document.items, group.id);
    const keys = [...new Set(members.map((item) => quoteKeyOf(item)))];
    const extra = keys.length === 0 ? [] : await loadQuotesFor(keys).catch(() => []);
    const quotes = new Map([...state.quotes, ...extra.map((quote) => [quote.key, quote] as const)]);
    const ok = await copyText(markdownOf(group, document.groups, document.items, quotes, t, locale, Date.now()));
    notify(ok ? t('group.copied') : t('group.copyFailed'));
  };

  /** 菜单动作。modal 类动作把焦点交给弹窗，其余动作结束后回页签。 */
  const runTabMenuAction = (action: string): void => {
    const state = tabMenu;
    setTabMenu(null);
    if (state === null) return;
    if (action === GROUP_TAB_ACTION.manage) { setManagerOpen(true); return; }
    if (action === GROUP_TAB_ACTION.createGroup) { setGroupCreateOpen(true); return; }
    if (action === GROUP_TAB_ACTION.createDynamic) { openDynamic(false); return; }
    if (action === GROUP_TAB_ACTION.importJson) { void importDocument(); return; }
    const group = state.tabId === GROUP_ALL || state.tabId === GROUP_POSITIONS
      ? undefined
      : groups.find((one) => one.id === state.tabId);
    if (group === undefined) return;
    if (action === GROUP_TAB_ACTION.rename) { setRenameGroupId(group.id); return; }
    if (action === GROUP_TAB_ACTION.delete) { setDeleteGroupId(group.id); return; }
    if (action === GROUP_TAB_ACTION.shareMarkdown) {
      void shareGroupMarkdown(group).catch(() => undefined).finally(() => focusGroupTab(group.id));
      return;
    }
    if (action === GROUP_TAB_ACTION.shareImage) { setShareImageGroupId(group.id); return; }
    if (action === GROUP_TAB_ACTION.dynamicRefresh) {
      void runGroupDynamic(group, { persistResult: true, feedback: 'toast' });
      focusGroupTab(group.id);
      return;
    }
    if (action === GROUP_TAB_ACTION.dynamicEdit) { openDynamic(true, group.id); return; }
    if (action === GROUP_TAB_ACTION.moveUp || action === GROUP_TAB_ACTION.moveDown) {
      const delta = action === GROUP_TAB_ACTION.moveUp ? -1 : 1;
      void store.patch((current) => {
        const next = moveGroupAmongSiblings(current.groups, group.id, delta);
        return next === undefined ? undefined : { groups: next };
      }).then((ok) => {
        if (!ok) notify(t('group.actionFailed'));
        focusGroupTab(group.id);
      });
      return;
    }
    if (action.startsWith(GROUP_COLOR_ACTION_PREFIX)) {
      const color = GROUP_COLORS.find((one) => one.id === action.slice(GROUP_COLOR_ACTION_PREFIX.length));
      if (color === undefined) return;
      void store.patch((current) => ({
        groups: current.groups.map((one) => (one.id === group.id ? { ...one, color: color.id } : one)),
      })).then((ok) => {
        if (!ok) notify(t('group.actionFailed'));
        focusGroupTab(group.id);
      });
    }
  };

  const renameTarget = renameGroupId === null
    ? undefined
    : groups.find((one) => one.id === renameGroupId);
  const deleteTarget = ((): {
    readonly group: WatchlistGroup;
    readonly childCount: number;
    readonly memberCount: number;
    readonly fallback: string;
    readonly activeInTree: boolean;
  } | undefined => {
    if (deleteGroupId === null || document === undefined) return undefined;
    const group = document.groups.find((one) => one.id === deleteGroupId);
    if (group === undefined) return undefined;
    const subtree = groupSubtreeIds(document.groups, group.id);
    return {
      group,
      childCount: subtree.size - 1,
      memberCount: groupMemberCount(document.groups, document.items, group.id),
      fallback: groupFallbackAfterDelete(document.groups, group.id),
      activeInTree: subtree.has(activeGroup),
    };
  })();
  const shareTarget = shareImageGroupId === null || document === undefined
    ? undefined
    : document.groups.find((one) => one.id === shareImageGroupId);

  const cancelGroupDelete = (): void => {
    const target = deleteTarget;
    setDeleteGroupId(null);
    if (target !== undefined) setTimeout(() => focusGroupTab(target.group.id), 0);
  };
  const confirmGroupDelete = (): void => {
    const target = deleteTarget;
    if (target === undefined) return;
    void store.patch((current) => {
      const next = deleteGroupTree(current.groups, current.items, target.group.id);
      return next === undefined ? undefined : { groups: next.groups, items: next.items };
    }).then((ok) => {
      setDeleteGroupId(null);
      if (!ok) {
        notify(t('group.actionFailed'));
        focusGroupTab(target.group.id);
        return;
      }
      if (target.activeInTree) setGroupId(target.fallback);
      setTimeout(() => focusGroupTab(target.activeInTree ? target.fallback : activeGroup), 0);
    });
  };

  /** 表头点击:同一个列再点一次换方向,换列按该列的默认方向。 */
  const handleSort = (key: string): void => {
    if (document === undefined) return;
    const aiKey = isAiSortKey(aiColumns, key);
    if (!aiKey && !isSortableKind(key)) return;
    const active = aiKey ? sort.key === key : key === sortKind;
    const dir = active ? (sort.dir === 'asc' ? 'desc' : 'asc') : defaultSortDir(key);
    void store.setView(withSort(view, key, dir));
  };

  const membershipLookup = useCallback((membershipId: string): { ticker: string; name?: string } | undefined => {
    const item = document?.items.find((one) => one.id === membershipId);
    if (item === undefined) return undefined;
    return { ticker: item.ticker, ...(item.name === undefined || item.name === '' ? {} : { name: item.name }) };
  }, [document]);

  const columnTitleOf = (column: ResolvedColumn): string => (
    typeof column.contribution.title === 'function' ? column.contribution.title() : column.contribution.title
  );

  /**
   * 表头右键菜单:排序、显隐、左右移动;AI 列再加刷新、运行状态与编辑。
   * 只在这里拼数据,MenuItem 的键盘走位/关闭交给宿主的 Menu。
   */
  const columnMenuItems = useMemo((): MenuEntry[] => {
    const target = columnMenu?.column;
    if (target === undefined) return [];
    const id = target.contribution.id;
    const aiColumn = aiColumns.find((one) => aiContributionId(one.id) === id);
    const sortable = aiColumn === undefined
      ? isBuiltInColumnId(id) && isSortableKind(columnKind(id))
      : isAiSortKey(aiColumns, id);
    const visibleColumns = columns.filter((column) => column.visible);
    const index = visibleColumns.findIndex((column) => column.contribution.id === id);
    const hideable = !id.endsWith(':name');
    const icon = (node: ReactElement): ReactElement => node;
    const items: MenuEntry[] = [
      { type: 'label', id: 'column-title', text: columnTitleOf(target) },
      { type: 'label', id: 'sort-label', text: t('columnMenu.sort') },
      {
        id: 'sort:asc',
        label: t('columnMenu.sortAsc'),
        icon: icon(createElement(ArrowUp, { size: 14, strokeWidth: 1.75, 'aria-hidden': 'true' })),
        disabled: !sortable,
      },
      {
        id: 'sort:desc',
        label: t('columnMenu.sortDesc'),
        icon: icon(createElement(ArrowDown, { size: 14, strokeWidth: 1.75, 'aria-hidden': 'true' })),
        disabled: !sortable,
      },
      { type: 'separator', id: 'sep-edit' },
      {
        id: 'hide',
        label: t('columnMenu.hide'),
        icon: icon(createElement(EyeOff, { size: 14, strokeWidth: 1.75, 'aria-hidden': 'true' })),
        disabled: !hideable,
      },
      {
        id: 'move:left',
        label: t('columnMenu.moveLeft'),
        icon: icon(createElement(ChevronLeft, { size: 14, strokeWidth: 1.75, 'aria-hidden': 'true' })),
        disabled: index <= 0,
      },
      {
        id: 'move:right',
        label: t('columnMenu.moveRight'),
        icon: icon(createElement(ChevronRight, { size: 14, strokeWidth: 1.75, 'aria-hidden': 'true' })),
        disabled: index < 0 || index >= visibleColumns.length - 1,
      },
    ];
    if (aiColumn !== undefined) {
      items.push(
        { type: 'separator', id: 'sep-ai' },
        {
          id: 'ai:refresh',
          label: t('columnMenu.aiRefresh'),
          icon: icon(createElement(RotateCw, { size: 14, strokeWidth: 1.75, 'aria-hidden': 'true' })),
        },
        {
          id: 'ai:run',
          label: t('columnMenu.aiRun'),
          icon: icon(createElement(Activity, { size: 14, strokeWidth: 1.75, 'aria-hidden': 'true' })),
        },
        {
          id: 'ai:edit',
          label: t('columnMenu.aiEdit'),
          icon: icon(createElement(Pencil, { size: 14, strokeWidth: 1.75, 'aria-hidden': 'true' })),
        },
      );
    }
    items.push(
      { type: 'separator', id: 'sep-settings' },
      {
        id: 'settings',
        label: t('columnMenu.settings'),
        icon: icon(createElement(Settings2, { size: 14, strokeWidth: 1.75, 'aria-hidden': 'true' })),
      },
    );
    return items;
  }, [columnMenu, aiColumns, columns, t]);

  const runColumnMenu = (itemId: string): void => {
    const target = columnMenu;
    setColumnMenu(null);
    if (target === null) return;
    const id = target.column.contribution.id;
    const aiColumn = aiColumns.find((one) => aiContributionId(one.id) === id);
    if (itemId === 'sort:asc' || itemId === 'sort:desc') {
      const dir = itemId === 'sort:asc' ? 'asc' : 'desc';
      const key = aiColumn === undefined ? columnKind(id) : id;
      if (aiColumn !== undefined ? isAiSortKey(aiColumns, id) : isSortableKind(key)) {
        void store.setView(withSort(view, key, dir));
      }
      return;
    }
    if (itemId === 'hide') { void store.setView(withColumnVisibility(view, columns, id, false)); return; }
    if (itemId === 'move:left') { void store.setView(moveColumn(view, columns, id, -1)); return; }
    if (itemId === 'move:right') { void store.setView(moveColumn(view, columns, id, 1)); return; }
    if (itemId === 'ai:refresh' && aiColumn !== undefined) { void refreshAiColumn(aiColumn.id); return; }
    if (itemId === 'ai:run' && aiColumn !== undefined) { setAiRunDetail({ columnId: aiColumn.id }); return; }
    if (itemId === 'ai:edit' && aiColumn !== undefined) {
      setSettingsAiColumnId(aiColumn.id);
      setSettingsOpen(true);
      return;
    }
    if (itemId === 'settings') {
      setSettingsAiColumnId(undefined);
      setSettingsOpen(true);
    }
  };

  /**
   * 方向键/Home/End 移动选中并把它带进视口。
   * @param key - 四个移动键之一。
   */
  const moveSelection = (key: 'ArrowDown' | 'ArrowUp' | 'Home' | 'End'): void => {
    if (viewItems.length === 0) return;
    const current = viewItems.findIndex((item) => item.id === state.selected);
    const next = key === 'Home'
      ? 0
      : key === 'End'
        ? viewItems.length - 1
        : key === 'ArrowDown'
          ? (current < 0 ? 0 : (current + 1) % viewItems.length)
          : (current < 0 ? viewItems.length - 1 : (current - 1 + viewItems.length) % viewItems.length);
    const target = viewItems[next];
    if (target === undefined) return;
    // 揭示交给 GridTable:虚拟化下目标行可能还没渲染,只有它能调 Grid 的滚动。
    selectItem(target.id);
  };

  const onKeyDown = (event: KeyboardEvent, item: undefined | { id: string }): void => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp'
      || event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      moveSelection(event.key);
      return;
    }
    if (event.key === 'Enter' && detailNarrow) {
      const itemId = state.selected ?? item?.id ?? null;
      if (itemId !== null) {
        event.preventDefault();
        selectItem(itemId);
        openDetailPage(itemId);
      }
      return;
    }
    if (event.key === 'Delete') {
      /*
       * 只删选中行。`item` 是 GridTable 按 `aria-selected` 找到的那一行,与
       * `state.selected` 是同一个;右键先选中,所以「右键 + Delete」也指向
       * 右键的那一行,而不是表里的第一行。
       */
      const itemId = state.selected ?? item?.id ?? null;
      if (itemId === null) return;
      event.preventDefault();
      requestRemove(itemId);
      return;
    }
    if (event.key === '/') {
      event.preventDefault();
      searchRef.current?.focus();
      return;
    }
    if (event.key === 'Escape') {
      // 菜单先关;之后焦点无论如何都回到网格 —— 否则下一次方向键没人接。
      if (menu !== null) setMenu(null);
      focusGrid();
      return;
    }
    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      const itemId = state.selected ?? item?.id ?? null;
      if (itemId === null) return;
      event.preventDefault();
      openMenuAt(itemId);
    }
  };

  /*
   * 只有备份在用时才是警告。首次运行自动建空文件是正常路径：空态本身已经
   * 说明怎么开始，再顶一条橙色系统提示会让新用户以为出了问题。
   */
  const sourceBanner = state.source === 'backup'
    ? t('surface.sourceBackup')
    : undefined;

  /*
   * 均值取**当前视图的行**(搜索/分组之后),与旁边那个只数同一个集合:筛选过的
   * 面板里,「3 只」旁边跟着整个文档的均值是在回答另一个问题。没有一条可用时整段
   * 不写。过期行情不进均值:那是过去的涨跌幅,不是「现在怎么样」。
   */
  const avgPct = useMemo(() => {
    const now = Date.now();
    let sum = 0;
    let hits = 0;
    for (const item of viewItems) {
      const pct = averagePctOf(state.quotes.get(quoteKeyOf(item)), now);
      if (pct === undefined) continue;
      sum += pct;
      hits += 1;
    }
    return hits === 0 ? undefined : sum / hits;
  }, [viewItems, state.quotes]);
  /*
   * 汇总行的总额:与只数/均值**同一个集合**(当前视图的行),不是整个文档 ——
   * 筛选过后「3 只」旁边跟着整个自选的成交额是在回答另一个问题。
   *
   * 缺失/非有限的 `amount` 不进总和:那是一只没有成交额的标的,把它当 0 会把
   * 「没有数据」写成一个真实的 `$0`。
   */
  const summaryAmount = useMemo(() => {
    let total = 0;
    let hits = 0;
    for (const item of viewItems) {
      const amount = state.quotes.get(quoteKeyOf(item))?.amount;
      if (!Number.isFinite(amount)) continue;
      total += amount as number;
      hits += 1;
    }
    return hits === 0 ? undefined : total;
  }, [viewItems, state.quotes]);
  /*
   * 至少有一条行情带资金费率。
   *
   * 「资金费率为负标红」只改 funding 那一列,而 funding 是默认隐藏的、也只有永续
   * 合约的数据源才给 —— 一条都没有时这个开关什么也改不了。设置里据此把它标成
   * 不可用并写出原因,而不是让用户去点一个没有结果的控件。
   */
  const hasFunding = useMemo(
    () => [...state.quotes.values()].some((quote) => Number.isFinite(quote.funding)),
    [state.quotes],
  );
  /*
   * 平均值只有一种写法:与表格里的涨跌幅同一个 `formatSigned`(两位小数 + 符号,
   * 零不带 +)。状态行与汇总行都从这里取,两处各拼一次的话会在某个语言里分叉。
   */
  const avgValue = avgPct === undefined ? undefined : formatSigned(avgPct, locale, '%');
  const avgText = avgValue === undefined ? undefined : t('chrome.avg', { pct: avgValue });
  const avgSign = avgPct === undefined || avgPct === 0 ? 'flat' : (avgPct > 0 ? 'up' : 'down');
  const lastUpdated = positionsMode && positionRead.state.updatedAt > 0
    ? positionRead.state.updatedAt
    : state.lastUpdated;
  const updatedAt = lastUpdated === 0
    ? t('surface.neverUpdated')
    : new Date(lastUpdated).toLocaleTimeString(locale === 'zh' ? 'zh-CN' : 'en-US', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  const updatedTitle = lastUpdated === 0 ? updatedAt : t('surface.lastUpdated', { time: updatedAt });

  if (state.status === 'unavailable' && document === undefined) {
    return createElement('div', { className: 'dsh-invest-watchlist-root', 'data-testid': 'watchlist-surface' },
      createElement('div', { className: 'dsh-invest-watchlist-error' },
        createElement('div', { className: 'dsh-invest-watchlist-error-title' }, t('surface.error')),
        createElement('div', null, state.error?.message ?? t('error.unavailable')),
        createElement('button', {
          type: 'button',
          className: 'dsh-invest-watchlist-button',
          onClick: () => { void store.refresh(); },
        }, t('surface.retry'))));
  }

  const documentLoading = document === undefined && state.status !== 'unavailable';
  const positionsLoading = positionsMode
    && positionPortfolios.length === 0
    && (positionRead.state.status === 'idle' || positionRead.state.status === 'loading');
  const tableLoading = documentLoading || positionsLoading;
  const showEmpty = viewItems.length === 0 && !tableLoading;
  const gridEmptyText = tableLoading
    ? (positionsMode ? t('positions.loading') : t('surface.loading'))
    : undefined;
  const emptyText = q.trim() !== ''
    ? t('surface.emptySearch', { q: q.trim() })
    : positionsMode
      ? positionRead.state.status === 'error'
        ? t('positions.errorHint')
        : positionRead.state.status === 'ready'
          ? t('positions.empty')
          : t('positions.loading')
      : activeGroup !== GROUP_ALL && groups.length > 1
        ? t('surface.emptyGroup', { group: groups.find((group) => group.id === activeGroup)?.name ?? activeGroup })
        : t('surface.empty');

  const toggleColumns = (): void => {
    setColumnsOpen((open) => !open);
    setMoreOpen(false);
  };
  const toggleMore = (): void => {
    setMoreOpen((open) => !open);
    setColumnsOpen(false);
    setFilterOpen(false);
    setRowModeOpen(false);
  };
  /** 表格设置:工具栏按钮与窄宽时「更多」菜单里的入口共用这一条。 */
  const openSettings = (): void => {
    // 上次导入的提示不该在重新打开设置时继续挂着。
    setImportNotice(undefined);
    setSettingsOpen(true);
  };
  const toggleRowMode = (): void => {
    setRowModeOpen((open) => !open);
  };

  /*
   * 列弹层只剩显隐/宽度/顺序 —— 一个弹层一件事(排序已由表头接管)。它挂到 body 上,
   * 落点由上面的 effect 量触发器给出。
   */
  const columnsPopover = createElement('div', {
    ref: columnsPanelRef,
    className: 'dsh-invest-watchlist-columns',
    role: 'group',
    'aria-label': t('surface.columns'),
    'data-testid': 'columns-popover',
    style: columnsPlacement === undefined ? undefined : {
      ...(columnsPlacement.top === undefined ? {} : { top: `${columnsPlacement.top}px` }),
      ...(columnsPlacement.bottom === undefined ? {} : { bottom: `${columnsPlacement.bottom}px` }),
      ...(columnsPlacement.left === undefined ? {} : { left: `${columnsPlacement.left}px` }),
      ...(columnsPlacement.right === undefined ? {} : { right: `${columnsPlacement.right}px` }),
      maxHeight: `${columnsPlacement.maxHeight}px`,
    },
  },
  ...columns.map((column: ResolvedColumn) => createElement('div', {
    key: column.contribution.id,
    className: 'dsh-invest-watchlist-check',
  },
  createElement('input', {
    type: 'checkbox',
    checked: column.visible,
    // 复选框与它的文字是兄弟节点,不给 accessible name 的话读屏只念「复选框」。
    'aria-label': typeof column.contribution.title === 'function'
      ? column.contribution.title()
      : column.contribution.title,
    onChange: (event: { target: { checked: boolean } }) => {
      if (document === undefined) return;
      void store.setView(withColumnVisibility(view, columns, column.contribution.id, event.target.checked));
    },
  }),
  createElement('span', { className: 'dsh-invest-watchlist-check-label' },
    typeof column.contribution.title === 'function'
      ? column.contribution.title()
      : column.contribution.title),
  createElement(WidthInput, {
    label: typeof column.contribution.title === 'function'
      ? column.contribution.title()
      : column.contribution.title,
    width: column.width,
    t,
    onCommit: (width: number) => {
      if (document === undefined) return;
      void store.setView(withColumnWidth(view, columns, column.contribution.id, width));
    },
  }),
  createElement('button', {
    type: 'button',
    className: 'dsh-invest-watchlist-icon-button',
    'aria-label': `${t('column.moveUp')} ${typeof column.contribution.title === 'function'
      ? column.contribution.title()
      : column.contribution.title}`,
    onClick: () => {
      if (document === undefined) return;
      void store.setView(moveColumn(view, columns, column.contribution.id, -1));
    },
  }, createElement(ArrowUp, { className: 'dsh-invest-watchlist-icon', size: 14, strokeWidth: 1.8, 'aria-hidden': 'true' })),
  createElement('button', {
    type: 'button',
    className: 'dsh-invest-watchlist-icon-button',
    'aria-label': `${t('column.moveDown')} ${typeof column.contribution.title === 'function'
      ? column.contribution.title()
      : column.contribution.title}`,
    onClick: () => {
      if (document === undefined) return;
      void store.setView(moveColumn(view, columns, column.contribution.id, 1));
    },
  }, createElement(ArrowDown, { className: 'dsh-invest-watchlist-icon', size: 14, strokeWidth: 1.8, 'aria-hidden': 'true' })))));

  /*
   * 行模式与分组的选项。宿主的 Menu 负责定位、键盘走位与关闭,这里只给数据:
   * 两组选项共用一个菜单,选中态由 selectedIds 标出。
   */
  const rowModeMenuEntries: MenuEntry[] = [
    { type: 'label', id: 'mode-label', text: t('rowMode.rowMode') },
    ...ROW_MODES.map((mode) => ({ id: `mode:${mode}`, label: t(MODE_LABEL_KEYS[mode]) })),
    { type: 'separator', id: 'mode-separator' },
    { type: 'label', id: 'group-label', text: t('rowMode.group') },
    ...GROUP_MODES.filter((mode) => mode !== 'manual').map((mode) => ({
      id: `group:${mode}`,
      label: t(GROUP_LABEL_KEYS[mode]),
    })),
    { type: 'separator', id: 'manual-separator' },
    { id: 'group:manual', label: t('rowMode.manual') },
    // 「不分组」本身就能清空;分组生效时再给一条显式的清除入口。
    ...(rowView.group === 'none' ? [] : [{ id: 'clear-group', label: t('rowMode.clear') }]),
  ];

  /** 筛选菜单的条目:更多菜单里的「筛选」子菜单与工具栏的筛选弹层共用这一份。 */
  const filterMenuEntries: MenuEntry[] = [
    { type: 'label', id: 'asset', text: t('filter.assetClass') },
    ...([
      ['all', t('filter.allAssets')],
      ['crypto', t('filter.crypto')],
      ['stocks', t('filter.stocks')],
      ['fx', t('filter.fx')],
    ] as const).map(([value, label]) => ({ id: `asset:${value}`, label })),
    { type: 'separator', id: 's-asset' },
    { type: 'label', id: 'venue', text: t('filter.exchanges') },
    { id: 'venue:all', label: t('filter.allExchanges') },
    ...Array.from(new Set((document?.items ?? []).map((item) => venueOf(item)))).map((venue) => ({
      id: `venue:${venue}`,
      label: venue.toUpperCase(),
    })),
    { type: 'separator', id: 's-venue' },
    { type: 'label', id: 'market', text: t('filter.marketType') },
    { id: 'market:all', label: t('filter.allMarkets') },
    { id: 'market:spot', label: t('filter.spot') },
    { id: 'market:perp', label: t('filter.perp') },
    { type: 'separator', id: 's-market' },
    { id: 'favorites', label: t('filter.favourites') },
  ];

  /*
   * 「更多」的菜单项。窄屏时工具栏会按容器宽度收起「列 / 行模式 / 筛选」,
   * 所以这里始终保留入口:列打开设置卡片,行模式与筛选做成**子菜单** ——
   * 子菜单展开在「更多」自己的位置上,不依赖被收起的触发按钮的 rect。
   */
  const moreMenuEntries: MenuEntry[] = [
    { id: 'columns', label: t('chrome.columns') },
    ...(aiColumns.length === 0 ? [] : [{ id: 'ai-refresh-all', label: t('aiRefresh.menu') }]),
    { id: 'rowmode', label: t('rowMode.rowMode'), submenu: rowModeMenuEntries },
    { id: 'filter', label: t('filter.title'), submenu: filterMenuEntries },
    { id: 'export', label: t('chrome.export') },
  ];
  const runMoreAction = (id: string): void => {
    setMoreOpen(false);
    if (id === 'columns') { openSettings(); return; }
    if (id === 'ai-refresh-all') { setAiRefreshAllOpen(true); return; }
    // 子菜单的行模式/筛选选项(数据菜单不持有回调,统一在这里分派)。
    if (id.startsWith('mode:')) { setRowView({ mode: id.slice('mode:'.length) as RowMode }); return; }
    if (id === 'clear-group') { setRowView({ group: 'none' }); return; }
    if (id.startsWith('group:')) { setRowView({ group: id.slice('group:'.length) as GroupMode }); return; }
    if (id.startsWith('asset:')) {
      setFilter((current) => ({ ...current, asset: id.slice('asset:'.length) as ListFilter['asset'] }));
      return;
    }
    if (id.startsWith('venue:')) {
      setFilter((current) => ({ ...current, venue: id.slice('venue:'.length) }));
      return;
    }
    if (id.startsWith('market:')) {
      setFilter((current) => ({ ...current, market: id.slice('market:'.length) as ListFilter['market'] }));
      return;
    }
    if (id === 'favorites') { setFilter((current) => ({ ...current, favoritesOnly: !current.favoritesOnly })); return; }
    if (id === 'export') exportDocument();
  };

  /*
   * 汇总行:只数 · 均涨跌 · 成交额 · 实测节奏 · 时间。
   */
  const metaSegments: ReactNode[] = [];
  if (summaryRow) {
    metaSegments.push(createElement('span', {
      key: 'summary',
      className: `dsh-invest-watchlist-summary-inline${candleClass}`,
      'data-testid': 'summary-row',
    },
    createElement('span', {
      className: 'dsh-invest-watchlist-summary-count',
    }, t(viewItems.length === 1 ? 'summary.row' : 'summary.rows', { n: viewItems.length })),
    avgValue === undefined
      ? null
      : createElement('span', {
        className: `dsh-invest-watchlist-summary-pct is-${avgSign}`,
        'data-testid': 'summary-avg',
      }, avgValue),
    summaryAmount === undefined
      ? null
      : createElement('span', {
        className: 'dsh-invest-watchlist-summary-amount',
        'data-testid': 'summary-amount',
      }, `$${formatCompact(summaryAmount, locale)}`)));
  } else {
    // 汇总偏好关掉时状态行仍回答「几只/均涨跌」,只是不再合成汇总的那一段。
    metaSegments.push(createElement('span', { key: 'count' }, t('surface.unique', { n: viewItems.length })));
    if (avgText !== undefined) {
      metaSegments.push(createElement('span', {
        key: 'avg',
        className: `dsh-invest-watchlist-meta-avg is-${avgSign}`,
        'data-testid': 'meta-avg',
      }, avgText));
    }
  }
  /*
   * 实测间隔明显大于设置值时才说一句：有订阅时节奏归宿主，`refreshSec` 只是下限，
   * 所以「比设置慢」是正常状态，但必须说出来 —— 否则用户以为设置没生效。
   */
  const slowQuotes = state.quoteGapMs !== undefined
    && state.quoteGapMs > Math.round(prefs.refreshSec * 1_500);
  if (slowQuotes) {
    metaSegments.push(createElement('span', {
      key: 'slow',
      className: 'dsh-invest-watchlist-meta-slow',
      'data-testid': 'meta-slow',
    }, t('status.slowerThanSetting', { sec: prefs.refreshSec })));
  }
  // 动态分组用自己的「上次更新」，不再重复显示行情时间。
  if (activeDynamic === undefined) {
    metaSegments.push(createElement('span', {
      key: 'time',
      className: 'dsh-invest-watchlist-meta-time',
      title: updatedTitle,
      'data-testid': 'meta-time',
    }, updatedAt));
  }
  const metaChildren: ReactNode[] = [];
  metaSegments.forEach((segment, index) => {
    if (index > 0) metaChildren.push(META_SEPARATOR);
    metaChildren.push(segment);
  });
  /*
   * 动态分组状态并入状态行：分组页签下面只留一行，刷新按钮始终在最右侧。
   * 有失败时用失败原因替换「上次更新」，避免两个时间/错误段挤在一起。
   */
  const dynamicProblem = activeDynamic === undefined
    ? undefined
    : dynamicError ?? (activeDynamic.lastStatus === 'error'
      ? activeDynamic.lastError ?? t('dynamic.failed')
      : undefined);
  const dynamicInline = activeDynamic === undefined ? undefined : createElement('span', {
    className: 'dsh-invest-watchlist-dynamic-inline',
    'data-testid': 'dynamic-bar',
  },
  createElement('span', {
    className: 'dsh-invest-watchlist-dynamic-inline-title',
    title: activeDynamic.rationale,
  }, `⚡ ${t('dynamic.bar')}`),
  dynamicProblem === undefined
    ? createElement('span', { className: 'dsh-invest-watchlist-dynamic-inline-time' },
      `${t('dynamic.lastUpdate')}: ${activeDynamic.lastRunAt === undefined
        ? t('dynamic.never')
        : dynamicTime(activeDynamic.lastRunAt, locale)}`)
    : createElement('span', {
      className: 'dsh-invest-watchlist-dynamic-inline-error',
      title: dynamicProblem,
    }, `${t('dynamic.failed')}: ${dynamicProblem}`),
  createElement('button', {
    type: 'button',
    className: 'dsh-invest-watchlist-dynamic-inline-refresh',
    'data-testid': 'dynamic-refresh',
    disabled: dynamicBusyId !== undefined,
    onClick: () => { void refreshDynamic(); },
  }, dynamicBusyId === activeGroup ? t('dynamic.refreshing') : t('dynamic.refresh')));

  const addGroupId = addTargetGroup();
  const addExisting = new Set(
    (document?.items ?? [])
      .filter((item) => item.groupId === addGroupId)
      .map((item) => instrumentRefKey(item)),
  );

  const moreExpanded = moreOpen;
  const moreButton = createElement('button', {
    type: 'button',
    className: `dsh-invest-watchlist-icon-button${moreExpanded ? ' is-open' : ''}`,
    'data-testid': 'more-button',
    'aria-label': t('chrome.more'),
    title: t('chrome.more'),
    'aria-haspopup': 'menu',
    'aria-expanded': moreExpanded,
    onClick: toggleMore,
  }, createElement(Ellipsis, {
    className: 'dsh-invest-watchlist-icon', size: GLYPH_SIZE, strokeWidth: 1.75, 'aria-hidden': 'true',
  }));

  /*
   * 工具栏的六个可重排件:每个键一个元素,`key` 直接挂在元素上 ——
   * `hotbarOrder.map` 按顺序画时 React 靠它去重。
   *
   * `search` 在 DOM 里是图标 + 输入框两个**兄弟**节点(没有包裹元素),所以用
   * Fragment 包着:多包一层 div 会让 `.is-search` 现有的排版规则全部失效。
   * 键集合由 `HOTBAR_KEYS` 保证是**全序**:少一个键,那个控件就永远不出现;
   * 重复的键会把同一个控件画两遍(两个搜索框收同一份 state)。
   */
  const toolbarParts: Record<HotbarKey, ReactElement> = {
    search: createElement(Fragment, { key: 'search' },
      createElement('span', {
        className: 'dsh-invest-watchlist-search-icon is-search',
        'aria-hidden': 'true',
      }, createElement(SearchGlyph, null)),
      createElement('input', {
        ref: searchRef,
        className: 'dsh-invest-watchlist-search is-search',
        type: 'search',
        value: q,
        placeholder: t('surface.search'),
        'aria-label': t('surface.search'),
        'data-hotbar-key': 'search',
        onChange: (event: { target: { value: string } }) => setQ(event.target.value),
      }),
    ),
    group: createElement(Fragment, { key: 'group' }),
    filter: createElement('div', {
      key: 'filter',
      className: 'dsh-invest-watchlist-toolbar-anchor is-filter-anchor',
      'data-hotbar-key': 'filter',
    },
      createElement(Menu, {
        open: filterOpen,
        portal: true,
        align: 'end',
        anchor: createElement('button', {
          type: 'button',
          className: `dsh-invest-watchlist-icon-button${filterOpen ? ' is-open' : ''}`
            + (filter.asset !== 'all' || filter.venue !== 'all' || filter.market !== 'all' || filter.favoritesOnly
              ? ' is-filtered' : ''),
          'data-testid': 'filter-button',
          'aria-label': t('filter.title'),
          title: t('filter.title'),
          'aria-expanded': filterOpen,
          onClick: () => {
            setFilterOpen((open) => !open);
            setColumnsOpen(false);
            setMoreOpen(false);
          },
        }, createElement(FilterGlyph, null)),
        items: filterMenuEntries,
        selectedIds: [
          `asset:${filter.asset}`,
          `venue:${filter.venue}`,
          `market:${filter.market}`,
          ...(filter.favoritesOnly ? ['favorites'] : []),
        ],
        listClassName: 'dsh-invest-watchlist-filtermenu',
        onSelect: (id: string) => {
          if (id.startsWith('asset:')) {
            setFilter((current) => ({ ...current, asset: id.slice('asset:'.length) as ListFilter['asset'] }));
            return;
          }
          if (id.startsWith('venue:')) {
            setFilter((current) => ({ ...current, venue: id.slice('venue:'.length) }));
            return;
          }
          if (id.startsWith('market:')) {
            setFilter((current) => ({ ...current, market: id.slice('market:'.length) as ListFilter['market'] }));
            return;
          }
          if (id === 'favorites') setFilter((current) => ({ ...current, favoritesOnly: !current.favoritesOnly }));
        },
        onClose: () => setFilterOpen(false),
      })),
    rowmode: createElement('div', {
      key: 'rowmode',
      className: 'dsh-invest-watchlist-toolbar-anchor is-rowmode-anchor',
      'data-hotbar-key': 'rowmode',
    },
      createElement(Menu, {
        open: rowModeOpen,
        portal: true,
        anchor: createElement('button', {
          type: 'button',
          className: `dsh-invest-watchlist-icon-button${rowModeOpen ? ' is-open' : ''}`,
          'data-testid': 'rowmode-button',
          'aria-label': t('rowMode.title'),
          title: t('rowMode.title'),
          'aria-expanded': rowModeOpen,
          onClick: toggleRowMode,
        }, createElement(RowModeGlyph)),
        items: rowModeMenuEntries,
        selectedIds: [`mode:${rowView.mode}`, `group:${rowView.group}`],
        listClassName: 'dsh-invest-watchlist-rowmodemenu',
        onSelect: (id: string) => {
          setRowModeOpen(false);
          if (id.startsWith('mode:')) setRowView({ mode: id.slice('mode:'.length) as RowMode });
          else if (id === 'clear-group') setRowView({ group: 'none' });
          else if (id.startsWith('group:')) setRowView({ group: id.slice('group:'.length) as GroupMode });
        },
        onClose: () => setRowModeOpen(false),
      })),
    columns: createElement('div', {
      key: 'columns',
      className: 'dsh-invest-watchlist-toolbar-anchor is-columns-anchor',
      'data-hotbar-key': 'columns',
    },
      createElement('button', {
        type: 'button',
        ref: columnsButtonRef,
        className: `dsh-invest-watchlist-icon-button${columnsOpen ? ' is-open' : ''}`,
        'data-testid': 'columns-button',
        'aria-label': t('chrome.columns'),
        title: t('chrome.columns'),
        // 弹层里是复选框与排序,不是菜单:用 disclosure 语义(expanded)而不是 haspopup。
        'aria-expanded': columnsOpen,
        onClick: toggleColumns,
      }, createElement(ColumnsGlyph, null)),
      columnsOpen && columnsPlacement !== undefined
        ? createPortal(columnsPopover, globalThis.document.body)
        : null),
    more: createElement('div', {
      key: 'more',
      className: 'dsh-invest-watchlist-toolbar-anchor is-more-anchor',
      'data-hotbar-key': 'more',
    },
      createElement(Menu, {
        open: moreOpen,
        portal: true,
        align: 'end',
        anchor: moreButton,
        items: moreMenuEntries,
        compact: prefs.density === 'compact',
        listClassName: 'dsh-invest-watchlist-moremenu',
        onSelect: runMoreAction,
        onClose: () => setMoreOpen(false),
      })),
  };
  /*
   * 添加/设置/更多不是「这一屏怎么排」的可重排项,但设置必须紧挨在更多左边。
   * 动态分组不允许手动加票:同一个 + 位置换成这组定义的编辑入口。
   */
  const batchAddButton = createElement('div', {
    key: 'batch-add',
    className: 'dsh-invest-watchlist-toolbar-anchor is-add-anchor',
  },
  activeDynamic === undefined
    ? createElement('button', {
      type: 'button',
      className: 'dsh-invest-watchlist-icon-button',
      'data-testid': 'batch-add-button',
      'aria-label': t('batch.open'),
      title: t('batch.open'),
      onClick: () => { openAddDialogRef.current(); },
    }, createElement(Plus, { className: 'dsh-invest-watchlist-icon', size: GLYPH_SIZE, strokeWidth: 1.75, 'aria-hidden': 'true' }))
    : createElement('button', {
      type: 'button',
      className: 'dsh-invest-watchlist-icon-button',
      'data-testid': 'dynamic-settings',
      'aria-label': t('dynamic.settings'),
      title: t('dynamic.settings'),
      onClick: () => { openDynamic(true); },
    }, createElement(SlidersHorizontal, { className: 'dsh-invest-watchlist-icon', size: GLYPH_SIZE, strokeWidth: 1.75, 'aria-hidden': 'true' })));
  const settingsButton = createElement('div', {
    key: 'settings',
    className: 'dsh-invest-watchlist-toolbar-anchor is-settings-anchor',
  },
  createElement('button', {
    type: 'button',
    className: `dsh-invest-watchlist-icon-button${settingsOpen ? ' is-open' : ''}`,
    'data-testid': 'table-settings-button',
    'aria-label': t('tableSettings.title'),
    title: t('tableSettings.title'),
    onClick: openSettings,
  }, createElement(Settings2, {
    className: 'dsh-invest-watchlist-icon', size: GLYPH_SIZE, strokeWidth: 1.75, 'aria-hidden': 'true',
  })));
  /*
   * 顺序表永远包含全部键,显隐另由 `hotbar-no-*` 决定;分组入口在上一行的
   * tablist 里,工具栏不再重复画一次。
   */
  const toolbarItems: ReactNode[] = hotbarOrder.flatMap((key) => {
    // 持仓页签按组合分段:行模式/聚合在这里没有意义,别给一个点了不动的控件。
    if (key === 'rowmode' && positionsMode) return [];
    if (key === 'more') return [batchAddButton, settingsButton, toolbarParts[key]];
    return key === 'group' ? [] : [toolbarParts[key]];
  });
  if (!hotbarOrder.includes('more')) toolbarItems.push(batchAddButton, settingsButton);
  const toolbar = createElement('div', {
    className: 'dsh-invest-watchlist-toolbar',
    role: 'toolbar',
    'aria-label': t('tab.title'),
    'data-testid': 'watchlist-toolbar',
  },
  ...toolbarItems);

  const groupTabs = createElement('div', {
    className: 'dsh-invest-watchlist-group-tabs',
    'data-testid': 'group-tabs',
  },
  createElement(GroupTabStrip, {
    t,
    groups,
    activeGroup,
    positions: positionsSource !== undefined,
    ...(tabMenu === null ? {} : { menuTargetId: tabMenu.tabId }),
    menuEnabled: document !== undefined,
    onSelect: chooseGroup,
    onOpenMenu: (id: string, point: { readonly x: number; readonly y: number }, keyboard: boolean) => {
      if (document === undefined) return;
      setTabMenu({ tabId: id, point, keyboard });
    },
  }),
  createElement('div', { className: 'dsh-invest-watchlist-group-tabs-end' },
    createElement('button', {
      type: 'button',
      className: 'dsh-invest-watchlist-icon-button',
      'data-testid': 'group-manage',
      'aria-label': t('group.manage'),
      title: t('group.manage'),
      onClick: () => { setManagerOpen(true); setCreateOpen(false); },
    }, createElement(Settings2, { size: 15, strokeWidth: 1.8, 'aria-hidden': 'true' })),
    createElement(Menu, {
      open: createOpen,
      portal: true,
      align: 'end',
      anchor: createElement('button', {
        type: 'button',
        className: 'dsh-invest-watchlist-group-add',
        'data-testid': 'group-create',
        'aria-label': t('group.create'),
        'aria-haspopup': 'menu',
        'aria-expanded': createOpen,
        title: t('group.create'),
        onClick: () => setCreateOpen((open) => !open),
      }, createElement(Plus, { size: 15, strokeWidth: 1.9, 'aria-hidden': 'true' }),
      createElement(ChevronDown, { size: 11, strokeWidth: 1.8, 'aria-hidden': 'true' })),
      items: [
        { id: 'new', label: t('group.new'), icon: createElement(Plus, { size: 14, 'aria-hidden': 'true' }) },
        { id: 'dynamic', label: t('group.createDynamic'), icon: createElement(Plus, { size: 14, 'aria-hidden': 'true' }) },
        { id: 'import', label: t('group.import') },
      ],
      listClassName: 'dsh-invest-watchlist-grouptabsmenu',
      onSelect: (id: string) => {
        setCreateOpen(false);
        if (id === 'new') { setGroupCreateOpen(true); return; }
        if (id === 'dynamic') { openDynamic(false); return; }
        if (id === 'import') void importDocument();
      },
      onClose: () => setCreateOpen(false),
    })));
  const head = createElement('div', { className: 'dsh-invest-watchlist-head' }, groupTabs, toolbar);

  /*
   * 根的呈现类(密度 / 涨跌配色 / 图标画法 / 工具栏显隐)。
   *
   * 只在主根上挂是不够的:Vela 里工具栏 portal 到宿主 header、详情 portal 到
   * dockStrip,各自成为**另一棵** `.dsh-invest-watchlist-root` 树,主根上的类进不去
   * —— 开关会看起来完全没生效。所以这份类串算一次,三个根都挂。顺序表保证键是全序,
   * 类名的出现顺序不随偏好变化。
   *
   * 烛台配色单独一份(见 candleClass):它只落在读涨跌色的块上,不跟着这份类串走到
   * 每一棵根。
   */
  const presentationClasses = `${prefs.density === 'compact' ? ' is-compact' : ''}`
    + `${prefs.colorScheme === 'intl' ? ' is-intl' : ''}`
    + `${iconStyle === 'hide' ? ' is-hide-icons' : ''}`
    + `${iconStyle === 'monochrome' ? ' is-monochrome-icons' : ''}`;
  const hotbarHideSuffix = HOTBAR_KEYS
    .filter((key) => !hotbar[key])
    .map((key) => ` hotbar-no-${key}`)
    .join('');
  addState.current = {
    t,
    symbolT,
    api,
    groupId: addGroupId,
    locale,
    sources,
    sourcesFailed,
    reloadSources,
    watchlistIds: new Set((document?.items ?? []).map((item) => instrumentRefKey(item))),
    existingIds: addExisting,
    onAdd: async (list) => {
      const ok = await store.add(list);
      if (ok) notify(t('batch.added', { n: list.length }));
      return ok;
    },
  };
  openAddDialogRef.current = (): void => {
    addSurface.current?.close();
    addSurface.current = openSymbolSearchSurface({
      title: symbolT('add.title'),
      ...(props.pages === undefined ? {} : { pages: props.pages }),
      onClose: () => { addSurface.current = null; },
      render: buildAddRender(),
    });
  };

  const toastNode = toast === undefined
    ? null
    : createElement('div', { className: 'dsh-invest-watchlist-toast', role: 'status' }, toast);

  /*
   * 详情页(核心组件)。名字/代码/价格用主表已经拿到的行情先画出来,详情接口
   * 回来后再补盘口与简况 —— 打开一行时不会先看到一块「加载中」的空壳。
   */
  const instrumentDetailNode = detailInstance === undefined || detailItem === undefined
    ? null
    : createElement(detailInstance.View);
  /*
   * 没有选中行就不占右栏:空态提示会把列表挤窄一半。分栏只在真有详情要画时出现。
   */
  const detailPaneVisible = detailHosted && detailItem !== undefined
    && (detailWide || (detailNarrow && detailPageActive));
  const splitDetailNode = detailPaneVisible && instrumentDetailNode !== null
    ? createElement('div', {
      className: 'dsh-invest-watchlist-detail-pane',
      'data-testid': 'watchlist-detail-pane',
    }, instrumentDetailNode)
    : null;

  /**
   * 拖动分隔条:按内容区的实际宽度折算百分比;夹取交给 split-prefs。
   * @param clientX - 指针的视口横坐标。
   */
  const moveSplit = (clientX: number): void => {
    const rect = splitContentRef.current?.getBoundingClientRect();
    if (rect === undefined || rect.width <= 0) return;
    setSplitPct(clampSplitPct(((clientX - rect.left) / rect.width) * 100));
  };

  const endSplit = (): void => {
    setSplitDragging(false);
    writeSplitPct(splitPct);
  };

  const splitHandle = splitDetailNode === null
    ? null
    : createElement('div', {
      className: `dsh-invest-watchlist-splitter${splitDragging ? ' is-dragging' : ''}`,
      role: 'separator',
      'aria-orientation': 'vertical',
      'aria-label': t('split.resize'),
      'aria-valuemin': SPLIT_MIN_PCT,
      'aria-valuemax': SPLIT_MAX_PCT,
      'aria-valuenow': Math.round(splitPct),
      tabIndex: 0,
      'data-testid': 'watchlist-splitter',
      onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => {
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.focus();
        event.currentTarget.setPointerCapture(event.pointerId);
        setSplitDragging(true);
      },
      onPointerMove: (event: ReactPointerEvent<HTMLDivElement>) => {
        if (!splitDragging) return;
        moveSplit(event.clientX);
      },
      onPointerUp: (event: ReactPointerEvent<HTMLDivElement>) => {
        if (!splitDragging) return;
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
        endSplit();
      },
      onPointerCancel: () => {
        if (splitDragging) endSplit();
      },
      onDoubleClick: () => {
        setSplitPct(SPLIT_DEFAULT_PCT);
        writeSplitPct(SPLIT_DEFAULT_PCT);
      },
      onKeyDown: (event: ReactKeyboardEvent<HTMLDivElement>) => {
        const step = event.shiftKey ? 8 : 2;
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault();
          const next = clampSplitPct(splitPct + (event.key === 'ArrowRight' ? step : -step));
          setSplitPct(next);
          writeSplitPct(next);
        } else if (event.key === 'Home' || event.key === 'End') {
          event.preventDefault();
          const next = event.key === 'Home' ? SPLIT_MIN_PCT : SPLIT_MAX_PCT;
          setSplitPct(next);
          writeSplitPct(next);
        }
      },
    });


  return createElement('div', {
    ref: rootRefCallback,
    className: `dsh-invest-watchlist-root${presentationClasses}`
      + `${props.velaPanel === true ? ' is-vela-panel' : ''}`
      + hotbarHideSuffix
      + (detailNarrow && detailPageActive && detailInstance !== undefined ? ' is-detail-full' : ''),
    'data-testid': 'watchlist-surface',
    ...(detailNarrow && detailPageActive ? { 'data-layout': 'detail' } : {}),
  },
  managerOpen
    ? createElement(GroupManager, {
      groups,
      items: document?.items ?? [],
      quotes: state.quotes,
      t,
      locale,
      loadQuotes: loadQuotesFor,
      onPatch: (patch) => { void store.patch(patch); },
      onDeleted: (id: string) => { if (viewGroupIds(groups, id).has(groupId)) setGroupId(GROUP_ALL); },
      onNotify: (message) => { notify(message); },
      onClose: () => { setManagerOpen(false); },
    })
    : null,
  toastNode,
  head,
  /*
   * 刷新中只说给读屏听:spinner 是 aria-hidden,按钮禁用也不播报。live region
   * 必须**先存在**再改文本才会被念出来,所以它一直挂着,空的时候没有视觉占位。
   */
  createElement('div', {
    className: 'dsh-invest-watchlist-sr',
    role: 'status',
    'data-testid': 'refresh-status',
  }, state.refreshing ? t('surface.refreshing') : ''),
  createElement('div', {
    className: `dsh-invest-watchlist-meta${candleClass}${activeDynamic === undefined ? '' : ' is-dynamic'}`,
    'data-testid': 'watchlist-meta',
  },
  createElement('span', { className: 'dsh-invest-watchlist-meta-stats' }, ...metaChildren),
  dynamicInline === undefined ? null : dynamicInline),
  sourceBanner === undefined ? null : createElement('div', {
    className: 'dsh-invest-watchlist-banner is-warning',
  }, sourceBanner),
  state.error === undefined ? null : createElement('div', {
    className: 'dsh-invest-watchlist-banner is-warning',
  }, `${t('error.title')}: ${state.error.message}`,
  state.error.retryable
    ? createElement('button', {
      type: 'button',
      className: 'dsh-invest-watchlist-button',
      onClick: () => { void store.refresh(); },
    }, t('surface.retry'))
    : null),
  !positionsMode || positionRead.state.error === undefined ? null : createElement('div', {
    className: 'dsh-invest-watchlist-banner is-warning',
    'data-testid': 'positions-error',
  }, `${t('positions.error')}: ${positionRead.state.error.message}`,
  positionRead.state.error.retryable
    ? createElement('button', {
      type: 'button',
      className: 'dsh-invest-watchlist-button',
      onClick: () => { positionRead.refresh(); },
    }, t('surface.retry'))
    : null),
  createElement('div', {
    className: `dsh-invest-watchlist-content${splitDetailNode === null ? '' : ' is-split'}`,
    ref: splitDetailNode === null ? undefined : splitContentRef,
  },
    createElement('div', {
      className: `dsh-invest-watchlist-main${splitDetailNode === null ? '' : ' is-split'}`,
      ...(splitDetailNode === null
        ? {}
        : { style: { width: `${splitPct}%` } }),
    },
      createElement('div', { className: 'dsh-invest-watchlist-table' },
        showEmpty
          ? createElement('div', { className: 'dsh-invest-watchlist-empty' },
            emptyText,
            props.invest?.onboarding === undefined
              ? null
              : createElement('button', {
                type: 'button',
                className: 'dsh-invest-watchlist-empty-action',
                onClick: () => { props.invest?.onboarding.request(); },
              }, t('surface.emptyAction')))
          : createElement(GridTable, {
            rows: gridRows,
            venueCounts,
            quotes: state.quotes,
            ...(gridEmptyText === undefined ? {} : { emptyText: gridEmptyText }),
            columns,
            selectedId: state.selected,
            density: prefs.density,
            t,
            locale,
            presentation,
            resizable,
            sort,
            ...(aiColumns.length === 0 ? {} : {
              ai: {
                headers: aiHeaderMap,
                states: aiStates,
                cells: aiCells,
                refreshingCells: ai.refreshingCells,
                onRefresh: (columnId: string) => { void refreshAiColumn(columnId); },
                onRefreshCell: (columnId: string, membershipId: string) => { void refreshAiCell(columnId, membershipId); },
              },
            }),
            onSort: handleSort,
            onSelect: (item: { id: string }) => {
              // 点行 = 看这只票的详情;只报点击,方向键移动不报。
              if (state.selected !== item.id) {
                props.invest?.report?.('ui.instrument.select', { instrument: item.id, from: 'watchlist' });
              }
              selectItem(item.id);
              openDetailPage(item.id);
            },
            onVisibleRange: (rows: readonly WatchlistRowKey[]) => {
              store.setQuotesVisible(rows);
            },
            /*
             * 右键先选中再开菜单。不选的话「置顶/从自选移除」作用于**上一个**
             * 选中行 —— 菜单明明开在 SOL 上,删掉的却是 ETH。
             */
            onContextMenu: (item: { id: string }, x: number, y: number) => {
              // 持仓行没有可执行的 membership 动作；别开一个空菜单。
              if (!document?.items.some((one) => one.id === item.id)) return;
              if (state.selected !== item.id) selectItem(item.id);
              setColumnMenu(null);
              setMenu({ x, y, itemId: item.id });
            },
            onColumnMenu: (column, point) => {
              setMenu(null);
              setColumnMenu({ x: point.x, y: point.y, column });
            },
            onKeyDown,
          })),
      props.showDetail === false || !symbolPanel || detailHosted || selectedItem === undefined
        ? null
        : detailContent),
    splitHandle,
    splitDetailNode),
  rowMenu === null
    ? null
    : createElement(Menu, {
      open: true,
      anchor: null,
      portal: true,
      autoFocus: true,
      contextual: true,
      anchorPoint: { x: rowMenu.x, y: rowMenu.y },
      items: rowMenuEntries(rowMenu.actions),
      // 密度是面板的偏好;菜单 portal 到 body 后继承不到根上的字号。
      compact: prefs.density === 'compact',
      listClassName: 'dsh-invest-watchlist-rowmenu',
      // 菜单关掉后焦点回网格:否则按一次 Esc 焦点就掉到 body 上,方向键没人接。
      returnFocus: () => rootRef.current?.querySelector<HTMLElement>('[data-testid="watchlist-grid"]') ?? null,
      onSelect: (id: string) => {
        const action = rowActionById(rowMenu.actions, id);
        setMenu(null);
        if (action !== undefined) void runAction(action);
      },
      onClose: () => { setMenu(null); focusGrid(); },
    }),
  columnMenu === null || columnMenuItems.length === 0
    ? null
    : createElement(Menu, {
      open: true,
      anchor: null,
      portal: true,
      autoFocus: true,
      contextual: true,
      anchorPoint: { x: columnMenu.x, y: columnMenu.y },
      items: columnMenuItems,
      selectedIds: (() => {
        const menuColumn = columnMenu.column;
        const menuKey = aiColumns.some((one) => aiContributionId(one.id) === menuColumn.contribution.id)
          ? menuColumn.contribution.id
          : columnKind(menuColumn.contribution.id);
        return sort.key === menuKey ? [`sort:${sort.dir}`] : [];
      })(),
      compact: prefs.density === 'compact',
      listClassName: 'dsh-invest-watchlist-columnmenu',
      returnFocus: () => rootRef.current?.querySelector<HTMLElement>('[data-testid="watchlist-grid"]') ?? null,
      onSelect: runColumnMenu,
      onClose: () => setColumnMenu(null),
    }),
  tabMenu === null || tabMenuItems.length === 0
    ? null
    : createElement(Menu, {
      open: true,
      anchor: null,
      portal: true,
      autoFocus: tabMenu.keyboard,
      contextual: true,
      anchorPoint: tabMenu.point,
      items: tabMenuItems,
      compact: prefs.density === 'compact',
      listClassName: 'dsh-invest-watchlist-groupmenu',
      returnFocus: () => groupTabNode(tabMenu.tabId),
      onSelect: runTabMenuAction,
      onClose: closeTabMenu,
    }),
  groupCreateOpen
    ? createElement(GroupDialog, {
      t,
      onClose: () => setGroupCreateOpen(false),
      existingNames: groups,
      onSubmit: (name) => {
        setGroupCreateOpen(false);
        void store.createGroup(name).then((id) => {
          if (id !== undefined) chooseGroup(id);
        });
      },
    })
    : null,
  renameTarget === undefined
    ? null
    : createElement(GroupDialog, {
      t,
      mode: 'rename',
      initialName: renameTarget.name,
      existingNames: groups,
      exceptId: renameTarget.id,
      onClose: () => {
        const id = renameTarget.id;
        setRenameGroupId(null);
        setTimeout(() => focusGroupTab(id), 0);
      },
      onSubmit: (name: string) => {
        const id = renameTarget.id;
        setRenameGroupId(null);
        void store.patch((current) => {
          const outcome = renameGroup(current.groups, id, name);
          return outcome.ok ? { groups: outcome.groups } : undefined;
        }).then((ok) => {
          if (!ok) notify(t('group.actionFailed'));
          setTimeout(() => focusGroupTab(id), 0);
        });
      },
    }),
  deleteTarget === undefined
    ? null
    : createElement(Modal, {
      open: true,
      title: t('group.delete'),
      closeLabel: t('surface.close'),
      onClose: cancelGroupDelete,
      className: 'dsh-invest-watchlist-group-dialog',
      footer: createElement(Fragment, null,
        createElement('button', {
          type: 'button',
          className: 'dsh-invest-watchlist-button',
          onClick: cancelGroupDelete,
        }, t('group.cancel')),
        createElement('button', {
          type: 'button',
          className: 'dsh-invest-watchlist-button is-danger',
          'data-testid': 'group-delete-confirm',
          onClick: confirmGroupDelete,
        }, t('group.deleteAction'))),
    },
    createElement('p', { className: 'dsh-invest-watchlist-group-dialog-text' },
      deleteTarget.childCount > 0
        ? t('group.deleteTreeConfirm', {
          name: deleteTarget.group.name,
          g: deleteTarget.childCount,
          n: deleteTarget.memberCount,
        })
        : t('group.deleteConfirm', {
          name: deleteTarget.group.name,
          n: deleteTarget.memberCount,
        }))),
  shareTarget === undefined || document === undefined
    ? null
    : createElement(GroupShareImage, {
      group: shareTarget,
      groups: document.groups,
      items: document.items,
      quotes: state.quotes,
      t,
      locale,
      now: Date.now(),
      loadQuotes: loadQuotesFor,
      takeFocus: true,
      onClose: () => {
        const id = shareTarget.id;
        setShareImageGroupId(null);
        setTimeout(() => focusGroupTab(id), 0);
      },
    }),
  dynamicOpen && !dynamicPageOpen
    ? createElement(DynamicGroupDialog, {
      t,
      dynamicApi,
      ...(dynamicEditGroup === undefined ? {} : { group: dynamicEditGroup }),
      onCreated: (id, outcome) => { finishDynamic(id, t('dynamic.created'), outcome); },
      onUpdated: (id, outcome) => { finishDynamic(id, t('dynamic.updated'), outcome); },
      onClose: closeDynamic,
    })
    : null,
  aiRefreshAllOpen && aiGroupId !== undefined
    ? createElement(AiRefreshAllDialog, {
      t,
      columns: aiColumns,
      rowCount: aiRowCount,
      onClose: () => setAiRefreshAllOpen(false),
      onCancelRun: ai.cancelAll,
      onRun: (onProgress) => ai.refreshAll(aiColumns.map((column) => column.id), onProgress),
      onDone: (result) => {
        notify(t('aiRefresh.done', { refreshed: result.refreshed, failed: result.failed }));
      },
    })
    : null,
  aiRunColumn === undefined
    ? null
    : createElement(Modal, {
      open: true,
      headless: true,
      title: t('aiRun.title'),
      onClose: () => setAiRunDetail(null),
      className: 'dsh-invest-watchlist-airun-modal',
    }, createElement(AiRunPanel, {
      t,
      column: aiRunColumn,
      state: aiStates.get(aiContributionId(aiRunColumn.id)),
      snapshot: ai.snapshot,
      api: aiApi,
      groupId: aiGroupId,
      lookup: membershipLookup,
      onClose: () => setAiRunDetail(null),
      onRefresh: refreshAiColumn,
      onRefreshCell: refreshAiCell,
    })),
  settingsOpen
    ? createElement(TableSettings, {
      t,
      columns,
      view,
      document,
      prefs,
      settings: props.settings,
      tablePrefs,
      onTablePrefs: setTablePrefs,
      hasFunding,
      ...(importNotice === undefined ? {} : { importNotice }),
      importRetryable,
      onImportRetry: () => { void retryTradingViewImport(); },
      onImport: () => { void importDocument(); },
      onImportTradingView: () => { void importTradingView(); },
      onSetView: (next) => { void store.setView(next); },
      onResetColumns: () => { void store.setView({ sort, columns: [] }); },
      onCreateGroup: (name) => { void store.createGroup(name); },
      ai: {
        groupId: aiGroupId,
        columns: aiColumns,
        states: aiStates,
        snapshot: ai.snapshot,
        errors: ai.errors,
        api: aiApi,
        models: () => dynamicApi.models(),
        onSave: saveAiColumn,
        onDelete: deleteAiColumn,
        onRefresh: refreshAiColumn,
        onRefreshCell: refreshAiCell,
        lookup: membershipLookup,
      },
      onReorderGroups: reorderGroups,
      ...(settingsAiColumnId === undefined ? {} : { initialAiColumnId: settingsAiColumnId }),
      onClose: () => {
        setSettingsOpen(false);
        setSettingsAiColumnId(undefined);
        setImportNotice(undefined);
      },
    })
    : null,
  pendingRemove === null
    ? null
    : createElement('div', {
      className: 'dsh-invest-watchlist-confirm',
      'data-testid': 'confirm-overlay',
    },
    /*
     * 就地弹层(不是 window.confirm):宿主的 confirm 是同步阻塞的原生框,样式
     * 不可控、也挡不住「移除」真正对应的那一行是哪只票。这里显式写出代码。
     */
    createElement('div', {
      ref: removeDialogRef,
      className: 'dsh-invest-watchlist-confirm-box',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': confirmTitleId,
      'data-testid': 'confirm-remove',
    },
    createElement('div', {
      id: confirmTitleId,
      className: 'dsh-invest-watchlist-confirm-title',
    }, t('confirm.remove', { code: removeCodeOf(pendingRemove) })),
    createElement('div', { className: 'dsh-invest-watchlist-confirm-actions' },
      createElement('button', {
        type: 'button',
        ref: removeCancelRef,
        className: 'dsh-invest-watchlist-button',
        'data-testid': 'confirm-cancel',
        onClick: () => { closeRemove(true); },
      }, t('confirm.cancel')),
      createElement('button', {
        type: 'button',
        className: 'dsh-invest-watchlist-button is-danger',
        'data-testid': 'confirm-accept',
        onClick: confirmRemove,
      }, t('confirm.removeAction'))))));
}
