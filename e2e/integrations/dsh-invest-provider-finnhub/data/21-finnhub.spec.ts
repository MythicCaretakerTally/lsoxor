// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/** provider 故事：Finnhub 免费档（需要 FINNHUB_API_KEY，否则跳过）。 */
import { expect, test } from '@playwright/test';

test.describe('provider / finnhub', () => {
  test('目录、报价、简况、新闻与免费 dataset 都取得到数', async ({ page }) => {
    if ((process.env.FINNHUB_API_KEY ?? '') === '') test.skip(true, '需要 FINNHUB_API_KEY');
    const base = process.env.DSH_E2E_URL;
    if (base === undefined || base === '') throw new Error('DSH_E2E_URL is not set');
    await page.goto(base, { waitUntil: 'domcontentloaded' });

    const result = await page.evaluate(async () => {
      const call = async (url: string) => {
        const response = await fetch(url);
        return { status: response.status, body: await response.json().catch(() => ({})) } as { status: number; body: any };
      };
      const dataset = (id: string, params: Record<string, unknown>) =>
        call(`/dsh-invest/datasets/${encodeURIComponent(id)}?params=${encodeURIComponent(JSON.stringify(params))}`);
      return {
        symbols: await call('/dsh-invest/data/finnhub/symbols?limit=5'),
        quote: await call('/dsh-invest/router/quote?venue=finnhub&ticker=AAPL'),
        profile: await call('/dsh-invest/detail/finnhub/AAPL/profile'),
        news: await call('/dsh-invest/detail/finnhub/AAPL/news'),
        earnings: await dataset('finnhub:earnings-surprises', { ticker: 'AAPL' }),
        peers: await dataset('finnhub:peers', { ticker: 'AAPL' }),
        metrics: await dataset('finnhub:company-metrics', { ticker: 'AAPL' }),
        filings: await dataset('finnhub:filings', { ticker: 'AAPL' }),
        status: await dataset('finnhub:market-status', {}),
        forex: await dataset('finnhub:forex-exchanges', {}),
        countries: await dataset('finnhub:countries', {}),
      };
    });

    expect(result.symbols.status).toBe(200);
    expect(Array.isArray(result.symbols.body.symbols) ? result.symbols.body.symbols.length : 0).toBeGreaterThan(0);
    expect(result.quote.status).toBe(200);
    expect(result.quote.body.data?.venue).toBe('finnhub');
    expect(result.quote.body.data?.ticker?.price).toBeGreaterThan(0);
    expect(result.profile.status).toBe(200);
    expect(result.profile.body.ok).toBe(true);
    expect(result.news.status).toBe(200);
    expect(result.news.body.ok).toBe(true);
    for (const key of ['earnings', 'peers', 'metrics', 'filings', 'status', 'forex', 'countries'] as const) {
      expect(result[key].status, key).toBe(200);
      expect(result[key].body.ok, key).toBe(true);
    }
    expect(result.earnings.body.data?.rows?.length).toBeGreaterThan(0);
    expect(result.peers.body.data?.rows?.length).toBeGreaterThan(0);
    expect(result.forex.body.data?.rows?.length).toBeGreaterThan(0);
  });
});
