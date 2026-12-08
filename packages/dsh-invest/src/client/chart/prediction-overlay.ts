// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 同一市场的 outcome 价格叠加。
 *
 * 数据由控制器在挂 native indicator **之前**预取（和 docs 原型一致）；
 * native 只按当前 bars 对齐并 emit，不在指标里打 provider，避免 start 被
 * 历史请求卡住、也避免图表/面板/叠加各自重复打 CLOB。
 *
 * @module dsh-invest/client/chart/prediction-overlay
 */

import { domIdOf } from '../../shared/chart-contributions/ids.ts';
import type {
  ContributionBar,
  EngineApi,
  NativeIndicatorContribution,
  NativeIndicatorInstance,
} from '../../shared/chart-contributions/types.ts';
import { tickerOfChartSymbol } from './prediction-view.ts';

export const PREDICTION_OVERLAY_CONTRIBUTION_ID = 'dsh-invest:prediction-overlay';
export const PREDICTION_OVERLAY_TYPE = domIdOf(PREDICTION_OVERLAY_CONTRIBUTION_ID);

export const PREDICTION_OUTCOME_COLORS = [
  '#f59e0b',
  '#8b5cf6',
  '#10b981',
  '#ef4444',
  '#06b6d4',
  '#ec4899',
  '#84cc16',
  '#6366f1',
];

export interface PredictionOverlaySeries {
  readonly ticker: string;
  readonly label: string;
  readonly bars: readonly ContributionBar[];
  readonly color?: string;
}

const OVERLAY_DATA = new Map<string, readonly PredictionOverlaySeries[]>();
const DATA_LISTENERS = new Set<() => void>();
const ENABLED_LISTENERS = new Set<() => void>();
let overlayEnabled = true;

export function isPredictionOverlayEnabled(): boolean {
  return overlayEnabled;
}

export function setPredictionOverlayEnabled(enabled: boolean): void {
  if (overlayEnabled === enabled) return;
  overlayEnabled = enabled;
  for (const listener of ENABLED_LISTENERS) listener();
}

export function subscribePredictionOverlayEnabled(listener: () => void): () => void {
  ENABLED_LISTENERS.add(listener);
  return () => { ENABLED_LISTENERS.delete(listener); };
}

export function subscribePredictionOverlayData(listener: () => void): () => void {
  DATA_LISTENERS.add(listener);
  return () => { DATA_LISTENERS.delete(listener); };
}

function keyOf(symbol: string, timeframe: string): string {
  return `${symbol}\u0000${timeframe}`;
}

/** 控制器预取完成后写入；同 key 覆盖。 */
export function setPredictionOverlayData(
  symbol: string,
  timeframe: string,
  series: readonly PredictionOverlaySeries[],
): void {
  OVERLAY_DATA.set(keyOf(symbol, timeframe), series);
  for (const listener of DATA_LISTENERS) listener();
}

/**
 * 当前标的/周期已预取的全部 outcome 序列。
 *
 * `[]` 表示预取完成但没有一条可画的历史；`undefined` 表示还没预取。面板用这个
 * 区分「正在读取」与「没有成交」。
 */
export function predictionOverlayData(
  symbol: string,
  timeframe: string,
): readonly PredictionOverlaySeries[] | undefined {
  return OVERLAY_DATA.get(keyOf(symbol, timeframe));
}

/** 切标的/销毁时清掉，避免旧图残留。 */
export function clearPredictionOverlayData(symbol: string, timeframe: string): void {
  OVERLAY_DATA.delete(keyOf(symbol, timeframe));
  for (const listener of DATA_LISTENERS) listener();
}

function pointsOf(
  source: readonly ContributionBar[],
  base: readonly ContributionBar[],
): Array<{ time: number; value: number | null }> {
  const sorted = source
    .map((bar) => ({ time: bar.time, value: Number(bar.close) }))
    .filter((bar) => Number.isFinite(bar.value))
    .sort((left, right) => left.time - right.time);
  let at = 0;
  let last: number | null = null;
  return base.map((bar) => {
    while (at < sorted.length && (sorted[at]?.time ?? Infinity) <= bar.time) {
      last = sorted[at]?.value ?? last;
      at += 1;
    }
    return { time: bar.time, value: last };
  });
}

function instance(): NativeIndicatorInstance {
  let api: (EngineApi & { emit(output: unknown): void; setStatus?(status: 'loading' | 'live' | 'idle'): void }) | undefined;
  let offData: (() => void) | undefined;

  const draw = (): void => {
    if (api === undefined) return;
    const data = predictionOverlayData(api.symbol, api.timeframe) ?? [];
    const selected = api.instrument?.ticker ?? tickerOfChartSymbol(api.symbol);
    const base = api.bars();
    const series = data
      .filter((item) => item.ticker !== selected)
      .map((item, index) => {
        const points = pointsOf(item.bars, base);
        if (points.every((point) => point.value === null)) return undefined;
        return {
          id: `${PREDICTION_OVERLAY_TYPE}:${item.ticker}`,
          title: item.label,
          kind: 'line',
          paneHint: 'price',
          paneId: '',
          points,
          style: { color: item.color ?? PREDICTION_OUTCOME_COLORS[index % PREDICTION_OUTCOME_COLORS.length], width: 1.4 },
        };
      })
      .filter((one): one is NonNullable<typeof one> => one !== undefined);
    api.emit({ title: 'Outcome overlay', series, paneHint: 'price' });
    api.setStatus?.(series.length > 0 ? 'live' : 'idle');
  };

  return {
    start(next) {
      api = next;
      offData = subscribePredictionOverlayData(() => { if (api !== undefined) draw(); });
      draw();
    },
    onBars() { draw(); },
    onViewport() {},
    setInputs() {},
    suspend() { api = undefined; },
    resume() { draw(); },
    stop() { offData?.(); offData = undefined; api = undefined; },
  };
}

export const predictionOverlayContribution: NativeIndicatorContribution = {
  id: PREDICTION_OVERLAY_CONTRIBUTION_ID,
  title: 'Outcome overlay',
  paneHint: 'price',
  overlay: true,
  legend: false,
  catalog: false,
  multiInstance: false,
  inputsSchema: () => [],
  defaultInputs: () => ({}),
  create: instance,
};
