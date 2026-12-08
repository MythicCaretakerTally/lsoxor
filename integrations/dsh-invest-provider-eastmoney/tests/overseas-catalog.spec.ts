// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import type { EgressPort } from 'dsh-invest';
import { eastmoneyOverseasCatalogFacet, fetchOverseasCatalog } from '../src/host/overseas-catalog.ts';
import { eastmoneyManifests } from '../src/shared/manifest.ts';

function page(rows: readonly { readonly f12: string; readonly f13: number; readonly f14: string }[], total: number) {
  return { rc: 0, data: { total, diff: rows } };
}

function httpOf(pages: readonly unknown[]) {
  const calls: string[] = [];
  const fetchJson = vi.fn(async (url: string) => {
    calls.push(url);
    const body = pages[calls.length - 1];
    if (body === undefined) throw new Error('没有更多页');
    return { status: 200, body };
  });
  return { fetchJson, calls };
}

describe('东方财富港美全量目录', () => {
  it('按页读完并去重', async () => {
    const { fetchJson } = httpOf([
      page([
        { f12: '00700', f13: 128, f14: '腾讯控股' },
        { f12: '09988', f13: 128, f14: '阿里巴巴-W' },
      ], 3),
      page([{ f12: '00700', f13: 128, f14: '腾讯控股' }, { f12: '00388', f13: 128, f14: '香港交易所' }], 3),
      page([], 3),
    ]);
    const rows = await fetchOverseasCatalog('hk', fetchJson, { base: 'https://example.test', pageSize: 2 });
    expect(rows).toEqual([
      { code: '00700', name: '腾讯控股' },
      { code: '09988', name: '阿里巴巴-W' },
      { code: '00388', name: '香港交易所' },
    ]);
  });

  it('丢掉不属于该市场/代码形状的行', async () => {
    const { fetchJson } = httpOf([
      page([
        { f12: 'AAPL', f13: 105, f14: 'Apple' },
        { f12: '00700', f13: 128, f14: '腾讯控股' },
        { f12: 'BAD!', f13: 105, f14: '坏代码' },
      ], 1),
      page([], 1),
    ]);
    const rows = await fetchOverseasCatalog('us', fetchJson, { base: 'https://example.test', pageSize: 10 });
    expect(rows).toEqual([{ code: 'AAPL', name: 'Apple' }]);
  });

  it('facet 映射成 venue 的 ticker/name/type', async () => {
    const { fetchJson } = httpOf([
      page([{ f12: '00700', f13: 128, f14: '腾讯控股' }], 1),
      page([], 1),
    ]);
    const port = { fetchJson } as unknown as EgressPort;
    const manifest = eastmoneyManifests().find((one) => one.id === 'eastmoney.hk.stock')!;
    const rows = await manifest.facets.catalog!.list('stock', port);
    expect(rows).toEqual([{ ticker: '00700', description: '腾讯控股', type: 'stock' }]);
    expect(fetchJson.mock.calls[0]![0]).toContain('m%3A128');
  });

  it('上游 rc 非 0 时抛错', async () => {
    const { fetchJson } = httpOf([{ rc: 102, data: null }]);
    await expect(fetchOverseasCatalog('hk', fetchJson, { base: 'https://example.test' }))
      .rejects.toThrow(/rc=102/);
  });

  it('两个市场用各自的板块过滤器', async () => {
    const hk = httpOf([page([], 1)]).fetchJson;
    const us = httpOf([page([], 1)]).fetchJson;
    await fetchOverseasCatalog('hk', hk, { base: 'https://example.test' });
    await fetchOverseasCatalog('us', us, { base: 'https://example.test' });
    expect(decodeURIComponent(hk.mock.calls[0]![0])).toContain('fs=m:128+t:3');
    expect(decodeURIComponent(us.mock.calls[0]![0])).toContain('fs=m:105,m:106,m:107');
  });

  it('空页立即停，不无限翻页', async () => {
    const { fetchJson, calls } = httpOf([page([], 100)]);
    expect(await fetchOverseasCatalog('hk', fetchJson, { base: 'https://example.test' })).toEqual([]);
    expect(calls).toHaveLength(1);
  });
});
