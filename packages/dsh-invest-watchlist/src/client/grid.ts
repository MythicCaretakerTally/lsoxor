// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 把「文档 + 行情 + 列贡献」变成表格的数据与列,以及长列表的可见窗口。
 *
 * ## 分时列
 *
 * 走势格的值是 `price,price,…;average,average,…` 两段;绘制在 `grid-render` 的
 * spark 单元格里完成,不挂 React 子树,也不发网络请求。
 *
 * ## 只渲染可见行
 *
 * 可见窗口由调用方按滚动位置算好交给 store,这里只负责把窗口行号与缓冲算出来。
 * 行高由表格按密度给(34px;触屏 44px)。
 *
 * @module dsh-invest-watchlist/client/grid
 */

import type { WatchlistItem, WatchlistQuote } from 'dsh-invest/client/service';
/**
 * 一列的渲染声明。
 *
 * 这里只留自选自己的约定(id/宽度/表头文案/单元格格式化) —— 渲染层由
 * grid-render 决定。
 */
export interface PayloadColumn {
  readonly id: string;
  readonly width?: number;
  readonly header?: { readonly format?: string };
  readonly dataType?: 'number';
  readonly sorting?: { readonly enabled?: boolean };
  readonly cells?: {
    className?: string;
    formatter?: (this: { value: unknown; row: { data: Record<string, unknown>; index: number }; column: { id: string } }) => string;
    style?: (this: { value: unknown; row: { data: Record<string, unknown>; index: number } }) => Record<string, string>;
  };
}
import { aiCellKey, isAiColumnId } from '../shared/ai.ts';
import { columnKind, isBuiltInColumnId, type ResolvedColumn } from './columns.ts';
import type { AiCellLine } from './ai-columns.ts';
import { ashareTagsOf, type AshareTags } from './instrument-tags.ts';
import type { Translate } from './i18n.ts';
import type { WatchlistRowKey } from './store.ts';
import {
  displayNameOf,
  quoteKeyOf,
  quoteStatusKey,
  quoteStatusOf,
  type QuoteStatus,
} from './query.ts';

/** 可见窗口的默认行高(舒适密度 34px;触屏另算)。 */
export const DEFAULT_ROW_HEIGHT = 34;

/** 可见窗口前后多取的缓冲行。 */
export const VISIBLE_BUFFER = 8;

/** AI 列的表头与单元格输入。 */
export interface AiGridInput {
  /** 合成列 id → 表头(标签数量决定单元格行数)。 */
  readonly headers: ReadonlyMap<string, { readonly columnId: string; readonly labels: readonly string[] }>;
  /** 合成列 id → membership id → 行。 */
  readonly cells: ReadonlyMap<string, ReadonlyMap<string, readonly AiCellLine[]>>;
  /** 正在刷新的单行({@link aiCellKey});缺省视为没有。 */
  readonly refreshing?: ReadonlySet<string>;
}

/** 一张表要交给 Grid 的数据与列。 */
export interface GridPayload {
  readonly data: Record<string, unknown[]>;
  readonly columns: PayloadColumn[];
  /**
   * 强度配色的分母桶(见 {@link strengthBucketOf});`colorStrength` 关闭时是 0。
   *
   * 它必须随载荷一起交给调用方:分母是**建表时**烘进 `cells.style` 的,换了分母
   * 就得重建表(见 `grid-table.tsx` 的 `columnKey`),而「换没换」只能靠这个值判断。
   */
  readonly strengthBucket: number;
}

/**
 * Grid 数据里的一行分组标题。
 *
 * 形状刻意与 `WatchlistItem` 不重叠(`section` 字段),这样数据数组可以是
 * `(WatchlistItem | GridSectionRow)[]`,而**不聚合时**调用方仍然直接给
 * `WatchlistItem[]` —— 旧的调用点与用例一行都不用改。
 */
export interface GridSectionRow {
  /** 段标题(已经是当前语言的文案)。 */
  readonly section: string;
  /** 段里的数据行数。 */
  readonly count: number;
}

/** Grid 的一行数据:要么是一条 membership,要么是一段分组标题。 */
export type GridRow = WatchlistItem | GridSectionRow;

/**
 * 这一行是不是分组标题。
 * @param row - 数据行。
 * @returns 是否分组标题。
 */
export function isSectionRow(row: GridRow): row is GridSectionRow {
  return 'section' in row;
}

/**
 * 分组标题在数据表里的**标记前缀**。
 *
 * Grid 只把单元格的值交给 formatter,没有「行类型」这个概念;用第一个字符区分
 * 标题行与数据行。U+0001 不会出现在任何代码/名称里(名称/代码已经用 U+0000
 * 拼字段),所以它不会与真实数据混淆。
 */
export const SECTION_MARK = '\u0001';

/** hex/rgba 转义,避免注入。 */
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * 分组标题的单元格 HTML。
 *
 * 这一格是整行**唯一**可见的单元格(其余列在 `styles.ts` 里按 `tr.is-section`
 * 隐藏),所以它自己就是那条「全宽标签行」。
 * @param raw - 带标记的数据值。
 * @returns HTML。
 */
function sectionHtml(raw: string): string {
  const body = raw.slice(SECTION_MARK.length);
  const nul = body.indexOf('\u0000');
  const label = nul < 0 ? body : body.slice(0, nul);
  const count = nul < 0 ? '' : body.slice(nul + 1);
  const countHtml = count === '' || count === '0'
    ? ''
    : `<span class="dsh-invest-watchlist-section-count">${escapeHtml(count)}</span>`;
  return '<div class="dsh-invest-watchlist-section-head" role="presentation">'
    + `<span class="dsh-invest-watchlist-section-label">${escapeHtml(label)}</span>`
    + countHtml
    + '</div>';
}

/**
 * ReactNode → 纯文本(注入列的单元格)。
 *
 * 单元格只接受文本,不能把 React 树挂进来。约定:注入列的
 * `cell()` 返回字符串/数字/简单元素;复杂交互请用行动作或详情页(它们的宿主是
 * React)。这里对元素递归取 children,取不到就显示 `—`。
 * @param node - `cell()` 的返回值。
 * @returns 单元格文本。
 */
