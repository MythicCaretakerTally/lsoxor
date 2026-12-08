// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { EgressPort, HistoryQuery } from 'dsh-invest';
import { createTokenGate } from '../src/host/gate.ts';
import { twelveHistoryFacet } from '../src/host/venue.ts';

const NOW = Date.UTC(2026, 10, 25, 12);
const openGate = createTokenGate({ limit: 100, windowMs: 60_000, now: () => 0, waitMs: 0 });
const auth = { resolve: async (supplied?: Readonly<Record<string, string>>) => supplied?.['TWELVEDATA_API_KEY'] ?? 'k' };

function body(count: number): unknown {
  const values = [];
  for (let index = 0; index < count; index += 1) {
    values.push({
      datetime: new Date(NOW - (count - 1 - index) * 60_000).toISOString().slice(0, 19).replace('T', ' '),
      open: '100', high: '101', low: '99', close: '100.5', volume: '10',
    });
  }
  return { status: 'ok', values };
}

function portOf(respond: () => { status: number; body: unknown }) {
  const calls: string[] = [];
  return {
    calls,
    port: { async fetchJson(url: string) { calls.push(url); return respond(); } } as EgressPort,
  };
}

const query = (symbol = 'AAPL', timeframe: HistoryQuery['series']['timeframe'] = '1m'): HistoryQuery => ({
  series: { venue: 'twelvedata', family: 'stock', symbol, timeframe },
  from: NOW - 3_600_000,
  to: NOW,
  limit: 2,
});

describe('twelveHistoryFacet', () => {
  it('留尾部 limit 根', async () => {
    const fake = portOf(() => ({ status: 200, body: body(5) }));
    const page = await twelveHistoryFacet({ auth, gate: openGate, now: () => NOW }).fetch(query(), fake.port);
    expect(page.bars.map((bar) => bar.eventTime)).toEqual([NOW - 60_000, NOW]);
    expect(fake.calls[0]).toContain('/time_series?');
  });

  it('缺 Key 时给可操作错误', async () => {
    const noKey = { resolve: async () => undefined };
    await expect(twelveHistoryFacet({ auth: noKey, gate: openGate, now: () => NOW }).fetch(query(), portOf(() => ({ status: 200, body: body(1) })).port))
      .rejects.toThrow(/TWELVEDATA_API_KEY/);
  });

  it('错误分类', () => {
    const facet = twelveHistoryFacet({ auth, gate: openGate, now: () => NOW });
    expect(facet.classifyError!(new Error('HTTP 429'))).toBe('rate-limited');
    expect(facet.classifyError!(new Error('HTTP 403'))).toBe('not-covered');
  });
});
