// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 详情里的固定样例：80 根合成数据，不读当前标的、不跑 Pine 引擎。
 *
 * 八种画法覆盖主图单线 / 多线 / 带 / 点，副图单线 / 振荡 / MACD / 量柱。
 *
 * @module dsh-invest-indicator/client/picker/preview
 */

import type { ReactElement } from 'react';
import type { PickerEntry } from './types.ts';

/** 样例画法。 */
export type PreviewKind =
  | 'overlay-line' | 'overlay-multi' | 'overlay-bands' | 'overlay-dots'
  | 'subchart-line' | 'oscillator' | 'macd' | 'volume';

/** 80 根固定合成价格，归一化到 0..1。 */
export const PREVIEW_PRICE: readonly number[] = (() => {
  const raw: number[] = [];
  for (let index = 0; index < 80; index += 1) {
    raw.push(0.5 + 0.2 * Math.sin(index / 8.4) + 0.09 * Math.sin(index / 3.6 + 1.2)
      + 0.045 * Math.sin(index / 1.7 + 0.3) + index * 0.0022);
  }
  const min = Math.min(...raw);
  const max = Math.max(...raw);
  return raw.map((value) => 0.12 + 0.76 * ((value - min) / (max - min)));
})();

/** 固定按 type / key 查表。 */
const FIXED: Readonly<Record<string, PreviewKind>> = {
  'moving-average': 'overlay-multi',
  'bollinger-bands': 'overlay-bands',
  rsi: 'oscillator',
  macd: 'macd',
  volume: 'volume',
  vwap: 'overlay-line',
  'average-true-range': 'subchart-line',
  stochastic: 'oscillator',
  supertrend: 'overlay-line',
  'ichimoku-cloud': 'overlay-bands',
  'keltner-channels': 'overlay-bands',
  'donchian-channels': 'overlay-bands',
  obv: 'subchart-line',
  adx: 'subchart-line',
  'parabolic-sar': 'overlay-dots',
  'williams-fractals': 'overlay-dots',
  mfi: 'oscillator',
  'correlation-coefficient': 'subchart-line',
  'volume-profile': 'volume',
};

/** 给条目选一种画法。 */
export function previewKindOf(entry: PickerEntry): PreviewKind {
  if (entry.kind === 'native') {
    const fixed = FIXED[entry.type];
    if (fixed !== undefined) return fixed;
    if (entry.family === 'channel') return 'overlay-bands';
    if (entry.family === 'momentum') return 'oscillator';
    if (entry.family === 'volume') return 'volume';
    return entry.overlay ? 'overlay-line' : 'subchart-line';
  }
  const key = `${entry.externalKey} ${entry.title} ${entry.nameZh}`;
  if (/macd/i.test(key)) return 'macd';
  if (/rsi|stoch|fisher|wavetrend/i.test(key)) return 'oscillator';
  if (/bbands|bollinger|keltner|donchian|ichimoku|channel/i.test(key)) return 'overlay-bands';
  if (/atr|volatility/i.test(key)) return 'subchart-line';
  if (/volume|obv|vwap|mfi/i.test(key)) return 'volume';
  if (/sar|fractal/i.test(key)) return 'overlay-dots';
  if (entry.family === 'channel') return 'overlay-bands';
  if (entry.family === 'momentum') return 'oscillator';
  if (entry.family === 'volume') return 'volume';
  return entry.overlay ? 'overlay-line' : 'subchart-line';
}

/** 简单移动平均。 */
function sma(values: readonly number[], period: number): (number | null)[] {
  const out: (number | null)[] = [];
  let sum = 0;
  for (let index = 0; index < values.length; index += 1) {
    sum += values[index] ?? 0;
    if (index >= period) sum -= values[index - period] ?? 0;
    out.push(index >= period - 1 ? sum / period : null);
  }
  return out;
}

/** 指数移动平均。 */
function ema(values: readonly number[], period: number): number[] {
  const factor = 2 / (period + 1);
  let previous = values[0] ?? 0;
  return values.map((value, index) => {
    previous = index === 0 ? value : previous * (1 - factor) + value * factor;
    return previous;
  });
}

