/**
 * 港股目录：不再复用 A 股排行榜。
 * @module tests/host/trading/hk-catalog
 */

import { describe, expect, it } from 'vitest';
import type { EgressPort } from 'dsh-invest';
import { HK_SEED, tencentHkCatalogFacet } from '../src/host/hk-catalog.ts';
import { tencentManifests } from '../src/shared/manifest.ts';

/** 种子目录不该读上游：出站面被调用就说明实现偷偷发了请求。 */
const NO_EGRESS: EgressPort = {
  fetchJson: async () => { throw new Error('hk catalog must not fetch'); },
};

describe('tencent 港股目录', () => {
  it('投影 hk 前缀的种子列表，且不与 A 股目录共用', async () => {
    const facet = tencentHkCatalogFacet();
    const rows = await facet.list('stock', NO_EGRESS);
    expect(rows.length).toBe(HK_SEED.length);
    expect(rows.every((row) => row.ticker.startsWith('hk'))).toBe(true);
    expect(rows.some((row) => row.ticker === 'hk00700')).toBe(true);
    expect(rows[0]?.description).toBeTypeOf('string');
  });

  it('tencent.hk 的 catalog 是港股列表，不是 A 股排行榜', async () => {
    const hk = tencentManifests().find((one) => one.id === 'tencent.hk');
    const rows = await hk!.facets.catalog!.list('stock', {} as never);
    expect(rows.some((row) => row.ticker === 'hk00700')).toBe(true);
    expect(rows.every((row) => /^hk\d{5}$/.test(row.ticker))).toBe(true);
  });
});
