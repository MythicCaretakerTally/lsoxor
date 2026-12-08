// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { EgressPort, HistoryQuery } from 'dsh-invest';
import { createTokenGate } from '../src/host/gate.ts';
import { tiingoHistoryFacet } from '../src/host/venue.ts';

const NOW = Date.UTC(2026, 10, 25, 12);
const openGate = createTokenGate({ limit: 100, windowMs: 60_000, now: () => 0, waitMs: 0 });
const auth = { headers: (supplied?: Readonly<Record<string, string>>) => ({ Authorization: `Token ${supplied?.['TIINGO_API_KEY'] ?? 'k'}` }) };

function body(count: number): unknown {
  const rows = [];
  for (let index = 0; index < count; index += 1) {
    rows.push({
      date: new Date(NOW - (count - 1 - index) * 60_000).toISOString(),
      open: 100, high: 101, low: 99, close: 100.5, volume: 10,
    });
  }
  return rows;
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

const query = (symbol = 'AAPL', timeframe: HistoryQuery['series']['timeframe'] = '5m'): HistoryQuery => ({
  series: { venue: 'tiingo', family: 'stock', symbol, timeframe },
  from: NOW - 3_600_000,
  to: NOW,
  limit: 2,
});

describe('tiingoHistoryFacet', () => {
  it('带 Token header，留尾部 limit 根', async () => {
    const fake = portOf(() => ({ status: 200, body: body(5) }));
    const page = await tiingoHistoryFacet({ auth, gate: openGate, now: () => NOW }).fetch(query(), fake.port);
    expect(page.bars.map((bar) => bar.eventTime)).toEqual([NOW - 60_000, NOW]);
    expect(fake.calls[0]!.headers?.['Authorization']).toBe('Token k');
  });

  it('凭据接缝里有 Key 时用它（工作区 .env / 官方凭据域），不必落到环境变量', async () => {
    const fake = portOf(() => ({ status: 200, body: body(2) }));
    const seam = {
      resolve: async (ref: string) => (ref === 'TIINGO_API_KEY' ? { value: 'seam-key', source: 'workspace-env' } : undefined),
    } as never;
    await tiingoHistoryFacet({ auth, gate: openGate, now: () => NOW, credentials: () => seam }).fetch(query(), fake.port);
    expect(fake.calls[0]!.headers?.['Authorization']).toBe('Token seam-key');
  });

  it('缺 Key 时给可操作错误', async () => {
    const none = { headers: () => undefined };
    await expect(tiingoHistoryFacet({ auth: none, gate: openGate, now: () => NOW }).fetch(query(), portOf(() => ({ status: 200, body: body(1) })).port))
      .rejects.toThrow(/TIINGO_API_KEY/);
  });

  it('错误分类', () => {
    const facet = tiingoHistoryFacet({ auth, gate: openGate, now: () => NOW });
    expect(facet.classifyError!(new Error('HTTP 429'))).toBe('rate-limited');
    expect(facet.classifyError!(new Error('HTTP 401'))).toBe('not-covered');
  });
});