/** 滚动标准差。 */
function stdev(values: readonly number[], period: number): (number | null)[] {
  const out: (number | null)[] = [];
  for (let index = 0; index < values.length; index += 1) {
    if (index < period - 1) { out.push(null); continue; }
    const window = values.slice(index - period + 1, index + 1);
    const mean = window.reduce((total, value) => total + value, 0) / period;
    out.push(Math.sqrt(window.reduce((total, value) => total + (value - mean) ** 2, 0) / period));
  }
  return out;
}

/** 布林带。 */
function bands(values: readonly number[], period: number, multiple = 2): {
  mean: (number | null)[];
  upper: (number | null)[];
  lower: (number | null)[];
} {
  const mean = sma(values, period);
  const deviation = stdev(values, period);
  return {
    mean,
    upper: mean.map((value, index) => value === null ? null : Math.min(1, value + multiple * (deviation[index] ?? 0))),
    lower: mean.map((value, index) => value === null ? null : Math.max(0, value - multiple * (deviation[index] ?? 0))),
  };
}

/** 振荡器。 */
function oscillator(values: readonly number[]): number[] {
  let up = 0;
  let down = 0;
  return values.map((value, index) => {
    const delta = index === 0 ? 0 : value - (values[index - 1] ?? value);
    up = up * 0.82 + Math.max(0, delta);
    down = down * 0.82 + Math.max(0, -delta);
    return up + down === 0 ? 0.5 : up / (up + down);
  });
}

/** MACD。 */
function macd(values: readonly number[]): { diff: number[]; signal: number[]; histogram: number[] } {
  const fast = ema(values, 12);
  const slow = ema(values, 26);
  const diff = fast.map((value, index) => value - (slow[index] ?? value));
  const signal = ema(diff, 9);
  const histogram = diff.map((value, index) => value - (signal[index] ?? value));
  const maximum = Math.max(...diff.map(Math.abs), ...signal.map(Math.abs), ...histogram.map(Math.abs), 0.000001);
  return {
    diff: diff.map((value) => 0.5 + 0.38 * (value / maximum)),
    signal: signal.map((value) => 0.5 + 0.38 * (value / maximum)),
    histogram: histogram.map((value) => 0.38 * (value / maximum)),
  };
}

/** 成交量柱。 */
function volume(): number[] {
  return Array.from({ length: 80 }, (_, index) =>
    0.18 + 0.72 * Math.abs(Math.sin(index / 3.1 + 0.6)) * Math.abs(Math.sin(index / 11 + 0.2)));
}

/** 把 0..1 的序列变成 SVG 点。 */
function pointsOf(values: readonly (number | null)[], top: number, bottom: number): [number, number][] {
  const points: [number, number][] = [];
  values.forEach((value, index) => {
    if (value === null || !Number.isFinite(value)) return;
    const x = 8 + 304 * index / (values.length - 1);
    const y = bottom - (bottom - top) * Math.min(1, Math.max(0, value));
    points.push([x, y]);
  });
  return points;
}

