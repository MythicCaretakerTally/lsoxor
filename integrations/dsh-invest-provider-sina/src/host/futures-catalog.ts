/**
 * `sina.futures` 的标的目录：一张静态表，不联网。
 *
 * 上游没有可枚举的期货目录 —— 快照只回固定的一张表，K 线端点只按代码取数。
 * 所以目录就是 {@link SINA_FUTURES_SYMBOLS}：它已经是一条条显式认过的连续合约，
 * 再向新浪要一次「有哪些品种」既没有端点，也会把「目录」写成一次网页抓取。
 *
 * 行里的 `type` 决定标的搜索的页签：商品归大宗商品，股指/国债归期货。`ticker`
 * 就是 history 切面认的那个 id（`au` / `gc`），不是行情页的 `nf_AU0` 写法 ——
 * 选中后要能直接取到 K 线。
 *
 * @module dsh-invest-provider-sina/host/futures-catalog
 */

import type { CatalogFacet, SymbolRow } from 'dsh-invest';
import { SINA_FUTURES_SYMBOLS } from '../shared/futures.ts';

/**
 * 期货目录切面。
 * @returns 一页静态行（24 个连续合约，无需出站）。
 */
export function sinaFuturesCatalogFacet(): CatalogFacet {
  return {
    caps: { names: true, static: true },
    async list(): Promise<readonly SymbolRow[]> {
      return Object.entries(SINA_FUTURES_SYMBOLS).map(([ticker, entry]) => ({
        ticker,
        description: entry.name,
        type: entry.type,
      }));
    },
  };
}