export function nodeToText(node: unknown): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '—';
  if (typeof node === 'string') return node;
  if (typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(nodeToText).join('');
  if (typeof node === 'object') {
    const props = (node as { props?: { children?: unknown } }).props;
    if (props !== undefined) {
      const text = nodeToText(props.children);
      return text === '' ? '—' : text;
    }
  }
  return '—';
}

/**
 * sparkline 的涨跌色对。
 *
 * SVG 是 data URI,读不到 CSS 自定义属性,所以颜色只能以字面量带进去。两份取值与
 * 样式表里 `--wl-up` / `--wl-down` 的两个默认值**同源**:默认那份是红涨绿跌,
 * 烛台配色那份换成宿主状态令牌的 fallback 值(绿涨红跌)。
 */
export interface SparkPalette {
  readonly up: string;
  readonly down: string;
}

/** 默认配色:与根上 `--wl-up`/`--wl-down` 的默认字面量一致(红涨绿跌)。 */
export const DEFAULT_SPARK_PALETTE: SparkPalette = { up: '#f6465d', down: '#0ecb81' };

/**
 * 国际配色(绿涨红跌):与根上 `.is-intl` 覆盖后的 `--wl-up`/`--wl-down` 同一对。
 *
 * 单独列一个常量而不是复用烛台那份:两者的**来源**不同(一个是宿主 colorScheme,
 * 一个是 K 线配色),数值今天恰好相同,不代表明天还得相同。
 */
export const INTL_SPARK_PALETTE: SparkPalette = { up: '#0ecb81', down: '#f6465d' };

/**
 * 烛台配色:与 `.is-candle-colors` 覆盖后的 `--wl-up`/`--wl-down` 同一对。
 *
 * 局限:宿主把 `--dsw-alias-state-success/error-primary` 改成别的色值时,样式表里
 * 的单元格会跟着改,而 data URI 里的 sparkline 仍用这两个 fallback 字面量 ——
 * URL 里的 SVG 拿不到 CSS 变量。
 */
export const CANDLE_SPARK_PALETTE: SparkPalette = { up: '#0ecb81', down: '#f6465d' };

/** 造 sparkline 的可选参数。 */
export interface SparkOptions {
  /** 宽;缺省 120。 */
  readonly width?: number;
  /** 高;缺省 26。 */
  readonly height?: number;
  /** 涨跌色对;缺省 {@link DEFAULT_SPARK_PALETTE}。 */
  readonly palette?: SparkPalette;
  /** 均价线（与 values 同长）；缺省不画。 */
  readonly average?: readonly number[];
  /** 每个点的横坐标比例(0..1)；缺省按点数铺满。 */
  readonly xs?: readonly number[];
  /** 线下面积；分时列传 false（只要折线+均线）。 */
  readonly area?: boolean;
  /** 零点纵坐标值：画一条横虚线；缺省不画。 */
  readonly reference?: number;
}

/**
 * 造 sparkline 的 SVG data URI。
 * @param values - 分时序列。
 * @param up - 是否上涨(决定用色对里的哪一支)。
 * @param options - 尺寸与色对。
 * @returns data URI;序列不足两点时返回 undefined。
 */
export function sparkDataUri(
  values: readonly number[] | undefined,
  up: boolean,
  options: SparkOptions = {},
): string | undefined {
  const width = options.width ?? 120;
  const height = options.height ?? 26;
  if (values === undefined || values.length < 2) return undefined;
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const value of values) {
    if (!Number.isFinite(value)) return undefined;
    if (value < min) min = value;
    if (value > max) max = value;
  }
  const average = options.average === undefined || options.average.length !== values.length
    ? undefined
    : options.average;
  if (average !== undefined) {
    for (const value of average) {
      if (!Number.isFinite(value)) continue;
      if (value < min) min = value;
      if (value > max) max = value;
    }
  }
  const reference = options.reference !== undefined && Number.isFinite(options.reference) ? options.reference : undefined;
  if (reference !== undefined) {
    if (reference < min) min = reference;
    if (reference > max) max = reference;
  }
  const span = max - min || 1;
  const xs = options.xs !== undefined && options.xs.length === values.length ? options.xs : undefined;
  const xOf = (index: number): number => {
    const ratio = xs?.[index];
    if (ratio === undefined) return (index / (values.length - 1)) * width;
    return Math.min(1, Math.max(0, ratio)) * width;
  };
  const points = values.map((value, index) => {
    const x = xOf(index);
    const y = height - ((value - min) / span) * height;
    return `${x.toFixed(2)},${y.toFixed(2)}`;
  }).join(' ');
  const palette = options.palette ?? DEFAULT_SPARK_PALETTE;
  const color = up ? palette.up : palette.down;
  const last = points.split(' ').at(-1) ?? `0,${height}`;
  const [lastX, lastY] = last.split(',');
  const averagePoints = average === undefined
    ? undefined
    : average.map((value, index) => {
      const x = xOf(index);
      const y = height - ((value - min) / span) * height;
      return `${x.toFixed(2)},${y.toFixed(2)}`;
    }).join(' ');
  const area = options.area !== false
    ? '<polygon points="0,' + height + ' ' + points + ' ' + lastX + ',' + height + '" fill="' + color + '" fill-opacity="0.12"/>'
    : '';
  const averageLine = averagePoints === undefined
    ? ''
    : '<polyline points="' + averagePoints + '" fill="none" stroke="' + color
      + '" stroke-opacity="0.5" stroke-width="1" stroke-dasharray="3 3" stroke-linecap="round" stroke-linejoin="round"/>';
  const referenceLine = reference === undefined
    ? ''
    : '<line x1="0" y1="' + (height - ((reference - min) / span) * height).toFixed(2)
      + '" x2="' + width + '" y2="' + (height - ((reference - min) / span) * height).toFixed(2)
      + '" stroke="#8f959e" stroke-width="1" stroke-dasharray="3 3"/>';
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height
    + '" viewBox="0 0 ' + width + ' ' + height + '">' + area + referenceLine + '<polyline points="' + points
    + '" fill="none" stroke="' + color + '" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>'
    + averageLine
    + '<circle cx="' + lastX + '" cy="' + lastY + '" r="1.6" fill="' + color + '"/></svg>';
  return 'url("data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg) + '")';
}

