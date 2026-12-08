// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 自选表的单元格渲染:数据 → Glide 的 cell,以及 canvas 上的画法。
 *
 * 最要紧的一条:**canvas 读不到 CSS 变量**。列定义里的
 * 颜色仍是 `var(--wl-up)` 这种写法,所以挂载时把容器上的变量解析成实际色值,存进
 * palette 再交给绘制函数;主题切换(蜡烛配色)由调用方重新解析一次。
 *
 * 这里只负责「一格长什么样」,不碰 DataEditor 的实例与更新节奏。
 *
 * @module dsh-invest-watchlist/client/grid-render
 */

import {
  GridCellKind,
  type CustomCell,
  type CustomRenderer,
  type DrawArgs,
  type GridCell,
  drawTextCell,
} from '@glideapps/glide-data-grid';
import { isAiColumnId } from '../shared/ai.ts';
import { columnKind, isBuiltInColumnId, type ResolvedColumn } from './columns.ts';
import type { AiCellLine } from './ai-columns.ts';
import { formatCompact, formatPrice, formatSigned, sparkPartsOf, sparkUpOf } from './grid.ts';

/** 加密货币的市场键:只有它们该把名称格的主标题换成代码。 */
const CRYPTO_TRADE_TYPES: ReadonlySet<string> = new Set(['spot', 'futures', 'swap', 'perp', 'margin']);

/** 一格的绘制数据。 */
export interface WatchlistCustomData {
  readonly kind: 'name' | 'spark' | 'section' | 'quote' | 'ai';
  /** 主文案(name / 分组标题)。 */
  readonly text: string;
  /** 次文案(名称格是代码 / 场所数)。 */
  readonly sub: string;
  /** 名称格第二行的标签(交易所、交易类型、板块、交收)。 */
  readonly chips?: readonly NameChip[];
  /** spark 的采样值。 */
  readonly values: readonly number[];
  /** 与 values 同长的均价线；缺省不画。 */
  readonly average?: readonly number[];
  /** 每个点的横坐标比例(0..1)；缺省按点数铺满。 */
  readonly xs?: readonly number[];
  /** 零点纵坐标值：画一条横虚线；缺省退回起点。 */
  readonly reference?: number;
  /** 涨跌方向:决定 spark 的线色。 */
  readonly up: boolean;
/** AI 列的两行值。 */
  readonly lines?: readonly AiCellLine[];
  /** AI 列的对齐(整列由指标类型决定)。 */
  readonly aiAlign?: 'left' | 'right';
  /** 这一格正在单行刷新。 */
  readonly aiRefreshing?: boolean;
  /** 这一格右侧有刷新按钮。 */
  readonly aiRefreshable?: boolean;
}

/** Glide 的自定义 cell。 */
export type WatchlistCustomCell = CustomCell<WatchlistCustomData>;

/** 名称格第二行标签的配色键。 */
export type NameChipTone = 'venue' | 'kind' | 'main' | 'chinext' | 'star' | 'bse' | 't0' | 't1';

/** 名称格第二行的一枚标签。 */
export interface NameChip {
  readonly tone: NameChipTone;
  readonly label: string;
}

/** 从 CSS 变量解析出来的调色板(canvas 不能用 var())。 */
export interface WatchlistPalette {
  readonly up: string;
  readonly down: string;
  readonly text: string;
  readonly textSoft: string;
  readonly border: string;
  readonly surface: string;
  readonly headerBg: string;
  readonly accent: string;
  readonly emphasisBg: string;
  /** 名称格标签的底色,按 {@link NameChipTone} 索引。 */
  readonly tag: Readonly<Record<NameChipTone, string>>;
}

/**
 * 把一个 CSS 颜色表达式解析成 canvas 认的字面值。
 *
 * `getPropertyValue('--wl-*')` 返回的是**声明原文**:`var(--dsw-…)` 与
 * `color-mix(…)` 都不会被替换,直接塞给 `ctx.fillStyle` 等于没设颜色。挂一个
 * 探针元素让浏览器算出最终 rgb;本来就是字面量的值原样返回。
 * @param raw - 变量值。
 * @returns `rgb()/rgba()` 或原样字面量。
 */
