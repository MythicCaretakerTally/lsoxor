// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 批量报价：按市场聚一次 `/market-data/prices`，一个市场一次最多 50 个 token。
 *
 * 上游价格是 USDT 计价的结果代币价格（不是概率）；0 或缺失不进 rows。响应里
 * 只有 token id 与价格，按 `(market, tokenId)` 对回输入。未知/隐藏市场回空数组，
 * 该批目标放 `missing`。
 *
 * @module dsh-invest-provider-fortytwo/host/quote
 */

import type { EgressPort, QuoteBatch, QuoteFacet, QuoteRow, QuoteTarget } from 'dsh-invest';
import { BASE, MARKET_KEY, QUOTE_BATCH, USER_AGENT } from '../shared/descriptor.ts';
import { errorOfResponse, FortyTwoError } from './errors.ts';
import { parsePrices } from './parse.ts';
import { parseTicker } from './ticker.ts';
import { pricesUrl } from './urls.ts';

/** 报价的可注入面。 */
export interface QuoteOptions {
  readonly base?: string;
  readonly now?: () => number;
}

const HEADERS = { 'user-agent': USER_AGENT };

/** 解析一个时间戳；认不出用当前时刻。 */
function timestampOf(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/** 造报价切面。 */
export function createFortytwoQuote(options: QuoteOptions = {}): QuoteFacet {
  const base = options.base ?? BASE;
  const now = options.now ?? (() => Date.now());

  return {
    caps: { markets: [MARKET_KEY], batch: QUOTE_BATCH },
    async quote(targets, port: EgressPort): Promise<QuoteBatch> {
      const asOf = now();
      const resolved = targets.map((target) => ({ target, parts: parseTicker(target.ticker) }));
      const byMarket = new Map<string, Set<string>>();
      for (const { parts } of resolved) {
        if (parts === undefined) continue;
        const tokens = byMarket.get(parts.market) ?? new Set<string>();
        tokens.add(parts.tokenId);
        byMarket.set(parts.market, tokens);
      }

      const prices = new Map<string, { price: number; timestamp: number }>();
      for (const [market, tokenSet] of byMarket) {
        const tokens = [...tokenSet];
        for (let offset = 0; offset < tokens.length; offset += QUOTE_BATCH) {
          const batch = tokens.slice(offset, offset + QUOTE_BATCH);
          const response = await port.fetchJson(pricesUrl(market, batch, base), { headers: HEADERS });
          if (response.status === 404) continue;
          if (response.status !== 200) {
            throw errorOfResponse(response.status, '42 /api/v1/market-data/prices', response.body);
          }
          const rows = parsePrices(response.body);
          if (rows === undefined) {
            throw new FortyTwoError('upstream-error', '42 当前价格的形状不认识（不是数组）');
          }
          for (const row of rows) {
            if (row.price === undefined || row.price <= 0) continue;
            prices.set(`${market}|${row.tokenId}`, {
              price: row.price,
              timestamp: timestampOf(row.updatedAt, asOf),
            });
          }
        }
      }

      const rows: QuoteRow[] = [];
      const missing: QuoteTarget[] = [];
      for (const { target, parts } of resolved) {
        const hit = parts === undefined ? undefined : prices.get(`${parts.market}|${parts.tokenId}`);
        if (hit === undefined) {
          missing.push(target);
          continue;
        }
        rows.push({
          ...target,
          price: hit.price,
          timestamp: hit.timestamp,
        });
      }
      return { rows, asOf, ...(missing.length === 0 ? {} : { missing }) };
    },
  };
}
