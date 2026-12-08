import { describe, expect, it } from 'vitest';
import { createDatasets } from '../src/host/datasets/factory.ts';
import { newsDatasets } from '../src/host/datasets/news.ts';
import { envAuth, openGate, portOf } from './helpers.ts';

const BASE = 'https://example.test/api/v1';
const providers = () => createDatasets(newsDatasets(), { auth: envAuth('k'), gate: openGate(), base: BASE });
const byId = (id: string) => providers().find((one) => one.id === id)!;
const ctxOf = (params: Record<string, unknown>, port: unknown) => ({ params, port, signal: new AbortController().signal }) as never;

describe('新闻与舆情 dataset', () => {
  it('5 个 id', () => {
    expect(newsDatasets().map((one) => one.id)).toEqual([
      'finnhub:market-news',
      'finnhub:press-releases',
      'finnhub:news-sentiment',
      'finnhub:newsroom',
      'finnhub:social-sentiment',
    ]);
  });

  it('市场新闻要求 category，按 limit 截断', async () => {
    const fake = portOf(() => ({ status: 200, body: Array.from({ length: 5 }, () => ({ headline: 'x' })) }));
    const payload = await byId('finnhub:market-news').read(ctxOf({ category: 'general', limit: 2 }, fake.port));
    expect(fake.calls[0]!.url).toBe(`${BASE}/news?category=general`);
    expect((payload as { rows: unknown[] }).rows).toHaveLength(2);
  });

  it('个股新闻类端点带 symbol 与日期窗口', async () => {
    for (const id of ['finnhub:press-releases', 'finnhub:newsroom', 'finnhub:social-sentiment']) {
      const fake = portOf(() => ({ status: 200, body: [] }));
      await byId(id).read(ctxOf({ ticker: 'AAPL' }, fake.port));
      expect(fake.calls[0]!.url).toContain('symbol=AAPL');
      expect(fake.calls[0]!.url).toMatch(/from=\d{4}-\d{2}-\d{2}/);
    }
  });

  it('新闻情绪单端点', async () => {
    const fake = portOf(() => ({ status: 200, body: { buzz: {} } }));
    await byId('finnhub:news-sentiment').read(ctxOf({ ticker: 'AAPL' }, fake.port));
    expect(fake.calls[0]!.url).toBe(`${BASE}/news-sentiment?symbol=AAPL`);
  });
});