function resolveCssColor(raw: string, host: HTMLElement | null): string {
  if (raw === '' || typeof document === 'undefined') return raw;
  if (!/(?:var|color-mix|light-dark)\(/i.test(raw)) return raw;
  /*
   * 探针必须挂在**容器里**:`--wl-surface-soft` 是
   * `color-mix(in srgb, var(--wl-text) 7%, var(--wl-surface))`,挂到 body 上
   * 就拿不到那两个变量,算出来是空的。
   */
  const parent = host ?? document.body;
  if (parent === null) return raw;
  const probe = document.createElement('span');
  probe.style.color = raw;
  probe.style.display = 'none';
  parent.appendChild(probe);
  const resolved = getComputedStyle(probe).color;
  probe.remove();
  return resolved === '' ? raw : resolved;
}

/** 读一个 CSS 变量并解析成 canvas 能用的颜色。 */
function readVar(el: HTMLElement | null, name: string, fallback: string): string {
  if (el === null || typeof getComputedStyle !== 'function') return fallback;
  const value = getComputedStyle(el).getPropertyValue(name).trim();
  return value === '' ? fallback : resolveCssColor(value, el);
}

/**
 * 从表格容器上解析调色板。
 * @param el - 表格容器(承载 --wl-* 变量)。
 * @returns 实际色值。
 */
export function paletteFrom(el: HTMLElement | null): WatchlistPalette {
  return {
    up: readVar(el, '--wl-up', '#0ecb81'),
    down: readVar(el, '--wl-down', '#f6465d'),
    text: readVar(el, '--wl-text', '#e8e8e8'),
    textSoft: readVar(el, '--wl-text-soft', '#9aa0a6'),
    border: readVar(el, '--wl-border', '#2a2a2a'),
    surface: readVar(el, '--wl-surface', '#1b1b1b'),
    /*
     * 表头用**不透明**的容器底色,靠边框与表体分开(旧版 thead 就是 transparent)。
     * `--wl-surface-soft`(color-mix)与 `--wl-bg-hover`(rgba)在 canvas 上要么解析
     * 不成实色、要么与表体混成一片,亮色主题下就是一块深色。
     */
    headerBg: readVar(el, '--wl-surface', '#171717'),
    accent: readVar(el, '--wl-accent', '#4d6bfe'),
    emphasisBg: readVar(el, '--wl-bg-hover', 'rgba(128,128,128,0.10)'),
    tag: {
      venue: readVar(el, '--wl-tag-venue', '#6b7280'),
      kind: readVar(el, '--wl-tag-kind', '#6b7280'),
      main: readVar(el, '--wl-tag-main', '#3b63d9'),
      chinext: readVar(el, '--wl-tag-chinext', '#a8620a'),
      star: readVar(el, '--wl-tag-star', '#6d4bc7'),
      bse: readVar(el, '--wl-tag-bse', '#0e7f72'),
      t0: readVar(el, '--wl-tag-t0', '#0b7a53'),
      t1: readVar(el, '--wl-tag-t1', '#6b7280'),
    },
  };
}

/** 两份调色板是否一致(主题信号可能重复送达,一样就不必重渲染)。 */
export function samePalette(a: WatchlistPalette, b: WatchlistPalette): boolean {
  return a.up === b.up
    && a.down === b.down
    && a.text === b.text
    && a.textSoft === b.textSoft
    && a.border === b.border
    && a.surface === b.surface
    && a.headerBg === b.headerBg
    && a.accent === b.accent
    && a.emphasisBg === b.emphasisBg
    && a.tag.venue === b.tag.venue
    && a.tag.kind === b.tag.kind
    && a.tag.main === b.tag.main
    && a.tag.chinext === b.tag.chinext
    && a.tag.star === b.tag.star
    && a.tag.bse === b.tag.bse
    && a.tag.t0 === b.tag.t0
    && a.tag.t1 === b.tag.t1;
}

/**
 * 把列样式里的颜色映射到调色板。
 *
 * `grid.ts` 的 `cells.style` 返回的是 CSS 变量(`var(--wl-up)` 或带强度的
 * `color-mix(...)`),canvas 不认识;这里只按语义取调色板里的那一对,强度配色
 * 暂时折成整色(要还原强度得按百分比再算一次,不是这一轮的目标)。
 * @param raw - 列样式里的 `color`。
 * @param palette - 已解析的调色板。
 * @returns 可直接给 canvas / themeOverride 的颜色。
 */
function colorOf(raw: unknown, palette: WatchlistPalette): string {
  if (typeof raw !== 'string' || raw === '') return palette.text;
  if (raw.includes('--wl-up')) return palette.up;
  if (raw.includes('--wl-down')) return palette.down;
  if (raw.includes('--wl-text')) return palette.text;
  return palette.text;
}

/** 去掉 formatter 产出的标签(formatter 返回的是 HTML 片段)。 */
function textOf(html: string): string {
  return html.replace(/<[^>]*>/g, '').trim();
}

/**
 * 一列的 formatter/style 上下文(与 `grid.ts` 里 `gridColumnOf` 的约定一致)。
 *
 * `row.data` 必须带**整行**的值:price 列的涨跌方向读的是同一行的 pct 值,
 * 传空对象会让价格停在文字色(而不是红/绿)。
 */
function formatterContext(
  value: unknown,
  row: number,
  id: string,
  rowData: Record<string, unknown>,
): { value: unknown; row: { data: Record<string, unknown>; index: number }; column: { id: string } } {
  return { value, row: { data: rowData, index: row }, column: { id } };
}

/**
 * 一格的内容。
 *
 * 内建列沿用 `grid.ts` 的 formatter/style(那是唯一一份格式化来源,不在这里重抄);
 * name / spark / 分组标题走自定义绘制。
 * @param column - 列定义(来自 `buildGridPayload`)。
 * @param value - 该行该列的原始值。
 * @param row - 行号(视图下标)。
 * @param section - 这一行是不是分组标题。
 * @param palette - canvas 用的色值。
 * @returns Glide 的 cell。
 */
export function cellOf(
  column: ResolvedColumn,
  value: unknown,
  row: number,
  section: boolean,
  palette: WatchlistPalette,
  formatter: ((this: never) => string) | undefined,
  style?: ((this: never) => Record<string, string>) | undefined,
  rowData: Record<string, unknown> = {},
): GridCell {
  const id = column.contribution.id;
  const kind = isBuiltInColumnId(id) ? columnKind(id) : '';
  if (section) {
    const raw = typeof value === 'string' ? value : '';
    const markAt = raw.indexOf('\u0000');
    const text = (markAt >= 0 ? raw.slice(0, markAt) : raw).replace(/^[\u0001\u0002]/, '');
    const count = markAt >= 0 ? raw.slice(markAt + 1) : '';
    return {
      kind: GridCellKind.Custom,
      allowOverlay: false,
      data: { kind: 'section', text, sub: count, values: [], up: true },
      copyData: text,
    } satisfies WatchlistCustomCell;
  }
  if (isAiColumnId(id)) {
    const content = value as { readonly lines?: readonly AiCellLine[]; readonly refreshing?: boolean } | undefined;
    const lines = (Array.isArray(content) ? content : content?.lines ?? []) as readonly AiCellLine[];
    const refreshing = !Array.isArray(content) && content?.refreshing === true;
    const padded: readonly AiCellLine[] = lines.length === 0 ? [{ text: '—', tone: 'none' }] : lines;
    return {
      kind: GridCellKind.Custom,
      allowOverlay: false,
      data: {
        kind: 'ai',
        text: padded.map((line) => line.text).join(' / '),
        sub: '',
        values: [],
        up: true,
        lines: padded,
        aiAlign: column.contribution.align === 'left' ? 'left' : 'right',
        aiRefreshable: true,
        ...(refreshing ? { aiRefreshing: true } : {}),
      },
      copyData: padded.map((line) => line.text).join(' '),
    } satisfies WatchlistCustomCell;
  }
  if (kind === 'name') {
    const raw = typeof value === 'string' ? value : '';
    const [name = '', code = '', market = '', , , tradeType = '', tagField = ''] = raw.split('\u0000');
    /*
     * provider 给加密货币的 description 是 `spot:BTC/USDT` 这种带交易类型的写法,
     * 直接当标题既冗长又抢了代码的位置。主标题永远用 code,交易类型(现货/期货)
     * 与市场都做成第二行的标签。
     *
     * 股票的 ticker 只是代码,标题用目录里的真名(A 股源只认 ticker),第二行是
     * 代码 + 交易所标签;A 股的板块与交收(第七段)再接在后面。
     */
    const prefix = /^(spot|futures|swap|margin)[:：]/i.exec(name);
    /*
     * 第六段是**市场键**(`spot` / `perp` / A 股的 `stock` / `etf`)。只有加密货币
     * 的交易类型该改变标题;把任何非空值都当加密货币,会让带 `market: stock` 的
     * A 股行丢掉名称、连代码也一起丢。
     */
    const crypto = prefix !== null || code.includes('/') || CRYPTO_TRADE_TYPES.has(tradeType.toLowerCase());
    const kindLabels: Record<string, string> = { spot: '现货', futures: '期货', swap: '永续', perp: '永续', margin: '杠杆' };
    // 前缀与第六段是同一个信息的两代来源:解析期拆掉市场段后看 tradeType。
    const kindKey = (prefix?.[1] ?? tradeType).toLowerCase();
    const kindLabel = kindLabels[kindKey] ?? '';
    const cleanCode = code.replace(/^(spot|futures|swap|margin)[:：]/i, '');
    const primary = crypto
      ? cleanCode
      : name !== '' && name !== code ? name : code;
    /*
     * 第七段是 `tone:label,tone:label`:色调由造表时的代码段给出,文案已经按当前
     * 语言取好。行情没到时也要画,所以这里不读 quote。
     */
    const chips: NameChip[] = [];
    if (crypto) {
      if (kindLabel !== '') chips.push({ tone: 'kind', label: kindLabel });
      if (market !== '') chips.push({ tone: 'venue', label: market });
    } else {
      if (market !== '') chips.push({ tone: 'venue', label: market });
      for (const entry of tagField.split(',')) {
        const cut = entry.indexOf(':');
        if (cut <= 0) continue;
        chips.push({ tone: entry.slice(0, cut) as NameChipTone, label: entry.slice(cut + 1) });
      }
    }
    const second = crypto ? '' : cleanCode;
    const spoken = [primary, second, ...chips.map((chip) => chip.label)].filter((one) => one !== '').join(' ');
    return {
      kind: GridCellKind.Custom,
      allowOverlay: false,
      data: { kind: 'name', text: primary, sub: second, chips, values: [], up: true },
      // 读屏与复制读的是这一行:两行都带上,代码、交易所与标签才不会被跳过。
      copyData: spoken,
    } satisfies WatchlistCustomCell;
  }
  if (kind === 'spark') {
    const raw = typeof value === 'string' ? value : '';
    const { values, average, xs, zero } = sparkPartsOf(raw);
    /*
     * 少于两点画不出走势:host 的 spark 依赖分钟线,取不到时会整列为空。空着会被
     * 误读成「这条数据还在加载」,给一个占位符。
     */
    if (values.length < 2) {
      return { kind: GridCellKind.Text, allowOverlay: false, data: '', displayData: '—', copyData: '—' };
    }
    const up = sparkUpOf(values, zero);
    return {
      kind: GridCellKind.Custom,
      allowOverlay: false,
      data: {
        kind: 'spark',
        text: '',
        sub: '',
        values,
        up,
        ...(average === undefined || average.length !== values.length ? {} : { average }),
        ...(xs === undefined || xs.length !== values.length ? {} : { xs }),
        reference: zero ?? values[0]!,
      },
      copyData: raw,
    } satisfies WatchlistCustomCell;
  }
  /*
   * 价格列合并「涨幅 / 最新价」:涨幅是判断的主信息,放主行并加粗;价格退到副行。
   * 涨幅从**同一行**的 pct 列读,不重新计算 —— 它与 24H 列必须是同一个数。
   */
  if (kind === 'price') {
    const pctRaw = rowData['dsh-invest-watchlist:pct'];
    const pctValue = typeof pctRaw === 'number' ? pctRaw : Number(pctRaw);
    const priceValue = typeof value === 'number' ? value : Number(value);
    const up = Number.isFinite(pctValue) ? pctValue >= 0 : true;
    const pctText = Number.isFinite(pctValue) ? formatSigned(pctValue, undefined, '%') : '—';
    const priceText = Number.isFinite(priceValue) ? formatPrice(priceValue, undefined) : '—';
    return {
      kind: GridCellKind.Custom,
      allowOverlay: false,
      data: { kind: 'quote', text: pctText, sub: priceText, values: [], up },
      copyData: `${pctText} ${priceText}`,
    } satisfies WatchlistCustomCell;
  }

  const html = formatter === undefined ? '' : formatter.call(formatterContext(value, row, id, rowData) as never);
  const text = textOf(html);
  const numeric = kind === 'price' || kind === 'pct' || kind === 'chg'
    || kind === 'amount' || kind === 'turnover' || kind === 'vr' || kind === 'funding';
  if (numeric && typeof value === 'number' && Number.isFinite(value)) {
    const computed = style?.call(formatterContext(value, row, id, rowData) as never) ?? {};
    const color = colorOf(computed['color'], palette);
    return {
      kind: GridCellKind.Number,
      allowOverlay: false,
      data: value,
      displayData: text === '' ? String(value) : text,
      contentAlign: 'right',
      copyData: text,
      themeOverride: { textDark: color },
    };
  }
  const computed = style?.call(formatterContext(value, row, id, rowData) as never) ?? {};
  return {
    kind: GridCellKind.Text,
    allowOverlay: false,
    data: text,
    displayData: text,
    copyData: text,
    themeOverride: { textDark: colorOf(computed['color'], palette) },
  };
}

/** 用格子的纯文本兜底给读屏/复制。 */
export function plainTextOf(cell: GridCell): string {
  if (cell.kind === GridCellKind.Text || cell.kind === GridCellKind.Number) return cell.displayData;
  if (cell.kind === GridCellKind.Custom) {
    const data = cell.data as WatchlistCustomData;
    if (data.kind === 'ai' && data.lines !== undefined) return data.lines.map((line) => line.text).join(' ');
    return String(data.text ?? '');
  }
  return '';
}

/**
 * 按像素宽度截断文本(超宽时补省略号)。
 *
 * 不用 `fillText` 的 `maxWidth`:canvas 会把文字横向压扁,A 股标签那行(代码 ·
 * 市场 · 板块 · T+n)被压扁后基本读不出来。测试里的替身上下文没有 `measureText`,
 * 那时退回原文本,让 `fillText` 自己兜底。
 * @param ctx - 画布上下文。
 * @param text - 原文。
 * @param maxWidth - 可用宽度。
 * @returns 放得下的文本(或带 `…` 的前缀)。
 */
function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (typeof ctx.measureText !== 'function' || maxWidth <= 0) return text;
  if (ctx.measureText(text).width <= maxWidth) return text;
  const dots = '…';
  let low = 0;
  let high = text.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (ctx.measureText(text.slice(0, mid) + dots).width <= maxWidth) low = mid;
    else high = mid - 1;
  }
  return low <= 0 ? dots : text.slice(0, low).trimEnd() + dots;
}

