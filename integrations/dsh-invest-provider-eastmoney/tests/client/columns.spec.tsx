// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import type { WatchlistColumnContribution, WatchlistItem } from 'dsh-invest/client/service';
import { apply } from '../../src/client/index.tsx';

function fakeContext(active: 'zh' | 'en') {
  const columns: WatchlistColumnContribution[] = [];
  const invest = {
    features: ['watchlist'],
    data: { subscribe: () => () => {} },
    watchlist: {
      features: ['watchlist:columns'],
      registerColumn: vi.fn((column: WatchlistColumnContribution) => {
        columns.push(column);
        return () => {};
      }),
    },
  };
  const locale = {
    register: () => () => {},
    bind: () => () => '',
    getSnapshot: () => ({ active }),
    subscribe: () => () => {},
  };
  const ctx = {
    effect: (fn: () => (() => void) | void) => fn(),
    inject: (_deps: readonly string[], fn: (injected: { get(name: string): unknown }) => unknown) => fn({
      get: (name: string) => (name === 'invest' ? invest : name === 'locale' ? locale : undefined),
    }),
  };
  return { ctx, columns };
}

const ITEM = {
  id: 'm-1',
  instrumentId: 'eastmoney.sh.stock:600519',
  groupId: 'g',
  order: 0,
  addedAt: 1,
} as unknown as WatchlistItem;

describe('东财自选列', () => {
  it('注册换手与市盈率两列，读 cells', () => {
    const { ctx, columns } = fakeContext('en');
    apply(ctx as never);

    const byId = new Map(columns.map((column) => [column.id, column]));
    const turnover = byId.get('eastmoney:turnover');
    const pe = byId.get('eastmoney:pe');
    expect(turnover?.data).toEqual(['turnover']);
    expect(pe?.data).toEqual(['pe']);
    expect((turnover?.title as () => string)()).toBe('Turnover');
    expect((pe?.title as () => string)()).toBe('PE');
    expect(turnover?.cell({ item: ITEM, quote: { cells: { turnover: 1.5 } } as never, t: () => '' })).toBe('1.50%');
    expect(pe?.cell({ item: ITEM, quote: { cells: { pe: 22 } } as never, t: () => '' })).toBe('22.00');
    expect(turnover?.cell({ item: ITEM, quote: undefined, t: () => '' })).toBe('—');
  });

  it('中文界面用中文字典', () => {
    const { ctx, columns } = fakeContext('zh');
    apply(ctx as never);
    const byId = new Map(columns.map((column) => [column.id, column]));
    expect((byId.get('eastmoney:turnover')?.title as () => string)()).toBe('换手率');
    expect((byId.get('eastmoney:pe')?.title as () => string)()).toBe('市盈率');
  });
});
