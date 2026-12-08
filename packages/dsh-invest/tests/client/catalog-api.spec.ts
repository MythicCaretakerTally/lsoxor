// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `/catalog/symbol` 客户端：只读、best-effort，404/坏 JSON 都返回 undefined。
 */

import { describe, expect, it, vi } from 'vitest';
import { createCatalogApi } from '../../src/client/catalog-api.ts';

function response(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

describe('createCatalogApi', () => {
  it('按 venue/ticker 查询并只收词表里的 assetClass', async () => {
    const fetchMock = vi.fn(async (_input: string, _init?: RequestInit) => response(200, { assetClass: 'index', market: 'spot' }));
    const api = createCatalogApi({ fetch: fetchMock });
    await expect(api.symbol('tencent', '000001')).resolves.toEqual({ assetClass: 'index', market: 'spot' });
    const url = String(fetchMock.mock.calls[0]?.[0]);
    expect(url).toContain('/dsh-invest/catalog/symbol?');
    expect(url).toContain('venue=tencent');
    expect(url).toContain('ticker=000001');
  });

  it('把 market 一起送给宿主（多市场 venue 靠它消歧）', async () => {
    const fetchMock = vi.fn(async (_input: string, _init?: RequestInit) => response(200, { assetClass: 'equity', market: 'stock' }));
    const api = createCatalogApi({ fetch: fetchMock });
    await expect(api.symbol('tencent', '600519', 'stock')).resolves.toEqual({ assetClass: 'equity', market: 'stock' });
    const url = String(fetchMock.mock.calls[0]?.[0]);
    expect(url).toContain('market=stock');
  });

  it('404、非 2xx、坏 JSON、网络错误都退成 undefined', async () => {
    await expect(createCatalogApi({ fetch: async () => response(404, { code: 'not-found' }) }).symbol('x', 'y'))
      .resolves.toBeUndefined();
    await expect(createCatalogApi({ fetch: async () => response(500, {}) }).symbol('x', 'y'))
      .resolves.toBeUndefined();
    await expect(createCatalogApi({ fetch: async () => response(200, 'nope') }).symbol('x', 'y'))
      .resolves.toBeUndefined();
    await expect(createCatalogApi({ fetch: async () => { throw new Error('offline'); } }).symbol('x', 'y'))
      .resolves.toBeUndefined();
  });

  it('未知 assetClass 不写进结果', async () => {
    const api = createCatalogApi({ fetch: async () => response(200, { assetClass: 'stock', market: 'spot' }) });
    await expect(api.symbol('x', 'y')).resolves.toEqual({ market: 'spot' });
  });

  it('带回目录里的展示名，空白名算没有', async () => {
    await expect(createCatalogApi({ fetch: async () => response(200, { name: ' 沪深300ETF ' }) }).symbol('sse', '510300'))
      .resolves.toEqual({ name: '沪深300ETF' });
    await expect(createCatalogApi({ fetch: async () => response(200, { name: '   ' }) }).symbol('sse', '510300'))
      .resolves.toEqual({});
  });
});
