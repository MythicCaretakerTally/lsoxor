import { describe, expect, it, vi } from 'vitest';
import { createInvestRouter } from '../../../src/host/invest/router.ts';
import type { InvestDirectory } from '../../../src/host/invest/directory.ts';
import { FeedError } from '../../../src/host/feed/index.ts';
import type { HostFeed, Venue } from '../../../src/host/feed/index.ts';
import { orderBarCandidates, type BarSelection } from '../../../src/host/invest/bars-selection.ts';

const BAR = { time: 1, open: 1, high: 2, low: 0.5, close: 1.5, volume: 7 };
const text = (zh: string, en = zh) => ({ zh, en });

function venue(id: string): Venue {
  return {
    id,
    provider: id,
    timeframes: ['D'],
    maxLimit: 100,
    notCoveredStatus: [],
    accepts: () => true,
  } as unknown as Venue;
}

function directoryOf(venues: readonly Venue[], market?: string): InvestDirectory {
  return {
    list: () => [],
    venues: () => venues,
    revision: () => '',
    resolveHistoryRef: () => ({ kind: 'ok', venue: venues[0]! }),
    resolveHistoryRefCandidates: () => venues,
    resolveCatalog: () => venues,
    resolveQuoteRef: () => ({ kind: 'no-venue' }),
  } as unknown as InvestDirectory;
}

function selectionOf(order: string[] = ['a', 'b']): {
  selection: BarSelection;
  record: ReturnType<typeof vi.fn>;
  setIncumbent: ReturnType<typeof vi.fn>;
} {
  const record = vi.fn();
  const setIncumbent = vi.fn();
  return {
    record,
    setIncumbent,
    selection: {
      order: (_plane, sources) => {
        const byId = new Map(sources.map((source) => [source.source, source.source]));
        return order.map((id) => byId.get(id)).filter((id): id is string => id !== undefined);
      },
      record,
      setIncumbent,
    },
  };
}

describe('router bars 场景选择', () => {
  it('首选上游失败，回退到第二个 venue 并记两条样本', async () => {
    const a = venue('a');
    const b = venue('b');
    const bars = vi.fn(async ({ venue: id }: { venue: string }) => {
      if (id === 'a') throw new FeedError('upstream-error', 'a down');
      return { bars: [BAR], asOf: 1, sources: { lake: 0, cache: 0, upstream: 1 } };
    });
    const { selection, record, setIncumbent } = selectionOf();
    const router = createInvestRouter({
      directory: directoryOf([a, b]),
      feed: { bars, symbols: async () => [] } as unknown as HostFeed,
      selection,
      workspace: '/ws/a',
    });
    const result = await router.history({ venue: 'x', ticker: 'X', timeframe: '1d' });
    expect(result).toMatchObject({ ok: true, data: { venue: 'b', bars: [BAR] } });
    expect(record.mock.calls.map((call) => [call[1], (call[2] as { outcome: string }).outcome]))
      .toEqual([['a', 'error'], ['b', 'ok']]);
    expect(setIncumbent).toHaveBeenCalledWith(expect.stringContaining('/ws/a'), 'b');
  });

  it('湖/缓存命中不记样本，也不试第二个', async () => {
    const a = venue('a');
    const b = venue('b');
    const bars = vi.fn(async () => ({
      bars: [BAR], asOf: 1, sources: { lake: 1, cache: 0, upstream: 0 },
    }));
    const { selection, record } = selectionOf();
    const router = createInvestRouter({
      directory: directoryOf([a, b]),
      feed: { bars, symbols: async () => [] } as unknown as HostFeed,
      selection,
    });
    const result = await router.history({ venue: 'x', ticker: 'X', timeframe: '1d' });
    expect(result).toMatchObject({ ok: true, data: { venue: 'a' } });
    expect(bars).toHaveBeenCalledTimes(1);
    expect(record).not.toHaveBeenCalled();
  });

  it('空 bar 页是合法页：回退没有意义，记一次成功', async () => {
    const a = venue('a');
    const b = venue('b');
    const bars = vi.fn(async () => ({ bars: [], asOf: 1, sources: { lake: 0, cache: 0, upstream: 1 } }));
    const { selection, record } = selectionOf();
    const router = createInvestRouter({
      directory: directoryOf([a, b]),
      feed: { bars, symbols: async () => [] } as unknown as HostFeed,
      selection,
    });
    const result = await router.history({ venue: 'x', ticker: 'X', timeframe: '1d' });
    expect(result).toMatchObject({ ok: true, data: { venue: 'a', bars: [] } });
    expect(bars).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledTimes(1);
    expect(record.mock.calls[0]?.[2]).toMatchObject({ outcome: 'ok' });
  });

  it('没有仲裁器时保持旧行为：只看目录第一个', async () => {
    const a = venue('a');
    const b = venue('b');
    const bars = vi.fn(async () => { throw new FeedError('upstream-error', 'a down'); });
    const router = createInvestRouter({
      directory: directoryOf([a, b]),
      feed: { bars, symbols: async () => [] } as unknown as HostFeed,
    });
    const result = await router.history({ venue: 'x', ticker: 'X', timeframe: '1d' });
    expect(result).toMatchObject({ ok: false, code: 'upstream-error' });
    expect(bars).toHaveBeenCalledTimes(1);
  });
});

describe('bars 市场拆分', () => {
  it('同一标的的 stock 市场落在 bars:history:stock', async () => {
    const a = venue('a');
    const b = venue('b');
    const planes: string[] = [];
    const record: Array<{ plane: string; source: string }> = [];
    const selection: BarSelection = {
      order: (plane, sources) => {
        planes.push(plane.id);
        return sources.map((source) => source.source);
      },
      record: (plane, source) => { record.push({ plane: plane.id, source }); },
      setIncumbent: () => {},
    };
    const router = createInvestRouter({
      directory: directoryOf([a, b]),
      feed: {
        bars: async () => ({ bars: [BAR], asOf: 1, sources: { lake: 0, cache: 0, upstream: 1 } }),
        symbols: async () => [],
      } as unknown as HostFeed,
      selection,
    });
    await router.history({ venue: 'x', ticker: 'X', market: 'stock', timeframe: '1d' });
    expect(planes).toEqual(['bars:history:stock']);
    expect(record).toEqual([{ plane: 'bars:history:stock', source: 'a' }]);
  });
});

describe('bars 手动指定', () => {
  it('pin 生效时只给 pin 的候选，不补其余', () => {
    const candidates = [venue('a'), venue('b')].map((one) => ({ venue: one }));
    const selection: BarSelection = {
      order: () => ['b'],
      pinned: () => 'b',
      record: () => {},
      setIncumbent: () => {},
    };
    const ordered = orderBarCandidates(candidates, selection, { topic: 't' });
    expect(ordered.map((one) => one.venue.id)).toEqual(['b']);
  });

  it('pin 的源冷却中（order 为空）时返回空，不退回其余候选', () => {
    const candidates = [venue('a'), venue('b')].map((one) => ({ venue: one }));
    const selection: BarSelection = {
      order: () => [],
      pinned: () => 'b',
      record: () => {},
      setIncumbent: () => {},
    };
    expect(orderBarCandidates(candidates, selection, { topic: 't' })).toEqual([]);
  });
});
