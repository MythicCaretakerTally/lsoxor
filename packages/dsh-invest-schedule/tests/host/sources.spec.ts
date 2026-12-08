// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 内置事件源的标的过滤：全市场检索类源在给了 subjects 时不能把别人的公告带进来。
 */

import { describe, expect, it } from 'vitest';
import { builtinEventSources } from '../../src/host/event/sources.ts';
import type { EventWatchSpec } from '../../src/shared/event-alert.ts';
import type { InvestReadsService } from 'dsh-invest';

function readsOf(data: Record<string, unknown>): InvestReadsService {
  return {
    async dataset(id) {
      return { ok: true, data: data[id] ?? { rows: [] } };
    },
    async detail() {
      return { ok: false, code: 'not-covered', message: 'none' };
    },
    hasDataset: (id) => id in data,
    hasDetail: () => false,
  };
}

function spec(overrides: Partial<EventWatchSpec> = {}): EventWatchSpec {
  return {
    title: '业绩预增',
    query: '业绩预增',
    subjects: [{ venue: 'tencent', ticker: '600519' }],
    every: 60_000,
    lookbackMs: 86_400_000,
    agentSessionIds: [],
    ...overrides,
  };
}

describe('内置事件源', () => {
  it('没有结构化标的时 detail 源不适用，不报 not-covered', async () => {
    const calls: string[] = [];
    const reads: InvestReadsService = {
      async dataset() { return { ok: true, data: { rows: [] } }; },
      async detail(section) { calls.push(section); return { ok: true, data: { items: [] } }; },
      hasDataset: () => false,
      hasDetail: () => true,
    };
    const detail = builtinEventSources(() => reads).find((source) => source.id === 'dsh-invest:detail');
    const notes: string[] = [];
    const found = await detail!.search({
      spec: spec({ subjects: undefined }),
      since: '2026-11-01T00:00:00.000Z',
      signal: new AbortController().signal,
      note: (message) => { notes.push(message); },
    });
    expect(found).toEqual([]);
    expect(calls).toEqual([]);
    expect(notes).toEqual([]);
  });

  it('detail 源把标的的 assetClass / family 一起交给读面', async () => {
    const queries: Array<Record<string, unknown>> = [];
    const reads: InvestReadsService = {
      async dataset() { return { ok: true, data: { rows: [] } }; },
      async detail(_section, query) {
        queries.push(query as unknown as Record<string, unknown>);
        return { ok: true, data: { items: [] } };
      },
      hasDataset: () => false,
      hasDetail: () => true,
    };
    const detail = builtinEventSources(() => reads).find((source) => source.id === 'dsh-invest:detail');
    await detail!.search({
      spec: spec({
        subjects: [{ venue: 'longbridge', ticker: 'BTCUSDT', market: 'spot', assetClass: 'crypto', family: 'spot' }],
      }),
      since: '2026-11-01T00:00:00.000Z',
      signal: new AbortController().signal,
    });
    const seen = queries.map((one) => ({
      venue: one['venue'],
      ticker: one['ticker'],
      market: one['market'],
      assetClass: one['assetClass'],
      family: one['family'],
    }));
    expect(seen).toEqual([
      { venue: 'longbridge', ticker: 'BTCUSDT', market: 'spot', assetClass: 'crypto', family: 'spot' },
      { venue: 'longbridge', ticker: 'BTCUSDT', market: 'spot', assetClass: 'crypto', family: 'spot' },
    ]);
  });

  it('detail 源按 spec.locale 取数', async () => {
    const seen: Array<string | undefined> = [];
    const reads: InvestReadsService = {
      async dataset() { return { ok: true, data: { rows: [] } }; },
      async detail(_section, query) {
        seen.push(query.locale);
        return { ok: true, data: { items: [] } };
      },
      hasDataset: () => false,
      hasDetail: () => true,
    };
    const sources = builtinEventSources(() => reads);
    const detail = sources.find((source) => source.id === 'dsh-invest:detail');
    await detail!.search({
      spec: spec({ locale: 'en' }),
      since: '2026-11-01T00:00:00.000Z',
      signal: new AbortController().signal,
    });
    expect(seen).toEqual(['en', 'en']);
  });

  it('巨潮全文检索只保留 subjects 里的代码', async () => {
    const sources = builtinEventSources(() => readsOf({
      'cninfo:announcement-search': {
        rows: [
          { id: '1', ticker: '600519', name: '贵州茅台', title: '业绩预增', publishedAt: '2026-11-02' },
          { id: '2', ticker: '000001', name: '平安银行', title: '业绩预增', publishedAt: '2026-11-02' },
        ],
      },
    }));
    const cninfo = sources.find((source) => source.id === 'cninfo:announcement-search');
    const found = await cninfo!.search({ spec: spec(), since: '2026-11-01T00:00:00.000Z', signal: new AbortController().signal });
    expect(found.map((one) => one.id)).toEqual(['1']);
    expect(found[0]?.subjects).toEqual([{ venue: 'tencent', ticker: '600519' }]);
  });

  it('东财业绩预告只保留 subjects 里的代码', async () => {
    const sources = builtinEventSources(() => readsOf({
      'eastmoney:earnings-forecast': {
        rows: [
          { ticker: '600519', name: '贵州茅台', noticeDate: '2026-11-02', forecastType: '预增', indicator: '净利润' },
          { ticker: '000001', name: '平安银行', noticeDate: '2026-11-02', forecastType: '预增', indicator: '净利润' },
        ],
      },
    }));
    const eastmoney = sources.find((source) => source.id === 'eastmoney:events');
    const found = await eastmoney!.search({ spec: spec(), since: '2026-11-01T00:00:00.000Z', signal: new AbortController().signal });
    expect(found.some((one) => one.title.includes('600519'))).toBe(true);
    expect(found.some((one) => one.title.includes('000001'))).toBe(false);
    expect(found[0]?.subjects).toEqual([{ venue: 'tencent', ticker: '600519' }]);
  });

  it('全市场订阅的业绩预告不带来源标的', async () => {
    const sources = builtinEventSources(() => readsOf({
      'eastmoney:earnings-forecast': {
        rows: [{ ticker: '600519', name: '贵州茅台', noticeDate: '2026-11-02', forecastType: '预增', indicator: '净利润' }],
      },
    }));
    const eastmoney = sources.find((source) => source.id === 'eastmoney:events');
    const found = await eastmoney!.search({
      spec: spec({ subjects: undefined }),
      since: '2026-11-01T00:00:00.000Z',
      signal: new AbortController().signal,
    });
    expect(found).toHaveLength(1);
    expect(found[0]?.subjects).toBeUndefined();
  });
});
