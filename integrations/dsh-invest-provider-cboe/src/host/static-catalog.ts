// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Cboe 的静态目录。
 *
 * Cboe 没有可枚举的目录端点：CSV 按指数名分文件。这里只是白名单里的六个指数
 * （蓝筹种子，不是全市场），直接从 descriptor 生成，不另抄一份代码表。
 * 读取不碰网络，上游没有的东西这里也不假装有。
 *
 * @module dsh-invest-provider-cboe/host/static-catalog
 */

import type { CatalogFacet, EgressPort, MarketKey, SymbolRow } from 'dsh-invest';
import { INDEX_LABEL, SYMBOLS } from '../shared/descriptor.ts';

/**
 * 造静态目录切面。
 * @returns 六行指数，带中文展示名。
 */
export function cboeCatalogFacet(): CatalogFacet {
  const rows: readonly SymbolRow[] = SYMBOLS.map((ticker) => ({
    ticker,
    description: INDEX_LABEL[ticker].zh,
    type: 'index',
  }));
  return {
    caps: { names: true, static: true },
    async list(_market: MarketKey, _port: EgressPort): Promise<readonly SymbolRow[]> {
      return rows;
    },
  };
}
