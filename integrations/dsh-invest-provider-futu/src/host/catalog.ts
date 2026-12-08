// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * Futu 四个市场的目录：`Qot_GetStaticInfo` 按 `market + secType` 拉全市场。
 *
 * OpenD 是本机网关，目录也走同一条 WebSocket 出站。端口缺席时明确失败，
 * 不拿内置种子冒充全市场。
 */

import type { CatalogFacet, EgressPort, MarketKey, SymbolRow } from 'dsh-invest';
import { createFutuClient } from './client.ts';
import { MARKET_CODE, type FutuMarket } from './symbol.ts';

/** Qot_Common.SecurityType.SecurityType_Eqty。 */
const SEC_TYPE_STOCK = 3;

/**
 * 按市场后缀造目录切面。
 * @param suffix - `HK` / `US` / `SH` / `SZ`。
 * @returns 每次读取都问一次 OpenD；不做进程内缓存，目录落盘由核心负责。
 */
export function futuCatalogFacet(suffix: FutuMarket): CatalogFacet {
  return {
    caps: { names: true },
    async list(_market: MarketKey, port: EgressPort): Promise<readonly SymbolRow[]> {
      const opener = port.openWebSocket;
      if (opener === undefined) throw new Error('本部署没有本机 WebSocket 出站，读不到 Futu 静态信息');
      const client = createFutuClient({ openWebSocket: opener });
      try {
        const rows = await client.staticInfo({ marketCode: MARKET_CODE[suffix], secType: SEC_TYPE_STOCK });
        const seen = new Set<string>();
        const out: SymbolRow[] = [];
        for (const row of rows) {
          if (row.delisting) continue;
          const ticker = `${row.code}.${suffix}`;
          if (seen.has(ticker)) continue;
          seen.add(ticker);
          out.push({ ticker, description: row.name, type: 'stock' });
        }
        return out;
      } finally {
        client.close();
      }
    },
  };
}