/** 名称格第二行标签的尺寸(紧凑:9px 字、12px 高)。 */
const CHIP_HEIGHT = 12;
const CHIP_RADIUS = 3;
const CHIP_PAD_X = 3;
const CHIP_GAP = 3;
const CODE_GAP = 4;

/** 圆角矩形路径(canvas 的 roundRect 在旧内核里未必有)。 */
function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

/** 一色标签的底色(canvas 读不到 CSS 变量,颜色由调用方从 theme 上带进来)。 */
function chipColour(theme: unknown, tone: NameChipTone): string {
  const tones = (theme as { watchlistTag?: Partial<Record<NameChipTone, string>> }).watchlistTag;
  return tones?.[tone] ?? '#5b6472';
}

/** 名字列:两行(名称 + 代码与实心标签)。 */
export const nameRenderer: CustomRenderer<WatchlistCustomCell> = {
  kind: GridCellKind.Custom,
  isMatch: (cell): cell is WatchlistCustomCell => (cell.data as WatchlistCustomData)?.kind === 'name',
  draw: (args, cell) => {
    const { ctx, rect, theme } = args;
    const { text, sub, chips = [] } = cell.data;
    const pad = 8;
    const x = rect.x + pad;
    const w = Math.max(0, rect.width - pad * 2);
    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.x, rect.y, rect.width, rect.height);
    ctx.clip();
    ctx.fillStyle = theme.textDark;
    // 第一列的标题比副行大一号:两行时减去的偏移仍按 14px 的字身留够空间。
    ctx.font = '500 14px ' + theme.fontFamily;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const center = rect.y + rect.height / 2;
    const two = sub !== '' || chips.length > 0;
    const title = fitText(ctx, text, w);
    if (title !== '') ctx.fillText(title, x, two ? center - 7 : center);

    const lineY = center + 7;
    let cursor = x;
    const measurable = typeof ctx.measureText === 'function';
    if (!measurable) {
      // 测试替身没有 measureText:退回一行纯文本,不让标签画成重叠的方块。
      const plain = [sub, ...chips.map((chip) => chip.label)].filter((one) => one !== '').join(' ');
      if (plain !== '') {
        ctx.fillStyle = theme.textLight;
        ctx.font = '10px ' + theme.fontFamily;
        ctx.fillText(plain, x, lineY);
      }
      ctx.restore();
      return;
    }
    if (sub !== '') {
      ctx.fillStyle = theme.textLight;
      ctx.font = '10px ' + theme.fontFamily;
      const code = fitText(ctx, sub, w);
      if (code !== '') {
        ctx.fillText(code, cursor, lineY);
        cursor += ctx.measureText(code).width + CODE_GAP;
      }
    }
    ctx.font = '500 9px ' + theme.fontFamily;
    for (const chip of chips) {
      const labelWidth = ctx.measureText(chip.label).width;
      const chipWidth = Math.ceil(labelWidth) + CHIP_PAD_X * 2;
      if (cursor + chipWidth > x + w) {
        // 放不下就整体省略,不切半枚标签。
        ctx.fillStyle = theme.textLight;
        ctx.font = '9px ' + theme.fontFamily;
        ctx.fillText('…', cursor, lineY);
        break;
      }
      const colour = chipColour(theme, chip.tone);
      ctx.beginPath();
      roundRectPath(ctx, cursor, lineY - CHIP_HEIGHT / 2, chipWidth, CHIP_HEIGHT, CHIP_RADIUS);
      // 同色系的浅底 + 描边:accent 只给文字,色块本身不抢眼。
      ctx.globalAlpha = 0.24;
      ctx.fillStyle = colour;
      ctx.fill();
      ctx.globalAlpha = 0.5;
      ctx.strokeStyle = colour;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillStyle = colour;
      ctx.font = '500 9px ' + theme.fontFamily;
      ctx.fillText(chip.label, cursor + CHIP_PAD_X, lineY);
      cursor += chipWidth + CHIP_GAP;
    }
    ctx.restore();
    void drawTextCell;
  },
  measure: () => 140,
};

