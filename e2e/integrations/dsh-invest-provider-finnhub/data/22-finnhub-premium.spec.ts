/** provider 故事：Finnhub 付费档（需要 FINNHUB_API_KEY 且 FINNHUB_PREMIUM=1）。 */
import { expect, test } from '@playwright/test';

test.describe('provider / finnhub premium', () => {
  test('K 线、财报、预期、ETF 持仓、公告搜索与电话会', async ({ page }) => {
    if ((process.env.FINNHUB_API_KEY ?? '') === '') test.skip(true, '需要 FINNHUB_API_KEY');
    if (process.env.FINNHUB_PREMIUM !== '1') test.skip(true, '需要 FINNHUB_PREMIUM=1');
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
      const to = Date.now();
      const from = to - 30 * 86_400_000;
      const list = await dataset('finnhub:transcript-list', { ticker: 'AAPL' });
      const transcriptId = list.body?.data?.transcripts?.[0]?.id;
      return {
        candle: await call(`/dsh-invest/router/history?instrument=finnhub%3AAAPL&timeframe=1d&from=${from}&to=${to}&limit=10`),
        financials: await dataset('finnhub:financials', { ticker: 'AAPL', statement: 'ic', freq: 'annual' }),
        eps: await dataset('finnhub:estimate-eps', { ticker: 'AAPL' }),
        etf: await dataset('finnhub:etf-holdings', { ticker: 'SPY' }),
        search: await dataset('finnhub:global-filings-search', { query: 'artificial intelligence' }),
        list,
        ...(transcriptId === undefined ? {} : { transcript: await dataset('finnhub:transcript', { id: transcriptId }) }),
      };
    });

    expect(result.candle.status).toBe(200);
    expect(result.candle.body.data?.bars?.length).toBeGreaterThan(1);
    for (const key of ['financials', 'eps', 'etf', 'search', 'list'] as const) {
      expect(result[key].status, key).toBe(200);
      expect(result[key].body.ok, key).toBe(true);
    }
    if ('transcript' in result && result.transcript !== undefined) {
      expect(result.transcript.status).toBe(200);
    }
  });
});