/** 走势格的一段原始值拆出的采样、均价、横轴与零点。 */
export interface SparkCellParts {
  readonly values: readonly number[];
  readonly average?: readonly number[];
  readonly xs?: readonly number[];
  readonly zero?: number;
}

/**
 * 走势格原始值 → 各段。价格、均价、横轴与零点都放进同一个单元格值里，
 * canvas 与背景图两条渲染路径读同一份，避免一边按昨收、一边按首点。
 */
export function sparkPartsOf(raw: string): SparkCellParts {
  const parts = raw.split(';');
  const values = (parts[0] ?? '').split(',').filter((one) => one !== '').map(Number).filter(Number.isFinite);
  const averagePart = parts[1] ?? '';
  const average = averagePart === ''
    ? undefined
    : averagePart.split(',').filter((one) => one !== '').map(Number).filter(Number.isFinite);
  const xs = sparkXsOfPart(parts[2] ?? '');
  const zeroPart = parts.find((part) => part.startsWith('z:'));
  const zero = zeroPart === undefined ? undefined : Number(zeroPart.slice(2));
  return {
    values,
    ...(average === undefined ? {} : { average }),
    ...(xs === undefined ? {} : { xs }),
    ...(zero === undefined || !Number.isFinite(zero) ? {} : { zero }),
  };
}

/**
 * 走势线的涨跌方向：最后一点对零点(昨收/开盘参考价)；零点缺席时退回首点。
 */
export function sparkUpOf(values: readonly number[], zero: number | undefined): boolean {
  const first = values[0];
  const last = values[values.length - 1];
  if (first === undefined || last === undefined || !Number.isFinite(first) || !Number.isFinite(last)) return false;
  if (zero !== undefined && Number.isFinite(zero) && zero > 0) return last >= zero;
  return last >= first;
}

/**
 * 分时点在本场里的横坐标比例(0..1)。
 *
 * 按点的真实时间落进绝对交易窗口:午休、收盘集合竞价、上游缺分钟都不会被
 * 「按点数平均」摊平。窗口之外的点夹到两端。
 * @param times - 与 `spark` 同长的点时间(epoch ms)。
 * @param windows - 升序、半开的交易窗口。
 * @returns 与 times 等长的比例;缺数据时 undefined。
 */
export function sparkXsOf(
  times: readonly number[] | undefined,
  windows: ReadonlyArray<readonly [number, number]> | undefined,
): number[] | undefined {
  if (times === undefined || windows === undefined || windows.length === 0 || times.length < 2) {
    return undefined;
  }
  const total = windows.reduce((sum, [start, end]) => sum + Math.max(0, end - start), 0);
  if (!(total > 0)) return undefined;
  return times.map((time) => {
    let elapsed = 0;
    for (const [start, end] of windows) {
      if (time >= end) {
        elapsed += end - start;
        continue;
      }
      if (time > start) elapsed += time - start;
      break;
    }
    return Math.min(1, Math.max(0, elapsed / total));
  });
}

/**
 * 报价 → 每个点的横坐标比例。
 *
 * 运行中的旧宿主只发 `{ start, minutes }`（分钟轴），新宿主发 `sparkTimes` +
 * `{ windows }`。两种都认，宿主重启后自动走真实时间。
 */
export function sparkXsOfQuote(quote: {
  readonly spark?: readonly number[];
  readonly sparkTimes?: readonly number[];
  readonly sparkAxis?: unknown;
} | undefined): number[] | undefined {
  const axis = quote?.sparkAxis as {
    readonly windows?: ReadonlyArray<readonly [number, number]>;
    readonly start?: number;
    readonly minutes?: number;
  } | undefined;
  if (axis?.windows !== undefined) return sparkXsOf(quote?.sparkTimes, axis.windows);
  const count = quote?.spark?.length ?? 0;
  if (axis?.start === undefined || axis.minutes === undefined || count < 2) return undefined;
  const total = Math.max(1, axis.minutes - 1);
  return Array.from({ length: count }, (_, index) =>
    Math.min(1, Math.max(0, (axis.start! + index) / total)));
}

/**
 * 走势格文本的第三段(`x:0,123,1000`)→ 横坐标比例。
 * @param part - 段原文;每千分比整数。
 * @returns 比例数组;缺席/坏值时 undefined。
 */
export function sparkXsOfPart(part: string): number[] | undefined {
  if (!part.startsWith('x:')) return undefined;
  const values = part.slice(2).split(',').filter((one) => one !== '').map(Number);
  if (values.length === 0 || values.some((value) => !Number.isFinite(value))) return undefined;
  return values.map((value) => Math.min(1, Math.max(0, value / 1000)));
}

/** 缺失值的占位。 */
const MISSING = '—';

/** 涨跌方向(配色与符号的唯一判据)。 */
export type Sign = 'up' | 'down' | 'flat';

/**
 * 表格的**呈现**选项:只改变这张表怎么画,不改变数据。
 *
 * 取值来自本地面板偏好(`table-prefs.ts` 的 `TablePrefs`)与宿主偏好
 * (`colorScheme`);这里只留表真正会用到的几位,好让纯函数层不依赖存储。
 */
export interface GridPresentation {
  /** 名字与代码不同时,在代码行里再显示完整名称。 */
  readonly fullNames: boolean;
  /** 价格/涨跌幅/涨跌额按涨跌上色。 */
  readonly colorBySign: boolean;
  /** 上色按幅度分强弱(涨得多的更显眼;分母见 {@link strengthBucketOf})。 */
  readonly colorStrength: boolean;
  /** 负资金费率染成下跌色。 */
  readonly redNegativeFunding: boolean;
  /** 用图表的烛台配色(样式层的别名,见 {@link presentationClass})。 */
  readonly candleColors: boolean;
  /**
   * 宿主偏好的涨跌方向(`cn` 红涨绿跌 / `intl` 绿涨红跌)。
   *
   * 单元格的颜色来自 CSS 变量(根上的 `.is-intl` 负责),只有 sparkline 例外:
   * data URI 里的 SVG 读不到变量,必须在这里选好字面量色对 —— 不传的话,
   * Intl 部署里会出现「绿色上涨的单元格 + 红色上涨的 spark」。
   */
  readonly colorScheme?: ColorScheme;
}

/** 宿主偏好的涨跌方向。 */
export type ColorScheme = 'cn' | 'intl';

