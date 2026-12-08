import { describe, expect, it } from 'vitest';
import { fetchCatalogRows, symbolRowsOfMarket } from '../src/host/catalog.ts';
import { ADDRESS, MARKET, fakePort } from './helpers.ts';
import { parseMarket } from '../src/host/parse.ts';

describe('fortytwo catalog', () => {
  it('一个市场展开成每个结果代币一行', () => {
    const market = parseMarket(MARKET)!;
    const rows = symbolRowsOfMarket(market);
    expect(rows.map((row) => row.ticker)).toEqual([
      `${ADDRESS}.1`,
      `${ADDRESS}.2`,
      `${ADDRESS}.4`,
    ]);
    expect(rows[1]).toMatchObject({
      description: '2026 World Cup Winner ? · Argentina',
      type: 'prediction',
      status: 'trading',
      price: 0.034692,
      volume: 200,
    });
  });

  it('读一页、hasMore=false 即停', async () => {
    const port = fakePort(() => ({
      status: 200,
      body: { data: [MARKET], pagination: { hasMore: false, totalResults: 1 } },
    }));
    const rows = await fetchCatalogRows(port, { base: 'https://example.test/' });
    expect(rows).toHaveLength(3);
    expect(port.calls).toHaveLength(1);
    expect(port.calls[0]?.url).toContain('/api/v1/markets?');
    expect(port.calls[0]?.url).toContain('status=live');
  });

  it('非 200 抛出带错误码的异常', async () => {
    const port = fakePort(() => ({ status: 429, body: { message: 'slow down' } }));
    await expect(fetchCatalogRows(port, { base: 'https://example.test/' })).rejects.toMatchObject({ code: 'rate-limited' });
  });
});
