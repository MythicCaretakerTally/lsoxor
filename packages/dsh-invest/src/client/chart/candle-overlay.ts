// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 叠加 K 线：在价格轴上叠一条同周期的 K 线，用自己的价格轴。
 *
 * 只允许两条都是**普通价格 K 线**：宏观序列不是 OHLC，不能叠；预测市场现在按价格
 * （价格线或 OHLC）展示，可以作为底图或叠加标的。
 * 面板是唯一的添加入口 —— 候选过滤与添加时的拒绝共用同一条判据。
 *
 * 面板的明细来自指标自己算的统计（见 {@link CandleOverlayStats}）：指标同时持有主图
 * bar 与对齐后的叠加 bar，面板拿不到行情，也不必为此再发一次请求。
 *
 * @module dsh-invest/client/chart/candle-overlay
 */

import {
  msg,
  type NativeIndicator,
  type NativeIndicatorContext,
  type NativeIndicatorDescriptor,
  type OHLCV,
  type SeriesSpec,
} from '@luxalgo/vela/plugin';
import {
  Eye,
  EyeOff,
  RotateCcw,
  Search,
  SlidersHorizontal,
  X,
  createElement as lucideElement,
} from 'lucide';
import { createDialog, type Dialog } from '@luxalgo/vela-ui/dialog';
import { instrumentOfVelaSymbol } from './vela-symbol.ts';
import { instrumentRefKey, instrumentSymbolOf, velaSymbolOf } from '../../shared/invest/identity.ts';
import { formatMarketPrice, formatPercent } from '../detail-format.ts';

/** 原生指标类型，也是 chart.json 里 `natives[].type`。 */
export const CANDLE_OVERLAY_TYPE = 'dsh-invest-candle-overlay';

/** 一条图最多叠几条。每条占一列独立价格轴，再多就把绘制区挤没了。 */
export const MAX_CANDLE_OVERLAYS = 4;

/** 面板里一条候选只需要这几个字段（与标的搜索的 entry 结构兼容）。 */
export interface OverlayCandidate {
  readonly venue: string;
  readonly market?: string;
  readonly sourceAssetClass?: string;
  readonly ticker: string;
  /** 目录里的展示名；有它时行标题显示名称而不只是代码。 */
  readonly name?: string;
  readonly eventId?: string;
}

/** 叠加面板请求页面的标的搜索；`accept` 收到的候选满足时才会出现在列表里。 */
export interface CandleOverlayPickRequest {
  readonly accept: (candidate: OverlayCandidate) => boolean;
  readonly onPick: (candidate: OverlayCandidate) => void;
}

/** 面板会碰到的指标句柄（Vela `IndicatorHandle` 的窄切片）。 */
export interface CandleOverlayIndicatorLike {
  readonly id: string;
  readonly nativeType?: string;
  readonly visible: boolean;
  inputValues(): Record<string, unknown>;
  /** 写一个输入（Vela `IndicatorHandle.setInput` 的窄切片）。 */
  setInput?(key: string, value: string | number | boolean): void;
  /** 批量写输入（Vela `IndicatorHandle.setInputs` 的窄切片）。 */
  setInputs?(values: Record<string, string | number | boolean>): void;
  remove(): void;
  setVisible(visible: boolean): void;
}

/** 面板会碰到的图表切片。 */
export interface CandleOverlayChart {
  on?(event: string, handler: (payload?: unknown) => void): () => void;
  indicators?(): readonly CandleOverlayIndicatorLike[];
  /** 光标读数（Vela `RendererControl` 的窄切片）。 */
  readonly renderer?: {
    onCrosshairMove?(handler: (event: CandleOverlayCrosshairEvent) => void): () => void;
  };
}

/** 光标事件里面板真正用到的两个字段。 */
export interface CandleOverlayCrosshairEvent {
  readonly time: number | null;
  /** 序列 id → 光标所在 bar 的值。 */
  readonly values: ReadonlyMap<string, number>;
}

/** 面板的上下文（WidgetContext 的窄切片；测试可以给替身）。 */
export interface CandleOverlayPanelContext {
  readonly symbol: string;
  /** 已登记的当前标的结构；有它时不再从 `symbol` 拆。 */
  readonly instrument?: OverlayInstrument;
  readonly chart?: CandleOverlayChart;
  addNativeIndicator?(type: string, options?: { inputs?: Record<string, unknown> }): void;
  toast?(message: string, kind?: 'info' | 'success' | 'error'): void;
}

export interface CandleOverlayPanelOptions {
  readonly context: CandleOverlayPanelContext;
  readonly body: HTMLElement;
  /** 弹窗/浮层的宿主；缺省 document.body（测试可直接用 body）。 */
  readonly host?: HTMLElement;
  readonly locale: () => 'zh' | 'en';
  /** 打开标的搜索；返回 false 表示这个部署没有可用的搜索入口。 */
  readonly openPicker: (request: CandleOverlayPickRequest) => boolean;
  /** 补登记某个 venue 的图表 provider（叠加别的源的票时用）。 */
  readonly ensureProvider?: (venue: string) => void;
  /** 解析叠加标的的目录展示名；没有目录或查不到时返回 undefined。 */
  readonly resolveName?: (parts: OverlayInstrument) => Promise<string | undefined>;
}

export interface CandleOverlayPanelHandle {
  /** 活动 cell / widget 换了：重新绑定并重画。 */
  onChart(chart?: unknown): void;
  onOpen(): void;
  destroy(): void;
}

/** 宏观序列不是 OHLC，不能叠 K 线。 */
const NON_PRICE_ASSET_CLASSES = new Set(['macro']);

/**
 * 一条搜索候选能不能叠。
 * @param candidate - 搜索面板的一行。
 * @returns 是价格 K 线时为 true；宏观序列不能叠，预测市场与事件 outcome 可以。
 */
export function isPriceCandleCandidate(candidate: OverlayCandidate): boolean {
  const assetClass = (candidate.sourceAssetClass ?? '').trim().toLowerCase();
  if (NON_PRICE_ASSET_CLASSES.has(assetClass)) return false;
  const market = (candidate.market ?? '').trim().toLowerCase();
  return !NON_PRICE_ASSET_CLASSES.has(market);
}

/** 叠加标的的结构化身份；`market` 只在确实有市场轴时出现。 */
export interface OverlayInstrument {
  readonly venue: string;
  readonly ticker: string;
  readonly market?: string;
}

/**
 * 同一只叠加标的的规范键：`venue[:market]:ticker`。
 *
 * venue 小写、ticker 大写并去掉可能挂在 ticker 前的市场段；`market` 参与键，
 * 所以同一 ticker 的现货与永续是两条叠加。身份由结构字段直接给出，不再从串反解。
 * @param parts - venue + ticker（+ 可选市场）。
 * @returns 可比较的键；venue 或 ticker 为空时为空串。
 */
export function overlayInstrumentKey(parts: OverlayInstrument): string {
  const venue = parts.venue.trim().toLowerCase();
  const ticker = parts.ticker.trim().toUpperCase();
  if (venue === '' || ticker === '') return '';
  const market = (parts.market ?? '').trim().toLowerCase();
  return instrumentRefKey({ venue, ticker, ...(market === '' ? {} : { market }) });
}

/** 叠加的画法。 */
export type CandleOverlayStyle = 'candles' | 'line';

/** `own` 独占一列价格轴；`base` 与主图共用价格轴。 */
export type CandleOverlayScale = 'own' | 'base';

/** 一条叠加的外观配置（全部落在指标的 inputs 里，跟随 chart.json 落盘）。 */
export interface CandleOverlayConfig {
  /** 空串 = 按标的哈希取色板。 */
  readonly color: string;
  readonly style: CandleOverlayStyle;
  readonly scale: CandleOverlayScale;
  readonly opacity: number;
  readonly axisLabel: boolean;
  /** 空串 = 用 ticker 当显示名。 */
  readonly label: string;
  readonly lineWidth: number;
}

/** 配置默认值，也是 `inputsSchema` 的 `defval`。 */
export const CANDLE_OVERLAY_DEFAULTS = {
  color: '',
  style: 'candles',
  scale: 'own',
  opacity: 0.62,
  axisLabel: true,
  label: '',
  lineWidth: 2,
} as const satisfies CandleOverlayConfig;

