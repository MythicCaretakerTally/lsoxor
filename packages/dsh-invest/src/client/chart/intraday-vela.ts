// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 分时的 Vela 原生实现：一个 chart type（priceStyle）+ 一个 renderer layer。
 *
 * 为什么不是独立视图：分时就是「1m 周期上的一种价格画法」。Vela 的横轴是
 * **逻辑 bar 序号**（不是连续时间），所以只放 session 内的 1m bars，午休天然压缩；
 * 模式用 `priceStyle` + `timeframe=1m` 表达，跟着 chart.json 持久化，多 cell/详情图
 * 都走同一套，不需要隐藏 canvas 或另一棵 React 树。
 *
 * 昨收中轴：公开 SDK 没有「按值居中」的价格轴，所以 barTransform 把每根 bar 的
 * high/low 换成 `昨收 ± half` 强制 autoscale 对称；close/时间/量不动。昨收由 host
 * provider 随 1m bar 带下来（自定义 `prevClose`），不在这里从 instrument 串解析。
 *
 * 绘制：价格线/面积、VWAP 均价、昨收虚线、量柱、左侧价格刻度、顶部事实条、
 * 十字线数据窗、最新价点。原生右侧价格轴由调用方用 `priceAxisTicks` 改成涨跌幅。
 *
 * @module dsh-invest/client/chart/intraday-vela
 */

import type { OHLCV, VelaTheme } from '@luxalgo/vela';
import {
  msg,
  registerChartType,
  registerRendererLayer,
  type RendererLayerArgs,
  type RendererLayerInstance,
} from '@luxalgo/vela/plugin';
import { INTRADAY_PRICE_STYLE } from '../../shared/invest/intraday.ts';

export { INTRADAY_PRICE_STYLE };

const LAYER_ID = 'dsh-intraday';

/** host provider 附在 1m bar 上的自定义字段。 */
type IntradayBar = OHLCV & {
  readonly prevClose?: number;
  readonly quoteVolume?: number;
};

const LABELS = {
  title: msg('dsh-invest.vela.intraday', 'Intraday'),
  price: msg('dsh-invest.vela.intraday.price', 'Price'),
  average: msg('dsh-invest.vela.intraday.average', 'Avg'),
  prevClose: msg('dsh-invest.vela.intraday.prevClose', 'Prev'),
  open: msg('dsh-invest.vela.intraday.open', 'Open'),
  high: msg('dsh-invest.vela.intraday.high', 'High'),
  low: msg('dsh-invest.vela.intraday.low', 'Low'),
  volume: msg('dsh-invest.vela.intraday.volume', 'Vol'),
} as const;

function previousCloseOf(bars: readonly OHLCV[]): number | undefined {
  for (const bar of bars) {
    const value = (bar as IntradayBar).prevClose;
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  }
  return undefined;
}

/** 让 autoscale 关于昨收对称的半径；至少留 0.1% 以免半根都不显示。 */
function halfRangeOf(bars: readonly OHLCV[], previousClose: number): number {
  let deviation = 0;
  for (const bar of bars) {
    deviation = Math.max(deviation, Math.abs(bar.high - previousClose), Math.abs(bar.low - previousClose));
  }
  return Math.max(deviation * 1.06, previousClose * 0.001);
}

function anchored(bar: OHLCV, previousClose: number, half: number): IntradayBar {
  const value = bar as IntradayBar;
  return {
    ...bar,
    high: previousClose + half,
    low: previousClose - half,
    ...(value.prevClose === undefined ? {} : { prevClose: value.prevClose }),
    ...(value.quoteVolume === undefined ? {} : { quoteVolume: value.quoteVolume }),
  };
}

/** barTransform：只改 high/low 的对称范围，close/时间/量原样保留。 */
export const intradayBarTransform = {
  full: (raw: readonly OHLCV[]): OHLCV[] => {
    const previousClose = previousCloseOf(raw);
    if (previousClose === undefined || raw.length === 0) return [...raw];
    const half = halfRangeOf(raw, previousClose);
    return raw.map((bar) => anchored(bar, previousClose, half));
  },
  next: (bar: OHLCV): OHLCV => {
    const previousClose = (bar as IntradayBar).prevClose;
    if (previousClose === undefined || previousClose <= 0) return bar;
    const half = halfRangeOf([bar], previousClose);
    return anchored(bar, previousClose, half);
  },
};

