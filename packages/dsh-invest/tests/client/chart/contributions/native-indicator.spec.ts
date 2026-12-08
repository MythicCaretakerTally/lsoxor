// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import { applyNativeIndicator } from '../../../../src/client/chart/contributions/adapters/native-indicator.ts';

function makeSeam() {
  const seen: Array<Record<string, unknown>> = [];
  return { seen, seam: { registerNativeIndicator(def: unknown) { seen.push(def as Record<string, unknown>); } } };
}

describe('原生指标适配器', () => {
  it('type 缺省等于 DOM 化的 id，元数据透传', () => {
    const { seen, seam } = makeSeam();
    applyNativeIndicator({
      id: 'ccxt:funding', title: 'Funding', paneHint: 'new', overlay: false,
      inputsSchema: () => [{ key: 'n', title: 'N', type: 'int', defval: 1 }],
      defaultInputs: () => ({ n: 1 }),
      create: () => ({ start: () => {}, onBars: () => {}, onViewport: () => {}, setInputs: () => {}, suspend: () => {}, resume: () => {}, stop: () => {} }),
    }, { seam, engineApiFor: () => ({}) as never, symbolApiFor: (symbol: string) => ({ symbol }) as never, warn: () => {} });
    expect(seen[0]).toMatchObject({
      type: 'ccxt--funding',
      title: 'Funding',
      paneHint: 'new',
      overlay: false,
    });
    expect((seen[0]!['inputsSchema'] as () => unknown[])()).toEqual([
      { key: 'n', title: 'N', type: 'int', defval: 1 },
    ]);
  });

  it('create 的 start 收到 api：没有 data，带 id / emit', () => {
    const { seen, seam } = makeSeam();
    const start = vi.fn();
    const api = { symbol: 'AA', timeframe: '60', live: true, bars: () => [], pushData: vi.fn(), pushPending: vi.fn(), market: {} };
    applyNativeIndicator({
      id: 'p:x', title: 'X', paneHint: 'price', overlay: true,
      inputsSchema: () => [],
      defaultInputs: () => ({}),
      create: () => ({ start, onBars: () => {}, onViewport: () => {}, setInputs: () => {}, suspend: () => {}, resume: () => {}, stop: () => {} }),
    }, { seam, engineApiFor: () => api as never, symbolApiFor: () => api as never, warn: () => {} });
    const def = seen[0]!['create'] as () => { start(ctx: unknown, inputs: Record<string, unknown>): void };
    const emit = vi.fn();
    def().start({ id: 'i1', data: 'LEAK', emit, setStatus: vi.fn() }, { n: 2 });
    const received = start.mock.calls[0]![0] as Record<string, unknown>;
    expect(received['data']).toBeUndefined();
    expect(received['id']).toBe('i1');
    (received['emit'] as (output: unknown) => void)('out');
    expect(emit).toHaveBeenCalledWith('out');
    expect(received['market']).toBe(api.market);
    expect(start.mock.calls[0]![1]).toEqual({ n: 2 });
  });

  it('isSupported 收到 api 而不是 DataControl；抛错按 true', () => {
    const { seen, seam } = makeSeam();
    const warn = vi.fn();
    applyNativeIndicator({
      id: 'p:x', title: 'X', paneHint: 'price', overlay: true,
      inputsSchema: () => [], defaultInputs: () => ({}),
      create: () => ({ start: () => {}, onBars: () => {}, onViewport: () => {}, setInputs: () => {}, suspend: () => {}, resume: () => {}, stop: () => {} }),
      isSupported: () => { throw new Error('boom'); },
    }, { seam, engineApiFor: () => ({}) as never, symbolApiFor: (symbol: string) => ({ symbol }) as never, warn });
    const support = seen[0]!['isSupported'] as (symbol: string, data: unknown) => boolean;
    expect(support('AA', {})).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