/** 十六进制颜色；不合法时 undefined（空串也是 undefined，表示走色板）。 */
function normalizeHexColor(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  if (/^#[0-9a-f]{6}$/i.test(text)) return text.toLowerCase();
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(text);
  if (short === null) return undefined;
  return `#${short[1]!}${short[1]!}${short[2]!}${short[2]!}${short[3]!}${short[3]!}`.toLowerCase();
}

/** 一个数落进 [min, max]；非数时用默认值。 */
function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

/**
 * 从指标 inputs 读外观配置。
 *
 * 旧文档只有 venue/ticker/market：每个字段都落回默认值，不把 undefined 当成「关」。
 * @param inputs - `IndicatorHandle.inputValues()` 的结果。
 * @returns 已校验的配置。
 */
export function readCandleOverlayConfig(inputs: Record<string, unknown>): CandleOverlayConfig {
  const style: CandleOverlayStyle = inputs['style'] === 'line' ? 'line' : 'candles';
  const scale: CandleOverlayScale = inputs['scale'] === 'base' ? 'base' : 'own';
  const label = typeof inputs['label'] === 'string' ? inputs['label'].trim() : '';
  return {
    color: normalizeHexColor(inputs['color']) ?? '',
    style,
    scale,
    opacity: clampNumber(inputs['opacity'], 0.1, 1, CANDLE_OVERLAY_DEFAULTS.opacity),
    axisLabel: inputs['axisLabel'] !== false,
    label,
    lineWidth: Math.round(clampNumber(inputs['lineWidth'], 1, 4, CANDLE_OVERLAY_DEFAULTS.lineWidth)),
  };
}

/** 叠加色板：避开主图的涨跌绿/红，靠色相区分不同标的。 */
const OVERLAY_PALETTE = [
  '#2962ff',
  '#8b5cf6',
  '#f59e0b',
  '#06b6d4',
  '#ec4899',
  '#84cc16',
  '#6366f1',
  '#f97316',
] as const;

/** 稳定哈希：同一只标的在刷新/重开后仍是同一个颜色。 */
function hashOf(text: string): number {
  let hash = 0;
  for (let index = 0; index < text.length; index += 1) {
    hash = (hash * 31 + text.charCodeAt(index)) >>> 0;
  }
  return hash;
}

/**
 * 一只叠加标的的主色。
 * @param parts - 叠加标的结构化身份。
 * @param custom - 用户配置的颜色；空串或非法值时回到色板。
 * @returns 十六进制颜色。
 */
export function overlayColorOf(parts: OverlayInstrument, custom = ''): string {
  const configured = normalizeHexColor(custom);
  if (configured !== undefined) return configured;
  const key = overlayInstrumentKey(parts);
  return OVERLAY_PALETTE[hashOf(key) % OVERLAY_PALETTE.length]!;
}

/**
 * 一条叠加在图上/面板里的稳定身份。含 market，现货与永续不会串成同一条。
 *
 * 不用 `instrumentRefKey` 的 NUL 分隔：序列 id 会进 Vela 的图元账本，NUL 在属性与
 * 选择器边界上没有保证；这里用编码后的冒号分隔，ticker 里的冒号/斜杠也不会串段。
 */
export function overlaySeriesId(parts: OverlayInstrument): string {
  const venue = parts.venue.trim().toLowerCase();
  const market = (parts.market ?? '').trim().toLowerCase();
  const ticker = parts.ticker.trim().toUpperCase();
  return `${CANDLE_OVERLAY_TYPE}:${encodeURIComponent(venue)}:${encodeURIComponent(market)}:${encodeURIComponent(ticker)}`;
}

/** 十六进制颜色 + 透明度 → rgba()。 */
function withAlpha(hex: string, alpha: number): string {
  const match = /^#([0-9a-f]{6})$/i.exec(hex);
  if (match === null) return hex;
  const value = Number.parseInt(match[1]!, 16);
  const red = (value >> 16) & 0xff;
  const green = (value >> 8) & 0xff;
  const blue = value & 0xff;
  return `rgba(${String(red)}, ${String(green)}, ${String(blue)}, ${String(alpha)})`;
}

/**
 * 叠加蜡烛的配色：同一个色相，实体半透明让主图透出来；涨/跌用透明度区分。
 * @param parts - 叠加标的结构化身份。
 * @param options - 用户颜色与整体不透明度。
 * @returns 蜡烛的 up / down 颜色。
 */
export function overlayCandleColors(
  parts: OverlayInstrument,
  options: { readonly color?: string; readonly opacity?: number } = {},
): { readonly up: string; readonly down: string; readonly wickUp: string; readonly wickDown: string } {
  const base = overlayColorOf(parts, options.color ?? '');
  const opacity = clampNumber(options.opacity, 0.1, 1, CANDLE_OVERLAY_DEFAULTS.opacity);
  return {
    up: withAlpha(base, opacity),
    down: withAlpha(base, opacity * 0.5),
    wickUp: withAlpha(base, Math.min(1, opacity + 0.16)),
    wickDown: withAlpha(base, Math.min(1, opacity * 0.62)),
  };
}

/**
 * 把叠加序列对齐到主图的 bar 槽位。
 *
 * 取「时间不晚于槽位的最后一根」：跨市场的日线开盘时刻不同（A 股按北京时间、
 * 美股按美东），严格相等会让跨市场叠加整条消失。
 * @param chartBars - 主图的 bar。
 * @param overlayBars - 叠加标的的 bar（升序）。
 * @returns 与 chartBars 等长；没有对应 bar 的槽位是 null。
 */
export function alignOverlayBars(
  chartBars: readonly Pick<OHLCV, 'time'>[],
  overlayBars: readonly OHLCV[],
): Array<OHLCV | null> {
  const aligned = new Array<OHLCV | null>(chartBars.length).fill(null);
  let cursor = -1;
  for (let index = 0; index < chartBars.length; index += 1) {
    const time = chartBars[index]!.time;
    while (cursor + 1 < overlayBars.length && overlayBars[cursor + 1]!.time <= time) cursor += 1;
    if (cursor >= 0) aligned[index] = overlayBars[cursor]!;
  }
  return aligned;
}

/** 迷你走势的两条线（窗口内归一到 0% 的涨跌幅）。 */
export interface CandleOverlaySparkline {
  readonly overlay: readonly number[];
  readonly base: readonly number[];
}

/**
 * 面板一行要显示的读数。
 *
 * `bars === 0` 是**有主图、但叠加没有重叠时段**，面板要说这句话；`undefined` 才是
 * 「主图还没数据」，面板该说正在等待。两者不能混成同一个空态。
 */
export interface CandleOverlayStats {
  /** 主图的槽位数。 */
  readonly slots: number;
  /** 有叠加值的槽位数。 */
  readonly bars: number;
  /** `bars / slots`。 */
  readonly coverage: number;
  readonly firstClose?: number;
  readonly lastClose?: number;
  /** 对齐窗口内的涨跌幅（%）。 */
  readonly changePct?: number;
  /** 同一窗口内主图的涨跌幅（%）。 */
  readonly baseChangePct?: number;
  /** `changePct - baseChangePct`：相对主图的强弱。 */
  readonly relativePct?: number;
  /** 日收益的 Pearson 相关系数（-1…1）。 */
  readonly correlation?: number;
  readonly spark?: CandleOverlaySparkline;
  readonly updatedAt: number;
}

/** 迷你走势的采样点数；再多也画不清，只会让面板每帧多算。 */
const SPARK_POINTS = 48;

/** 主图与叠加在同一时刻的收益对：只有叠加真的换了一根 bar 才取一次收益。 */
function overlayReturnPairs(
  chartBars: readonly Pick<OHLCV, 'time' | 'close'>[],
  overlayBars: readonly OHLCV[],
): Array<readonly [number, number]> {
  const pairs: Array<readonly [number, number]> = [];
  let cursor = -1;
  let usedTime = Number.NaN;
  let previousOverlay: number | undefined;
  let previousBase: number | undefined;
  for (const chartBar of chartBars) {
    while (cursor + 1 < overlayBars.length && overlayBars[cursor + 1]!.time <= chartBar.time) cursor += 1;
    if (cursor < 0) continue;
    const bar = overlayBars[cursor]!;
    if (bar.time === usedTime) continue;
    usedTime = bar.time;
    const base = chartBar.close;
    if (Number.isFinite(base) && Number.isFinite(bar.close) && base !== 0 && bar.close !== 0) {
      if (previousBase !== undefined && previousOverlay !== undefined) {
        pairs.push([bar.close / previousOverlay - 1, base / previousBase - 1]);
      }
      previousBase = base;
      previousOverlay = bar.close;
    }
  }
  return pairs;
}

/** 两条收益序列的 Pearson 相关系数；样本太少或某一侧没有波动时 undefined。 */
function pearsonOf(pairs: readonly (readonly [number, number])[]): number | undefined {
  if (pairs.length < 5) return undefined;
  let sumX = 0;
  let sumY = 0;
  for (const [x, y] of pairs) {
    sumX += x;
    sumY += y;
  }
  const meanX = sumX / pairs.length;
  const meanY = sumY / pairs.length;
  let covariance = 0;
  let varianceX = 0;
  let varianceY = 0;
  for (const [x, y] of pairs) {
    const dx = x - meanX;
    const dy = y - meanY;
    covariance += dx * dy;
    varianceX += dx * dx;
    varianceY += dy * dy;
  }
  if (varianceX <= 0 || varianceY <= 0) return undefined;
  return Math.max(-1, Math.min(1, covariance / Math.sqrt(varianceX * varianceY)));
}

/** 从 from…to 等距取最多 count 个索引（含两端，去重）。 */
function sampleIndexes(from: number, to: number, count: number): number[] {
  if (to <= from) return [from];
  const step = (to - from) / (count - 1);
  const out: number[] = [];
  for (let index = 0; index < count; index += 1) {
    const picked = Math.round(from + index * step);
    if (out[out.length - 1] !== picked) out.push(picked);
  }
  return out;
}

/**
 * 近似等距采样，把叠加与主图都归一到窗口起点。
 * @returns 两条等长序列；任一端点收盘为 0 时 undefined。
 */
function overlaySparkline(
  chartBars: readonly Pick<OHLCV, 'time' | 'close'>[],
  aligned: readonly (OHLCV | null)[],
  from: number,
  to: number,
): CandleOverlaySparkline | undefined {
  const firstOverlay = aligned[from]?.close;
  const firstBase = chartBars[from]?.close;
  if (firstOverlay === undefined || firstBase === undefined || firstOverlay === 0 || firstBase === 0) {
    return undefined;
  }
  const overlay: number[] = [];
  const base: number[] = [];
  for (const index of sampleIndexes(from, to, SPARK_POINTS)) {
    const overlayBar = aligned[index];
    const chartBar = chartBars[index];
    if (overlayBar === null || overlayBar === undefined || chartBar === undefined) continue;
    if (!Number.isFinite(overlayBar.close) || !Number.isFinite(chartBar.close)) continue;
    overlay.push((overlayBar.close / firstOverlay - 1) * 100);
    base.push((chartBar.close / firstBase - 1) * 100);
  }
  if (overlay.length < 2) return undefined;
  return { overlay, base };
}

/**
 * 算一条叠加的读数：窗口涨跌、相对强弱、相关性、覆盖率与迷你走势。
 * @param chartBars - 主图的 bar（升序）。
 * @param overlayBars - 叠加标的的 bar（升序）。
 * @param now - 更新时间，测试可注入。
 * @returns 有主图 bar 时总会有结果；主图还没数据时 undefined。
 */
export function overlayStatsOf(
  chartBars: readonly Pick<OHLCV, 'time' | 'close'>[],
  overlayBars: readonly OHLCV[],
  now = Date.now(),
): CandleOverlayStats | undefined {
  if (chartBars.length === 0) return undefined;
  const aligned = alignOverlayBars(chartBars, overlayBars);
  const filled: number[] = [];
  for (let index = 0; index < aligned.length; index += 1) {
    if (aligned[index] !== null) filled.push(index);
  }
  if (filled.length === 0) {
    return { slots: chartBars.length, bars: 0, coverage: 0, updatedAt: now };
  }
  const from = filled[0]!;
  const to = filled[filled.length - 1]!;
  const first = aligned[from]!;
  const last = aligned[to]!;
  const baseFirst = chartBars[from]!.close;
  const baseLast = chartBars[to]!.close;
  const changePct = first.close === 0 ? undefined : (last.close / first.close - 1) * 100;
  const baseChangePct = baseFirst === 0 ? undefined : (baseLast / baseFirst - 1) * 100;
  const relativePct = changePct === undefined || baseChangePct === undefined
    ? undefined
    : changePct - baseChangePct;
  const correlation = pearsonOf(overlayReturnPairs(chartBars, overlayBars));
  const spark = overlaySparkline(chartBars, aligned, from, to);
  return {
    slots: chartBars.length,
    bars: filled.length,
    coverage: filled.length / chartBars.length,
    firstClose: first.close,
    lastClose: last.close,
    ...(changePct === undefined ? {} : { changePct }),
    ...(baseChangePct === undefined ? {} : { baseChangePct }),
    ...(relativePct === undefined ? {} : { relativePct }),
    ...(correlation === undefined ? {} : { correlation }),
    ...(spark === undefined ? {} : { spark }),
    updatedAt: now,
  };
}

/** 按指标 id 索引的读数；指标写、面板读。 */
const overlayStats = new Map<string, CandleOverlayStats>();
const overlayStatsListeners = new Set<(id: string) => void>();

/** 目录展示名缓存：键同 {@link overlayInstrumentKey}，空串表示查过但没有。 */
const overlayNameCache = new Map<string, string>();
const overlayNamePending = new Set<string>();

/** 读一条叠加的最新读数。 */
export function candleOverlayStatsOf(id: string): CandleOverlayStats | undefined {
  return overlayStats.get(id);
}

/** 订阅读数变化；返回取消订阅。 */
export function onCandleOverlayStats(listener: (id: string) => void): () => void {
  overlayStatsListeners.add(listener);
  return () => { overlayStatsListeners.delete(listener); };
}

/** 读数没变就不通知：live bar 每 tick 都会走到这里，面板不该跟着重建。 */
function sameStats(a: CandleOverlayStats, b: CandleOverlayStats): boolean {
  return a.slots === b.slots
    && a.bars === b.bars
    && a.firstClose === b.firstClose
    && a.lastClose === b.lastClose
    && a.changePct === b.changePct
    && a.relativePct === b.relativePct
    && a.correlation === b.correlation;
}

/** 发布读数；`undefined` 表示这条叠加已经没有可显示的数据。 */
function publishOverlayStats(id: string, stats: CandleOverlayStats | undefined): void {
  if (id === '') return;
  const previous = overlayStats.get(id);
  if (stats === undefined) {
    if (previous === undefined) return;
    overlayStats.delete(id);
  } else {
    if (previous !== undefined && sameStats(previous, stats)) return;
    overlayStats.set(id, stats);
  }
  for (const listener of [...overlayStatsListeners]) listener(id);
}

/** 空槽位：`NaN` 在 Vela 里表示这一格不画蜡烛。 */
function emptyBar(time: number): OHLCV {
  return { time, open: Number.NaN, high: Number.NaN, low: Number.NaN, close: Number.NaN };
}

/** 一根 bar 的时间步长；不足两根时按 1 分钟兜底。 */
function barStepMs(bars: readonly OHLCV[]): number {
  if (bars.length >= 2) {
    const step = bars[bars.length - 1]!.time - bars[bars.length - 2]!.time;
    if (step > 0 && Number.isFinite(step)) return step;
  }
  return 60_000;
}

/** 实时 bar 合并进已有序列（Vela 的 live 可能补发已收盘的那根）。 */
function mergeLiveBar(bars: OHLCV[], bar: OHLCV): void {
  const last = bars[bars.length - 1];
  if (last === undefined || bar.time > last.time) bars.push(bar);
  else if (bar.time === last.time) bars[bars.length - 1] = bar;
}

/** 拉到的新页与已有尾巴合并：新页为准，比它新的旧 bar 保留。 */
function mergeFetchedBars(fetched: readonly OHLCV[], existing: readonly OHLCV[]): OHLCV[] {
  if (existing.length === 0) return [...fetched];
  if (fetched.length === 0) return [...existing];
  const merged = [...fetched];
  const tail = merged[merged.length - 1]!.time;
  for (const bar of existing) {
    if (bar.time > tail) merged.push(bar);
    else if (bar.time === tail) merged[merged.length - 1] = bar;
  }
  return merged;
}

/** 叠加指标：按主图的周期取另一只标的的 bar，按时间对齐后 emit 成蜡烛。 */
function createCandleOverlay(): NativeIndicator {
  let ctx: NativeIndicatorContext | undefined;
  /** 面板按它读这条叠加的读数。 */
  let indicatorId = '';
  /** 结构身份是这里的主人；Vela 串只在取数/订阅那道边界上生成。 */
  let instrument: OverlayInstrument = { venue: '', ticker: '' };
  let config = readCandleOverlayConfig({});
  /** 目录里的显示名（不是用户改的 `label`）；只用来给序列/面板一个更好的标题。 */
  let displayName = '';
  /** 是否已经向 Vela 的 provider 索引问过名字。 */
  let nameLookup = false;
  let symbol = '';
  let suspended = false;
  let overlayBars: OHLCV[] = [];
  let fetchedSymbol = '';
  let fetchedFrom = Number.POSITIVE_INFINITY;
  let inFlightFrom: number | null = null;
  let needsCatchup = false;
  let fetchSeq = 0;
  let unsubscribe: (() => void) | undefined;
  let subscribedSymbol = '';
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let statsTimer: ReturnType<typeof setTimeout> | undefined;
  let retryAttempt = 0;
  /** 面板读数跟随可见区间；区间还没到时用全量。 */
  let visible: { readonly from: number; readonly to: number } | undefined;

  const clearSubscription = (): void => {
    unsubscribe?.();
    unsubscribe = undefined;
    subscribedSymbol = '';
  };

  const clearRetry = (): void => {
    if (retryTimer !== undefined) clearTimeout(retryTimer);
    retryTimer = undefined;
  };

  const clearStatsTimer = (): void => {
    if (statsTimer !== undefined) clearTimeout(statsTimer);
    statsTimer = undefined;
  };

  /** 只读 schema 的结构字段；旧 `{ symbol }` 输入不再被认成标的。 */
  const readInputs = (inputs: Record<string, unknown>): void => {
    const previousKey = overlayInstrumentKey(instrument);
    const venue = typeof inputs['venue'] === 'string' ? inputs['venue'].trim() : '';
    const ticker = typeof inputs['ticker'] === 'string' ? inputs['ticker'].trim() : '';
    const market = typeof inputs['market'] === 'string' ? inputs['market'].trim() : '';
    instrument = { venue, ticker, ...(market === '' ? {} : { market }) };
    symbol = venue === '' || ticker === '' ? '' : velaSymbolOf({ venue, ticker });
    config = readCandleOverlayConfig(inputs);
    displayName = typeof inputs['name'] === 'string' ? inputs['name'].trim() : '';
    if (overlayInstrumentKey(instrument) !== previousKey) nameLookup = false;
  };

  /**
   * 空结果/取数失败不能当成「这段已经覆盖」：换标的时 provider 可能还没登记，
   * 目录索引也可能没就绪。按退避重试几次，拿到第一段数据后停。
   */
  const scheduleRetry = (target: string): void => {
    if (retryTimer !== undefined || retryAttempt >= 6) return;
    const delay = [800, 1_600, 3_200, 6_000, 10_000, 15_000][retryAttempt] ?? 15_000;
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      retryAttempt += 1;
      if (ctx === undefined || suspended || symbol !== target) return;
      sync();
    }, delay);
  };

  const reset = (): void => {
    fetchSeq += 1;
    clearSubscription();
    clearRetry();
    clearStatsTimer();
    retryAttempt = 0;
    overlayBars = [];
    fetchedSymbol = '';
    fetchedFrom = Number.POSITIVE_INFINITY;
    inFlightFrom = null;
    needsCatchup = false;
  };

  const canonical = (value: string): string => {
    const viaData = ctx?.data.canonicalSymbol?.(value);
    return (viaData ?? value).trim().toUpperCase();
  };

  const isOwnSymbol = (value: string): boolean =>
    ctx !== undefined && canonical(value) === canonical(ctx.symbol);

  /** 可见区间内不足两根时回退到全量：切标的/首帧的区间可能还没对准。 */
  function barsInRange<T extends { readonly time: number }>(bars: readonly T[]): readonly T[] {
    const range = visible;
    if (range === undefined) return bars;
    const start = bars.findIndex((bar) => bar.time >= range.from);
    if (start < 0) return bars;
    let end = start;
    while (end + 1 < bars.length && bars[end + 1]!.time <= range.to) end += 1;
    if (end - start + 1 < 2) return bars;
    return bars.slice(start, end + 1);
  }

  /** 只刷新面板读数（不重画序列），视口拖动时用。 */
  function publishVisibleStats(): void {
    const current = ctx;
    if (current === undefined) return;
    if (symbol === '') {
      publishOverlayStats(indicatorId, undefined);
      return;
    }
    publishOverlayStats(
      indicatorId,
      // 叠加序列不跟着切：对齐由 alignOverlayBars 按主图槽位做。独立切会让
      // 「叠加比主图多出一根」被算进读数，而画面上那根根本没有槽位。
      overlayStatsOf(barsInRange(current.bars()), overlayBars),
    );
  }

  /**
   * 面板没开时也要让图例行有名字：先读 Vela 的 provider 索引（本地、无请求），
   * 索引还没建好就等它 ready 再补一次。目录里的完整名称仍由面板那条路补。
   */
  function resolveDataName(): void {
    const current = ctx;
    if (current === undefined || nameLookup || displayName !== '' || instrument.ticker === '') return;
    if (typeof current.data.symbols !== 'function') return;
    nameLookup = true;
    const apply = (): void => {
      if (ctx !== current || suspended || displayName !== '' || instrument.ticker === '') return;
      const hit = current.data.symbols(instrument.venue)
        .find((one) => one.ticker.trim().toUpperCase() === instrument.ticker);
      const name = hit?.description?.trim() ?? '';
      if (name === '') return;
      displayName = name;
      sync();
    };
    apply();
    if (displayName === '' && typeof current.data.ready === 'function') {
      void current.data.ready().then(() => {
        if (ctx !== current || suspended) return;
        apply();
      }).catch(() => {});
    }
  }

  const ensureSubscription = (target: string): void => {
    const current = ctx;
    if (current === undefined || !current.live || current.subscribeSeries === undefined || suspended) return;
    if (subscribedSymbol === target && unsubscribe !== undefined) return;
    clearSubscription();
    subscribedSymbol = target;
    unsubscribe = current.subscribeSeries(target, current.timeframe, (bar) => {
      if (ctx === undefined || suspended || current !== ctx || symbol !== target) return;
      mergeLiveBar(overlayBars, bar);
      emit(ctx.bars(), target, overlayBars);
    });
  };

  function emit(chartBars: readonly OHLCV[], target: string, secondary: readonly OHLCV[]): void {
    const current = ctx;
    if (current === undefined) return;
    const aligned = target === '' ? [] : alignOverlayBars(chartBars, secondary);
    publishOverlayStats(
      indicatorId,
      target === '' ? undefined : overlayStatsOf(barsInRange(chartBars), secondary),
    );
    const label = config.label !== '' ? config.label : (displayName !== '' ? displayName : instrument.ticker);
    if (!aligned.some((bar) => bar !== null)) {
      /*
       * 第一帧通常还没有叠加历史。这里仍要把 per-instance title 发出去：Vela 在
       * 第一次 emit 之前用的是 descriptor 的静态标题，图左上行会短暂（或一直，
       * 如果历史一直没到）显示「Overlay candles」而不是标的名称。
       */
      current.emit({
        title: label,
        paneHint: 'price',
        ownScale: config.scale === 'own',
        priceAxisLabel: config.axisLabel,
        series: [],
      });
      return;
    }
    const bars = chartBars.map((bar, index) => {
      const source = aligned[index];
      return source === null || source === undefined
        ? emptyBar(bar.time)
        : { time: bar.time, open: source.open, high: source.high, low: source.low, close: source.close };
    });
    const id = overlaySeriesId(instrument);
    const baseColor = overlayColorOf(instrument, config.color);
    const candleColors = overlayCandleColors(instrument, { color: config.color, opacity: config.opacity });
    const series: SeriesSpec = config.style === 'line'
      ? {
        id,
        title: label,
        paneId: '',
        kind: 'line',
        points: bars.map((bar) => ({
          time: bar.time,
          value: Number.isFinite(bar.close) ? bar.close : null,
        })),
        style: {
          color: withAlpha(baseColor, Math.max(0.35, config.opacity)),
          width: config.lineWidth,
          lineStyle: 'solid',
        },
      }
      : {
        id,
        title: label,
        paneId: '',
        kind: 'candle',
        bars,
        style: {
          up: candleColors.up,
          down: candleColors.down,
          wickUp: candleColors.wickUp,
          wickDown: candleColors.wickDown,
        },
      };
    current.emit({
      title: label,
      paneHint: 'price',
      ownScale: config.scale === 'own',
      priceAxisLabel: config.axisLabel,
      series: [series],
    });
  }

  const sync = (): void => {
    const current = ctx;
    if (current === undefined) return;
    const chartBars = current.bars();
    if (symbol === '') {
      reset();
      emit(chartBars, '', []);
      current.setStatus('idle');
      return;
    }
    if (isOwnSymbol(symbol)) {
      reset();
      emit(chartBars, symbol, []);
      current.setStatus('idle');
      return;
    }
    if (fetchedSymbol !== symbol) {
      clearSubscription();
      clearRetry();
      retryAttempt = 0;
      overlayBars = [];
      fetchedSymbol = symbol;
      fetchedFrom = Number.POSITIVE_INFINITY;
      inFlightFrom = null;
      needsCatchup = false;
    }
    emit(chartBars, symbol, overlayBars);
    if (current.fetchSeries === undefined || chartBars.length === 0) {
      current.setStatus('idle');
      return;
    }
    const earliest = chartBars[0]!.time;
    if (!needsCatchup && fetchedFrom < Number.POSITIVE_INFINITY && earliest >= fetchedFrom) {
      ensureSubscription(symbol);
      current.setStatus('idle');
      return;
    }
    if (!needsCatchup && inFlightFrom !== null && earliest >= inFlightFrom) return;
    const seq = ++fetchSeq;
    inFlightFrom = earliest;
    needsCatchup = false;
    current.setStatus('loading');
    const step = barStepMs(chartBars);
    const range = {
      from: earliest,
      to: chartBars[chartBars.length - 1]!.time + step,
      limit: chartBars.length + 64,
    };
    void current.fetchSeries(symbol, current.timeframe, range)
      .then(
        (fetched) => ({ ok: true, fetched }),
        () => ({ ok: false, fetched: [] as OHLCV[] }),
      )
      .then(({ ok, fetched }) => {
        if (seq !== fetchSeq || ctx === undefined || suspended || symbol !== fetchedSymbol) return;
        inFlightFrom = null;
        if (ok && fetched.length > 0) {
          overlayBars = mergeFetchedBars(fetched, overlayBars);
          fetchedFrom = Math.min(fetchedFrom, earliest);
          retryAttempt = 0;
          clearRetry();
          ensureSubscription(symbol);
          emit(ctx.bars(), symbol, overlayBars);
        } else {
          scheduleRetry(symbol);
        }
        ctx.setStatus('idle');
      });
  };

  return {
    start(next, inputs) {
      ctx = next;
      indicatorId = next.id;
      visible = undefined;
      readInputs(inputs);
      suspended = false;
      needsCatchup = false;
      sync();
      resolveDataName();
    },
    onBars() {
      if (ctx === undefined || suspended) return;
      sync();
    },
    onViewport(range) {
      // 视口不单独取数（`onBars` 覆盖历史往前长），只把面板读数换成可见区间。
      visible = { from: range.from, to: range.to };
      if (ctx === undefined || suspended || statsTimer !== undefined) return;
      statsTimer = setTimeout(() => {
        statsTimer = undefined;
        if (ctx === undefined || suspended) return;
        publishVisibleStats();
      }, 120);
    },
    setInputs(inputs) {
      readInputs(inputs);
      if (ctx === undefined || suspended) return;
      sync();
      resolveDataName();
    },
    suspend() {
      suspended = true;
      fetchSeq += 1;
      inFlightFrom = null;
      needsCatchup = true;
      clearSubscription();
      clearRetry();
      clearStatsTimer();
    },
    resume() {
      suspended = false;
      if (ctx !== undefined) sync();
    },
    stop() {
      suspended = true;
      fetchSeq += 1;
      clearSubscription();
      clearRetry();
      clearStatsTimer();
      reset();
      publishOverlayStats(indicatorId, undefined);
      ctx = undefined;
      indicatorId = '';
      instrument = { venue: '', ticker: '' };
      symbol = '';
    },
  };
}

