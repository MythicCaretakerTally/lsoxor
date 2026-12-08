// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import { applyChartType } from '../../../../src/client/chart/contributions/adapters/chart-type.ts';
import type { EngineApi } from '../../../../src/shared/chart-contributions/types.ts';

function makeSeam() {
  const seen: Array<Record<string, unknown>> = [];
  return {
    seen,
    seam: { registerChartType(def: unknown) { seen.push(def as Record<string, unknown>); } },
  };
}

const engineApi = {
  symbol: 'AA', timeframe: '60', live: true,
  bars: () => [], pushData: vi.fn(), pushPending: vi.fn(),
  market: {},
} as unknown as EngineApi;

describe('图表类型适配器', () => {
  it('字段透传，id 换成 DOM 形状，图标原样（图表类型的 icon 是 SVG）', () => {
    const { seen, seam } = makeSeam();
    const full = vi.fn(() => []);
    applyChartType({
      id: 'ccxt:footprint',
      label: 'Footprint',
      icon: 'ccxt:icon',
      barTransform: { full, next: (raw) => raw },
      tickerModifier: true,
      basePainting: 'none',
    }, { seam, engineApiFor: () => engineApi, warn: () => {} });
    expect(seen[0]).toMatchObject({
      id: 'ccxt--footprint',
      label: 'Footprint',
      icon: 'ccxt:icon',
      tickerModifier: true,
      basePainting: 'none',
    });
    const wrapped = seen[0]!['barTransform'] as { full(raw: readonly unknown[]): unknown[] };
    wrapped.full([]);
    expect(full).toHaveBeenCalledWith([]);
  });

  it('settings 合法时透传，非法时整段丢掉并警告', () => {
    const { seen, seam } = makeSeam();
    const warn = vi.fn();
    applyChartType({
      id: 'p:a', label: 'A',
      settings: { title: 'X', rows: [{ kind: 'number', key: 'n', label: 'N', defval: 1 }] },
    }, { seam, engineApiFor: () => engineApi, warn });
    expect(seen[0]!['settings']).toBeDefined();

    applyChartType({
      id: 'p:b', label: 'B',
      settings: { title: 'X', rows: [{ kind: 'number', key: 'n', label: 'N', defval: 'bad' as unknown as number }] },
    }, { seam, engineApiFor: () => engineApi, warn });
    expect(seen[1]!['settings']).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('dataEngine 的 start 收到 api（没有 data 字段）', () => {
    const { seen, seam } = makeSeam();
    const start = vi.fn();
    const suspend = vi.fn();
    applyChartType({
      id: 'p:a', label: 'A',
      dataEngine: () => ({ start, suspend, resume: () => {}, stop: () => {} }),
    }, { seam, engineApiFor: () => engineApi, warn: () => {} });
    const def = seen[0]!['dataEngine'] as () => { start(host: unknown): void };
    def().start({ data: 'SHOULD_NOT_LEAK' });
    expect(start).toHaveBeenCalledWith(engineApi);
    expect((start.mock.calls[0]![0] as Record<string, unknown>)['data']).toBeUndefined();
  });

  it('dataEngine 抛错时给一个空引擎并警告', () => {
    const { seen, seam } = makeSeam();
    const warn = vi.fn();
    applyChartType({
      id: 'p:a', label: 'A',
      dataEngine: () => { throw new Error('boom'); },
    }, { seam, engineApiFor: () => engineApi, warn });
    const def = seen[0]!['dataEngine'] as () => { start(host: unknown): void; stop(): void };
    expect(() => def().start({})).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