/** 默认:有名称时用名称做行标题(见名称格 formatter);其余与引入呈现选项前一致。 */
export const DEFAULT_GRID_PRESENTATION: GridPresentation = Object.freeze({
  fullNames: true,
  colorBySign: true,
  colorStrength: false,
  redNegativeFunding: false,
  candleColors: false,
  // 与 shared/prefs.ts 的 DEFAULT_PREFS.colorScheme 同一个值。
  colorScheme: 'cn',
});

/**
 * sparkline 该用哪一对涨跌色。
 *
 * 优先级:烛台配色 > 宿主方向 > 默认(红涨绿跌)。烛台压过方向是有意的 ——
 * 它明确写着「与图表同一对」,而 `cn`/`intl` 只是界面语言的默认约定。
 * @param presentation - 呈现选项。
 * @returns 色对。
 */
export function sparkPaletteOf(
  presentation: GridPresentation = DEFAULT_GRID_PRESENTATION,
): SparkPalette {
  if (presentation.candleColors) return CANDLE_SPARK_PALETTE;
  return presentation.colorScheme === 'intl' ? INTL_SPARK_PALETTE : DEFAULT_SPARK_PALETTE;
}

/** 烛台配色的表根类名(样式层的落点)。 */
export const CANDLE_COLORS_CLASS = 'is-candle-colors';

/**
 * 呈现选项落在**承载涨跌色的元素**上的类名。
 *
 * 烛台配色是样式层的别名:开关打开时给每个**读涨跌色**的
 * 元素挂 `is-candle-colors`,样式表据此把涨跌配色切到与 K 线同源。表根不是它唯一
 * 能落的地方:汇总行与状态行/详情条各自读 `var(--wl-up)` 而不在表根里,必须挂同一
 * 份类,否则同一屏会出现两套涨跌色(表里绿涨、汇总行红涨)。返回**带前导空格**的
 * 片段,调用方可以直接拼进 `className`。
 * @param presentation - 呈现选项(缺省按默认)。
 * @returns 类名片段(`''` 表示没有)。
 */
export function presentationClass(presentation: GridPresentation = DEFAULT_GRID_PRESENTATION): string {
  return presentation.candleColors ? ` ${CANDLE_COLORS_CLASS}` : '';
}

/**
 * 数字区域(插件只有 zh/en 两套文案,数字跟着文案走)。
 *
 * 不直接用运行环境的 locale:英文界面里出现 `1.5亿`、中文界面里出现 `150M`
 * 都是「文案与数字不是同一个语言」。
 * @param locale - 插件语言 id(`zh`/`en`),或缺省。
 * @returns `Intl` 认识的区域名。
 */
function intlLocale(locale: string | undefined): string {
  return locale === 'zh' ? 'zh-CN' : 'en-US';
}

/**
 * 把单元格的值读成数字。
 *
 * 注入列的值经模板求值后可能是字符串,不能只靠 `typeof value === 'number'`。
 * 空串不算 0,占位符也不算数字。
 * @param value - 单元格原值。
 * @returns 有限数,或 undefined。
 */
function numericOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  if (text === '' || text === MISSING) return undefined;
  const numeric = Number(text);
  return Number.isFinite(numeric) ? numeric : undefined;
}

/**
 * 涨跌方向。0 与缺失都是中性 —— 「没涨也没跌」不该染成红色。
 * @param value - 数字或数字字符串。
 * @returns 方向。
 */
export function signOf(value: unknown): Sign {
  const numeric = numericOf(value);
  if (numeric === undefined || numeric === 0) return 'flat';
  return numeric > 0 ? 'up' : 'down';
}

/**
 * 强度配色的分母桶:把本次载荷里最大的 pct 幅度向上取整到**整百分点**,至少 1。
 *
 * 分母为什么必须桶化:它被烘进列的 `cells.style`,分母一变就得重建整张表。直接取
 * 载荷里的最大幅度,任何一个报价 tick 都可能改分母 —— 每个 tick 重建一张 10,000
 * 行的表。桶化之后只有「最大幅度跨过整百分点」才改分母(见 `grid-table.tsx` 的
 * `columnKey`),颜色在同一个百分点区间内的报价变化里保持稳定。
 * @param maxMagnitude - 本次载荷里最大的 pct 幅度(绝对值)。
 * @returns 分母(>= 1)。
 */
export function strengthBucketOf(maxMagnitude: number): number {
  if (!Number.isFinite(maxMagnitude) || maxMagnitude <= 1) return 1;
  return Math.ceil(maxMagnitude);
}

/**
 * 按**相对强度**取涨跌色(见 {@link GridPresentation.colorStrength})。
 *
 * 分母是桶化后的最大 pct 幅度,不是绝对涨跌幅:0.1% 对外汇是大涨、对山寨币
 * 是没动,绝对值跨标的不可比。0 → 次要色(不上色),满桶 → 纯涨跌色,中间把涨跌色
 * 按比例混到次要色上 —— 不用 opacity,那样连文字一起淡掉。
 * @param direction - 方向。
 * @param magnitude - 该行的幅度(绝对值)。
 * @param bucket - 分母桶(见 {@link strengthBucketOf})。
 * @returns CSS 颜色。
 */
function strengthColor(direction: Sign, magnitude: number, bucket: number): string {
  if (direction === 'flat') return 'var(--wl-text-soft)';
  const ratio = bucket > 0 ? Math.min(1, Math.abs(magnitude) / bucket) : 0;
  if (ratio <= 0) return 'var(--wl-text-soft)';
  if (ratio >= 1) return `var(--wl-${direction})`;
  // 夹在 1–99:color-mix 的 0% / 100% 就是「没混」,留给上面两个分支。
  const percent = Math.min(99, Math.max(1, Math.round(ratio * 100)));
  return `color-mix(in srgb, var(--wl-${direction}) ${percent}%, var(--wl-text-soft))`;
}

/** 固定小数位 + 千分位;`-0` 不显示成 `-0.00`。 */
function fixed(value: number, digits: number, locale: string): string {
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value === 0 ? 0 : value);
}

