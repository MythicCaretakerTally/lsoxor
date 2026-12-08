// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 港股标的目录。
 *
 * 腾讯没有公开的港股排行榜端点，所以目录是一份**写死的全量名单**（HKEX 清单，
 * 生成在 `hk-seed.generated.ts`）。它只决定「能搜到/能被湖安装哪些标的」，不影响
 * 行情：K 线端点本来就支持 `hk00700`。名单更新时重新生成那个文件。
 *
 * @module dsh-invest-provider-tencent-finance/host/hk-catalog
 */

import type { CatalogFacet, SymbolRow } from 'dsh-invest';

import { HK_SEED } from './hk-seed.generated.ts';

export { HK_SEED };

/**
 * 港股目录切面：直接投影全量名单。
 * @returns `CatalogFacet`（名字取自名单，不需要额外请求）。
 */
export function tencentHkCatalogFacet(): CatalogFacet {
  return {
    caps: { names: true, static: true },
    async list(): Promise<readonly SymbolRow[]> {
      return HK_SEED.map(({ symbol, name }) => ({ ticker: symbol, description: name, type: 'stock' }));
    },
  };
}
