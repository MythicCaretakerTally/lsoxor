// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Glide Data Grid 主表的 React 接线。
 *
 * 为什么换到 canvas:自选每 5 秒整表刷一次行情。旧 DOM 表的
 * `viewport.updateRows()` 在行数不变时逐行 `await row.update()`,里面每个 cell
 * 都要 `await getCellValue()` 回表取数 —— 一次刷新被拆成几百个微任务,每个微任务
 * 之后浏览器都做一次样式更新;页面上 130+ 条 :has 规则让每次重算约 46ms,整轮
 * 于是被拉成 1.5 秒。Glide 把表画在 canvas 上:数据变了只重绘可见区域,不产生
 * 表格 DOM、不触发样式重算。
 *
 * 组件只做接线:列/行、可见范围、点击/右键/表头/键盘、选中底色。单元格长什么样
 * 在 `grid-render.ts` 里(纯函数,不依赖 canvas 也能测)。
 *
 * @module dsh-invest-watchlist/client/components/grid-table
 */

import { createElement, useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import {
  DataEditor,
  GridCellKind,
  getDefaultTheme,
  withAlpha,
  type DataEditorRef,
  type GridCell,
  type GridColumn,
  type Item,
  type Rectangle,
  type Theme,
} from '@glideapps/glide-data-grid';
import type { WatchlistItem, WatchlistQuote } from 'dsh-invest/client/service';
import type { WatchlistRowKey } from '../store.ts';
import { isAiColumnId } from '../../shared/ai.ts';
import { columnKind, isBuiltInColumnId, isSortableKind, type ResolvedColumn } from '../columns.ts';
import {
  buildGridPayload,
  columnMinWidth,
  DEFAULT_GRID_PRESENTATION,
  DEFAULT_ROW_HEIGHT,
  isSectionRow,
  presentationClass,
  quotesWindowRange,
  visibleQuoteRows,
  type GridPresentation,
  type GridRow,
  type PayloadColumn,
} from '../grid.ts';
import type { Translate } from '../i18n.ts';
import {
  AI_CELL_REFRESH_ZONE,
  cellOf,
  paletteFrom,
  paletteTheme,
  samePalette,
  watchlistRenderers,
  type WatchlistPalette,
} from '../grid-render.ts';
import { readTablePrefs, writeTablePrefs } from '../table-prefs.ts';
import type { AiCellLine, AiColumnState, AiHeaderInfo } from '../ai-columns.ts';
import { observeThemeChange } from '../theme-observer.ts';

/** 表格的内边距(名字列左对齐用)。 */
const CELL_PADDING = 8;

/** 触屏长按开行菜单的判定:与系统长按一致,短了滑动会误开、长了像没反应。 */
const LONG_PRESS_MS = 600;
const LONG_PRESS_SLOP_PX = 8;

/** 表头高度(DataEditor 的 headerHeight,sticky 分组条要从它下面开始)。 */
const HEADER_HEIGHT = 32;

/** AI 列表头右侧两个按钮的宽度:刷新在最右,排序在它左边。 */
const AI_REFRESH_ZONE = 26;
const AI_SORT_ZONE = 22;

/** 列宽写回偏好的防抖:拖动时每帧都会回调,不能每帧落一次盘。 */
const COLUMN_WIDTH_DEBOUNCE_MS = 300;

/** GridTable 的 props。 */
export interface GridTableProps {
  /**
   * 要画的行。
   *
   * 可以夹**分组标题行**(`{ section, count }`):标题只画在第一列,其余列留空。
   * 行号因此是**数据行号**,不是 membership 下标 —— 点击/右键/选中都必须先经过这里。
   */
  readonly rows: readonly GridRow[];
  /** 聚合行代表的交易场所数(键是代表行 membership id)。 */
  readonly venueCounts?: ReadonlyMap<string, number>;
  readonly quotes: ReadonlyMap<string, WatchlistQuote>;
  readonly columns: readonly ResolvedColumn[];
  readonly selectedId: string | null;
  readonly density: 'compact' | 'comfortable';
  readonly t: Translate;
  /** 插件语言(决定数字区域,例如 `1.5亿` vs `150M`);缺省按英文区域。 */
  readonly locale?: string;
  /** 呈现选项(命名/配色/烛台配色);变化后重新解析调色板并重绘。 */
  readonly presentation?: GridPresentation;
  /** 是否允许拖动表头边界改列宽(Glide 原生 resizer)。 */
  readonly resizable?: boolean;
  /** 表格为空时的文案；首屏 loading 用它而不是「没有数据」。 */
  readonly emptyText?: string;
  /**
   * 当前的视图排序。
   *
   * Glide **不排序**:排序是 surface 的 `view.sort`,表头只负责把点击转成 `onSort`。
   * 这里拿到它只是为了把 ▲/▼ 画对。
   */
  readonly sort?: { readonly key: string; readonly dir: 'asc' | 'desc' };
  onSelect(item: WatchlistItem): void;
  onVisibleRange(rows: readonly WatchlistRowKey[]): void;
  onContextMenu(item: WatchlistItem, x: number, y: number): void;
  /** 表头右键:列菜单(锚点用视口坐标)。 */
  onColumnMenu?(column: ResolvedColumn, point: { readonly x: number; readonly y: number }): void;
  onKeyDown?(event: KeyboardEvent, item: WatchlistItem | undefined): void;
  /** 表头点击排序(参数是列的短名,例如 `pct`)。 */
  onSort?(kind: string): void;
  /** AI 列:表头、状态、单元格与刷新。 */
  readonly ai?: {
    readonly headers: ReadonlyMap<string, AiHeaderInfo>;
    readonly states: ReadonlyMap<string, AiColumnState>;
    readonly cells: ReadonlyMap<string, ReadonlyMap<string, readonly AiCellLine[]>>;
    readonly refreshingCells: ReadonlySet<string>;
    onRefresh(columnId: string): void;
    onRefreshCell(columnId: string, membershipId: string): void;
  };
}

/**
 * 列 id → 可排序的短名;注入列一律返回空串。
 *
 * 注入列可以叫 `acme:price`,短名与内建列撞上,但它没有内建列的比较语义:让它
 * 可排序会把内建的 price 排掉,而表头上看起来是另一个列在起作用。表头/排序指示器
 * 只认内建列。
 * @param id - 贡献 id(可能是短名或完整 id)。
 * @returns 内建列的短名,或空串。
 */
function sortableKindOf(id: string | undefined): string {
  if (id === undefined) return '';
  const short = isBuiltInColumnId(id) ? columnKind(id) : '';
  return isSortableKind(short) ? short : '';
}

/**
 * 窄面板下按优先级保留列,并把宽度收到面板内。
 *
 * 与列显隐偏好分开:偏好说「用户要哪些列」,这里回答「这么窄放得下哪些、各自多宽」。
 * @param columns - 显式可见的列(已含用户勾选)。
 * @param availableWidth - 容器宽度(px);0 表示还没测到。
 * @returns 要画的列(同一批对象,顺序不变)。
 */
export function fitColumnsToWidth(
  columns: readonly ResolvedColumn[],
  availableWidth: number,
): readonly ResolvedColumn[] {
  if (availableWidth <= 0 || columns.length === 0 || availableWidth >= 560) return columns;
  const originalTotal = columns.reduce((sum, column) => sum + (column.width ?? 0), 0);
  if (originalTotal <= availableWidth) return columns;
  const byKind = new Map<string, ResolvedColumn>();
  for (const column of columns) {
    const kind = isBuiltInColumnId(column.contribution.id) ? columnKind(column.contribution.id) : '';
    if (kind !== '' && !byKind.has(kind)) byKind.set(kind, column);
  }
  const keep = new Set<string>();
  let used = 0;
  const add = (column: ResolvedColumn): void => {
    const width = columnMinWidth(column.contribution.id) || (column.width ?? 0);
    keep.add(column.contribution.id);
    used += width;
  };
  // 必选列按顺序放;连它们都放不下时只留名称。
  for (const kind of ['name', 'price', 'pct']) {
    const column = byKind.get(kind);
    if (column === undefined) continue;
    if (keep.size === 0) { add(column); continue; }
    const width = columnMinWidth(column.contribution.id) || (column.width ?? 0);
    if (used + width <= availableWidth) add(column);
  }
  // 时间序列/状态优先;成交额、涨跌额等在更宽时再出现。
  for (const kind of ['spark', 'status', 'amount', 'chg', 'turnover', 'vr', 'funding']) {
    const column = byKind.get(kind);
    if (column === undefined) continue;
    const width = columnMinWidth(column.contribution.id) || (column.width ?? 0);
    if (used + width <= availableWidth) add(column);
  }
  // 注入列没有优先级:放得下就保留,放不下不在窄面板硬塞。
  for (const column of columns) {
    const kind = isBuiltInColumnId(column.contribution.id) ? columnKind(column.contribution.id) : '';
    if (kind !== '') continue;
    const width = column.width ?? 0;
    if (used + width <= availableWidth) { keep.add(column.contribution.id); used += width; }
  }
  return columns.filter((column) => keep.has(column.contribution.id));
}

/**
 * 把列宽之和补到可用宽度。
 *
 * 列宽之和小于容器时右侧会留一条空白;这里让名称列吸收差额(没有名称列时给第一列)。
 * 窄面板上列宽之和更大,保持原样由 Glide 横向滚动。只影响渲染宽度,不写回偏好。
 * @param columns - 当前可见列。
 * @param availableWidth - 表格外层实测宽度(px)。
 * @returns 用于渲染的列(可能是原数组)。
 */
export function stretchColumnsToWidth(
  columns: readonly ResolvedColumn[],
  availableWidth: number,
): readonly ResolvedColumn[] {
  if (availableWidth <= 0 || columns.length === 0) return columns;
  const total = columns.reduce((sum, column) => sum + (column.width ?? 0), 0);
  if (total >= availableWidth) return columns;
  const extra = availableWidth - total;
  /*
   * 差额**均分**给所有可见列。早先全给名称列,结果是名称列吃掉一半宽度、其余列
   * 挤成一条;名称列本身有 140 的上限,不需要靠吸干差额来撑满。
   */
  const share = Math.floor(extra / columns.length);
  const remainder = extra - share * columns.length;
  return columns.map((column, index) => ({
    ...column,
    width: (column.width ?? 0) + share + (index === 0 ? remainder : 0),
  }));
}

/** 空的 text cell(列不在视图里时的兜底)。 */
const EMPTY_CELL: GridCell = { kind: GridCellKind.Text, allowOverlay: false, data: '', displayData: '' };

/** 表格。 */
export function GridTable(props: GridTableProps): ReactElement {
  const containerRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<DataEditorRef>(null);
  const [palette, setPalette] = useState<WatchlistPalette>(() => paletteFrom(null));
  const [widths, setWidths] = useState<Record<string, number>>(() => readTablePrefs().columnWidths);
  const [availableWidth, setAvailableWidth] = useState(0);
  const [visibleRange, setVisibleRange] = useState<Rectangle>({ x: 0, y: 0, width: 0, height: 0 });
  const visibleRangeRef = useRef<Rectangle>(visibleRange);
  visibleRangeRef.current = visibleRange;
  const pressRef = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null);
  /** 长按刚开过菜单:紧随其后的 click 不该再选中/打开详情。 */
  const suppressClickRef = useRef(false);
  const widthTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // 容器宽度:决定窄面板下保留哪些列。
  useEffect(() => {
    const el = containerRef.current;
    if (el === null) return undefined;
    const measure = (): void => setAvailableWidth(el.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  /**
   * 重读容器上的 --wl-*。
   *
   * 宿主涨跌方向(`cn`/`intl`)是 root 的 `.is-intl` 覆盖变量后继承下来的,所以只
   * 看信号、不看 dark/light;值没变就保持原对象,避免主题观察者的重复通知引发
   * 整表重绘。
   */
  const refreshPalette = useCallback(() => {
    setPalette((previous) => {
      /*
       * 变量定义在 `.dsh-invest-watchlist-root` 上,容器只是继承者。挂载时就近取
       * root,比读容器更稳:样式表/根类名晚一帧就位时容器上的计算值还是空的,
       * 会退回 paletteFrom 的深色兜底,并在 canvas 上一直留着。
       */
      const host = containerRef.current?.closest('.dsh-invest-watchlist-root') ?? containerRef.current;
      const next = paletteFrom(host as HTMLElement | null);
      return samePalette(previous, next) ? previous : next;
    });
  }, []);

  /*
   * 挂载那一刻容器可能还不在承载 `--wl-*` 的 root 里(宿主晚一步把面板挂到
   * 页签下),算出来的调色板是深色兜底,而 canvas 只在换调色板时重绘。首帧之后
   * 的一小段时间里重读几次,直到读到的与宿主一致;主题信号仍走 observer。
   */
  useEffect(() => {
    refreshPalette();
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const retry = (): void => {
      attempt += 1;
      if (attempt > 10) return;
      timer = setTimeout(() => {
        refreshPalette();
        retry();
      }, 150);
    };
    retry();
    const stop = observeThemeChange(refreshPalette);
    return () => {
      if (timer !== undefined) clearTimeout(timer);
      stop();
    };
  }, [refreshPalette]);

  // 烛台配色与宿主方向变化会改容器/root 上的变量,不依赖信号也得重读一次。
  useEffect(() => {
    refreshPalette();
  }, [props.presentation?.candleColors, props.presentation?.colorScheme, refreshPalette]);

  const presentation = props.presentation ?? DEFAULT_GRID_PRESENTATION;

  const visible = useMemo(
    () => stretchColumnsToWidth(
      fitColumnsToWidth(props.columns.filter((column) => column.visible), availableWidth),
      availableWidth,
    ),
    [props.columns, availableWidth],
  );

  /*
   * 传**全部**列而不是 `visible`:价格格的涨幅由 `buildGridPayload` 从隐藏的 pct 列
   * 补算,提前过滤会让它读不到涨跌幅。渲染仍只按 `visible`。
   */
  const payload = useMemo(() => buildGridPayload(
    props.rows,
    props.quotes,
    props.columns,
    props.t,
    props.locale,
    Date.now(),
    props.venueCounts,
    presentation,
    props.ai === undefined ? undefined : {
      headers: props.ai.headers,
      cells: props.ai.cells,
      refreshing: props.ai.refreshingCells,
    },
  ), [props.rows, props.quotes, props.columns, props.t, props.locale, props.venueCounts, presentation,
    props.ai?.headers, props.ai?.cells, props.ai?.refreshingCells]);

  /** 列的 formatter/style 按 id 取:payload 的列含被宽度裁掉的列,下标与 `visible` 不一一对应。 */
  const cellsById = useMemo(() => {
    const map = new Map<string, PayloadColumn>();
    for (const column of payload.columns) map.set(column.id, column);
    return map;
  }, [payload]);

  /**
   * 每行的整行数据:cell 的 formatter/style 要跨列读(price 的涨跌方向读 pct)。
   *
   * 按需建、按 payload 缓存:一行只在被画到时才组装,不会因为行情帧把 5,000 行
   * 的整行对象全部重建一遍。payload 一换缓存就跟着换。
   */
  const rowData = useMemo(() => {
    const rows = new Map<number, Record<string, unknown>>();
    return (index: number): Record<string, unknown> => {
      const hit = rows.get(index);
      if (hit !== undefined) return hit;
      const data: Record<string, unknown> = {};
      for (const [id, values] of Object.entries(payload.data)) data[id] = values[index];
      rows.set(index, data);
      return data;
    };
  }, [payload]);

  /*
   * 上下滚动时把当前分组标题钉在表头下方。Glide 没有 sticky 行,canvas 里也画不出
   * 跨行覆盖,所以用一个绝对定位的 DOM 条:只从视口顶部往上找最近的 section,
   * 且只有当那一行**已经滚出视口**时才显示(还在视口里就让它自己画)。
   */
  const stickySection = useMemo(() => {
    const rows = props.rows;
    if (rows.length === 0) return undefined;
    const top = Math.max(0, Math.min(visibleRange.y, rows.length - 1));
    for (let index = top; index >= 0; index -= 1) {
      const row = rows[index];
      if (row !== undefined && isSectionRow(row)) {
        return index < visibleRange.y ? row : undefined;
      }
    }
    return undefined;
  }, [props.rows, visibleRange.y]);

  // 触屏按手指尺寸给行高（canvas 里没有 CSS 能兜底），其余跟密度走。
  const coarsePointer = typeof window !== 'undefined'
    && ((typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches)
      || (navigator.maxTouchPoints ?? 0) > 0);
  const rowHeight = coarsePointer ? 44 : props.density === 'compact' ? 28 : DEFAULT_ROW_HEIGHT;

  const sortKind = sortableKindOf(props.sort?.key);

  const gridColumns: GridColumn[] = useMemo(() => visible.map((column) => {
    const id = column.contribution.id;
    const title = typeof column.contribution.title === 'function' ? column.contribution.title() : column.contribution.title;
    const aiHeader = props.ai?.headers.get(id);
    const titleText = aiHeader === undefined
      ? title
      : aiHeader.labels.length >= 2 ? `${aiHeader.name}: ${aiHeader.labels.join(' / ')}` : aiHeader.name;
    return {
      id,
      title: titleText,
      width: widths[id] ?? Math.max(columnMinWidth(id), column.width ?? 0),
    };
  }), [visible, widths, props.ai?.headers]);

  /** 把列宽写回偏好(防抖)。 */
  const persistWidths = useCallback((next: Record<string, number>) => {
    if (widthTimerRef.current !== undefined) clearTimeout(widthTimerRef.current);
    widthTimerRef.current = setTimeout(() => {
      widthTimerRef.current = undefined;
      writeTablePrefs({ ...readTablePrefs(), columnWidths: next });
    }, COLUMN_WIDTH_DEBOUNCE_MS);
  }, []);

  useEffect(() => () => {
    if (widthTimerRef.current !== undefined) clearTimeout(widthTimerRef.current);
  }, []);

  /** 屏幕坐标 → cell;用 Glide 自己的 getBounds 反查,避免自己算列宽累加。 */
  const cellAt = useCallback((x: number, y: number): Item | undefined => {
    const editor = editorRef.current;
    if (editor === null) return undefined;
    const { x: x0, y: y0, width, height } = visibleRangeRef.current;
    for (let row = y0; row < y0 + height; row += 1) {
      for (let col = x0; col < x0 + width; col += 1) {
        const bounds = editor.getBounds(col, row);
        if (bounds === undefined) continue;
        if (x >= bounds.x && x < bounds.x + bounds.width && y >= bounds.y && y < bounds.y + bounds.height) {
          return [col, row];
        }
      }
    }
    return undefined;
  }, []);

  // 长按开行菜单:Glide 没有内建长按,而且 canvas 上的坐标要自己反查 cell。
  useEffect(() => {
    const el = containerRef.current;
    if (el === null) return undefined;
    const clear = (): void => {
      if (pressRef.current !== null) {
        clearTimeout(pressRef.current.timer);
        pressRef.current = null;
      }
    };
    const onDown = (event: PointerEvent): void => {
      if (event.button !== 0) return;
      clear();
      suppressClickRef.current = false;
      const rect = el.getBoundingClientRect();
      pressRef.current = {
        x: event.clientX,
        y: event.clientY,
        timer: setTimeout(() => {
          pressRef.current = null;
          suppressClickRef.current = true;
          const cell = cellAt(event.clientX - rect.left, event.clientY - rect.top);
          if (cell === undefined) return;
          const item = props.rows[cell[1]];
          if (item !== undefined && !isSectionRow(item)) {
            props.onContextMenu(item, event.clientX, event.clientY);
          }
        }, LONG_PRESS_MS),
      };
    };
    const onMove = (event: PointerEvent): void => {
      const press = pressRef.current;
      if (press === null) return;
      if (Math.abs(event.clientX - press.x) > LONG_PRESS_SLOP_PX
        || Math.abs(event.clientY - press.y) > LONG_PRESS_SLOP_PX) {
        clear();
      }
    };
    el.addEventListener('pointerdown', onDown, true);
    el.addEventListener('pointermove', onMove, true);
    el.addEventListener('pointerup', clear, true);
    el.addEventListener('pointercancel', clear, true);
    return () => {
      clear();
      el.removeEventListener('pointerdown', onDown, true);
      el.removeEventListener('pointermove', onMove, true);
      el.removeEventListener('pointerup', clear, true);
      el.removeEventListener('pointercancel', clear, true);
    };
  }, [cellAt, props.rows, props.onContextMenu]);

  const getCellContent = useCallback((cell: Item): GridCell => {
    const [colIndex, rowIndex] = cell;
    const column = visible[colIndex];
    if (column === undefined) return EMPTY_CELL;
    const row = props.rows[rowIndex];
    const section = row !== undefined && isSectionRow(row);
    const value = payload.data[column.contribution.id]?.[rowIndex];
    const built = cellsById.get(column.contribution.id);
    const formatter = built?.cells?.formatter;
    const style = built?.cells?.style;
    return cellOf(column, value, rowIndex, section, palette, formatter as never, style as never, rowData(rowIndex));
  }, [visible, props.rows, payload, palette, rowData, cellsById]);

  // 数据变了只重绘可见区域:canvas 不产生 DOM,这一步不会触发样式重算。
  // Glide 的 damage 列表只收 cell,所以把当前视口枚举成 cell 列表。
  useEffect(() => {
    const { x, y, width, height } = visibleRange;
    if (width <= 0 || height <= 0) return;
    const damage: { cell: Item }[] = [];
    for (let row = y; row < y + height; row += 1) {
      for (let col = x; col < x + width; col += 1) damage.push({ cell: [col, row] });
    }
    editorRef.current?.updateCells(damage);
  }, [payload, visibleRange, palette]);

  const onVisible = useCallback((range: Rectangle) => {
    setVisibleRange(range);
    props.onVisibleRange(visibleQuoteRows(
      props.rows,
      quotesWindowRange({ start: range.y, end: range.y + range.height - 1 }, props.rows.length),
    ));
  }, [props.rows, props.onVisibleRange]);

  const selectedRow = useMemo(() => {
    if (props.selectedId === null) return -1;
    return props.rows.findIndex((row) => !isSectionRow(row) && row.id === props.selectedId);
  }, [props.rows, props.selectedId]);

  /**
   * 表头:先让 Glide 画标题(`drawContent`),再补当前排序列的 ▲/▼。
   *
   * 箭头不拼进 `GridColumn.title`:那只会在列定义变化时重算,而排序状态是另一个
   * 维度;放这里每一帧都按最新状态画。
   */
  const drawHeader = useCallback((args: {
    ctx: CanvasRenderingContext2D;
    column: GridColumn;
    rect: { x: number; y: number; width: number; height: number };
    theme: { textHeader: string; fontFamily: string };
  }, drawContent: () => void) => {
    const id = args.column.id;
    const aiHeader = id === undefined ? undefined : props.ai?.headers.get(id);
    if (aiHeader !== undefined) {
      const ctx = args.ctx;
      const state = props.ai?.states.get(id ?? '');
      const two = aiHeader.labels.length >= 2;
      const sortable = aiHeader.sortMetric !== undefined;
      const sortActive = sortable && props.sort?.key === id;
      const textWidth = Math.max(0, args.rect.width - AI_REFRESH_ZONE - (sortable ? AI_SORT_ZONE : 0) - 8);
      ctx.save();
      ctx.beginPath();
      ctx.rect(args.rect.x, args.rect.y, args.rect.width, args.rect.height);
      ctx.clip();
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = args.theme.textHeader;
      ctx.font = '500 11px ' + args.theme.fontFamily;
      ctx.fillText(aiHeader.name, args.rect.x + 8, args.rect.y + (two ? 11 : args.rect.height / 2), textWidth);
      if (two) {
        ctx.globalAlpha = 0.72;
        ctx.font = '9px ' + args.theme.fontFamily;
        ctx.fillText(aiHeader.labels.join(' · '), args.rect.x + 8, args.rect.y + 23, textWidth);
        ctx.globalAlpha = 1;
      }
      ctx.textAlign = 'center';
      if (sortable) {
        // 数值列才有排序;文本列没有可比较的值,不画按钮。
        ctx.font = '12px ' + args.theme.fontFamily;
        ctx.fillStyle = sortActive ? palette.accent : args.theme.textHeader;
        const arrow = sortActive ? (props.sort?.dir === 'asc' ? '▲' : '▼') : '⇅';
        ctx.fillText(arrow, args.rect.x + args.rect.width - AI_REFRESH_ZONE - AI_SORT_ZONE / 2, args.rect.y + args.rect.height / 2);
      }
      const gx = args.rect.x + args.rect.width - AI_REFRESH_ZONE / 2;
      ctx.font = '13px ' + args.theme.fontFamily;
      ctx.fillStyle = state?.status === 'refreshing' ? palette.accent : args.theme.textHeader;
      ctx.fillText('↻', gx, args.rect.y + args.rect.height / 2);
      if (state?.status === 'error' || state?.status === 'partial') {
        ctx.fillStyle = palette.down;
        ctx.beginPath();
        ctx.arc(gx + 10, args.rect.y + 7, 2.5, 0, Math.PI * 2);
        ctx.fill();
      } else if (state?.stale === true) {
        ctx.fillStyle = '#e0a33a';
        ctx.beginPath();
        ctx.arc(gx + 10, args.rect.y + 7, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
      return;
    }
    drawContent();
    if (id === undefined) return;
    const kind = isBuiltInColumnId(id) ? columnKind(id) : '';
    if (sortKind === '' || kind !== sortKind) return;
    const arrow = props.sort?.dir === 'asc' ? '▲' : '▼';
    args.ctx.fillStyle = args.theme.textHeader;
    args.ctx.font = '10px ' + args.theme.fontFamily;
    args.ctx.textAlign = 'left';
    args.ctx.fillText(arrow, args.rect.x + args.rect.width - 14, args.rect.y + args.rect.height / 2 + 3);
  }, [sortKind, props.sort?.key, props.sort?.dir, props.ai?.headers, props.ai?.states, palette]);

  const theme: Partial<Theme> = useMemo(() => ({
    accentColor: palette.accent,
    accentLight: withAlpha(palette.accent, 0.18),
    textDark: palette.text,
    textMedium: palette.text,
    textLight: palette.textSoft,
    textHeader: palette.textSoft,
    bgCell: palette.surface,
    bgCellMedium: palette.emphasisBg,
    bgHeader: palette.headerBg,
    bgHeaderHovered: palette.emphasisBg,
    bgHeaderHasFocus: palette.emphasisBg,
    borderColor: palette.border,
    bgBubble: palette.emphasisBg,
    textBubble: palette.text,
    // 这几个不显式给就会落到 getDefaultTheme() 的深色默认值,亮色主题下露出来。
    textHeaderSelected: palette.text,
    textGroupHeader: palette.textSoft,
    bgSearchResult: palette.emphasisBg,
    accentFg: palette.surface,
    linkColor: palette.accent,
    baseFontStyle: '12px',
    headerFontStyle: '500 10px',
    cellHorizontalPadding: CELL_PADDING,
  }), [palette]);

  /*
   * `getRowThemeOverride` 要求**完整** Theme:只传 Partial 时缺失的字段会被 Glide
   * 用默认(浅色)主题补齐,分组标题行会变成一条白底。
   */
  const fullTheme = useMemo(() => ({
    ...getDefaultTheme(),
    ...theme,
    // canvas 渲染器(spark/涨跌/名称标签)从 theme 上取色,跟着 palette(即 colorScheme)。
    ...paletteTheme(palette),
  } as Theme), [theme, palette]);

  /*
   * 表格几何的机器可读投影:canvas 里既没有表头单元格也没有行元素,
   * e2e 要点表头/行、量列宽,只能读这一份。sections 是分组标题行在表格里的下标。
   */
  const gridLayout = useMemo(() => JSON.stringify({
    columns: gridColumns.map((column) => ({ id: column.id, width: 'width' in column ? column.width : 0 })),
    rowHeight,
    sections: props.rows.flatMap((row, index) => (isSectionRow(row) ? [index] : [])),
  }), [gridColumns, props.rows, rowHeight]);

  if (props.rows.length === 0) {
    return createElement('div', {
      className: 'dsh-invest-watchlist-grid dsh-invest-watchlist-grid-empty',
      role: 'alert',
      'data-testid': 'watchlist-grid',
    }, props.emptyText ?? props.t('surface.empty'));
  }

  return createElement('div', {
    ref: containerRef,
    className: `dsh-invest-watchlist-grid${presentationClass(presentation)}${props.density === 'compact' ? ' is-compact' : ''}`,
    'data-testid': 'watchlist-grid',
    'data-grid': gridLayout,
  }, createElement(DataEditor, {
    ref: editorRef,
    width: '100%',
    height: '100%',
    columns: gridColumns,
    rows: props.rows.length,
    getCellContent,
    customRenderers: watchlistRenderers,
    onVisibleRegionChanged: onVisible,
    onCellClicked: (cell: Item, event) => {
      if (suppressClickRef.current) {
        suppressClickRef.current = false;
        return;
      }
      const item = props.rows[cell[1]];
      if (item === undefined || isSectionRow(item)) return;
      const column = visible[cell[0]];
      const aiHeader = column === undefined ? undefined : props.ai?.headers.get(column.contribution.id);
      if (column !== undefined && aiHeader !== undefined && isAiColumnId(column.contribution.id)
        && event.localEventX >= event.bounds.width - AI_CELL_REFRESH_ZONE) {
        props.ai?.onRefreshCell(aiHeader.columnId, item.id);
        return;
      }
      props.onSelect(item);
    },
    onCellActivated: (cell: Item) => {
      const item = props.rows[cell[1]];
      if (item !== undefined && !isSectionRow(item)) props.onSelect(item);
    },
    onCellContextMenu: (cell: Item, event) => {
      const item = props.rows[cell[1]];
      if (item !== undefined && !isSectionRow(item)) {
        props.onContextMenu(item, event.bounds.x, event.bounds.y + event.bounds.height);
      }
    },
    onHeaderClicked: (colIndex: number, event: { localEventX: number; bounds: { width: number } }) => {
      const column = visible[colIndex];
      if (column === undefined) return;
      const aiHeader = props.ai?.headers.get(column.contribution.id);
      if (aiHeader !== undefined) {
        const sortable = aiHeader.sortMetric !== undefined;
        if (sortable && event.localEventX >= event.bounds.width - AI_REFRESH_ZONE - AI_SORT_ZONE
          && event.localEventX < event.bounds.width - AI_REFRESH_ZONE) {
          props.onSort?.(column.contribution.id);
          return;
        }
        // 最右 26px 是刷新命中区;其余点击不动作。
        if (event.localEventX >= event.bounds.width - AI_REFRESH_ZONE) props.ai?.onRefresh(aiHeader.columnId);
        return;
      }
      const kind = columnKind(column.contribution.id);
      if (isSortableKind(kind)) props.onSort?.(kind);
    },
    onHeaderContextMenu: (colIndex: number, event: {
      localEventX: number;
      bounds: { x: number; y: number; width: number; height: number };
      preventDefault(): void;
    }) => {
      const column = visible[colIndex];
      if (column === undefined) return;
      event.preventDefault();
      props.onColumnMenu?.(column, {
        x: event.bounds.x + event.localEventX,
        y: event.bounds.y + event.bounds.height,
      });
    },
    // Glide 只在这条回调存在时才画 resizer；关掉偏好必须真的不传。
    ...(props.resizable === false ? {} : {
      onColumnResize: (column: GridColumn, newSize: number) => {
        const id = String(column?.id ?? '');
        if (id === '') return;
        setWidths((previous) => {
          if (previous[id] === newSize) return previous;
          const next = { ...previous, [id]: Math.round(newSize) };
          persistWidths(next);
          return next;
        });
      },
    }),
    onKeyDown: (event) => {
      const item = selectedRow >= 0 ? props.rows[selectedRow] : undefined;
      props.onKeyDown?.(event as unknown as KeyboardEvent, item as WatchlistItem | undefined);
    },
    getRowThemeOverride: (row: number) => {
      if (row === selectedRow) return { ...fullTheme, bgCell: withAlpha(palette.accent, 0.2) } as Theme;
      const entry = props.rows[row];
      if (entry !== undefined && isSectionRow(entry)) return { ...fullTheme, bgCell: palette.emphasisBg } as Theme;
      return undefined;
    },
    rowHeight: props.density === 'compact' ? 28 : DEFAULT_ROW_HEIGHT,
    headerHeight: HEADER_HEIGHT,
    rowMarkers: 'none',
    rangeSelect: 'none',
    columnSelect: 'none',
    rowSelect: 'none',
    // 横向滚动时名称列粘在左侧。
    freezeColumns: 1,
    theme: fullTheme,
    drawHeader,
  }),
  stickySection === undefined ? null : createElement('div', {
    className: 'dsh-invest-watchlist-grid-sticky-section',
    style: { top: HEADER_HEIGHT, height: rowHeight },
  }, `${stickySection.section} (${stickySection.count})`));
}
