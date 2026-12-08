// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { createPolymarketCatalog, fetchMarketRows } from '../src/host/catalog.ts';
import { PolymarketError } from '../src/host/errors.ts';
import { createPolymarketHistory } from '../src/host/history.ts';
import { createTokenResolver } from '../src/host/tokens.ts';
import { gammaMarket, gammaMarkets, portOf, pricePoints, queryOf } from './helpers.ts';

/**
 * 造 Gamma 列表的假出站面:按 `offset` 返回对应页。
 * @param pages - 每页的原始记录数。
 */
function listPort(pages: readonly (readonly Record<string, unknown>[])[]) {
  return portOf((url) => {
    if (url.includes('/markets?')) {
      const offset = Number(queryOf(url, 'offset') ?? 0);
      const page = pages[offset / 100];
      return { status: 200, body: page ?? [] };
    }
    // 历史面:空序列足够(这个用例只关心「有没有再打 Gamma」)。
    return { status: 200, body: { history: [] } };
  });
}

describe('目录', () => {
  it('按页读,短页就停;一个 outcome 一行', async () => {
    const port = listPort([gammaMarkets(100), gammaMarkets(3, (index) => String(9000 + index))]);
    const rows = await fetchMarketRows(port, { pages: 2 });
    expect(rows).toHaveLength(206);
    expect(port.calls).toHaveLength(2);
    expect(port.calls[0]).toContain('offset=0');
    expect(port.calls[1]).toContain('offset=100');
    // 目录按上游顺序(24h 成交额降序);ticker 稳定且能往返。
    expect(rows[0]!.ticker).toBe('1000');
    expect(rows[1]!.ticker).toBe('1000.1');
  });

  it('已关闭 / 不可交易的市场不进目录', async () => {
    const market = gammaMarket({ id: '7' });
    const port = listPort([[market, gammaMarket({ id: '8', closed: true }), gammaMarket({ id: '9', acceptingOrders: false })]]);
    const rows = await fetchMarketRows(port, { pages: 1 });
    expect(rows.map((row) => row.marketId)).toEqual(['7', '7']);
  });

  it('429 让整次枚举失败(不返回半份目录)', async () => {
    const port = portOf(() => ({ status: 429, body: { error: 'slow down' } }));
    const error = await fetchMarketRows(port, { pages: 1 }).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(PolymarketError);
    expect((error as PolymarketError).code).toBe('rate-limited');
  });

  it('列表形状不符时折成 upstream-error 并点名页码', async () => {
    const port = portOf(() => ({ status: 200, body: { error: 'blocked' } }));
    const error = await fetchMarketRows(port, { pages: 1 }).catch((reason: unknown) => reason);
    expect((error as PolymarketError).code).toBe('upstream-error');
    expect((error as Error).message).toContain('第 1 页');
  });
});

describe('目录与历史的 token 缓存', () => {
  it('目录读到的 token 被历史直接复用(不再回查 Gamma)', async () => {
    const points = pricePoints(1794000000, 1794003600, 60);
    const port = portOf((url) => {
      if (url.includes('/events/keyset')) {
        return { status: 200, body: { events: [{ id: 'e1', title: 'E', markets: [gammaMarket()] }] } };
      }
      if (url.includes('/prices-history')) {
        const start = Number(queryOf(url, 'startTs') ?? 0);
        const end = Number(queryOf(url, 'endTs') ?? 0);
        return { status: 200, body: { history: points.filter((one) => one.t >= start && one.t <= end) } };
      }
      return { status: 404, body: null };
    });
    const resolver = createTokenResolver();
    const catalog = createPolymarketCatalog({ resolver });
    const history = createPolymarketHistory({ resolver });

    await catalog.list('prediction', port);
    await history.fetch({
      series: { venue: 'polymarket', family: 'prediction', symbol: '559652', timeframe: '1h' },
      from: 1794000000_000,
      to: 1794003600_000,
      limit: 100,
    }, port);

    expect(port.calls.filter((url) => url.includes('/markets/')).length).toBe(0);
  });
});
