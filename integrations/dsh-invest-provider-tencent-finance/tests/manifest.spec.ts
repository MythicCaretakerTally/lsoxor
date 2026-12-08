// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { tencentManifests } from '../src/shared/manifest.ts';

/*
 * 行情路由按 `VENUE:TICKER` 读历史；多市场 venue 的 ticker 不带市场前缀时，
 * 核心只能用 `defaultMarket` 补那一段（`host/invest/directory.ts` 的
 * `marketOfRead`）。缺了它，裸 `tencent:000002` 会被判成 no-timeframe，
 * 图表页整张空白 —— 2026-11-21 加 ETF 市场时踩过。
 */
describe('tencent manifest 的市场轴', () => {
  it('多市场的行情 venue 声明 defaultMarket，且它是已声明的市场', () => {
    for (const manifest of tencentManifests()) {
      const readsData = manifest.facets.history !== undefined || manifest.facets.snapshot !== undefined;
      if (!readsData || manifest.markets.length <= 1) continue;
      expect(
        manifest.defaultMarket,
        `${manifest.id} 有 ${manifest.markets.length} 个市场却没有 defaultMarket`,
      ).toBeDefined();
      const keys = manifest.markets.map((decl) => decl.family);
      expect(keys).toContain(manifest.defaultMarket);
    }
  });

  it('主 venue 的默认市场是 stock：ETF 与 A 股共用同一批代码', () => {
    const main = tencentManifests().find((one) => one.id === 'tencent');
    expect(main?.markets.map((decl) => decl.family)).toEqual(['stock', 'etf']);
    expect(main?.defaultMarket).toBe('stock');
  });

  it('ETF 市场按 etf 记账，不被 venue 级 equity 覆盖', () => {
    const main = tencentManifests().find((one) => one.id === 'tencent');
    expect(main?.markets.find((decl) => decl.family === 'etf')?.assetClass).toBe('etf');
  });
});

describe('分钟周期按市场声明', () => {
  const byId = (id: string) => tencentManifests().find((one) => one.id === id);

  it('A 股 / ETF / A 股指数声明分钟；港股与港美指数只有日周月', () => {
    const minute = ['1m', '5m', '15m', '30m', '1h', '1d', '1w', '1M'];
    const daily = ['1d', '1w', '1M'];
    expect(byId('tencent')?.facets.history?.caps.timeframes).toEqual(minute);
    expect(byId('tencent-1d')?.facets.history?.caps.timeframes).toEqual(minute);
    expect(byId('tencent.index')?.facets.history?.caps.timeframes).toEqual(minute);
    expect(byId('tencent.hk')?.facets.history?.caps.timeframes).toEqual(daily);
    expect(byId('tencent.index.world')?.facets.history?.caps.timeframes).toEqual(daily);
  });

  it('主 venue 不再认领港股代码', () => {
    const main = byId('tencent')!;
    const matchesOf = (symbols: unknown) => (symbols as { matches: (symbol: string) => boolean }).matches;
    for (const market of main.markets) {
      const matches = matchesOf(market.symbols);
      expect(matches('600519')).toBe(true);
      expect(matches('hk00700')).toBe(false);
    }
  });

  it('沪深北子 venue 接受目录里的裸代码与带前缀写法', () => {
    /*
     * 子 venue 的目录与历史都用主 venue 的 A 股切面，行是裸代码（`600519`）。
     * 匹配器只认 `sh600519` 时，符号选择器给每一行读报价都会 not-covered。
     */
    for (const id of ['tencent.sh', 'tencent.sz', 'tencent.bj']) {
      const manifest = byId(id)!;
      const matches = (manifest.markets[0]!.symbols as { matches: (symbol: string) => boolean }).matches;
      expect(matches('600519'), id).toBe(true);
      expect(matches('sh600519'), id).toBe(true);
      expect(matches('hk00700'), id).toBe(false);
    }
  });

  it('指数按 A 股 / 港美拆成两个只读 venue', () => {
    const cn = byId('tencent.index')!;
    const world = byId('tencent.index.world')!;
    expect(cn.facets.catalog).toBeDefined();
    expect(world.facets.catalog).toBeDefined();
    expect(cn.facets.execution).toBeUndefined();
    expect(world.facets.execution).toBeUndefined();
    const cnMatches = (cn.markets[0]!.symbols as { matches: (symbol: string) => boolean }).matches;
    const worldMatches = (world.markets[0]!.symbols as { matches: (symbol: string) => boolean }).matches;
    expect(cnMatches('sh000001')).toBe(true);
    expect(cnMatches('hkHSI')).toBe(false);
    expect(worldMatches('hkHSI')).toBe(true);
    expect(worldMatches('sh000001')).toBe(false);
    // 指数没有除权，只声明 none（也决定走不复权端点）。
    expect(cn.facets.history?.caps.adjust).toEqual(['none']);
    expect(world.facets.history?.caps.adjust).toEqual(['none']);
  });
});

describe('K 线平面按区域/品种声明', () => {
  const byId = (id: string) => tencentManifests().find((one) => one.id === id);

  it('沪深北股票同组、港股美股各一组、指数与个股分开', () => {
    expect(byId('tencent')?.facets.history?.caps.planes)
      .toEqual({ stock: 'stock:cn', etf: 'etf:cn' });
    for (const id of ['tencent.sh', 'tencent.sz', 'tencent.bj', 'tencent-1d']) {
      expect(byId(id)?.facets.history?.caps.planes, id).toEqual({ stock: 'stock:cn' });
    }
    expect(byId('tencent.hk')?.facets.history?.caps.planes).toEqual({ stock: 'stock:hk' });
    expect(byId('tencent.index')?.facets.history?.caps.planes).toEqual({ stock: 'index:cn' });
    expect(byId('tencent.index.world')?.facets.history?.caps.planes)
      .toEqual({ stock: 'index:world' });
  });
});