/**
 * 价格:0 与 `>=1` 两位小数,`<1` 四位;带千分位(`81,491.04`)。
 *
 * 0 用两位:四位小数只服务于「分」以下的价格,而零价格不是那种精度。
 * @param value - 数字或数字字符串。
 * @param locale - 插件语言 id。
 * @returns 单元格文本;缺失时 `—`。
 */
export function formatPrice(value: unknown, locale?: string): string {
  const numeric = numericOf(value);
  if (numeric === undefined) return MISSING;
  const digits = numeric === 0 || Math.abs(numeric) >= 1 ? 2 : 4;
  return fixed(numeric, digits, intlLocale(locale));
}

/**
 * 涨跌额/涨跌幅:非零带符号,零不带。
 * @param value - 数字或数字字符串。
 * @param locale - 插件语言 id。
 * @param suffix - 例如 `%`。
 * @returns `+0.15%` / `-0.15%` / `0.00%`;缺失时 `—`。
 */
export function formatSigned(value: unknown, locale?: string, suffix = ''): string {
  const numeric = numericOf(value);
  if (numeric === undefined) return MISSING;
  const sign = numeric > 0 ? '+' : '';
  return `${sign}${fixed(numeric, 2, intlLocale(locale))}${suffix}`;
}

/**
 * 大数:走 `Intl` 的紧凑记法,由语言决定是 `150M` 还是 `1.5亿`。
 *
 * 手写 亿/万 曾经把中文单位泄漏到英文界面;紧凑记法没有这份文案。
 * @param value - 数字或数字字符串。
 * @param locale - 插件语言 id。
 * @param suffix - 例如 `%`。
 * @returns 单元格文本;缺失时 `—`。
 */
export function formatCompact(value: unknown, locale?: string, suffix = ''): string {
  const numeric = numericOf(value);
  if (numeric === undefined) return MISSING;
  const text = new Intl.NumberFormat(intlLocale(locale), {
    notation: 'compact',
    maximumFractionDigits: 2,
  }).format(numeric);
  return `${text}${suffix}`;
}

/**
 * 每列的最小宽度:表头与 `81,491.04` 这样的数字都不被裁掉。
 *
 * 窄面板不再按宽度裁列:列宽之和超过视口时由表格视口横向滚动承担。这份下限
 * 保证滑到哪一列,那一列都读得全。
 */
export const COLUMN_MIN_WIDTHS: Readonly<Record<string, number>> = {
  /*
   * 这些是**内容**宽度,不是算术最小值:12px 等宽 + 8px 内边距下,`104,291.55`
   * 需要约 92、`-1,234.56` 约 84、`INTRADAY` 表头约 88、`BINANCE · 1000PEPEUSDT`
   * 约 152。
   */
  name: 80,
  price: 92,
  amount: 92,
  pct: 72,
  spark: 84,
  chg: 80,
  turnover: 72,
  vr: 68,
  status: 56,
  funding: 84,
};

/**
 * 列的最小宽度。只有内建列有约定;注入列(kind 撞名也)返回 0,不改插件的显式宽度。
 * @param id - 贡献 id。
 * @returns 最小宽度(px)。
 */
export function columnMinWidth(id: string): number {
  return isBuiltInColumnId(id) ? (COLUMN_MIN_WIDTHS[columnKind(id)] ?? 0) : 0;
}

/** 计价货币后缀(展示用;不改变标的身份)。 */
function quoteCurrencyOf(code: string): string {
  const match = /(USDT|USDC|USD)$/.exec(code.toUpperCase());
  return match?.[1] ?? '';
}

/** 表格里的短代码:去掉加密对常见的计价后缀;外汇等保留原样。 */
function shortTickerOf(code: string): string {
  if (code.includes('/') || code.includes(':')) return code;
  const suffix = quoteCurrencyOf(code);
  if (suffix !== '' && code.length > suffix.length) return code.slice(0, -suffix.length);
  return code;
}


/**
 * 数值列的单元格文本。
 * @param kind - 列的短名。
 * @param value - 单元格原值(Grid 可能给字符串)。
 * @param locale - 插件语言。
 * @returns 单元格文本。
 */
function formatNumeric(kind: string, value: unknown, locale: string | undefined): string {
  if (kind === 'price') return formatPrice(value, locale);
  if (kind === 'pct') return formatSigned(value, locale, '%');
  if (kind === 'chg') return formatSigned(value, locale);
  if (kind === 'turnover') return formatCompact(value, locale, '%');
  if (kind === 'amount') return Number.isFinite(value) ? `$${formatCompact(value, locale)}` : '—';
  // 资金费率与涨跌幅同一套符号/百分号。
  if (kind === 'funding') return formatSigned(value, locale, '%');
  // vr
  return formatCompact(value, locale);
}

/** 这些列的符号就是涨跌方向;其余数值列(成交额/换手/量比/费率)只用次要色。 */
function directionalKind(kind: string): boolean {
  return kind === 'price' || kind === 'pct' || kind === 'chg';
}

/**
 * 造一列的单元格配置。
 * @param column - 解析后的列。
 * @param t - 翻译。
 * @param locale - 插件语言(数字区域)。
 * @param pctKey - 可见的 pct 数据列在 `row.data` 里的键(内建列是全名)。
 * @param presentation - 呈现选项(命名/配色)。
 * @param strengthBucket - 强度配色的分母桶(见 {@link strengthBucketOf};关闭时 0)。
 * @returns Grid 列选项。
 */
