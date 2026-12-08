// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Twelve Data 外汇目录：`/forex_pairs` 一次返回全量货币对。
 *
 * 上游字段是展示名（`currency_base: "Euro"`），代码在 `symbol`（`EUR/USD`）里；
 * 契约只认 `EURUSD`，base/quote 由代码拆出来，不从名称猜。
 *
 * @module dsh-invest-provider-twelvedata/host/fx-catalog
 */

import type { CatalogFacet, EgressPort, MarketKey, SymbolRow } from 'dsh-invest';
import type { TwelveAuth } from './auth.ts';
import { BASE } from '../shared/descriptor.ts';
import { FX_CATALOG_TIMEOUT_MS, twelveFxTickerOf } from '../shared/fx.ts';

/** 目录 URL；Key 走查询串（与 `/stocks` 一致）。 */
export function forexPairsUrl(input: { readonly apiKey: string; readonly base?: string }): string {
  const params = new URLSearchParams({ apikey: input.apiKey });
  return `${input.base ?? BASE}/forex_pairs?${params.toString()}`;
}

/** 上游一行。 */
interface TwelveForexPair {
  readonly ticker: string;
}

/**
 * 解析 `/forex_pairs`。
 * @param body - 上游响应。
 * @returns 去重后的契约 ticker。
 */
export function forexPairsOf(body: unknown): TwelveForexPair[] {
  if (typeof body !== 'object' || body === null) throw new Error('Twelve Data forex_pairs 响应不是对象');
  const record = body as Record<string, unknown>;
  if (record['status'] === 'error') {
    const message = typeof record['message'] === 'string' ? record['message'] : '未知错误';
    throw new Error(`Twelve Data forex_pairs 失败：${message}`);
  }
  const data = record['data'];
  if (!Array.isArray(data)) return [];
  const seen = new Set<string>();
  const rows: TwelveForexPair[] = [];
  for (const value of data) {
    if (typeof value !== 'object' || value === null) continue;
    const symbol = (value as Record<string, unknown>)['symbol'];
    if (typeof symbol !== 'string') continue;
    const ticker = twelveFxTickerOf(symbol);
    if (ticker === undefined || seen.has(ticker)) continue;
    seen.add(ticker);
    rows.push({ ticker });
  }
  return rows;
}

/**
 * 造外汇目录切面。
 * @param options - 凭据解析与测试 base。
 * @returns 目录切面。
 */
export function twelveFxCatalogFacet(options: {
  readonly auth: TwelveAuth;
  readonly base?: string;
}): CatalogFacet {
  return {
    caps: { markets: ['fx'], names: true, timeoutMs: FX_CATALOG_TIMEOUT_MS },
    async list(_market: MarketKey, port: EgressPort): Promise<readonly SymbolRow[]> {
      const apiKey = await options.auth.resolve(undefined);
      if (apiKey === undefined) throw new Error('缺少 TWELVEDATA_API_KEY：在启动环境或凭据里配置');
      const response = await port.fetchJson(forexPairsUrl({
        apiKey,
        ...(options.base === undefined ? {} : { base: options.base }),
      }));
      if (response.status < 200 || response.status >= 300) {
        throw new Error(`Twelve Data forex_pairs 返回 HTTP ${response.status}`);
      }
      return forexPairsOf(response.body).map(({ ticker }) => ({
        ticker,
        base: ticker.slice(0, 3),
        quote: ticker.slice(3),
        description: `${ticker.slice(0, 3)} / ${ticker.slice(3)}`,
        type: 'fx',
      }));
    },
    classifyError(error) {
      const text = error instanceof Error ? error.message : String(error);
      if (/HTTP 429|rate.?limit/iu.test(text)) return 'rate-limited';
      if (/HTTP 401|HTTP 403/iu.test(text)) return 'unauthorized';
      if (/缺少 TWELVEDATA_API_KEY/iu.test(text)) return 'unconfigured';
      return undefined;
    },
  };
}
