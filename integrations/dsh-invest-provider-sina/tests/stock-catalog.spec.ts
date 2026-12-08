// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `sina.cn` 的 A 股目录：只收 sh/sz，名字/类型/minTick。
 */

import { describe, expect, it } from 'vitest';
import type { EgressPort } from 'dsh-invest';
import {
  sinaEtfCatalogFacet,
  sinaIndexCatalogFacet,
  sinaStockCatalogFacet,
} from '../src/host/stock-catalog.ts';
import { sinaEtfAccepts, sinaIndexAccepts } from '../src/shared/stock.ts';

function fakePort(body: unknown) {
  const urls: string[] = [];
  return {
    urls,
    port: {
      async fetchJson(url: string) {
        urls.push(url);
        return { status: 200, body };
      },
    } as EgressPort,
  };
}

describe('sina.cn stock catalog', () => {
  it('读 hs_a，只留 sh/sz，带名字与 equity', async () => {
    const fake = fakePort([
      { symbol: 'sh600519', name: '贵州茅台', code: '600519' },
      { symbol: 'sz000001', name: '平安银行', code: '000001' },
      { symbol: 'bj920000', name: '安徽凤凰', code: '920000' },
    ]);
    const rows = await sinaStockCatalogFacet().list('stock' as never, fake.port);
    expect(fake.urls[0]).toContain('node=hs_a');
    expect(rows.map((row) => row.ticker)).toEqual(['sh600519', 'sz000001']);
    expect(rows[0]).toMatchObject({ description: '贵州茅台', type: 'equity', mintick: 0.01 });
  });

  it('坏响应抛错', async () => {
    const port = { async fetchJson() { return { status: 502, body: '' }; } } as EgressPort;
    await expect(sinaStockCatalogFacet().list('stock' as never, port)).rejects.toThrow(/HTTP 502/);
  });
});

describe('sina.cn ETF / 指数目录', () => {
  it('ETF 读 etf_hq_fund，只留 ETF 代码', async () => {
    const fake = fakePort([
      { symbol: 'sh510300', name: '300ETF' },
      { symbol: 'sz159915', name: '创业板ETF' },
      { symbol: 'sh600519', name: '贵州茅台' },
    ]);
    const rows = await sinaEtfCatalogFacet().list('etf' as never, fake.port);
    expect(fake.urls[0]).toContain('node=etf_hq_fund');
    expect(rows.map((row) => row.ticker)).toEqual(['sh510300', 'sz159915']);
    expect(rows[0]).toMatchObject({ description: '300ETF', type: 'etf' });
  });

  it('指数目录是静态种子', async () => {
    const rows = await sinaIndexCatalogFacet().list('stock' as never, fakePort(null).port);
    expect(rows.map((row) => row.ticker)).toEqual(expect.arrayContaining(['sh000001', 'sh000300', 'sz399001']));
    expect(rows.every((row) => row.type === 'index')).toBe(true);
  });

  it('ETF / 指数谓词互斥，也不吞股票', () => {
    expect(sinaEtfAccepts('sh510300')).toBe(true);
    expect(sinaEtfAccepts('sz159915')).toBe(true);
    expect(sinaEtfAccepts('sh600519')).toBe(false);
    expect(sinaEtfAccepts('sh000300')).toBe(false);
    expect(sinaIndexAccepts('sh000300')).toBe(true);
    expect(sinaIndexAccepts('sz399001')).toBe(true);
    expect(sinaIndexAccepts('sz000001')).toBe(false);
    expect(sinaIndexAccepts('sh510300')).toBe(false);
  });
});
