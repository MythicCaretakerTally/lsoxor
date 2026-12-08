// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import { applyRanking, composeRanking } from '../../../../src/client/chart/contributions/adapters/ranking.ts';
import { applyLayout } from '../../../../src/client/chart/contributions/adapters/layout.ts';
import { applyDefaultEngine } from '../../../../src/client/chart/contributions/adapters/engine.ts';

const pool = [{ ticker: 'x' }, { ticker: 'eth' }, { ticker: 'btc' }];

describe('标的排序', () => {
  it('按分数合成：多个插件的分数取最小，同分保持原序', () => {
    const hooks: Array<(p: unknown[]) => unknown[]> = [];
    const seam = { registerSymbolRanking(hook: (p: unknown[]) => unknown[]) { hooks.push(hook); return () => {}; } };
    applyRanking([
      { id: 'p:a', rank: (s) => (s.ticker === 'btc' ? 0 : undefined) },
      { id: 'p:b', rank: (s) => (s.ticker === 'eth' ? -1 : undefined) },
    ], { seam, warn: () => {} });
    expect(hooks).toHaveLength(1);
    expect(hooks[0]!(pool)).toEqual([{ ticker: 'eth' }, { ticker: 'btc' }, { ticker: 'x' }]);
  });

  it('插件返回的数组顺序被忽略（只认分数）', () => {
    const hooks: Array<(p: unknown[]) => unknown[]> = [];
    const seam = { registerSymbolRanking(hook: (p: unknown[]) => unknown[]) { hooks.push(hook); return () => {}; } };
    const reorder = (p: unknown[]) => [...p].reverse();
    applyRanking([{ id: 'p:a', rank: () => 0 }], { seam, warn: () => {} });
    expect(hooks[0]!(pool)).toEqual(pool);
    void reorder;
  });

  it('一个插件抛错只让它那条按 Infinity，其它照常，并告警', () => {
    const hooks: Array<(p: unknown[]) => unknown[]> = [];
    const warn = vi.fn();
    const seam = { registerSymbolRanking(hook: (p: unknown[]) => unknown[]) { hooks.push(hook); return () => {}; } };
    applyRanking([
      { id: 'p:bad', rank: () => { throw new Error('boom'); } },
      { id: 'p:good', rank: (s) => (s.ticker === 'btc' ? -1 : undefined) },
    ], { seam, warn });
    expect(hooks[0]!(pool)[0]).toEqual({ ticker: 'btc' });
    expect(warn.mock.calls.length).toBeGreaterThanOrEqual(1);
  });

  it('重建时按新列表重算', () => {
    const hooks: Array<(p: unknown[]) => unknown[]> = [];
    const seam = { registerSymbolRanking(hook: (p: unknown[]) => unknown[]) { hooks.push(hook); return () => {}; } };
    applyRanking([{ id: 'p:a', rank: (s) => (s.ticker === 'btc' ? -1 : undefined) }], { seam, warn: () => {} });
    applyRanking([], { seam, warn: () => {} });
    expect(hooks[0]!(pool)[0]).toEqual({ ticker: 'btc' });
    expect(hooks[1]!(pool)).toEqual(pool);
  });
});

describe('布局与默认引擎', () => {
  it('布局直传', () => {
    const seen: unknown[] = [];
    const definition = { id: 'p:grid', rows: 2 };
    const unregister = vi.fn();
    const off = applyLayout({ id: 'p:grid', definition }, {
      seam: { registerLayout: (def) => { seen.push(def); }, unregisterLayout: unregister },
      warn: () => {},
    });
    expect(seen[0]).toMatchObject({ id: 'p--grid', rows: 2 });
    off();
    expect(unregister).toHaveBeenCalledWith('p--grid');
  });

  it('同 language 的第二个默认引擎只警告，不覆盖', () => {
    const seen: Array<[string, () => unknown]> = [];
    const warn = vi.fn();
    const claimed = new Set<string>();
    const deps = {
      seam: { registerDefaultEngine: (language: string, make: () => unknown) => { seen.push([language, make]); return () => {}; } },
      claimed,
      warn,
    };
    const first = () => ({ engine: 1 });
    applyDefaultEngine({ id: 'p:one', language: 'pine', make: first }, deps);
    applyDefaultEngine({ id: 'p:two', language: 'pine', make: () => ({ engine: 2 }) }, deps);
    expect(seen).toHaveLength(1);
    expect((seen[0]![1] as () => unknown)()).toEqual({ engine: 1 });
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe('标的排序函数可以直接取用', () => {
  it('composeRanking 与注册出去的是同一套规则', () => {
    const hook = composeRanking([
      { id: 'p:a', rank: (s) => (s.ticker === 'btc' ? 0 : undefined) },
      { id: 'p:b', rank: (s) => (s.ticker === 'eth' ? -1 : undefined) },
    ], () => {});
    expect(hook(pool)).toEqual([{ ticker: 'eth' }, { ticker: 'btc' }, { ticker: 'x' }]);
  });
  it('空列表是恒等排序；坏插件只让自己那条按 Infinity 并告警', () => {
    expect(composeRanking([], () => {})(pool)).toEqual(pool);
    const warn = vi.fn();
    const hook = composeRanking([
      { id: 'p:bad', rank: () => { throw new Error('boom'); } },
      { id: 'p:good', rank: (s) => (s.ticker === 'btc' ? -1 : undefined) },
    ], warn);
    expect(hook(pool)[0]).toEqual({ ticker: 'btc' });
    expect(warn).toHaveBeenCalled();
  });
});