/** spark 列:一条折线。 */
export const sparkRenderer: CustomRenderer<WatchlistCustomCell> = {
  kind: GridCellKind.Custom,
  isMatch: (cell): cell is WatchlistCustomCell => (cell.data as WatchlistCustomData)?.kind === 'spark',
  draw: (args, cell) => {
    const { ctx, rect, theme } = args;
    const { values, up, average, reference } = cell.data;
    if (values.length < 2) return;
    // 横向不留内边距:分时线从开盘贴着格子的左右边缘画。
    const padY = 6;
    const x0 = rect.x;
    const y0 = rect.y + padY;
    const w = Math.max(1, rect.width);
    const h = Math.max(1, rect.height - padY * 2);
    let min = Infinity;
    let max = -Infinity;
    for (const v of values) {
      if (v < min) min = v;
      if (v > max) max = v;
    }
    const zero = reference !== undefined && Number.isFinite(reference) ? reference : values[0]!;
    if (zero < min) min = zero;
    if (zero > max) max = zero;
    const span = max - min || 1;
    const xs = cell.data.xs;
    const xAt = (index: number): number => {
      const ratio = xs?.[index];
      if (ratio === undefined) return x0 + (w * index) / (values.length - 1);
      return x0 + w * Math.min(1, Math.max(0, ratio));
    };
    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.x, rect.y, rect.width, rect.height);
    ctx.clip();
    ctx.strokeStyle = (theme as unknown as { watchlistReference?: string }).watchlistReference ?? '#8f959e';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    const zeroY = y0 + h - (h * (zero - min)) / span;
    ctx.moveTo(x0, zeroY);
    ctx.lineTo(x0 + w, zeroY);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = up ? (theme as unknown as { watchlistUp?: string }).watchlistUp ?? '#0ecb81'
      : (theme as unknown as { watchlistDown?: string }).watchlistDown ?? '#f6465d';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    values.forEach((v, index) => {
      const x = xAt(index);
      const y = y0 + h - (h * (v - min)) / span;
      if (index === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    if (average !== undefined && average.length === values.length) {
      ctx.globalAlpha = 0.5;
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      average.forEach((v, index) => {
        const x = xAt(index);
        const y = y0 + h - (h * (v - min)) / span;
        if (index === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  },
  measure: () => 64,
};

/** 分组标题行:只在第一列画标题,其余列留空。 */
export const sectionRenderer: CustomRenderer<WatchlistCustomCell> = {
  kind: GridCellKind.Custom,
  isMatch: (cell): cell is WatchlistCustomCell => (cell.data as WatchlistCustomData)?.kind === 'section',
  draw: (args, cell) => {
    const { ctx, rect, theme } = args;
    const { text, sub } = cell.data;
    if (text === '') return;
    const padding = 8;
    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.x, rect.y, rect.width, rect.height);
    ctx.clip();
    ctx.fillStyle = theme.textMedium;
    ctx.font = '600 11px ' + theme.fontFamily;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const label = sub === '' ? text : `${text} (${sub})`;
    ctx.fillText(label, rect.x + padding, rect.y + rect.height / 2, Math.max(0, rect.width - padding * 2));
    ctx.restore();
  },
  measure: () => 120,
};

/** 价格列:涨幅在主行(大/粗/涨跌色),最新价在副行(小/次要色)。 */
export const quoteRenderer: CustomRenderer<WatchlistCustomCell> = {
  kind: GridCellKind.Custom,
  isMatch: (cell): cell is WatchlistCustomCell => (cell.data as WatchlistCustomData)?.kind === 'quote',
  draw: (args, cell) => {
    const { ctx, rect, theme } = args;
    const { text, sub, up } = cell.data;
    const palette = theme as unknown as { watchlistUp?: string; watchlistDown?: string };
    const pad = 8;
    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.x, rect.y, rect.width, rect.height);
    ctx.clip();
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = up ? palette.watchlistUp ?? '#0ecb81' : palette.watchlistDown ?? '#f6465d';
    ctx.font = '600 13px ' + theme.fontFamily;
    ctx.fillText(text, rect.x + rect.width - pad, rect.y + rect.height / 2 - 7);
    ctx.fillStyle = theme.textLight;
    ctx.font = '500 10px ' + theme.fontFamily;
    ctx.fillText(sub, rect.x + rect.width - pad, rect.y + rect.height / 2 + 8);
    ctx.restore();
  },
  measure: () => 96,
};

/** AI 单元格右侧刷新按钮的命中宽度(px)。 */
export const AI_CELL_REFRESH_ZONE = 22;

/** AI 列:一行或上下两行;数值按涨跌色;右缘是单行刷新按钮。 */
export const aiRenderer: CustomRenderer<WatchlistCustomCell> = {
  kind: GridCellKind.Custom,
  isMatch: (cell): cell is WatchlistCustomCell => (cell.data as WatchlistCustomData)?.kind === 'ai',
  draw: (args, cell) => {
    const { ctx, rect, theme } = args;
    const lines = cell.data.lines ?? [];
    if (lines.length === 0) return;
    const palette = theme as unknown as { watchlistUp?: string; watchlistDown?: string };
    const pad = 8;
    const right = cell.data.aiAlign !== 'left';
    const refreshZone = cell.data.aiRefreshable === true ? AI_CELL_REFRESH_ZONE : 0;
    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.x, rect.y, rect.width, rect.height);
    ctx.clip();
    ctx.textAlign = right ? 'right' : 'left';
    ctx.textBaseline = 'middle';
    const x = right ? rect.x + rect.width - pad - refreshZone : rect.x + pad;
    const maxWidth = Math.max(0, rect.width - pad * 2 - refreshZone);
    const paint = (line: AiCellLine, y: number, primary: boolean): void => {
      ctx.fillStyle = line.tone === 'up'
        ? palette.watchlistUp ?? '#0ecb81'
        : line.tone === 'down'
          ? palette.watchlistDown ?? '#f6465d'
          : primary ? theme.textDark : theme.textLight;
      ctx.font = primary ? '600 12px ' + theme.fontFamily : '500 10px ' + theme.fontFamily;
      ctx.fillText(line.text, x, y, maxWidth);
    };
    if (lines.length === 1) {
      paint(lines[0]!, rect.y + rect.height / 2, true);
    } else {
      paint(lines[0]!, rect.y + rect.height / 2 - 7, true);
      paint(lines[1]!, rect.y + rect.height / 2 + 7, false);
    }
    if (cell.data.aiRefreshable === true) {
      ctx.textAlign = 'center';
      ctx.font = '600 13px ' + theme.fontFamily;
      ctx.globalAlpha = cell.data.aiRefreshing === true ? 0.45 : 0.7;
      ctx.fillStyle = cell.data.aiRefreshing === true ? theme.accentColor : theme.textLight;
      ctx.fillText(cell.data.aiRefreshing === true ? '…' : '↻', rect.x + rect.width - 11, rect.y + rect.height / 2);
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  },
  measure: () => 96,
};

/** canvas 渲染器。 */
export const watchlistRenderers = [nameRenderer, sparkRenderer, sectionRenderer, quoteRenderer, aiRenderer];

/** 画单元格时取色(custom cell 不带 theme 字段,靠这个映射)。 */
export function paletteTheme(palette: WatchlistPalette): Record<string, unknown> {
  return { watchlistUp: palette.up, watchlistDown: palette.down, watchlistReference: palette.textSoft, watchlistTag: palette.tag };
}

/**
 * 一格的读屏文案。
 * @param cell - 已渲染的 cell。
 * @param fallback - 没有文本时的兜底。
 * @returns 文本。
 */
export function cellAria(cell: GridCell, fallback: string): string {
  const text = plainTextOf(cell);
  return text === '' ? fallback : text;
}

/** 让 `formatSigned`/`formatPrice` 等导出在本文件里被用到(对齐数字列的输出)。 */
export const numberFormatters = { formatPrice, formatSigned, formatCompact };
