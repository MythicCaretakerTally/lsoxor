/**
 * 标的目录切面:一次 `GET /content/equities/EQUITY_L.csv` 拿到全部上市股票。
 *
 * 名录是官方静态文件(带代码 / 公司名 / 系列 / ISIN),按交易日更新。
 *
 * @module dsh-invest-provider-nse/host/catalog
 */

import type { CatalogFacet, EgressPort, MarketKey, SymbolRow } from 'dsh-invest';
import { ARCHIVE_BASE, EQUITY_LIST_PATH, USER_AGENT } from '../shared/descriptor.ts';
import { NseError, classifyNseError } from './errors.ts';
import { equityRowsOf } from './parse.ts';

/** 目录的可注入面。 */
export interface CatalogOptions {
  /** 归档主机;测试注入。 */
  readonly base?: string;
}

/**
 * 造目录切面。
 * @param options - 源站(测试)。
 * @returns `CatalogFacet`。
 */
export function nseCatalogFacet(options: CatalogOptions = {}): CatalogFacet {
  const base = options.base ?? ARCHIVE_BASE;

  return {
    caps: { names: true },

    async list(_market: MarketKey, port: EgressPort): Promise<readonly SymbolRow[]> {
      const response = await port.fetchJson(`${base}${EQUITY_LIST_PATH}`, {
        headers: { 'user-agent': USER_AGENT },
      });
      if (response.status === 429) {
        throw new NseError('rate-limited', 'NSE 归档限流(HTTP 429),请稍后再读。');
      }
      if (response.status < 200 || response.status >= 300) {
        throw new NseError('upstream-error', `NSE 名录返回 HTTP ${response.status}`);
      }
      if (typeof response.body !== 'string') {
        throw new NseError('upstream-error', 'NSE 名录不是 CSV 文本');
      }
      return equityRowsOf(response.body).map((row): SymbolRow => ({
        ticker: row.symbol,
        description: row.name,
        type: 'stock',
      }));
    },

    classifyError: classifyNseError,
  };
}
