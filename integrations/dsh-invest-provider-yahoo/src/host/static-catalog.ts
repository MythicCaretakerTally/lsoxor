// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * Yahoo 三个 venue 的静态标的目录。
 *
 * Yahoo 的图表接口只回答「这个符号的 K 线」，没有可用的目录端点，所以这里是一份
 * 写死的全量名单（生成在 `seed.generated.ts`）。它只决定选择器里能搜到哪些标的，
 * 不影响 K 线（手写 `VENUE:TICKER` 仍然通）。名单更新时重新生成那个文件。
 *
 * 行里的 ticker 一律是 Yahoo 自己的写法（`BRK-B` / `0700.HK` / `600519.SS`），
 * 与 `symbols.matches` 用的是同一套语法。
 *
 * @module dsh-invest-provider-yahoo/host/static-catalog
 */

import type { CatalogFacet, SymbolRow } from 'dsh-invest';
import { CN_SEED, HK_SEED, US_SEED } from './seed.generated.ts';
import type { YahooMarket } from '../shared/descriptor.ts';

interface StaticSymbol {
  readonly ticker: string;
  readonly description: string;
  readonly type: 'equity' | 'index' | 'etf';
}

const SEEDS: Readonly<Record<YahooMarket, readonly StaticSymbol[]>> = {
  us: US_SEED,
  hk: HK_SEED,
  cn: CN_SEED,
  // 新市场先给一小组可搜到的蓝筹；完整名单等 Yahoo 目录端点或另行生成。
  jp: [
    { ticker: '7203.T', description: 'Toyota Motor', type: 'equity' },
    { ticker: '6758.T', description: 'Sony Group', type: 'equity' },
    { ticker: '9984.T', description: 'SoftBank Group', type: 'equity' },
    { ticker: '8306.T', description: 'Mitsubishi UFJ Financial', type: 'equity' },
    { ticker: '6861.T', description: 'Keyence', type: 'equity' },
  ],
  kr: [
    { ticker: '005930.KS', description: 'Samsung Electronics', type: 'equity' },
    { ticker: '000660.KS', description: 'SK Hynix', type: 'equity' },
    { ticker: '373220.KS', description: 'LG Energy Solution', type: 'equity' },
    { ticker: '207940.KS', description: 'Samsung Biologics', type: 'equity' },
    { ticker: '005380.KS', description: 'Hyundai Motor', type: 'equity' },
  ],
  tw: [
    { ticker: '2330.TW', description: 'Taiwan Semiconductor', type: 'equity' },
    { ticker: '2317.TW', description: 'Hon Hai Precision', type: 'equity' },
    { ticker: '2454.TW', description: 'MediaTek', type: 'equity' },
    { ticker: '2412.TW', description: 'Chunghwa Telecom', type: 'equity' },
    { ticker: '2881.TW', description: 'Fubon Financial', type: 'equity' },
  ],
  in: [
    { ticker: 'RELIANCE.NS', description: 'Reliance Industries', type: 'equity' },
    { ticker: 'TCS.NS', description: 'Tata Consultancy Services', type: 'equity' },
    { ticker: 'INFY.NS', description: 'Infosys', type: 'equity' },
    { ticker: 'HDFCBANK.NS', description: 'HDFC Bank', type: 'equity' },
    { ticker: 'ICICIBANK.NS', description: 'ICICI Bank', type: 'equity' },
  ],
};

const INDEX_SEED: readonly StaticSymbol[] = [
  { ticker: '^GSPC', description: '标普500', type: 'index' },
  { ticker: '^DJI', description: '道琼斯', type: 'index' },
  { ticker: '^IXIC', description: '纳斯达克综合', type: 'index' },
  { ticker: '^RUT', description: '罗素2000', type: 'index' },
  { ticker: '^VIX', description: '波动率指数', type: 'index' },
];

const WORLD_INDEX_SEED: readonly StaticSymbol[] = [
  { ticker: 'N225.JP', description: '日经225', type: 'index' },
  { ticker: 'HSI.HK', description: '恒生指数', type: 'index' },
  { ticker: 'HSCEI.HK', description: '国企指数', type: 'index' },
  { ticker: 'FTSE.UK', description: '英国富时100', type: 'index' },
  { ticker: 'GDAXI.DE', description: '德国DAX', type: 'index' },
  { ticker: 'FCHI.FR', description: '法国CAC40', type: 'index' },
  { ticker: 'GSPC.US', description: '标普500', type: 'index' },
  { ticker: 'DJI.US', description: '道琼斯', type: 'index' },
  { ticker: 'IXIC.US', description: '纳斯达克综合', type: 'index' },
];

function staticCatalog(seed: readonly StaticSymbol[]): CatalogFacet {
  const rows: readonly SymbolRow[] = seed.map(({ ticker, description, type }) => ({
    ticker,
    description,
    type,
  }));
  return {
    caps: { names: true, static: true },
    async list(_market, _port): Promise<readonly SymbolRow[]> {
      return rows;
    },
  };
}

/**
 * 造某个市场的静态目录切面。
 * @param market - 这个 venue 的市场。
 * @returns `CatalogFacet`；`list` 只投影种子，不发请求。
 */
export function yahooCatalogFacet(market: YahooMarket): CatalogFacet {
  return staticCatalog(SEEDS[market]);
}

/** 美股指数静态目录。 */
export function yahooIndexCatalogFacet(): CatalogFacet {
  return staticCatalog(INDEX_SEED);
}

/** 全球指数静态目录。 */
export function yahooWorldIndexCatalogFacet(): CatalogFacet {
  return staticCatalog(WORLD_INDEX_SEED);
}
