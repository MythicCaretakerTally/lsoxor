// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 标的目录切面:一次 `GET /opendata/t187ap03_L` 拿到全部上市公司。
 *
 * 名录是官方开放数据,按日更新;交易所没有分页接口,一次给一千多行,所以这里
 * 不做缓存 —— 宿主给目录 1 小时内存缓存 + 一份落盘副本,重复读不会重复打到上游。
 *
 * @module dsh-invest-provider-twse/host/catalog
 */

import type { CatalogFacet, EgressPort, MarketKey, SymbolRow } from 'dsh-invest';
import { LISTED_PATH, OPENAPI_BASE, USER_AGENT } from '../shared/descriptor.ts';
import { TwseError, classifyTwseError } from './errors.ts';
import { listedRowsOf } from './parse.ts';

/** 目录的可注入面。 */
export interface CatalogOptions {
  /** 开放数据源站;测试注入。 */
  readonly base?: string;
}

/**
 * 造目录切面。
 * @param options - 源站(测试)。
 * @returns `CatalogFacet`。
 */
export function twseCatalogFacet(options: CatalogOptions = {}): CatalogFacet {
  const base = options.base ?? OPENAPI_BASE;

  return {
    caps: { names: true },

    async list(_market: MarketKey, port: EgressPort): Promise<readonly SymbolRow[]> {
      const response = await port.fetchJson(`${base}${LISTED_PATH}`, {
        headers: { 'user-agent': USER_AGENT },
      });
      if (response.status === 429) {
        throw new TwseError('rate-limited', '台湾证交所开放数据限流(HTTP 429),请稍后再读。');
      }
      if (response.status < 200 || response.status >= 300) {
        throw new TwseError('upstream-error', `台湾证交所名录返回 HTTP ${response.status}`);
      }
      const rows = listedRowsOf(
        response.body,
        (message) => new TwseError('upstream-error', message),
      );
      return rows.map((row): SymbolRow => ({
        ticker: row.ticker,
        description: row.name,
        type: 'stock',
      }));
    },

    classifyError: classifyTwseError,
  };
}