function gridColumnOf(
  column: ResolvedColumn,
  t: Translate,
  locale: string | undefined,
  pctKey: string | undefined,
  presentation: GridPresentation,
  strengthBucket: number,
): PayloadColumn {
  const { contribution } = column;
  const id = contribution.id;
  // 只有内建列有格式化契约;注入列(哪怕短名撞上 price/amount)按纯文本渲染。
  const kind = isBuiltInColumnId(id) ? columnKind(id) : '';
  const title = typeof contribution.title === 'function' ? contribution.title() : contribution.title;
  const numericKind = kind === 'price' || kind === 'pct' || kind === 'chg'
    || kind === 'amount' || kind === 'turnover' || kind === 'vr' || kind === 'funding';
  const base: PayloadColumn = {
    id,
    width: Math.max(column.width, columnMinWidth(id)),
    header: { format: title },
    ...(numericKind ? { dataType: 'number' as const } : {}),
    // 排序的唯一权威是 surface 的 `view.sort`。表格不自己排,否则行号与
    // membership 会错位 —— 点第 3 行会选中另一只票。
    sorting: { enabled: false },
    cells: {},
  };
  if (isAiColumnId(id)) {
    return {
      ...base,
      cells: {
        formatter() { return ''; },
        style() { return {}; },
      },
    };
  }
  if (kind === 'spark') {
    return {
      ...base,
      cells: {
        formatter() { return ''; },
        style(this: { value: unknown }): Record<string, string> {
          const raw = typeof this.value === 'string' ? this.value : '';
          const { values, average, xs, zero } = sparkPartsOf(raw);
          const up = sparkUpOf(values, zero);
          const image = sparkDataUri(values, up, {
            palette: sparkPaletteOf(presentation),
            area: false,
            ...(average === undefined || average.length !== values.length ? {} : { average }),
            ...(xs === undefined ? {} : { xs }),
            reference: zero ?? values[0]!,
          });
          return image === undefined
            ? { backgroundImage: 'none' }
            : {
              backgroundImage: image,
              backgroundRepeat: 'no-repeat',
              backgroundPosition: 'center',
              backgroundSize: '100% 100%',
            };
        },
      },
    };
  }
  if (kind === 'name') {
    return {
      ...base,
      cells: {
        formatter(this: { value: unknown }) {
          // 名称/代码/市场/状态用 NUL 拼在一个单元格里:拆成额外列会多出两列。
          const [name = '', code = '', , status = ''] = String(this.value ?? '').split('\u0000');
          const full = code !== '' ? code : name;
          const symbol = shortTickerOf(full);
          /*
           * 有**真名**时名称优先做行标题(A 股的腾讯源只认 ticker,名字来自条目
           * 加入时记下的目录名;把 603986 当标题等于每行都没有名字)。没有真名
           * (名字就是代码/短代码,例如币圈的 BTCUSDT)时仍是短代码做标题。
           *
           * `presentation.fullNames` 是用户开关:关掉就回到「代码做标题」。
           *
           * 第二行保留完整代码与市场(BTCUSDT · BINANCE / 603986 · TENCENT):
           * 既像专业行情表,又不丢 venue/计价货币。
           *
           * 聚合行在第二行写「N 个交易场所」:那是**行里真实合并掉的场所数**,
           * 不是估的;只有一个场所时不写(那与平表是同一件事)。
           */
          const named = presentation.fullNames && name !== '' && name !== full && name !== symbol;
          const primary = named ? name : symbol;
          // 行里不再画 icon/provider:第二行只保留完整代码(名称是简称时)。
          const second = full === primary ? '' : full;
          const title = !named && name !== '' && name !== full ? ` title="${escapeHtml(name)}"` : '';
          return `<div class="dsh-invest-watchlist-symbol"${title}>`
            + `<span class="dsh-invest-watchlist-symbol-text">`
            + `<span class="dsh-invest-watchlist-name">${escapeHtml(primary)}</span>`
            + (second === ''
              ? ''
              : `<span class="dsh-invest-watchlist-code">${escapeHtml(second)}</span>`)
            + '</span></div>';
        },
        className: 'dsh-invest-watchlist-name-cell',
      },
    };
  }
  if (kind === 'status') {
    return {
      ...base,
      cells: {
        formatter(this: { value: unknown }) { return escapeHtml(String(this.value ?? '—')); },
        style() { return { color: 'var(--wl-text-mute, #8a8f98)' }; },
      },
    };
  }
  if (kind === 'price' || kind === 'pct' || kind === 'chg' || kind === 'amount'
    || kind === 'turnover' || kind === 'vr' || kind === 'funding') {
    return {
      ...base,
      cells: {
        formatter(this: { value: unknown }) {
          return escapeHtml(formatNumeric(kind, this.value, locale));
        },
        style(this: { value: unknown; row: { data: Record<string, unknown> } }) {
          /*
           * 价格是绝对水平,它的符号说明不了涨跌:方向只能来自**可见的** pct 数据列
           * (不是 `__pct`,也不是价格自身),键要从那一列的贡献 id 取 —— 内建列的
           * 数据键是带命名空间的全名。pct 列被隐藏时价格保持中性:猜一个方向比不上色
           * 更糟。pct/chg 的方向就是它们自己的符号。
           *
           * 强度优先取**行内 pct**(chg 是价差,量纲随标的变,跨标的不可比);pct 列
           * 被隐藏时 chg 退回自己的幅度 —— 它本身就是涨跌量,不比 pct 差,总比一律
           * 不上色强。
           */
          const pctValue = pctKey === undefined ? undefined : this.row.data[pctKey];
          const direction = kind === 'price' ? signOf(pctValue) : signOf(this.value);
          const own = numericOf(this.value) ?? 0;
          const pctMagnitude = numericOf(pctValue);
          const magnitude = kind === 'pct'
            ? own
            : (pctMagnitude ?? (kind === 'chg' ? own : 0));
          let color = 'var(--wl-text-soft)';
          if (kind === 'funding') {
            // 只改资金费率这一列:负费率(空头收钱)才是要提醒的那一侧。
            if (presentation.redNegativeFunding && signOf(this.value) === 'down') color = 'var(--wl-down)';
          } else if (directionalKind(kind) && presentation.colorBySign) {
            color = presentation.colorStrength
              ? strengthColor(direction, magnitude, strengthBucket)
              : `var(--wl-${direction})`;
          }
          return { textAlign: 'right', fontVariantNumeric: 'tabular-nums', color };
        },
      },
    };
  }
  // 注入列没有统一的格式化约定,按文本渲染(复杂 UI 用行动作/详情页)。
  return {
    ...base,
    cells: {
      formatter(this: { value: unknown }) { return escapeHtml(String(this.value ?? '—')); },
      style() { return { color: 'var(--wl-text-soft)' }; },
    },
  };
}

/**
 * 本次载荷里最大的 pct 幅度(强度配色的分母)。
 * @param rows - 当前视图的行(可夹分组标题)。
 * @param quotes - 行情。
 * @returns 最大绝对幅度;没有行情时是 0。
 */
