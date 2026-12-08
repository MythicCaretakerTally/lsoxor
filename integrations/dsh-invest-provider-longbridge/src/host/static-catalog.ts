// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 长桥的静态目录：港股 / 美股 / 新加坡蓝筹种子。
 *
 * 长桥没有公开的全量标的目录端点；目录是一份**写死的全量名单**（HKEX 清单 +
 * Nasdaq Trader 清单，生成在 `seed.generated.ts`），新加坡仍是少量种子。它只负责
 * 让这些标的进入搜索与图表选择器，不改变行情能力（K 线按 `代码.市场` 取）。
 *
 * 长桥写法不带前导零（港股 `700.HK`，不是 `00700.HK`），美股带 `.US`。
 *
 * @module dsh-invest-provider-longbridge/host/static-catalog
 */

import type { CatalogFacet, EgressPort, MarketKey, SymbolRow } from 'dsh-invest';
import { HK_SEED, US_SEED } from './seed.generated.ts';

interface StaticSymbol {
  readonly ticker: string;
  readonly description: string;
  readonly type: 'equity' | 'index' | 'etf';
}

/** 新加坡种子；港股/美股来自 `seed.generated.ts`。 */
const SG_SEED: readonly StaticSymbol[] = [
  { ticker: 'D05.SG', description: 'DBS Group Holdings', type: 'equity' },
  { ticker: 'O39.SG', description: 'Oversea-Chinese Banking', type: 'equity' },
  { ticker: 'U11.SG', description: 'United Overseas Bank', type: 'equity' },
  { ticker: 'Z74.SG', description: 'Singtel', type: 'equity' },
  { ticker: 'C6L.SG', description: 'Singapore Airlines', type: 'equity' },
  { ticker: 'S68.SG', description: 'Singapore Exchange', type: 'equity' },
  { ticker: 'A17U.SG', description: 'CapitaLand Ascendas REIT', type: 'equity' },
  { ticker: 'C38U.SG', description: 'CapitaLand Integrated Commercial Trust', type: 'equity' },
  { ticker: 'G13.SG', description: 'Genting Singapore', type: 'equity' },
  { ticker: 'BS6.SG', description: 'Yangzijiang Shipbuilding', type: 'equity' },
  { ticker: 'U96.SG', description: 'Sembcorp Industries', type: 'equity' },
  { ticker: 'F34.SG', description: 'Wilmar International', type: 'equity' },
];

const SEED: readonly StaticSymbol[] = [...HK_SEED, ...US_SEED, ...SG_SEED];

/**
 * 目录切面：直接投影种子，不发请求。
 * @returns 静态 `CatalogFacet`。
 */
export function longbridgeCatalogFacet(): CatalogFacet {
  const rows: readonly SymbolRow[] = SEED.map(({ ticker, description, type }) => ({ ticker, description, type }));
  return {
    caps: { names: true, static: true },
    async list(_market: MarketKey, _port: EgressPort): Promise<readonly SymbolRow[]> {
      return rows;
    },
  };
}
