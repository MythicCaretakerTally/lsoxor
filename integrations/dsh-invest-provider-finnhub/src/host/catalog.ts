/**
 * 标的目录：`/stock/symbol?exchange=US` 一次给全量美股。
 *
 * 上游的 `type` 是自由文本（Common Stock / ETP / ADR / REIT …）。目录只做一件事：
 * 把能取到 K 线的行列出来。类型不在白名单里的（权证 / 单位 / 权利）仍然收，
 * 它们也是可交易的美国证券；只把 ETP 标成 `etf`，其余标成 `stock`。
 *
 * @module dsh-invest-provider-finnhub/host/catalog
 */

import type { CatalogFacet, EgressPort, MarketKey, SymbolRow } from 'dsh-invest';
import type { FinnhubAuthOptions } from './auth.ts';
import type { TokenGate } from './gate.ts';
import { callFinnhub } from './http.ts';
import { finnhubSymbolOf } from './symbol.ts';
import { symbolsUrl } from './url.ts';
import { recordOf, textOf } from './parse.ts';

/** 目录行。 */
export interface CatalogRow {
  readonly ticker: string;
  readonly description: string;
  readonly type: 'stock' | 'etf';
}

/**
 * 解析目录响应。
 * @param body - 上游 JSON（对象数组）。
 * @returns 去重后的行，顺序与上游一致。
 * @throws Error 响应不是数组（接口变了，不能当成空目录）。
 */
export function catalogRowsOf(body: unknown): CatalogRow[] {
  if (!Array.isArray(body)) throw new Error('Finnhub 目录响应不是数组。');
  const seen = new Set<string>();
  const rows: CatalogRow[] = [];
  for (const value of body) {
    const record = recordOf(value);
    if (record === undefined) continue;
    const raw = textOf(record['symbol']) ?? textOf(record['displaySymbol']);
    if (raw === undefined) continue;
    const ticker = finnhubSymbolOf(raw);
    if (ticker === undefined || seen.has(ticker)) continue;
    seen.add(ticker);
    const description = textOf(record['description']) ?? ticker;
    const upstreamType = textOf(record['type']) ?? '';
    const type: 'stock' | 'etf' = /^ET[PF]$/i.test(upstreamType) ? 'etf' : 'stock';
    rows.push({ ticker, description, type });
  }
  return rows;
}

/**
 * 目录切面。
 * @param options - 认证面、令牌闸与测试 origin。
 * @returns 全量美股目录。
 */
export function finnhubCatalogFacet(options: {
  readonly auth: FinnhubAuthOptions;
  readonly gate?: TokenGate;
  readonly base?: string;
}): CatalogFacet {
  return {
    // 全量美股一次返回（约 2–6 MB）；缺省 10s 的目录超时不够，显式放宽。
    caps: { names: true, timeoutMs: 30_000 },
    async list(_market: MarketKey, port: EgressPort): Promise<readonly SymbolRow[]> {
      const body = await callFinnhub({
        fetch: port.fetchJson,
        url: symbolsUrl(options.base),
        auth: options.auth,
        ...(options.gate === undefined ? {} : { gate: options.gate }),
      });
      return catalogRowsOf(body).map((row) => ({
        ticker: row.ticker,
        description: row.description,
        type: row.type,
      }));
    },
  };
}
