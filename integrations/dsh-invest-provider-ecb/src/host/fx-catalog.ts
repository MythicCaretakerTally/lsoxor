// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * `ecb.fx` 的标的目录。
 *
 * 目录是静态白名单：ECB 的参考汇率每天发布一批固定货币，没有「列出所有货币对」
 * 的端点，也没有必要为一次下拉请求去读整张 SDMX 表。选中后的 K 线才走向上游。
 *
 * @module dsh-invest-provider-ecb/host/fx-catalog
 */

import type { CatalogFacet, SymbolRow } from 'dsh-invest';
import { ECB_FX_PAIRS } from '../shared/fx.ts';

/**
 * 外汇目录切面。
 * @returns 全部货币对；`type: 'forex'` 就是标的搜索的外汇页签。
 */
export function ecbFxCatalogFacet(): CatalogFacet {
  return {
    caps: { names: true, static: true },
    async list(): Promise<readonly SymbolRow[]> {
      return ECB_FX_PAIRS.map((pair) => ({
        ticker: pair.ticker,
        description: `${pair.base} / ${pair.quote}`,
        type: 'forex',
      }));
    },
  };
}
