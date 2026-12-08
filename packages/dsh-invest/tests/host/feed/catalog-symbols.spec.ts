// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { createHostFeed, type Venue } from '../../../src/host/feed/index.ts';

const venue: Venue = {
  id: 'sse',
  provider: 'sse',
  timeframes: ['1d'],
  maxLimit: 5000,
  markets: ['etf'],
  notCoveredStatus: [],
  accepts: () => true,
  symbolsRequest: () => ({ url: 'https://example.test/symbols' }),
  parseSymbols: () => [{ ticker: 'UPSTREAM' }],
};

describe('catalogSymbols', () => {
  it('有目录快照时不打上游，并保留 market 轴', async () => {
    let calls = 0;
    const feed = createHostFeed({
      fetchJson: async () => { calls += 1; return { status: 200, body: {} }; },
      venues: [venue],
      catalogSymbols: async () => ({
        asOf: 42,
        symbols: [{ ticker: '510050', market: 'etf', description: '50ETF' }],
      }),
    });
    const result = await feed.symbols('sse');
    expect(calls).toBe(0);
    expect(result.asOf).toBe(42);
    expect(result.symbols[0]).toMatchObject({ ticker: '510050', market: 'etf' });
  });

  it('没有快照时回落旧路径', async () => {
    let calls = 0;
    const feed = createHostFeed({
      fetchJson: async () => { calls += 1; return { status: 200, body: {} }; },
      venues: [venue],
      catalogSymbols: async () => undefined,
    });
    expect((await feed.symbols('sse')).symbols[0]?.ticker).toBe('UPSTREAM');
    expect(calls).toBe(1);
  });
});
