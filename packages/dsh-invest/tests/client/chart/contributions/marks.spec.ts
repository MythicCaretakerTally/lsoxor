// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import { createMarksApi } from '../../../../src/client/chart/contributions/marks.ts';

function makeStore() {
  const applied: unknown[][] = [];
  return {
    applied,
    store: {
      apply: (marks: readonly unknown[]) => { applied.push([...marks]); },
      defineGroup: vi.fn(),
    },
  };
}

describe('时间轴标记', () => {
  it('set / add / remove / clear 都落到 store', () => {
    const { store, applied } = makeStore();
    const api = createMarksApi(store, () => {});
    api.set([{ id: 'a' }, { id: 'b' }]);
    api.add({ id: 'c' });
    api.remove('b');
    expect(applied.at(-1)).toEqual([{ id: 'a' }, { id: 'c' }]);
    api.clear();
    expect(applied.at(-1)).toEqual([]);
  });

  it('reset 在换市场时清空并铺空表（旧标的不许留在新标的上）', () => {
    const { store, applied } = makeStore();
    const api = createMarksApi(store, () => {});
    api.set([{ id: 'a' }]);
    applied.length = 0;
    api.reset();
    expect(applied).toEqual([[]]);
    api.set([{ id: 'b' }]);
    expect(applied.at(-1)).toEqual([{ id: 'b' }]);
  });

  it('store 抛错不外泄', () => {
    const warn = vi.fn();
    const api = createMarksApi({
      apply: () => { throw new Error('boom'); },
      defineGroup: () => { throw new Error('boom'); },
    }, warn);
    expect(() => api.set([{ id: 'a' }])).not.toThrow();
    expect(() => api.defineGroup({ id: 'g' })).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(2);
  });
});