export const candleOverlayDescriptor: NativeIndicatorDescriptor = {
  type: CANDLE_OVERLAY_TYPE,
  title: msg('dsh-invest.overlay.candles', 'Overlay candles'),
  paneHint: 'price',
  overlay: true,
  // 图例行是第一步可见性：图左上角要看得到这条叠加；隐藏/删除与面板共用同一个
  // handle，事件会双向同步（面板那边另外还有读数与外观设置）。
  legend: true,
  multiInstance: true,
  catalog: false,
  // 只用来把面板读数换成可见区间；序列本身不随视口变化。
  reactsToViewport: true,
  /*
   * 身份在创建时一次写全，三个字段在运行期都非空，所以这几行在设置对话框里
   * 不会出现；但字段仍必须声明 —— 没有 schema 的键会被 inputDeltas 丢掉，
   * 叠加就恢复不回来。
   */
  inputsSchema: () => [
    {
      key: 'venue',
      title: 'Venue',
      type: 'string',
      defval: '',
      group: 'Settings',
      when: { key: 'ticker', equals: '' },
    },
    {
      key: 'ticker',
      title: 'Ticker',
      type: 'string',
      defval: '',
      group: 'Settings',
      when: { key: 'venue', equals: '' },
    },
    {
      key: 'market',
      title: 'Market',
      type: 'string',
      defval: '',
      group: 'Settings',
      when: [{ key: 'venue', equals: '' }, { key: 'ticker', equals: '' }],
    },
    {
      // 目录名字也落到 inputs：刷新后不必再查目录，行标题也不会退回代码。
      key: 'name',
      title: 'Catalog name',
      type: 'string',
      defval: '',
      group: 'Settings',
      when: [{ key: 'venue', equals: '' }, { key: 'ticker', equals: '' }],
    },
    {
      key: 'label',
      title: 'Display name',
      type: 'string',
      defval: CANDLE_OVERLAY_DEFAULTS.label,
      group: 'Appearance',
      tooltip: 'Empty uses the ticker.',
    },
    {
      key: 'color',
      title: 'Color',
      type: 'color',
      defval: CANDLE_OVERLAY_DEFAULTS.color,
      group: 'Appearance',
      tooltip: 'Empty picks a stable color from the overlays palette.',
    },
    {
      key: 'style',
      title: 'Style',
      type: 'string',
      defval: CANDLE_OVERLAY_DEFAULTS.style,
      options: ['candles', 'line'],
      group: 'Appearance',
    },
    {
      key: 'scale',
      title: 'Price scale',
      type: 'string',
      defval: CANDLE_OVERLAY_DEFAULTS.scale,
      options: ['own', 'base'],
      group: 'Appearance',
    },
    {
      key: 'opacity',
      title: 'Opacity',
      type: 'float',
      defval: CANDLE_OVERLAY_DEFAULTS.opacity,
      min: 0.1,
      max: 1,
      step: 0.02,
      group: 'Appearance',
    },
    {
      key: 'lineWidth',
      title: 'Line width',
      type: 'int',
      defval: CANDLE_OVERLAY_DEFAULTS.lineWidth,
      min: 1,
      max: 4,
      group: 'Appearance',
      when: { key: 'style', equals: 'line' },
    },
    {
      key: 'axisLabel',
      title: 'Axis label',
      type: 'bool',
      defval: CANDLE_OVERLAY_DEFAULTS.axisLabel,
      group: 'Appearance',
    },
  ],
  defaultInputs: () => ({ venue: '', ticker: '', market: '', name: '', ...CANDLE_OVERLAY_DEFAULTS }),
  create: createCandleOverlay,
};