function maxPctMagnitude(rows: readonly GridRow[], quotes: ReadonlyMap<string, WatchlistQuote>): number {
  let max = 0;
  for (const row of rows) {
    if (isSectionRow(row)) continue;
    const pct = numericOf(quotes.get(quoteKeyOf(row))?.pct);
    if (pct === undefined) continue;
    const magnitude = Math.abs(pct);
    if (magnitude > max) max = magnitude;
  }
  return max;
}

/**
 * 名称格第七段:A 股板块与交收标签的色调与文案(`tone:label,tone:label`)。
 *
 * 色调就是 `AshareTags` 的键,渲染格按它取标签底色;文案已经按当前语言取好 ——
 * 数据表里的字符串不随语言切换重建,只能在造表时用当时的 `t` 求值。
 * 非 A 股返回空串,那一行就不带第七段。
 * @param item - 自选行。
 * @param name - 显示名(深市 159 段靠它判 ETF 的交收)。
 * @param t - 翻译。
 * @returns 逗号分隔的 `tone:label`;没有标签时是空串。
 */
function tagsFieldOf(item: WatchlistItem, name: string, t: Translate): string {
  const tags: AshareTags = ashareTagsOf({
    ticker: item.ticker,
    name,
    ...(item.family === undefined ? {} : { family: item.family }),
  });
  const parts: string[] = [];
  if (tags.board !== undefined) parts.push(`${tags.board}:${t(`tag.board.${tags.board}`)}`);
  if (tags.settle !== undefined) parts.push(`${tags.settle}:${t(`tag.settle.${tags.settle}`)}`);
  return parts.join(',');
}

/**
 * 造一张表的数据与列。
 * @param rows - 已过滤/排序的行;可以夹分组标题行。
 * @param quotes - 行情。
 * @param columns - 解析后的列(含显隐)。
 * @param t - 翻译。
 * @param locale - 插件语言(数字区域);缺省按英文区域格式化。
 * @param now - 判断行情新鲜度的时刻;缺省取系统时间。
 * @param venueCounts - 聚合行代表的交易场所数(键是代表行 membership id)。
 * @param presentation - 呈现选项(命名/配色);缺省是引入这一层之前的画法。
 * @returns 数据与 Grid 列。
 */

export function buildGridPayload(
  rows: readonly GridRow[],
  quotes: ReadonlyMap<string, WatchlistQuote>,
  columns: readonly ResolvedColumn[],
  t: Translate,
  locale?: string,
  now: number = Date.now(),
  venueCounts?: ReadonlyMap<string, number>,
  presentation: GridPresentation = DEFAULT_GRID_PRESENTATION,
  ai?: AiGridInput,
): GridPayload {
  const visible = columns.filter((column) => column.visible);
  const kindOf = (id: string): string => (isBuiltInColumnId(id) ? columnKind(id) : '');
  const pctColumn = columns.find((column) => kindOf(column.contribution.id) === 'pct');
  /*
   * 价格列的「涨幅」读的是同一行的 pct:即使 pct 列被隐藏(它默认隐藏,合并进
   * 价格列),也要把 pct 的值算进 data —— 多出的键不会多出一列,输出仍按 visible。
   */
  const compute = pctColumn !== undefined && !visible.includes(pctColumn)
    ? [...visible, pctColumn]
    : visible;
  /*
   * 价格配色要读的键是 `pct` 的数据键。`row.data` 用贡献 id 作键,内建列是
   * `dsh-invest-watchlist:pct` 而不是 `pct`。
   */
  const pctKey = pctColumn?.contribution.id;
  /*
   * 强度配色的分母要扫一遍全部行;关掉分强度时不必付这份成本。桶化是**低 churn**
   * 的关键:同一个桶内报价怎么动都不重建(分母被烘进列样式,见 GridPayload)。
   */
  const strengthBucket = presentation.colorStrength ? strengthBucketOf(maxPctMagnitude(rows, quotes)) : 0;
  const data: Record<string, unknown[]> = {};
  for (const column of compute) data[column.contribution.id] = [];
  /*
   * 分组标题只写**第一个可见列**:Grid 会为每个数据键生成一列,标题写满所有列
   * 没有意义;样式表把该行的其余单元格隐藏,第一列自己就是那条全宽标签。
   */
  const firstId = visible[0]?.contribution.id;

  for (const row of rows) {
    if (isSectionRow(row)) {
      const value = `${SECTION_MARK}${row.section}\u0000${row.count}`;
      for (const column of compute) {
        data[column.contribution.id]?.push(column.contribution.id === firstId ? value : '');
      }
      continue;
    }
    const item = row;
    const quote = quotes.get(quoteKeyOf(item));
    const display = displayNameOf(item, quote);
    // 一行只判一次新鲜度:名字格的小圆点与 status 列必须是同一个答案。
    const status = quoteStatusOf(quote, now);
    // 聚合行才写场所数(>1 时);平表没有第二个场所可数。
    const venues = venueCounts?.get(item.id);
    for (const column of compute) {
      const id = column.contribution.id;
      const list = data[id];
      if (list === undefined) continue;
      const kind = kindOf(id);
      if (isAiColumnId(id)) {
        const lines = ai?.cells.get(id)?.get(item.id);
        const count = ai?.headers.get(id)?.labels.length ?? 0;
        const columnId = ai?.headers.get(id)?.columnId;
        list.push({
          lines: lines ?? Array.from({ length: count }, () => ({ text: '—', tone: 'none' as const })),
          refreshing: columnId !== undefined && ai?.refreshing?.has(aiCellKey(columnId, item.id)) === true,
        });
      } else if (kind === 'name') {
        const fields = [display.name, display.code, display.market ?? '', status];
        // 第五段只在聚合时出现:平表的名字数据形状与引入分组之前完全一样。
        if (venues !== undefined) fields.push(String(venues));
        /*
         * 第六段是交易类型(spot/perp)。ticker 里的市场段已经在解析时拆掉了,
         * 名字格还欠它一段才能把加密货币的副行写成「现货 · BINANCE」。
         */
        if (item.market !== undefined && item.market !== '') fields.push(item.market);
        /*
         * 第七段是 A 股标签(板块 + 交收)。段位是固定的,所以前面的段缺席时要先
         * 补齐 —— 否则标签会顶到第五/第六段,被当成场所数或交易类型。
         */
        const tags = tagsFieldOf(item, display.name, t);
        if (tags !== '') {
          while (fields.length < 6) fields.push('');
          fields.push(tags);
        }
        list.push(fields.join('\u0000'));
      } else if (kind === 'price') {
        list.push(quote === undefined ? '—' : quote.price);
      } else if (kind === 'pct') {
        list.push(quote === undefined ? '—' : quote.pct);
      } else if (kind === 'chg') {
        list.push(quote === undefined ? '—' : quote.chg);
      } else if (kind === 'amount') {
        // 原样丢数字:格式化只发生在 formatter 里,否则 1.5e8 会变成 `1.50亿`
        // 再被当字符串解析回来。
        list.push(quote?.amount);
      } else if (kind === 'turnover') {
        list.push(quote?.turnover);
      } else if (kind === 'vr') {
        list.push(quote?.vr);
      } else if (kind === 'funding') {
        list.push(quote?.funding);
      } else if (kind === 'spark') {
        const spark = quote?.spark === undefined ? '' : quote.spark.join(',');
        const average = quote?.sparkAverage === undefined ? '' : quote.sparkAverage.join(',');
        const xs = sparkXsOfQuote(quote);
        /*
         * 第三段是每个点的横坐标(每千分比)。没有均价/横轴也要留空段,否则会被
         * 当成上一段。
         */
        const xsPart = xs === undefined
          ? ''
          : `x:${xs.map((ratio) => Math.round(ratio * 1000)).join(',')}`;
        /*
         * 日线退路的走势看多日方向，不能拿昨收当零点（那会让整段日线走势
         * 只按今天的涨跌染色）；分时的零点是昨收。
         */
        const zero = quote?.sparkInterval !== '1d'
          && quote?.prevClose !== undefined
          && Number.isFinite(quote.prevClose)
          ? `z:${quote.prevClose}`
          : '';
        const parts = [spark, average, xsPart, zero];
        while (parts.length > 1 && parts[parts.length - 1] === '') parts.pop();
        list.push(parts.join(';'));
      } else if (kind === 'status') {
        /*
         * 状态在**取数时**定稿成文本(与其他单元格一致:数字原样、格式化在 formatter)。
         * `now` 在这里取一次,一行内的所有列看到同一个时刻。
         */
        list.push(t(quoteStatusKey(status)));
      } else {
        list.push(nodeToText(column.contribution.cell({ item, quote, t })));
      }
    }
  }
  return {
    data,
    strengthBucket,
    columns: visible.map((column, index) => {
      const built = gridColumnOf(column, t, locale, pctKey, presentation, strengthBucket);
      // 分组标题只会出现在第一列的值里;只有那一列需要认标记。
      if (index !== 0) return built;
      const base = built.cells?.formatter;
      const style = built.cells?.style;
      return {
        ...built,
        cells: {
          ...built.cells,
          formatter(this: { value: unknown }) {
            const raw = typeof this.value === 'string' ? this.value : '';
            if (raw.startsWith(SECTION_MARK)) return sectionHtml(raw);
            return base?.call(this as never) ?? '';
          },
          ...(style === undefined
            ? {}
            : {
              style(this: { value: unknown; row: { data: Record<string, unknown> } }) {
                const raw = typeof this.value === 'string' ? this.value : '';
                // 标题行的颜色由标题自己的类决定,不要继承数字的涨跌色。
                return raw.startsWith(SECTION_MARK) ? {} : style.call(this as never);
              },
            }),
        },
      };
    }),
  };
}

