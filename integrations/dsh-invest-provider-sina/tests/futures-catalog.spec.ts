// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { EgressPort } from 'dsh-invest';
import { sinaFuturesCatalogFacet } from '../src/host/futures-catalog.ts';
import { sinaFuturesAccepts, SINA_FUTURES_SYMBOLS } from '../src/shared/futures.ts';

/** 目录不联网：任何出站调用都算失败。 */
const port: EgressPort = {
  async fetchJson() {
    throw new Error('目录不该发请求');
  },
};

describe('sina.futures 目录', () => {
  it('把每个连续合约列出来，并带上资产类页签的 type', async () => {
    const rows = await sinaFuturesCatalogFacet().list('stock', port);
    expect(rows).toHaveLength(Object.keys(SINA_FUTURES_SYMBOLS).length);
    expect(rows.find((row) => row.ticker === 'au')).toMatchObject({
      type: 'commodity',
      description: expect.stringContaining('沪金'),
    });
    expect(rows.find((row) => row.ticker === 'gc')).toMatchObject({ type: 'commodity' });
    expect(rows.find((row) => row.ticker === 'if')).toMatchObject({ type: 'futures' });
  });

  it('目录里的每个 ticker 都是 history 认的', async () => {
    const rows = await sinaFuturesCatalogFacet().list('stock', port);
    for (const row of rows) expect(sinaFuturesAccepts(row.ticker)).toBe(true);
  });

  it('商品与股指不混在同一个页签', async () => {
    const rows = await sinaFuturesCatalogFacet().list('stock', port);
    const commodity = rows.filter((row) => row.type === 'commodity');
    const futures = rows.filter((row) => row.type === 'futures');
    expect(commodity.length).toBeGreaterThan(0);
    expect(futures.length).toBeGreaterThan(0);
    expect(commodity.some((row) => row.ticker === 'if')).toBe(false);
    expect(futures.some((row) => row.ticker === 'au')).toBe(false);
  });
});
