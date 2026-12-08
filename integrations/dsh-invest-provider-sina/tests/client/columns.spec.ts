// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import type { WatchlistColumnContribution, WatchlistItem } from 'dsh-invest/client/service';
import { apply } from '../../src/client/index.ts';

function fakeContext(active: 'zh' | 'en') {
  const columns: WatchlistColumnContribution[] = [];
  const invest = {
    features: ['watchlist'],
    watchlist: {
      features: ['watchlist:columns'],
      registerColumn: vi.fn((column: WatchlistColumnContribution) => {
        columns.push(column);
        return () => {};
      }),
    },
  };
  const locale = {
    getSnapshot: () => ({ active }),
    subscribe: () => () => {},
  };
  return {
    columns,
    ctx: {
      inject: (_deps: readonly string[], callback: (injected: { get(name: string): unknown }) => unknown) =>
        callback({ get: (name) => (name === 'invest' ? invest : name === 'locale' ? locale : undefined) }),
    },
  };
}

const ITEM = {} as WatchlistItem;

describe('新浪自选列', () => {
  it('注册开/高/低组合列，读 cells 或具名槽', () => {
    const { ctx, columns } = fakeContext('zh');
    apply(ctx as never);
    expect(columns).toHaveLength(1);
    const column = columns[0]!;
    expect(column.id).toBe('sina:range');
    expect(column.data).toEqual(['open', 'high', 'low']);
    expect((column.title as () => string)()).toBe('开/高/低');
    expect(column.cell({ item: ITEM, quote: { cells: { open: 10, high: 11, low: 9 } } as never, t: (key) => key }))
      .toBe('10.00 / 11.00 / 9.00');
    expect(column.cell({ item: ITEM, quote: { open: 10 } as never, t: (key) => key }))
      .toBe('10.00 / — / —');
    expect(column.cell({ item: ITEM, quote: undefined, t: (key) => key })).toBe('—');
  });

  it('英文标题', () => {
    const { ctx, columns } = fakeContext('en');
    apply(ctx as never);
    expect((columns[0]!.title as () => string)()).toBe('Open/High/Low');
  });
});