/** 叠加的一行。 */
interface OverlayRow {
  readonly handle: CandleOverlayIndicatorLike;
  readonly venue: string;
  readonly ticker: string;
  readonly market?: string;
  /** 目录展示名（inputs 里持久化的，或解析后缓存的）。 */
  readonly name?: string;
}

/** 一个元素。 */
function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  content?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className !== undefined) node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}

/** 一个 Lucide 图标。 */
function lucideIcon(node: unknown, size = 14): SVGSVGElement {
  const svg = lucideElement(node as Parameters<typeof lucideElement>[0]) as SVGSVGElement;
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  return svg;
}

/** 面板一行里会被读数刷新的节点。 */
interface OverlayRowRefs {
  readonly row: OverlayRow;
  readonly line: HTMLElement;
  readonly swatch: HTMLElement;
  readonly price: HTMLElement;
  readonly change: HTMLElement;
  readonly meta: HTMLElement;
  readonly spark: HTMLElement;
  sparkKey: string;
}

/** 一条叠加的当前颜色（配置优先，否则色板）。 */
function rowColor(row: OverlayRow): string {
  return overlayColorOf(row, readCandleOverlayConfig(row.handle.inputValues()).color);
}

/** 一条叠加的当前配置。 */
function rowConfig(row: OverlayRow): CandleOverlayConfig {
  return readCandleOverlayConfig(row.handle.inputValues());
}