/** 可见窗口(闭区间)。 */
export interface VisibleRange {
  readonly start: number;
  readonly end: number;
}

/**
 * 由滚动位置算可见窗口。
 * @param scrollTop - 滚动偏移。
 * @param rowHeight - 行高。
 * @param viewportHeight - 视口高。
 * @param total - 总行数。
 * @param buffer - 前后缓冲行。
 * @returns 闭区间 `[start, end]`(total 为 0 时两者都是 0)。
 */
export function visibleRange(
  scrollTop: number,
  rowHeight: number,
  viewportHeight: number,
  total: number,
  buffer = VISIBLE_BUFFER,
): VisibleRange {
  if (total <= 0) return { start: 0, end: 0 };
  const row = rowHeight > 0 ? rowHeight : DEFAULT_ROW_HEIGHT;
  const first = Math.floor(Math.max(0, scrollTop) / row);
  const count = Math.ceil(Math.max(0, viewportHeight) / row) + 1;
  return {
    start: Math.max(0, first - buffer),
    end: Math.min(total - 1, first + count + buffer - 1),
  };
}

/** 报价订阅窗口按多少行一块对齐:滚过一整块才换订阅,不在块内每一行都重订。 */
export const QUOTES_WINDOW_BLOCK = 100;

/**
 * 把可见窗口扩到整块:块内的滚动不改变订阅身份。
 * @param range - 表格报来的可见行。
 * @param total - 视图总行数。
 * @param block - 块大小。
 * @returns 对齐后的闭区间;空表返回 `0..0`。
 */
export function quotesWindowRange(range: VisibleRange, total: number, block = QUOTES_WINDOW_BLOCK): VisibleRange {
  if (total <= 0) return { start: 0, end: 0 };
  const start = Math.floor(Math.max(0, range.start) / block) * block;
  const end = Math.min(total - 1, Math.ceil((range.end + 1) / block) * block - 1);
  return { start, end: Math.max(start, end) };
}

/**
 * 取可见窗口里的结构化报价行(按标的去重)。
 *
 * 分组标题不是标的:跳过它们,否则 store 会为一个不存在的行取行情。
 * @param rows - 当前视图的行(可夹分组标题)。
 * @param range - 可见窗口。
 * @returns 结构化行。
 */
export function visibleQuoteRows(
  rows: readonly GridRow[],
  range: VisibleRange,
): readonly WatchlistRowKey[] {
  const byKey = new Map<string, WatchlistRowKey>();
  for (let index = range.start; index <= range.end && index < rows.length; index += 1) {
    const row = rows[index];
    if (row === undefined || isSectionRow(row)) continue;
    const key = quoteKeyOf(row);
    if (!byKey.has(key)) {
      byKey.set(key, {
        venue: row.venue,
        ticker: row.ticker,
        ...(row.market === undefined ? {} : { market: row.market }),
      });
    }
  }
  return [...byKey.values()];
}
