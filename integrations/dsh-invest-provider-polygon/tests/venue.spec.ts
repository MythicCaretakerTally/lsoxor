// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { EgressPort, HistoryQuery } from 'dsh-invest';
import { createTokenGate } from '../src/host/gate.ts';
import { polygonHistoryFacet } from '../src/host/venue.ts';

const NOW = Date.UTC(2026, 10, 25, 12);
const openGate = createTokenGate({ limit: 100, windowMs: 60_000, now: () => 0, waitMs: 0 });

function body(count: number): unknown {
  const results = [];
  for (let index = 0; index < count; index += 1) {
    const t = NOW - (count - 1 - index) * 60_000;
    results.push({ t, o: 100 + index, h: 101 + index, l: 99 + index, c: 100.5 + index, v: 10 });
  }
  return { resultsCount: count, results };
}

function portOf(respond: () => { status: number; body: unknown }) {
  const calls: string[] = [];
  return {
    calls,
    port: {
      async fetchJson(url: string) {
        calls.push(url);
        return respond();
      },
    } as EgressPort,
  };
}

const query = (symbol = 'AAPL', timeframe: HistoryQuery['series']['timeframe'] = '1m'): HistoryQuery => ({
  series: { venue: 'polygon', family: 'stock', symbol, timeframe },
  from: NOW - 3_600_000,
  to: NOW,
  limit: 2,
});

const auth = { resolve: async (supplied?: Readonly<Record<string, string>>) => supplied?.['POLYGON_API_KEY'] ?? 'k' };

describe('polygonHistoryFacet', () => {
  it('留尾部 limit 根', async () => {
    const fake = portOf(() => ({ status: 200, body: body(5) }));
    const page = await polygonHistoryFacet({ auth, gate: openGate, now: () => NOW }).fetch(query(), fake.port);
    expect(page.bars.map((bar) => bar.eventTime)).toEqual([NOW - 60_000, NOW]);
    expect(fake.calls[0]).toContain('/v2/aggs/ticker/AAPL/range/1/minute/');
  });

  it('缺 Key 时给可操作错误', async () => {
    const noKey = { resolve: async () => undefined };
    await expect(polygonHistoryFacet({ auth: noKey, gate: openGate, now: () => NOW }).fetch(query(), portOf(() => ({ status: 200, body: body(1) })).port))
      .rejects.toThrow(/POLYGON_API_KEY/);
  });

  it('错误分类：429 限流、403 无覆盖', () => {
    const facet = polygonHistoryFacet({ auth, gate: openGate, now: () => NOW });
    expect(facet.classifyError!(new Error('HTTP 429'))).toBe('rate-limited');
    expect(facet.classifyError!(new Error('HTTP 403'))).toBe('not-covered');
    expect(facet.classifyError!(new Error('boom'))).toBeUndefined();
  });
});