/** 行标题：用户改的名字 > 目录名 > 代码。 */
function rowDisplayName(row: OverlayRow): string {
  const label = rowConfig(row).label;
  if (label !== '') return label;
  if (row.name !== undefined) return row.name;
  const cached = overlayNameCache.get(overlayInstrumentKey(row));
  if (cached !== undefined && cached !== '') return cached;
  return row.ticker;
}

/** 涨跌方向（面板配色只用这三档）。 */
function directionOf(value: number | undefined): 'up' | 'down' | 'flat' {
  if (value === undefined || !Number.isFinite(value) || value === 0) return 'flat';
  return value > 0 ? 'up' : 'down';
}

/**
 * 迷你走势：叠加与主图两条归一到 0% 的折线。
 * @param stats - 一条叠加的读数。
 * @param color - 叠加的主色。
 * @returns SVG；采样不足两个点时 undefined。
 */
function sparklineOf(stats: CandleOverlayStats, color: string): SVGSVGElement | undefined {
  const spark = stats.spark;
  if (spark === undefined || spark.overlay.length < 2) return undefined;
  const width = 56;
  const height = 22;
  const pad = 1;
  const all = [...spark.overlay, ...spark.base, 0];
  const min = Math.min(...all);
  const max = Math.max(...all);
  const span = max - min === 0 ? 1 : max - min;
  const x = (index: number, count: number): number =>
    pad + (count <= 1 ? 0 : (index / (count - 1)) * (width - pad * 2));
  const y = (value: number): number => height - pad - ((value - min) / span) * (height - pad * 2);

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${String(width)} ${String(height)}`);
  svg.setAttribute('width', String(width));
  svg.setAttribute('height', String(height));
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('dsh-invest-ext-overlay-spark-svg');

  const zero = document.createElementNS('http://www.w3.org/2000/svg', 'line');
  zero.setAttribute('x1', String(pad));
  zero.setAttribute('x2', String(width - pad));
  zero.setAttribute('y1', String(y(0)));
  zero.setAttribute('y2', String(y(0)));
  zero.classList.add('dsh-invest-ext-overlay-spark-zero');
  svg.append(zero);

  const base = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
  base.setAttribute('points', spark.base.map((value, index) => `${String(x(index, spark.base.length))},${String(y(value))}`).join(' '));
  base.classList.add('dsh-invest-ext-overlay-spark-base');
  svg.append(base);

  const line = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
  line.setAttribute('points', spark.overlay.map((value, index) => `${String(x(index, spark.overlay.length))},${String(y(value))}`).join(' '));
  line.setAttribute('stroke', color);
  line.classList.add('dsh-invest-ext-overlay-spark-line');
  svg.append(line);
  return svg;
}

/**
 * 右侧「叠加」面板：逐条列出叠加的读数，行内改外观，并跟随光标显示该 bar 的值。
 * @param options - 上下文、容器与搜索入口。
 * @returns 面板句柄。
 */
export function mountCandleOverlayPanel(options: CandleOverlayPanelOptions): CandleOverlayPanelHandle {
  const text = (zh: string, en: string): string => (options.locale() === 'en' ? en : zh);
  const body = options.body;
  body.classList.add('dsh-invest-ext-panel');
  // 展开编辑器比面板正文高：Vela 的正文容器不自带滚动，内容会被底栏裁掉。
  body.style.overflowY = 'auto';

  const context = options.context;
  let boundChart: CandleOverlayChart | undefined;
  let destroyed = false;
  const unbinds: Array<() => void> = [];
  const rowRefs = new Map<string, OverlayRowRefs>();
  /** 光标所在 bar 的叠加值：序列 id → 值。 */
  const hovered = new Map<string, number>();
  let paintFrame: number | undefined;
  /** 当前打开的外观设置弹窗；同一时间只允许一个。 */
  let editorDialog: Dialog | undefined;
  let editorRowId: string | undefined;
  let editorRefresh: (() => void) | undefined;

  const closeEditor = (): void => {
    const dialog = editorDialog;
    editorDialog = undefined;
    editorRowId = undefined;
    editorRefresh = undefined;
    if (dialog === undefined) return;
    try {
      dialog.destroy();
    } catch {
      // 弹窗可能已经被宿主拆掉；关不上也不该影响面板。
    }
  };

  /** 改完配置后同时刷新面板行与还开着的弹窗。 */
  const settle = (): void => {
    render();
    editorRefresh?.();
  };

  const chartOf = (): CandleOverlayChart | undefined => boundChart ?? context.chart;

  const rows = (): OverlayRow[] => {
    const chart = chartOf();
    if (chart?.indicators === undefined) return [];
    const out: OverlayRow[] = [];
    for (const handle of chart.indicators()) {
      if (handle.nativeType !== CANDLE_OVERLAY_TYPE) continue;
      const values = handle.inputValues();
      const venue = String(values['venue'] ?? '').trim();
      const ticker = String(values['ticker'] ?? '').trim();
      if (venue === '' || ticker === '') continue;
      const market = String(values['market'] ?? '').trim();
      const name = String(values['name'] ?? '').trim();
      out.push({
        handle,
        venue,
        ticker,
        ...(market === '' ? {} : { market }),
        ...(name === '' ? {} : { name }),
      });
    }
    return out;
  };

  /** 底图的结构身份；优先用登记表，旧串才走解析。 */
  const chartInstrument = (): OverlayInstrument | undefined => context.instrument ?? instrumentOfVelaSymbol(context.symbol);

  /** 候选是不是当前底图（键同口径）。 */
  const sameAsChart = (parts: OverlayInstrument): boolean => {
    const base = chartInstrument();
    return base !== undefined && overlayInstrumentKey(base) === overlayInstrumentKey(parts);
  };

  /**
   * 图只注册「文档里出现过的标的 + 当前标的」的源。恢复出来的叠加要在面板挂上时补登记，
   * 指标那边的空结果重试会等到 provider 就位。
   */
  const ensureProviders = (): void => {
    for (const row of rows()) {
      if (row.venue !== '') options.ensureProvider?.(row.venue);
    }
  };

  const status = element('p', 'dsh-invest-ext-status');
  const hint = element('p', 'dsh-invest-ext-muted');
  const list = element('div', 'dsh-invest-ext-list');
  const footer = element('p', 'dsh-invest-ext-muted');
  const count = element('span', 'dsh-invest-ext-overlay-count');
  const add = element('button', 'dsh-invest-ext-button dsh-invest-ext-button-primary');
  add.type = 'button';
  add.dataset['testid'] = 'candle-overlay-add';
  add.textContent = text('添加 K 线', 'Add candles');

  const toggleAll = (target: boolean, node: unknown, label: string, testid: string): HTMLButtonElement => {
    const button = element('button', 'dsh-invest-ext-icon-button');
    button.type = 'button';
    button.title = label;
    button.setAttribute('aria-label', label);
    button.dataset['testid'] = testid;
    button.append(lucideIcon(node));
    button.addEventListener('click', () => {
      for (const row of rows()) {
        if (row.handle.visible !== target) row.handle.setVisible(target);
      }
      render();
    });
    return button;
  };
  const showAll = toggleAll(true, Eye, text('显示全部', 'Show all'), 'candle-overlay-show-all');
  const hideAll = toggleAll(false, EyeOff, text('隐藏全部', 'Hide all'), 'candle-overlay-hide-all');

  const toolbar = element('div', 'dsh-invest-ext-overlay-toolbar');
  toolbar.append(add, showAll, hideAll, count);
  const root = element('section', 'dsh-invest-ext-section dsh-invest-ext-overlay-root');
  root.append(toolbar, hint, status, list, footer);
  body.replaceChildren(root);

  const fail = (message: string): void => {
    status.dataset['kind'] = 'error';
    status.textContent = message;
  };

  const show = (message: string): void => {
    status.dataset['kind'] = 'success';
    status.textContent = message;
  };

  /** 批量写 inputs；有 `setInputs` 就一次写完，避免换标的时连跑三遍。 */
  const applyInputs = (row: OverlayRow, values: Record<string, string | number | boolean>): boolean => {
    const handle = row.handle;
    if (typeof handle.setInputs === 'function') {
      handle.setInputs(values);
      return true;
    }
    if (typeof handle.setInput === 'function') {
      for (const [key, value] of Object.entries(values)) handle.setInput(key, value);
      return true;
    }
    fail(text('当前宿主不能改叠加的外观。', 'This host cannot edit the overlay appearance.'));
    return false;
  };

  const applyInput = (row: OverlayRow, key: string, value: string | number | boolean): void => {
    if (typeof row.handle.setInput === 'function') {
      row.handle.setInput(key, value);
      settle();
      return;
    }
    if (applyInputs(row, { [key]: value })) settle();
  };

  const addOverlay = (candidate: OverlayCandidate): void => {
    if (context.addNativeIndicator === undefined) {
      fail(text('当前宿主不支持叠加。', 'This host cannot overlay candles.'));
      return;
    }
    const wanted = overlayInstrumentKey(candidate);
    if (wanted === '' || sameAsChart(candidate)) {
      fail(text('它就是当前标的。', 'That is the current symbol.'));
      return;
    }
    const existing = rows();
    if (existing.some((row) => overlayInstrumentKey(row) === wanted)) {
      fail(text('这条 K 线已经叠加了。', 'That candle is already overlaid.'));
      return;
    }
    if (existing.length >= MAX_CANDLE_OVERLAYS) {
      fail(text(`最多叠加 ${String(MAX_CANDLE_OVERLAYS)} 条 K 线。`, `Up to ${String(MAX_CANDLE_OVERLAYS)} overlaid candles.`));
      return;
    }
    if (candidate.venue !== '') options.ensureProvider?.(candidate.venue);
    const market = candidate.market?.trim();
    context.addNativeIndicator(CANDLE_OVERLAY_TYPE, {
      inputs: {
        venue: candidate.venue,
        ticker: candidate.ticker,
        ...(market === undefined || market === '' ? {} : { market }),
        ...(candidate.name === undefined || candidate.name.trim() === '' ? {} : { name: candidate.name.trim() }),
        // 新建时把颜色定下来：之后用户在面板里改色就是显式值，不再受色板哈希影响。
        color: overlayColorOf(candidate),
      },
    });
    show(text('已叠加。', 'Overlaid.'));
    render();
  };

  const openPicker = (row?: OverlayRow): void => {
    /*
     * 从设置弹窗里换标的时先收起弹窗：两层焦点陷阱叠在一起，搜索框刚聚焦就会被
     * 下层拉回去。选完/取消失败后再按同一行把设置弹窗打开。
     */
    const reopenId = row?.handle.id;
    if (reopenId !== undefined) closeEditor();
    const opened = options.openPicker({
      accept(candidate) {
        if (!isPriceCandleCandidate(candidate)) return false;
        const wanted = overlayInstrumentKey(candidate);
        if (wanted === '' || sameAsChart(candidate)) return false;
        return !rows().some((other) => (
          other.handle.id !== row?.handle.id && overlayInstrumentKey(other) === wanted
        ));
      },
      onPick(candidate) {
        if (row === undefined) {
          addOverlay(candidate);
          return;
        }
        const market = candidate.market?.trim();
        if (candidate.venue !== '') options.ensureProvider?.(candidate.venue);
        if (applyInputs(row, {
          venue: candidate.venue,
          ticker: candidate.ticker,
          market: market === undefined ? '' : market,
          name: candidate.name?.trim() ?? '',
          // 换标的后旧名字不再适用；有目录名就用新的，没有就退回代码。
          label: '',
        })) {
          show(text('已更换标的。', 'Overlay symbol changed.'));
          settle();
          if (reopenId !== undefined) {
            const updated = rows().find((each) => each.handle.id === reopenId);
            if (updated !== undefined) openEditor(updated);
          }
        }
      },
    });
    if (!opened) {
      fail(text('标的选择不可用。', 'Symbol search is unavailable.'));
      if (reopenId !== undefined) {
        const current = rows().find((each) => each.handle.id === reopenId);
        if (current !== undefined) openEditor(current);
      }
    }
  };

  const rowAction = (node: unknown, label: string, onClick: () => void): HTMLButtonElement => {
    const button = element('button', 'dsh-invest-ext-icon-button');
    button.type = 'button';
    button.title = label;
    button.setAttribute('aria-label', label);
    button.append(lucideIcon(node));
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      onClick();
    });
    return button;
  };

  /** 统计/光标读数只改文本与 SVG，不重建整行 —— 否则 live tick 会不停抢焦点。 */
  function paintRow(refs: OverlayRowRefs): void {
    const { row } = refs;
    const config = rowConfig(row);
    const stats = candleOverlayStatsOf(row.handle.id);
    const seriesId = overlaySeriesId(row);
    const hoveredValue = hovered.get(seriesId);
    const price = hoveredValue ?? stats?.lastClose;
    const change = hoveredValue !== undefined && stats?.firstClose !== undefined && stats.firstClose !== 0
      ? (hoveredValue / stats.firstClose - 1) * 100
      : stats?.changePct;

    refs.line.dataset['hover'] = String(hoveredValue !== undefined);
    refs.swatch.style.background = rowColor(row);
    refs.price.textContent = formatMarketPrice(price);
    refs.price.title = hoveredValue === undefined ? '' : text('光标处价格', 'Price under the cursor');
    refs.change.textContent = formatPercent(change);
    refs.change.dataset['dir'] = directionOf(change);

    if (stats === undefined) {
      refs.meta.dataset['kind'] = 'muted';
      refs.meta.textContent = text('等待叠加数据…', 'Waiting for overlay data…');
    } else if (stats.bars === 0) {
      refs.meta.dataset['kind'] = 'warn';
      refs.meta.textContent = text('与主图没有重叠的时段。', 'No bars overlap the chart window.');
    } else if (stats.bars === 1) {
      refs.meta.dataset['kind'] = 'muted';
      refs.meta.textContent = text('只有 1 根重叠 bar。', 'Only 1 overlapping bar.');
    } else {
      const parts: string[] = [];
      if (stats.correlation !== undefined) {
        parts.push(text(`相关 ${stats.correlation.toFixed(2)}`, `corr ${stats.correlation.toFixed(2)}`));
      }
      if (stats.relativePct !== undefined) {
        parts.push(text(`相对 ${formatPercent(stats.relativePct)}`, `vs chart ${formatPercent(stats.relativePct)}`));
      }
      if (stats.coverage < 0.999) {
        parts.push(text(`覆盖 ${String(Math.round(stats.coverage * 100))}%`, `coverage ${String(Math.round(stats.coverage * 100))}%`));
      }
      refs.meta.dataset['kind'] = 'muted';
      refs.meta.textContent = parts.length === 0 ? text('已对齐。', 'Aligned.') : parts.join(' · ');
    }

    const key = stats?.spark === undefined
      ? ''
      : `${stats.spark.overlay.map((value) => value.toFixed(2)).join(',')}|${stats.spark.base.map((value) => value.toFixed(2)).join(',')}|${config.color}`;
    if (key !== refs.sparkKey) {
      refs.sparkKey = key;
      const svg = stats === undefined ? undefined : sparklineOf(stats, rowColor(row));
      refs.spark.replaceChildren(...(svg === undefined ? [] : [svg]));
      refs.spark.hidden = svg === undefined;
    }
  }

  const schedulePaint = (): void => {
    if (paintFrame !== undefined) return;
    const run = (): void => {
      paintFrame = undefined;
      for (const refs of rowRefs.values()) paintRow(refs);
    };
    paintFrame = typeof requestAnimationFrame === 'function'
      ? requestAnimationFrame(run)
      : (setTimeout(run, 16) as unknown as number);
  };

  const onCrosshair = (event: CandleOverlayCrosshairEvent): void => {
    if (event.time === null) hovered.clear();
    else {
      const current = rows();
      const live = new Set<string>();
      for (const row of current) {
        const id = overlaySeriesId(row);
        const value = event.values.get(id);
        if (typeof value === 'number' && Number.isFinite(value)) {
          hovered.set(id, value);
          live.add(id);
        }
      }
      for (const id of [...hovered.keys()]) if (!live.has(id)) hovered.delete(id);
    }
    schedulePaint();
  };

  /** 一个小字段：标签 + 控件。用 div 而不是 label —— 里面常有多个按钮，label 会把点击转发给第一个。 */
  const field = (label: string, ...controls: HTMLElement[]): HTMLElement => {
    const wrap = element('div', 'dsh-invest-ext-overlay-field');
    wrap.append(element('span', 'dsh-invest-ext-field-label', label), ...controls);
    return wrap;
  };

  /** 两段式选择器；`active` 命中时标出。 */
  const segmented = (
    options: readonly { readonly value: string; readonly label: string }[],
    active: string,
    testid: string,
    onPick: (value: string) => void,
  ): HTMLElement => {
    const wrap = element('span', 'dsh-invest-ext-segmented dsh-invest-ext-overlay-segmented');
    for (const option of options) {
      const button = element('button', 'dsh-invest-ext-segment', option.label);
      button.type = 'button';
      button.dataset['testid'] = testid;
      button.dataset['value'] = option.value;
      button.dataset['active'] = String(option.value === active);
      button.setAttribute('aria-pressed', String(option.value === active));
      button.addEventListener('click', () => { onPick(option.value); });
      wrap.append(button);
    }
    return wrap;
  };

  /** 弹窗里的外观表单。 */
  const editorFields = (row: OverlayRow): HTMLElement => {
    const config = rowConfig(row);
    const box = element('div', 'dsh-invest-ext-overlay-fields');
    box.dataset['testid'] = 'candle-overlay-editor';

    const name = element('input', 'dsh-invest-ext-input dsh-invest-ext-overlay-name');
    name.type = 'text';
    name.value = config.label;
    name.placeholder = row.name ?? row.ticker;
    name.maxLength = 24;
    name.dataset['testid'] = 'candle-overlay-label';
    name.setAttribute('aria-label', text('显示名称', 'Display name'));
    name.addEventListener('change', () => { applyInput(row, 'label', name.value.trim()); });
    name.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') (event.target as HTMLInputElement).blur();
    });

    const palette = element('div', 'dsh-invest-ext-overlay-palette');
    const currentColor = rowColor(row);
    for (const color of OVERLAY_PALETTE) {
      const chip = element('button', 'dsh-invest-ext-overlay-chip');
      chip.type = 'button';
      chip.dataset['testid'] = 'candle-overlay-color';
      chip.dataset['color'] = color;
      chip.dataset['active'] = String(color === currentColor);
      chip.style.background = color;
      chip.title = color;
      chip.setAttribute('aria-label', text(`使用颜色 ${color}`, `Use color ${color}`));
      chip.setAttribute('aria-pressed', String(color === currentColor));
      chip.addEventListener('click', () => { applyInput(row, 'color', color); });
      palette.append(chip);
    }
    const picker = element('input', 'dsh-invest-ext-overlay-color');
    picker.type = 'color';
    picker.value = currentColor;
    picker.dataset['testid'] = 'candle-overlay-color-picker';
    picker.setAttribute('aria-label', text('自定义颜色', 'Custom color'));
    picker.addEventListener('change', () => { applyInput(row, 'color', picker.value); });
    palette.append(picker);

    const style = segmented([
      { value: 'candles', label: text('蜡烛', 'Candles') },
      { value: 'line', label: text('收盘线', 'Close line') },
    ], config.style, 'candle-overlay-style', (value) => { applyInput(row, 'style', value); });

    const lineWidth = segmented(
      [1, 2, 3, 4].map((value) => ({ value: String(value), label: String(value) })),
      String(config.lineWidth),
      'candle-overlay-line-width',
      (value) => { applyInput(row, 'lineWidth', Number(value)); },
    );

    const scale = segmented([
      { value: 'own', label: text('独立轴', 'Own axis') },
      { value: 'base', label: text('主图轴', 'Chart axis') },
    ], config.scale, 'candle-overlay-scale', (value) => { applyInput(row, 'scale', value); });

    const opacity = element('input', 'dsh-invest-ext-overlay-range');
    opacity.type = 'range';
    opacity.min = '10';
    opacity.max = '100';
    opacity.step = '5';
    opacity.value = String(Math.round(config.opacity * 100));
    opacity.dataset['testid'] = 'candle-overlay-opacity';
    opacity.setAttribute('aria-label', text('不透明度', 'Opacity'));
    const opacityValue = element('span', 'dsh-invest-ext-overlay-range-value', `${opacity.value}%`);
    opacity.addEventListener('input', () => { opacityValue.textContent = `${opacity.value}%`; });
    opacity.addEventListener('change', () => {
      applyInput(row, 'opacity', Number(opacity.value) / 100);
    });
    const opacityField = element('span', 'dsh-invest-ext-overlay-range-field');
    opacityField.append(opacity, opacityValue);

    const axis = element('button', 'dsh-invest-ext-overlay-toggle', config.axisLabel ? text('开', 'On') : text('关', 'Off'));
    axis.type = 'button';
    axis.dataset['testid'] = 'candle-overlay-axis-label';
    axis.dataset['active'] = String(config.axisLabel);
    axis.setAttribute('aria-pressed', String(config.axisLabel));
    axis.addEventListener('click', () => { applyInput(row, 'axisLabel', !config.axisLabel); });

    const fields = [
      field(text('名称', 'Name'), name),
      field(text('颜色', 'Color'), palette),
      field(text('画法', 'Style'), style),
    ];
    if (config.style === 'line') fields.push(field(text('线宽', 'Line width'), lineWidth));
    fields.push(
      field(text('价格轴', 'Price axis'), scale),
      field(text('不透明度', 'Opacity'), opacityField),
      field(text('轴标签', 'Axis label'), axis),
    );
    box.append(...fields);
    return box;
  };

  const dialogTitle = (row: OverlayRow): string =>
    text(`叠加设置 · ${rowDisplayName(row)}`, `Overlay settings · ${rowDisplayName(row)}`);

  /** 打开一行的外观设置弹窗；同一时间只留一个。 */
  const openEditor = (row: OverlayRow): void => {
    closeEditor();
    const id = row.handle.id;
    editorRowId = id;
    let dialog: Dialog;

    const liveRow = (): OverlayRow | undefined => rows().find((each) => each.handle.id === id);
    const refresh = (): void => {
      if (editorDialog !== dialog || editorRowId !== id) return;
      const live = liveRow();
      if (live === undefined) {
        closeEditor();
        return;
      }
      const scroll = dialog.body.scrollTop;
      dialog.body.replaceChildren(editorFields(live));
      dialog.titleEl.textContent = dialogTitle(live);
      dialog.body.scrollTop = scroll;
    };

    const footerButton = (label: string, icon: unknown, testid: string, onClick: () => void): HTMLButtonElement => {
      const button = element('button', 'dsh-invest-ext-button dsh-invest-ext-overlay-button');
      button.type = 'button';
      button.dataset['testid'] = testid;
      button.append(lucideIcon(icon), element('span', undefined, label));
      button.addEventListener('click', onClick);
      return button;
    };

    dialog = createDialog({
      host: options.host ?? document.body,
      title: dialogTitle(row),
      variant: 'form',
      className: 'dsh-invest-overlay-dialog',
      closeOnBackdrop: true,
      content: (content) => { content.append(editorFields(row)); },
      footer: (footerEl) => {
        const live = (): OverlayRow | undefined => liveRow();
        footerEl.append(
          footerButton(text('更换标的', 'Replace'), Search, 'candle-overlay-replace', () => {
            const current = live();
            if (current !== undefined) openPicker(current);
          }),
          footerButton(text('恢复默认外观', 'Reset appearance'), RotateCcw, 'candle-overlay-reset', () => {
            const current = live();
            if (current === undefined) return;
            if (applyInputs(current, { ...CANDLE_OVERLAY_DEFAULTS })) {
              show(text('已恢复默认外观。', 'Appearance reset.'));
              settle();
            }
          }),
          (() => {
            const done = element('button', 'dsh-invest-ext-button dsh-invest-ext-button-primary');
            done.type = 'button';
            done.dataset['testid'] = 'candle-overlay-done';
            done.textContent = text('完成', 'Done');
            done.addEventListener('click', () => { dialog.hide(); });
            return done;
          })(),
        );
      },
      onOpenChange: (open) => {
        if (open) return;
        setTimeout(() => {
          if (editorDialog === dialog) closeEditor();
        }, 0);
      },
    });
    editorDialog = dialog;
    editorRefresh = refresh;
    dialog.show();
  };

  /** 旧文档/种子只有代码：一次目录查询补上展示名，查不到就继续用代码。 */
  function ensureNames(): void {
    const resolve = options.resolveName;
    if (resolve === undefined) return;
    for (const row of rows()) {
      if (row.name !== undefined) continue;
      const key = overlayInstrumentKey(row);
      if (key === '' || overlayNameCache.has(key) || overlayNamePending.has(key)) continue;
      overlayNamePending.add(key);
      void resolve({
        venue: row.venue,
        ticker: row.ticker,
        ...(row.market === undefined ? {} : { market: row.market }),
      }).then(
        (name) => {
          overlayNamePending.delete(key);
          const trimmed = name?.trim() ?? '';
          overlayNameCache.set(key, trimmed);
          if (trimmed === '' || destroyed) return;
          /*
           * 写回指标 inputs：图例行的标题跟着目录名走，下次打开也不必再查目录。
           * 查询期间换过标的的行要按身份重核，不能把旧名字贴到新标的上。
           */
          const live = rows().find((each) => each.handle.id === row.handle.id);
          if (live !== undefined && overlayInstrumentKey(live) === key
            && typeof live.handle.setInput === 'function') {
            live.handle.setInput('name', trimmed);
          }
          settle();
        },
        () => {
          overlayNamePending.delete(key);
          overlayNameCache.set(key, '');
        },
      );
    }
  }

  /** 面板内容。 */
  function render(): void {
    if (destroyed) return;
    const canAdd = context.addNativeIndicator !== undefined;
    add.disabled = !canAdd;
    hint.hidden = canAdd;
    hint.textContent = canAdd ? '' : text('当前图表不支持叠加。', 'This chart does not support overlays.');
    list.replaceChildren();
    rowRefs.clear();
    const current = rows();
    count.textContent = `${String(current.length)}/${String(MAX_CANDLE_OVERLAYS)}`;
    showAll.disabled = current.length === 0 || current.every((row) => row.handle.visible);
    hideAll.disabled = current.length === 0 || current.every((row) => !row.handle.visible);
    footer.textContent = current.length === 0
      ? ''
      : text(
        `最多 ${String(MAX_CANDLE_OVERLAYS)} 条 · 点一行打开设置`,
        `Up to ${String(MAX_CANDLE_OVERLAYS)} · open a row to edit its settings`,
      );
    if (current.length === 0) {
      const empty = element('div', 'dsh-invest-ext-empty dsh-invest-ext-overlay-empty');
      empty.append(
        element('span', 'dsh-invest-ext-overlay-empty-title', text('还没有叠加的 K 线', 'No overlaid candles yet')),
        element('span', undefined, text(
          '叠一只同周期的标的，用它的价格轴和涨跌幅跟主图对比。',
          'Overlay a symbol on the same timeframe to compare prices and returns.',
        )),
      );
      list.append(empty);
      return;
    }
    for (const row of current) {
      const title = rowDisplayName(row);
      const caption = title === row.ticker
        ? row.venue
        : [row.ticker, row.venue].filter((part) => part !== '').join(' · ');
      const line = element('div', 'dsh-invest-ext-list-row dsh-invest-ext-overlay-row');
      line.dataset['testid'] = 'candle-overlay-row';
      line.dataset['symbol'] = instrumentSymbolOf(row);
      line.dataset['visible'] = String(row.handle.visible);

      const main = element('button', 'dsh-invest-ext-overlay-main');
      main.type = 'button';
      main.dataset['testid'] = 'candle-overlay-expand';
      main.setAttribute('aria-label', text(`调整 ${title}`, `Adjust ${title}`));

      const swatch = element('span', 'dsh-invest-ext-swatch dsh-invest-ext-overlay-swatch');
      swatch.style.background = rowColor(row);
      const ident = element('span', 'dsh-invest-ext-overlay-ident');
      const titleRow = element('span', 'dsh-invest-ext-overlay-title-row');
      titleRow.append(
        element('span', 'dsh-invest-ext-title', title),
        lucideIcon(SlidersHorizontal, 12),
      );
      ident.append(titleRow);
      if (caption !== '') ident.append(element('span', 'dsh-invest-ext-caption', caption));

      const readings = element('span', 'dsh-invest-ext-overlay-stats');
      const price = element('span', 'dsh-invest-ext-overlay-price');
      price.dataset['testid'] = 'candle-overlay-price';
      const change = element('span', 'dsh-invest-ext-overlay-change');
      change.dataset['testid'] = 'candle-overlay-change';
      readings.append(price, change);

      const spark = element('span', 'dsh-invest-ext-overlay-spark');
      spark.dataset['testid'] = 'candle-overlay-spark';
      spark.hidden = true;

      main.append(swatch, ident, readings, spark);
      main.addEventListener('click', () => { openEditor(row); });

      const controls = element('span', 'dsh-invest-ext-row-actions');
      const toggle = rowAction(
        row.handle.visible ? Eye : EyeOff,
        row.handle.visible ? text('隐藏', 'Hide') : text('显示', 'Show'),
        () => {
          row.handle.setVisible(!row.handle.visible);
          render();
        },
      );
      toggle.dataset['testid'] = 'candle-overlay-toggle';
      const remove = rowAction(X, text('移除', 'Remove'), () => {
        if (row.handle.id === editorRowId) closeEditor();
        row.handle.remove();
        render();
      });
      remove.dataset['testid'] = 'candle-overlay-remove';
      controls.append(toggle, remove);

      const meta = element('p', 'dsh-invest-ext-overlay-meta');
      meta.dataset['testid'] = 'candle-overlay-meta';
      line.append(main, controls, meta);
      list.append(line);

      const refs: OverlayRowRefs = { row, line, swatch, price, change, meta, spark, sparkKey: '' };
      rowRefs.set(row.handle.id, refs);
      paintRow(refs);
    }
    ensureNames();
  }

  const bind = (chart: CandleOverlayChart | undefined): void => {
    for (const unbind of unbinds) unbind();
    unbinds.length = 0;
    hovered.clear();
    if (chart?.on !== undefined) {
      for (const event of ['indicator:added', 'indicator:removed', 'indicator:inputs', 'indicator:visibility', 'market:changed']) {
        unbinds.push(chart.on(event, () => {
          if (event === 'market:changed') closeEditor();
          render();
        }));
      }
    }
    const renderer = chart?.renderer;
    if (renderer?.onCrosshairMove !== undefined) unbinds.push(renderer.onCrosshairMove(onCrosshair));
    schedulePaint();
  };

  const offStats = onCandleOverlayStats((id) => {
    if (destroyed || !rowRefs.has(id)) return;
    schedulePaint();
  });

  add.addEventListener('click', () => { openPicker(); });
  bind(chartOf());
  render();
  ensureProviders();

  return {
    onChart(chart) {
      boundChart = (chart as CandleOverlayChart | undefined) ?? undefined;
      closeEditor();
      bind(chartOf());
      render();
      ensureProviders();
    },
    onOpen() {
      render();
      ensureProviders();
    },
    destroy() {
      destroyed = true;
      closeEditor();
      offStats();
      for (const unbind of unbinds) unbind();
      unbinds.length = 0;
      if (paintFrame !== undefined) {
        if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(paintFrame);
        else clearTimeout(paintFrame);
        paintFrame = undefined;
      }
      rowRefs.clear();
      root.remove();
    },
  };
}