function formatNumber(value: number, digits = 2): string {
  return value.toLocaleString('zh-CN', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

function formatCompact(value: number): string {
  if (!Number.isFinite(value)) return '—';
  if (Math.abs(value) >= 1e8) return `${(value / 1e8).toFixed(2)}亿`;
  if (Math.abs(value) >= 1e4) return `${(value / 1e4).toFixed(2)}万`;
  return value.toFixed(0);
}

function drawLine(
  context: CanvasRenderingContext2D,
  points: readonly { x: number; y: number }[],
  color: string,
  width: number,
  dash: readonly number[] = [],
): void {
  if (points.length < 2) return;
  context.save();
  context.strokeStyle = color;
  context.lineWidth = width;
  context.setLineDash([...dash]);
  context.beginPath();
  context.moveTo(points[0]!.x, points[0]!.y);
  for (const point of points.slice(1)) context.lineTo(point.x, point.y);
  context.stroke();
  context.restore();
}

function paint(args: RendererLayerArgs, canvas: HTMLCanvasElement, context: CanvasRenderingContext2D): void {
  const { bars, bounds, coords, i18n, priceStyle, scale, theme, cursor } = args;
  context.clearRect(0, 0, canvas.width, canvas.height);
  if (priceStyle !== INTRADAY_PRICE_STYLE || bars.length === 0) return;
  const width = canvas.clientWidth;
  const dpr = canvas.width / Math.max(1, width);
  context.setTransform(dpr, 0, 0, dpr, 0, 0);
  context.clearRect(0, 0, width, canvas.height / dpr);

  const previousClose = previousCloseOf(bars);
  const last = bars[bars.length - 1]!;
  const up = previousClose === undefined ? true : last.close >= previousClose;
  const lineColor = up ? theme.upColor : theme.downColor;
  const xOf = (index: number): number => coords.logicalToX(index);
  const yOf = (price: number): number => coords.priceToY(price, scale, bounds);
  const top = bounds.top;
  const bottom = bounds.top + bounds.height;
  const plotHeight = bounds.height;
  const volumeHeight = Math.max(18, Math.min(56, plotHeight * 0.16));
  const priceBottom = bottom - volumeHeight - 4;

  // 顶部事实条：分时字段；原生 OHLC 状态行由页面在分时里隐藏。
  const averageValues: Array<number | undefined> = [];
  let amount = 0;
  let volume = 0;
  for (const bar of bars) {
    const value = bar as IntradayBar;
    amount += value.quoteVolume ?? 0;
    volume += bar.volume ?? 0;
    averageValues.push(volume > 0 && amount > 0 ? amount / volume : undefined);
  }
  const average = averageValues[averageValues.length - 1];
  const pct = previousClose === undefined || previousClose <= 0 ? undefined : ((last.close - previousClose) / previousClose) * 100;
  context.save();
  context.font = `11px ${theme.fontFamily}`;
  context.textBaseline = 'middle';
  context.fillStyle = theme.textColor;
  context.globalAlpha = 0.92;
  const facts = [
    `${i18n.t(LABELS.title)} ${formatNumber(last.close)}`,
    ...(pct === undefined ? [] : [`${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`]),
    ...(average === undefined ? [] : [`${i18n.t(LABELS.average)} ${formatNumber(average)}`]),
    ...(previousClose === undefined ? [] : [`${i18n.t(LABELS.prevClose)} ${formatNumber(previousClose)}`]),
    `${i18n.t(LABELS.open)} ${formatNumber(last.open)}`,
    `${i18n.t(LABELS.high)} ${formatNumber(last.high)}`,
    `${i18n.t(LABELS.low)} ${formatNumber(last.low)}`,
    `${i18n.t(LABELS.volume)} ${formatCompact(volume)}`,
  ];
  context.fillText(facts.join('   '), 6, top + 46, Math.max(10, width - 12));
  context.restore();

  // 量柱。
  let maxVolume = 0;
  for (const bar of bars) maxVolume = Math.max(maxVolume, bar.volume ?? 0);
  if (maxVolume > 0) {
    const barWidth = Math.max(1, Math.min(6, coords.pxPerBar() * 0.55));
    for (let index = 0; index < bars.length; index += 1) {
      const bar = bars[index]!;
      const barVolume = bar.volume ?? 0;
      if (barVolume <= 0) continue;
      const x = xOf(index);
      if (x < -barWidth || x > width + barWidth) continue;
      const height = (barVolume / maxVolume) * volumeHeight;
      context.fillStyle = bar.close >= bar.open ? theme.upColor : theme.downColor;
      context.globalAlpha = 0.28;
      context.fillRect(x - barWidth / 2, bottom - height, barWidth, height);
    }
    context.globalAlpha = 1;
  }

  if (previousClose !== undefined) {
    const y = yOf(previousClose);
    context.save();
    context.strokeStyle = theme.gridColor;
    context.lineWidth = 1;
    context.setLineDash([4, 3]);
    context.beginPath();
    context.moveTo(0, y);
    context.lineTo(width, y);
    context.stroke();
    context.restore();
  }

  // 价格面积 + 线；y 限制在价格区（量柱在其下）。
  const clampY = (value: number): number => Math.min(priceBottom, Math.max(top + 22, value));
  const pricePoints = bars.map((bar, index) => ({ x: xOf(index), y: clampY(yOf(bar.close)) }));
  if (pricePoints.length > 1) {
    context.save();
    const gradientTop = pricePoints.reduce((min, point) => Math.min(min, point.y), Number.POSITIVE_INFINITY);
    const gradient = context.createLinearGradient(0, gradientTop, 0, priceBottom);
    gradient.addColorStop(0, up ? 'rgba(8,153,129,0.22)' : 'rgba(242,54,69,0.22)');
    gradient.addColorStop(1, 'rgba(0,0,0,0)');
    context.fillStyle = gradient;
    context.beginPath();
    context.moveTo(pricePoints[0]!.x, priceBottom);
    for (const point of pricePoints) context.lineTo(point.x, point.y);
    context.lineTo(pricePoints[pricePoints.length - 1]!.x, priceBottom);
    context.closePath();
    context.fill();
    context.restore();
  }
  drawLine(context, pricePoints, lineColor, 1.4);

  const averagePoints = averageValues.flatMap((value, index) => (value === undefined ? [] : [{ x: xOf(index), y: clampY(yOf(value)) }]));
  drawLine(context, averagePoints, '#f0a020', 1, [4, 3]);

  // 左侧价格刻度（原生轴在右侧显示涨跌幅）。
  context.save();
  context.font = `10px ${theme.fontFamily}`;
  context.textBaseline = 'middle';
  context.fillStyle = theme.textColor;
  context.globalAlpha = 0.55;
  for (let step = 1; step <= 4; step += 1) {
    const value = scale.min + ((scale.max - scale.min) * step) / 5;
    const y = clampY(yOf(value));
    if (y <= top + 22 || y >= priceBottom) continue;
    context.fillText(formatNumber(value), 4, y);
  }
  context.restore();

  // 最新价点 + 左标签；右侧原生轴已改成百分比。
  const lastX = xOf(bars.length - 1);
  const lastY = clampY(yOf(last.close));
  context.save();
  context.fillStyle = lineColor;
  context.beginPath();
  context.arc(lastX, lastY, 2.6, 0, Math.PI * 2);
  context.fill();
  context.restore();

  // 十字线数据窗：原生十字线保留，这里补分时字段。
  if (cursor !== null) {
    const logical = coords.xToLogical(cursor.x);
    const index = Math.max(0, Math.min(bars.length - 1, Math.round(logical)));
    const bar = bars[index]!;
    const pointAverage = averageValues[index];
    const pointPct = previousClose === undefined || previousClose <= 0 ? undefined : ((bar.close - previousClose) / previousClose) * 100;
    const rows = [
      `${new Date(bar.time).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`,
      `${i18n.t(LABELS.price)} ${formatNumber(bar.close)}`,
      ...(pointPct === undefined ? [] : [`${pointPct >= 0 ? '+' : ''}${pointPct.toFixed(2)}%`]),
      ...(pointAverage === undefined ? [] : [`${i18n.t(LABELS.average)} ${formatNumber(pointAverage)}`]),
      `${i18n.t(LABELS.volume)} ${formatCompact(bar.volume ?? 0)}`,
    ];
    const boxWidth = 128;
    const boxHeight = rows.length * 15 + 8;
    const x = Math.min(Math.max(8, cursor.x + 12), Math.max(8, width - boxWidth - 8));
    const y = Math.min(Math.max(top + 20, cursor.y + 12), Math.max(top + 20, bottom - boxHeight - 8));
    context.save();
    context.fillStyle = theme.background;
    context.strokeStyle = theme.borderColor;
    context.lineWidth = 1;
    context.beginPath();
    context.roundRect(x, y, boxWidth, boxHeight, 4);
    context.fill();
    context.stroke();
    context.font = `10px ${theme.fontFamily}`;
    context.textBaseline = 'top';
    context.fillStyle = theme.textColor;
    rows.forEach((row, rowIndex) => {
      context.fillText(row, x + 8, y + 6 + rowIndex * 15, boxWidth - 16);
    });
    context.restore();

    // 水平十字线 + 右侧涨跌幅标签：原生的水平轴标签是价格，进入分时时被
    // crosshairOverride 隐藏，这里补百分比。
    const price = coords.yToPrice(cursor.y, scale, bounds);
    if (previousClose !== undefined && previousClose > 0) {
      context.save();
      context.strokeStyle = theme.gridColor;
      context.lineWidth = 1;
      context.setLineDash([3, 3]);
      context.beginPath();
      context.moveTo(0, cursor.y);
      context.lineTo(width, cursor.y);
      context.stroke();
      const label = `${((price - previousClose) / previousClose * 100).toFixed(2)}%`;
      context.font = `10px ${theme.fontFamily}`;
      context.textBaseline = 'middle';
      const labelWidth = context.measureText(label).width + 10;
      context.fillStyle = theme.background;
      context.strokeStyle = theme.borderColor;
      context.setLineDash([]);
      context.beginPath();
      context.roundRect(width - labelWidth - 4, cursor.y - 8, labelWidth, 16, 3);
      context.fill();
      context.stroke();
      context.fillStyle = theme.textColor;
      context.fillText(label, width - labelWidth + 1, cursor.y);
      context.restore();
    }
  }
}

/**
 * 注册分时的 chart type 与 renderer layer。
 *
 * 必须在建图之前调用；重复调用按 id 替换，不会叠加。
 */
export function registerIntradayVela(): void {
  registerChartType({
    id: INTRADAY_PRICE_STYLE,
    label: LABELS.title,
    basePainting: 'none',
    barTransform: intradayBarTransform,
    supports: (facts) => facts.ohlc !== false,
  });
  registerRendererLayer({
    id: LAYER_ID,
    placement: 'above-data',
    repaintOnCursor: true,
    create: (): RendererLayerInstance => {
      let canvas: HTMLCanvasElement | undefined;
      let context: CanvasRenderingContext2D | undefined;
      return {
        mount(next) {
          canvas = next;
          context = next.getContext('2d') ?? undefined;
        },
        render(args) {
          if (canvas === undefined || context === undefined) return;
          paint(args, canvas, context);
        },
        destroy() {
          canvas = undefined;
          context = undefined;
        },
      };
    },
  });
}

/**
 * 原生价格轴的百分比刻度：以昨收为基线。
 *
 * 由页面/动作在进入分时时 `chart.renderer.set('priceAxisTicks', fn)`；离开时设 null。
 * @param previousClose - 昨收；缺省时保留原生价格刻度。
 * @returns 供 `priceAxisTicks` 使用的函数。
 */
export function intradayPriceAxisTicks(previousClose: number | undefined): (context: {
  readonly mode: string;
  readonly baseline?: number;
  readonly defaults: readonly { readonly price: number; readonly label: string; readonly major?: boolean }[];
}) => { readonly price: number; readonly label: string; readonly major?: boolean }[] | null {
  return (context) => {
    if (context.mode !== 'price') return null;
    const baseline = previousClose ?? context.baseline;
    if (baseline === undefined || baseline <= 0) return [...context.defaults];
    return context.defaults.map((tick) => ({
      price: tick.price,
      label: `${((tick.price - baseline) / baseline * 100).toFixed(2)}%`,
      ...(tick.major === undefined ? {} : { major: tick.major }),
    }));
  };
}

/** 供主题/测试引用的颜色口径（只在符号位用）。 */
export type IntradayVelaTheme = Pick<VelaTheme, 'upColor' | 'downColor' | 'gridColor' | 'borderColor' | 'textColor' | 'fontFamily'>;

// 注册在模块导入时完成：页面在渲染前就 import 这个模块，图表一定在注册之后建。
registerIntradayVela();
