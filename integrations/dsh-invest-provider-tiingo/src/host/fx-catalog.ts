// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Tiingo 外汇目录：`/tiingo/fx` 一次返回支持的全部 ticker。
 *
 * 上游同时列出指数/商品（`us100usd`、`usoilusd`），它们的 base/quote 不是三位
 * ISO 货币；这里按字段过滤，不按 ticker 长度猜。
 *
 * @module dsh-invest-provider-tiingo/host/fx-catalog
 */

import type { CatalogFacet, CredentialSeam, EgressPort, MarketKey, SymbolRow } from 'dsh-invest';
import type { TiingoAuth } from './auth.ts';
import { suppliedKey } from './key.ts';
import { BASE } from '../shared/descriptor.ts';
import { FX_CATALOG_TIMEOUT_MS, tiingoFxTickerOf } from '../shared/fx.ts';

/** 目录 URL。 */
export function fxListUrl(base: string = BASE): string {
  return `${base}/tiingo/fx`;
}

/** 上游一行。 */
interface TiingoFxRow {
  readonly ticker: string;
  readonly base: string;
  readonly quote: string;
}

/**
 * 解析 `/tiingo/fx`。
 * @param body - 上游响应。
 * @returns 去重后的 ISO 货币对。
 */
export function fxRowsOf(body: unknown): TiingoFxRow[] {
  if (!Array.isArray(body)) throw new Error('Tiingo 外汇目录不是数组');
  const seen = new Set<string>();
  const rows: TiingoFxRow[] = [];
  for (const value of body) {
    if (typeof value !== 'object' || value === null) continue;
    const record = value as Record<string, unknown>;
    const base = typeof record['baseCurrency'] === 'string' ? record['baseCurrency'].trim().toUpperCase() : '';
    const quote = typeof record['quoteCurrency'] === 'string' ? record['quoteCurrency'].trim().toUpperCase() : '';
    if (!/^[A-Z]{3}$/u.test(base) || !/^[A-Z]{3}$/u.test(quote)) continue;
    const ticker = tiingoFxTickerOf(`${base}${quote}`);
    if (ticker === undefined || seen.has(ticker)) continue;
    seen.add(ticker);
    rows.push({ ticker, base, quote });
  }
  return rows.sort((left, right) => left.ticker.localeCompare(right.ticker));
}

/**
 * 造外汇目录切面。
 * @param options - 凭据缝、Token header 与测试地址。
 * @returns 目录切面。
 */
export function tiingoFxCatalogFacet(options: {
  readonly auth: TiingoAuth;
  readonly credentials?: () => CredentialSeam | undefined;
  readonly base?: string;
}): CatalogFacet {
  return {
    caps: { markets: ['fx'], names: true, timeoutMs: FX_CATALOG_TIMEOUT_MS },
    async list(_market: MarketKey, port: EgressPort): Promise<readonly SymbolRow[]> {
      const headers = options.auth.headers(await suppliedKey(options));
      if (headers === undefined) throw new Error('缺少 TIINGO_API_KEY：在工作区凭据或启动环境里配置');
      const response = await port.fetchJson(fxListUrl(options.base), { headers });
      if (response.status === 429) throw new Error('HTTP 429');
      if (response.status === 401 || response.status === 403) {
        throw new Error(`Tiingo 拒绝了这个 Key（HTTP ${response.status}）`);
      }
      if (response.status < 200 || response.status >= 300) {
        throw new Error(`Tiingo 外汇目录返回 HTTP ${response.status}`);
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
      const text = error instanceof Error ? error.message : String(error);
      if (/HTTP 429|rate.?limit/iu.test(text)) return 'rate-limited';
      if (/HTTP 401|HTTP 403/iu.test(text)) return 'unauthorized';
      if (/缺少 TIINGO_API_KEY/iu.test(text)) return 'unconfigured';
      return undefined;
    },
  };
}
