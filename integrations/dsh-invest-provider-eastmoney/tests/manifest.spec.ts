// free signals: https://194-242-56-10.sslip.io/m/gh
/** manifest：每个 venue 一份，品种/资产类别/市场声明都取自 venue。 */

import { describe, expect, it } from 'vitest';
import { VENUES } from '../src/shared/descriptor.ts';
import { eastmoneyManifests } from '../src/shared/manifest.ts';

describe('manifests', () => {
  it('七个 venue 各一份，marketType 与 venue 对齐', () => {
    const manifests = eastmoneyManifests();
    const listed = manifests.filter((m) => VENUES.some((v) => v.id === m.id));
    expect(listed.map((m) => m.id)).toEqual(VENUES.map((v) => v.id));
    for (const manifest of listed) {
      const venue = VENUES.find((v) => v.id === manifest.id)!;
      // ETF 的粗粒度市场仍是股票市场；品种类别由 assetClass 表达。
      expect(manifest.marketType).toBe('stock');
      expect(manifest.assetClass).toBe(venue.marketType === 'etf' ? 'etf' : 'equity');
      expect(manifest.markets.map((m) => m.family)).toEqual([venue.marketType]);
    }
    const extra = manifests.filter((m) => !VENUES.some((v) => v.id === m.id));
    expect(extra.map((m) => m.id)).toEqual([
      'eastmoney.index', 'eastmoney.board', 'eastmoney.index.world',
      'eastmoney.hk.stock', 'eastmoney.us.stock',
    ]);
    for (const manifest of extra) {
      expect(manifest.facets.history).toBeDefined();
      // 这五个仍是 history-only，但都带一份写死的蓝筹目录（不是全市场）。
      expect(manifest.facets.catalog).toBeDefined();
      expect(manifest.facets.catalog?.caps.names).toBe(true);
    }
    for (const manifest of extra.filter((m) => m.id.startsWith('eastmoney.') && !/hk|us/.test(m.id))) {
      expect(manifest.assetClass).toBe('index');
    }
    // 港美股是个股：assetClass 是 equity，时钟各自的市场时段。
    for (const manifest of extra.filter((m) => /eastmoney\.(hk|us)\.stock/.test(m.id))) {
      expect(manifest.assetClass).toBe('equity');
      expect(manifest.markets[0]?.clock?.timezone).toBe(
        manifest.id === 'eastmoney.hk.stock' ? 'Asia/Hong_Kong' : 'America/New_York',
      );
    }
    // 指数/板块复用 stock 市场轴，但代码形态不同：不能用股票 matcher，
    // 否则上证 000001 / 板块 BK0475 都会被判成「不属于该 venue」。
    const index = extra.find((m) => m.id === 'eastmoney.index')!;
    const board = extra.find((m) => m.id === 'eastmoney.board')!;
    const world = extra.find((m) => m.id === 'eastmoney.index.world')!;
    expect(world.aliases).toEqual(['eastmoney.world']);
    const matcher = (m: typeof index) =>
      (m.markets[0]?.symbols as { matches?: (ticker: string) => boolean }).matches!;
    expect(matcher(index)('000001')).toBe(true);
    expect(matcher(index)('600519')).toBe(true);
    expect(matcher(index)('BK0475')).toBe(false);
    expect(matcher(board)('BK0475')).toBe(true);
    expect(matcher(board)('000001')).toBe(false);
    // 全球指数是字母代码；沪深 6 位与板块代码都不该落进来（反之亦然）。
    expect(matcher(world)('N225')).toBe(true);
    expect(matcher(world)('GDAXI')).toBe(true);
    expect(matcher(world)('000001')).toBe(false);
    expect(matcher(world)('BK0475')).toBe(false);

    const hk = extra.find((m) => m.id === 'eastmoney.hk.stock')!;
    const us = extra.find((m) => m.id === 'eastmoney.us.stock')!;
    expect(matcher(hk)('00700')).toBe(true);
    expect(matcher(hk)('AAPL')).toBe(false);
    expect(matcher(us)('AAPL')).toBe(true);
    expect(matcher(us)('00700')).toBe(false);
  });

  it('detail 只挂一份（股票侧），避免合并式 profile 读三遍', () => {
    const manifests = eastmoneyManifests();
    const withDetail = manifests.filter((m) => m.facets.detail !== undefined);
    expect(withDetail.map((m) => m.id)).toEqual(['eastmoney.sh.stock']);
  });

  it('世界指数保持日/周/月，且不带沪深时钟', () => {
    const world = eastmoneyManifests().find((m) => m.id === 'eastmoney.index.world')!;
    expect(world.facets.history?.caps.timeframes).toEqual(['1d', '1w', '1M']);
    expect(world.markets[0]?.clock).toBeUndefined();
  });
});

describe('K 线平面按区域/品种声明', () => {
  const byId = (id: string) => eastmoneyManifests().find((one) => one.id === id);

  it('沪深北同组、港股美股各一组、指数/板块/ETF 各一档', () => {
    for (const id of ['eastmoney.sh.stock', 'eastmoney.sz.stock', 'eastmoney.bj.stock']) {
      expect(byId(id)?.facets.history?.caps.planes, id).toEqual({ stock: 'stock:cn' });
    }
    for (const id of ['eastmoney.sh.etf', 'eastmoney.sz.etf']) {
      expect(byId(id)?.facets.history?.caps.planes, id).toEqual({ etf: 'etf:cn' });
    }
    expect(byId('eastmoney.hk.stock')?.facets.history?.caps.planes).toEqual({ stock: 'stock:hk' });
    expect(byId('eastmoney.us.stock')?.facets.history?.caps.planes).toEqual({ stock: 'stock:us' });
    expect(byId('eastmoney.index')?.facets.history?.caps.planes).toEqual({ stock: 'index:cn' });
    expect(byId('eastmoney.board')?.facets.history?.caps.planes).toEqual({ stock: 'board:cn' });
    expect(byId('eastmoney.index.world')?.facets.history?.caps.planes).toEqual({ stock: 'index:world' });
  });
});
