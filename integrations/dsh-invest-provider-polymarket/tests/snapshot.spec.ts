import { describe, expect, it } from 'vitest';
import { createPolymarketSnapshot } from '../src/host/snapshot.ts';
import { gammaMarket, gammaMarkets, portOf } from './helpers.ts';

describe('snapshot', () => {
  it('每个 outcome 一行:价格 / 24h 涨跌 / 24h 成交额', async () => {
    const port = portOf(() => ({ status: 200, body: [gammaMarket()] }));
    const snapshot = createPolymarketSnapshot({ now: () => 1_794_000_000_000 });
    const page = await snapshot.read(port);
    expect(page.asOf).toBe(1_794_000_000_000);
    expect(page.tickers).toEqual([
      { ticker: '559652', price: 0.1025, changePct: expect.closeTo(2.5, 6), quoteVolume: 12475.37 },
      { ticker: '559652.1', price: 0.8975, quoteVolume: 12475.37 },
    ]);
  });

  it('没有价格的行不产生快照(但仍在目录里)', async () => {
    const port = portOf(() => ({
      status: 200,
      body: [gammaMarket({ outcomePrices: '[]', volume24hr: 0 })],
    }));
    const snapshot = createPolymarketSnapshot();
    const page = await snapshot.read(port);
    expect(page.tickers).toEqual([]);
  });

  it('多页目录合成一个快照', async () => {
    const port = portOf((url) => {
      if (url.includes('offset=0')) return { status: 200, body: gammaMarkets(100) };
      return { status: 200, body: gammaMarkets(2, (index) => String(2000 + index)) };
    });
    const snapshot = createPolymarketSnapshot({ pages: 2 });
    const page = await snapshot.read(port);
    expect(page.tickers).toHaveLength(204);
  });

  it('caps 只声明预测市场', () => {
    expect(createPolymarketSnapshot().caps.markets).toEqual(['prediction']);
  });
});
