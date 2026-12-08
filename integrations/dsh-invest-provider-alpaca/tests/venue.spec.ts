// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { EgressPort, HistoryQuery } from 'dsh-invest';
import { alpacaHistoryFacet } from '../src/host/venue.ts';

const NOW = Date.UTC(2026, 10, 25, 12);

function body(count: number): unknown {
  const bars = [];
  for (let index = 0; index < count; index += 1) {
    bars.push({
      t: new Date(NOW - (count - 1 - index) * 60_000).toISOString(),
      o: 100, h: 101, l: 99, c: 100.5, v: 10,
    });
  }
  return { symbol: 'AAPL', bars };
}

function portOf(respond: () => { status: number; body: unknown }) {
  const calls: { url: string; headers?: Record<string, string> }[] = [];
  return {
    calls,
    port: {
      async fetchJson(url: string, init?: { headers?: Record<string, string> }) {
        calls.push({ url, ...(init?.headers === undefined ? {} : { headers: { ...init.headers } }) });
        return respond();
      },
    } as EgressPort,
  };
}

const query = (symbol = 'AAPL', timeframe: HistoryQuery['series']['timeframe'] = '1m'): HistoryQuery => ({
  series: { venue: 'alpaca', family: 'stock', symbol, timeframe },
  from: NOW - 3_600_000,
  to: NOW,
  limit: 2,
});

const auth = {
  headers: (supplied?: Readonly<Record<string, string>>) => ({
    'APCA-API-KEY-ID': supplied?.['APCA_API_KEY_ID'] ?? 'id',
    'APCA-API-SECRET-KEY': supplied?.['APCA_API_SECRET_KEY'] ?? 'secret',
  }),
};

describe('alpacaHistoryFacet', () => {
  it('带双 header，留尾部 limit 根', async () => {
    const fake = portOf(() => ({ status: 200, body: body(5) }));
    const page = await alpacaHistoryFacet({ auth, now: () => NOW }).fetch(query(), fake.port);
    expect(page.bars.map((bar) => bar.eventTime)).toEqual([NOW - 60_000, NOW]);
    expect(fake.calls[0]!.headers?.['APCA-API-KEY-ID']).toBe('id');
    expect(fake.calls[0]!.headers?.['APCA-API-SECRET-KEY']).toBe('secret');
  });

  it('缺凭据时给可操作错误', async () => {
    const none = { headers: () => undefined };
    await expect(alpacaHistoryFacet({ auth: none, now: () => NOW }).fetch(query(), portOf(() => ({ status: 200, body: body(1) })).port))
      .rejects.toThrow(/APCA_API_KEY_ID/);
  });

  it('错误分类', () => {
    const facet = alpacaHistoryFacet({ auth, now: () => NOW });
    expect(facet.classifyError!(new Error('HTTP 429'))).toBe('rate-limited');
    expect(facet.classifyError!(new Error('HTTP 403'))).toBe('not-covered');
  });
});
