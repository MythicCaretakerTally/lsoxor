/**
 * FMP 外汇目录：`stable/forex-list` 一次返回全量货币对。
 *
 * 上游一行给 `symbol` 与 `fromCurrency` / `toCurrency`；代码就是契约 ticker，
 * 不需要从名称或字符串长度猜。Key 走 `apikey` 头，与美股目录一致。
 *
 * @module dsh-invest-provider-fmp/host/fx-catalog
 */

import type { CatalogFacet, EgressPort, MarketKey, SymbolRow } from 'dsh-invest';
import type { FmpAuth } from './auth.ts';
import { FmpError, httpStatusError } from './errors.ts';
import { listUrl } from './url.ts';
import { API_BASE } from '../shared/descriptor.ts';
import { FX_CATALOG_TIMEOUT_MS, FX_LIST_PATH } from '../shared/fx.ts';

/** 上游一行。 */
interface FmpFxRow {
  readonly ticker: string;
  readonly base: string;
  readonly quote: string;
}

/**
 * 解析 `forex-list`。
 * @param body - 上游响应。
 * @returns 去重后的六位代码。
 */
export function fxRowsOf(body: unknown): FmpFxRow[] {
  if (!Array.isArray(body)) throw new Error('FMP 外汇目录不是数组');
  const seen = new Set<string>();
  const rows: FmpFxRow[] = [];
  for (const value of body) {
    if (typeof value !== 'object' || value === null) continue;
    const record = value as Record<string, unknown>;
    const symbol = typeof record['symbol'] === 'string' ? record['symbol'].trim().toUpperCase() : '';
    const base = typeof record['fromCurrency'] === 'string' ? record['fromCurrency'].trim().toUpperCase() : '';
    const quote = typeof record['toCurrency'] === 'string' ? record['toCurrency'].trim().toUpperCase() : '';
    if (!/^[A-Z]{6}$/u.test(symbol) || symbol !== `${base}${quote}`) continue;
    if (seen.has(symbol)) continue;
    seen.add(symbol);
    rows.push({ ticker: symbol, base, quote });
  }
  return rows.sort((left, right) => left.ticker.localeCompare(right.ticker));
}

/**
 * 造外汇目录切面。
 * @param options - 凭据解析与测试 origin。
 * @returns 目录切面。
 */
export function fmpFxCatalogFacet(options: {
  readonly auth: FmpAuth;
  readonly base?: string;
}): CatalogFacet {
  return {
    caps: { markets: ['fx'], names: true, timeoutMs: FX_CATALOG_TIMEOUT_MS },
    async list(_market: MarketKey, port: EgressPort): Promise<readonly SymbolRow[]> {
      const apiKey = await options.auth.resolve();
      const response = await port.fetchJson(listUrl(FX_LIST_PATH, options.base ?? API_BASE), {
        headers: { apikey: apiKey },
      });
      if (response.status < 200 || response.status >= 300) {
        throw httpStatusError(response.status, 'FMP 外汇目录');
      }
      return fxRowsOf(response.body).map(({ ticker, base, quote }) => ({
        ticker,
        base,
        quote,
        description: `${base} / ${quote}`,
        type: 'fx',
      }));
    },
    classifyError(error) {
      if (!(error instanceof FmpError)) return undefined;
      if (error.code === 'rate-limited') return 'rate-limited';
      if (error.code === 'not-covered') return 'not-covered';
      if (error.status === 401 || error.status === 403) return 'unauthorized';
      if (/缺少 API Key/u.test(error.message)) return 'unconfigured';
      return 'upstream-error';
    },
  };
}
