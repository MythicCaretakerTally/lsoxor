// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearPredictionOverlayData,
  predictionOverlayContribution,
  setPredictionOverlayData,
} from '../../../src/client/chart/prediction-overlay.ts';

afterEach(() => { clearPredictionOverlayData('POLYMARKET:561974.1', '60'); });

describe('predictionOverlayContribution', () => {
  it('按 store 里预取的 bars 画多条曲线', () => {
    setPredictionOverlayData('POLYMARKET:561974.1', '60', [
      { ticker: '561974', label: 'Yes', bars: [
        { time: 1, open: 0.38, high: 0.38, low: 0.38, close: 0.38 },
        { time: 2, open: 0.4, high: 0.4, low: 0.4, close: 0.4 },
      ], color: '#8b5cf6' },
    ]);
    const emit = vi.fn();
    const api = {
      symbol: 'POLYMARKET:561974.1',
      timeframe: '60',
      bars: () => [
        { time: 1, open: 0.62, high: 0.62, low: 0.62, close: 0.62 },
        { time: 2, open: 0.6, high: 0.6, low: 0.6, close: 0.6 },
      ],
      emit,
      setStatus: vi.fn(),
    };
    const instance = predictionOverlayContribution.create();
    instance.start(api as never, {});
    expect(emit).toHaveBeenCalledOnce();
    const output = emit.mock.calls[0]?.[0] as { series: Array<{ id: string; style: { color: string }; points: unknown[] }> };
    expect(output.series).toHaveLength(1);
    expect(output.series[0]?.id).toContain('561974');
    expect(output.series[0]?.style.color).toBe('#8b5cf6');
    expect(output.series[0]?.points).toHaveLength(2);
    instance.stop();
  });

  it('store 为空时 emit 空 series', () => {
    const emit = vi.fn();
    const instance = predictionOverlayContribution.create();
    instance.start({ symbol: 'POLYMARKET:561974.1', timeframe: '60', bars: () => [], emit } as never, {});
    expect(emit.mock.calls[0]?.[0]).toEqual({ title: 'Outcome overlay', series: [], paneHint: 'price' });
    instance.stop();
  });
});