/** 折线路径。 */
function pathOf(values: readonly (number | null)[], top: number, bottom: number): string {
  return pointsOf(values, top, bottom).map(([x, y], index) => `${index === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
}

/** 带的填充路径。 */
function areaOf(upper: readonly (number | null)[], lower: readonly (number | null)[], top: number, bottom: number): string {
  const high = pointsOf(upper, top, bottom);
  const low = pointsOf(lower, top, bottom);
  if (high.length === 0 || low.length === 0) return '';
  return `${high.map(([x, y], index) => `${index === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ')}`
    + ` ${[...low].reverse().map(([x, y]) => `L${x.toFixed(1)} ${y.toFixed(1)}`).join(' ')} Z`;
}

/** 画一种样例。 */
function bodyOf(kind: PreviewKind): ReactElement {
  const grid = [10, 50, 90, 130].map((y) => <line key={y} className="grid" x1="8" x2="312" y1={y} y2={y} />);
  if (kind.startsWith('overlay')) {
    const children: ReactElement[] = [<path key="price" className="price" d={pathOf(PREVIEW_PRICE, 12, 128)} />];
    if (kind === 'overlay-bands') {
      const band = bands(PREVIEW_PRICE, 20);
      children.push(<path key="band" className="band" d={areaOf(band.upper, band.lower, 12, 128)} />);
      children.push(<path key="mean" className="main" d={pathOf(band.mean, 12, 128)} />);
      children.push(<path key="upper" className="alt" d={pathOf(band.upper, 12, 128)} />);
      children.push(<path key="lower" className="alt" d={pathOf(band.lower, 12, 128)} />);
    } else if (kind === 'overlay-multi') {
      children.push(<path key="fast" className="main" d={pathOf(sma(PREVIEW_PRICE, 9), 12, 128)} />);
      children.push(<path key="slow" className="alt" d={pathOf(sma(PREVIEW_PRICE, 21), 12, 128)} />);
    } else if (kind === 'overlay-dots') {
      for (let index = 6; index < 80; index += 7) {
        const x = 8 + 304 * index / 79;
        const shift = Math.floor(index / 7) % 2 === 0 ? 0.055 : -0.055;
        const y = 128 - 116 * Math.min(1, Math.max(0, (PREVIEW_PRICE[index] ?? 0) + shift));
        children.push(<circle key={`dot-${index}`} className="dot" cx={x.toFixed(1)} cy={y.toFixed(1)} r="2.2" />);
      }
    } else {
      children.push(<path key="line" className="main" d={pathOf(ema(PREVIEW_PRICE, 20), 12, 128)} />);
    }
    return <>{grid}{children}</>;
  }
  const children: ReactElement[] = [
    <path key="price" className="price" d={pathOf(PREVIEW_PRICE, 8, 48)} />,
    <line key="sep" className="sep" x1="8" x2="312" y1="56" y2="56" />,
  ];
  if (kind === 'macd') {
    const data = macd(PREVIEW_PRICE);
    const zero = 64 + 34;
    children.push(<line key="zero" className="zero" x1="8" x2="312" y1={zero} y2={zero} />);
    data.histogram.forEach((value, index) => {
      const x = 8 + 304 * index / 79;
      const height = 68 * Math.abs(value);
      const y = value >= 0 ? zero - height : zero;
      children.push(<rect key={`bar-${index}`} className={value >= 0 ? 'bar-up' : 'bar-down'} x={(x - 1.2).toFixed(1)} y={y.toFixed(1)} width="2.4" height={height.toFixed(1)} />);
    });
    children.push(<path key="diff" className="main" d={pathOf(data.diff, 64, 132)} />);
    children.push(<path key="signal" className="alt" d={pathOf(data.signal, 64, 132)} />);
  } else if (kind === 'oscillator') {
    children.push(<line key="upper" className="dash" x1="8" x2="312" y1={132 - 68 * 0.7} y2={132 - 68 * 0.7} />);
    children.push(<line key="lower" className="dash" x1="8" x2="312" y1={132 - 68 * 0.3} y2={132 - 68 * 0.3} />);
    children.push(<path key="line" className="main" d={pathOf(oscillator(PREVIEW_PRICE), 64, 132)} />);
  } else if (kind === 'volume') {
    volume().forEach((value, index) => {
      const x = 8 + 304 * index / 79;
      const height = 68 * value;
      children.push(<rect key={`vol-${index}`} className={index % 2 === 0 ? 'bar-up' : 'bar-down'} x={(x - 1.1).toFixed(1)} y={(132 - height).toFixed(1)} width="2.2" height={height.toFixed(1)} />);
    });
  } else {
    children.push(<path key="line" className="main" d={pathOf(sma(PREVIEW_PRICE, 9), 64, 132)} />);
  }
  return <>{grid}{children}</>;
}

/** 详情样例。 */
export function IndicatorPreview({ entry, label }: { entry: PickerEntry; label: string }): ReactElement {
  const kind = previewKindOf(entry);
  return (
    <div className="dsh-invest-indicator-preview" data-preview-kind={kind}>
      <svg viewBox="0 0 320 140" preserveAspectRatio="none" aria-hidden="true">{bodyOf(kind)}</svg>
      <span className="dsh-invest-indicator-preview-label">{label}</span>
    </div>
  );
}
