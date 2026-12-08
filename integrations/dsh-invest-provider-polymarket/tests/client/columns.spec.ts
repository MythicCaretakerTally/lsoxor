import { describe, expect, it, vi } from 'vitest';
import type { WatchlistColumnContribution } from 'dsh-invest/client/service';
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
  const locale = { getSnapshot: () => ({ active }), subscribe: () => () => {} };
  return {
    columns,
    ctx: {
      inject: (_deps: readonly string[], callback: (injected: { get(name: string): unknown }) => unknown) =>
        callback({ get: (name) => (name === 'invest' ? invest : name === 'locale' ? locale : undefined) }),
    },
  };
}

describe('Polymarket 自选列', () => {
  it('注册 24h 成交额列，按美元缩写', () => {
    const { ctx, columns } = fakeContext('en');
    apply(ctx as never);
    expect(columns).toHaveLength(1);
    const column = columns[0]!;
    expect(column.id).toBe('polymarket:notional');
    expect(column.data).toEqual(['amount']);
    expect((column.title as () => string)()).toBe('24h volume');
    expect(column.cell({ item: {} as never, quote: { amount: 1_250_000 } as never, t: (key) => key }))
      .toBe('$1.25M');
    expect(column.cell({ item: {} as never, quote: undefined, t: (key) => key })).toBe('—');
  });
});
