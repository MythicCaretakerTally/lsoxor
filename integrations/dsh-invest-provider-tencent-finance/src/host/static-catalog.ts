/**
 * 腾讯指数的静态目录。
 *
 * 腾讯没有指数的枚举端点：`getBoardRankList` 只认 A 股个股，指数代码必须写全
 * `sh000001` / `hkHSI`。这里只是一份**蓝筹种子**，让常见指数进入搜索/图表选择器，
 * 不是全市场，也不发请求。需要扩充时往对应种子表加一行即可。
 *
 * @module dsh-invest-provider-tencent-finance/host/static-catalog
 */

import type { CatalogFacet, EgressPort, MarketKey, SymbolRow } from 'dsh-invest';

/** 一行静态种子。 */
interface StaticSymbol {
  readonly ticker: string;
  readonly description: string;
}

/** A 股指数种子（`tencent.index`）。 */
const CN_INDEX_SEED: readonly StaticSymbol[] = [
  { ticker: 'sh000001', description: '上证指数' },
  { ticker: 'sz399001', description: '深证成指' },
  { ticker: 'sz399006', description: '创业板指' },
  { ticker: 'sh000688', description: '科创50' },
  { ticker: 'sh000300', description: '沪深300' },
  { ticker: 'sh000016', description: '上证50' },
  { ticker: 'sh000905', description: '中证500' },
  { ticker: 'sh000852', description: '中证1000' },
  { ticker: 'sz399330', description: '深证100' },
  { ticker: 'sz399005', description: '中小100' },
  { ticker: 'sz399673', description: '创业板50' },
];

/** 港 / 美指数种子（`tencent.index.world`）。 */
const WORLD_INDEX_SEED: readonly StaticSymbol[] = [
  { ticker: 'hkHSI', description: '恒生指数' },
  { ticker: 'hkHSCEI', description: '国企指数' },
  { ticker: 'hkHSTECH', description: '恒生科技' },
  { ticker: 'usDJI', description: '道琼斯' },
  { ticker: 'usIXIC', description: '纳斯达克综合' },
  { ticker: 'usINX', description: '标普500' },
];

/**
 * 把种子投影成目录切面。
 * @param seed - 静态种子表。
 * @returns 带展示名的 `CatalogFacet`。
 */
function staticIndexCatalogFacet(seed: readonly StaticSymbol[]): CatalogFacet {
  const rows: readonly SymbolRow[] = seed.map(({ ticker, description }) => ({
    ticker,
    description,
    type: 'index',
  }));
  return {
    caps: { names: true },
    async list(_market: MarketKey, _port: EgressPort): Promise<readonly SymbolRow[]> {
      return rows;
    },
  };
}

/** A 股指数目录。 */
export function tencentIndexCatalogFacet(): CatalogFacet {
  return staticIndexCatalogFacet(CN_INDEX_SEED);
}

/** 港 / 美指数目录。 */
export function tencentWorldIndexCatalogFacet(): CatalogFacet {
  return staticIndexCatalogFacet(WORLD_INDEX_SEED);
}
