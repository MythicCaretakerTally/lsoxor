/**
 * quote 切面：`/quote` 一次只收一个 symbol，这里顺序扇出。
 *
 * 60 次/分钟的免费额度是这一面的硬约束：一次读 10 只就是 10 次请求，所以扇出
 * 必须走同一个令牌闸、且串行（并发扇出会在整点把额度一瞬间打光）。
 * 上游用全 0 表示「这只标的没有报价」，那是 `missing`，不是整批失败。
 *
 * @module dsh-invest-provider-finnhub/host/quote
 */

import type { QuoteBatch, QuoteFacet, QuoteRow, QuoteTarget } from 'dsh-invest';
import { QUOTE_BATCH } from '../shared/descriptor.ts';
import { resolveKey, type FinnhubAuthOptions } from './auth.ts';
import type { TokenGate } from './gate.ts';
import { FinnhubError, requestJson, tokenlessError } from './http.ts';
import { numberOf, recordOf } from './parse.ts';
import { quoteUrl } from './url.ts';

/** 解析后的单只报价。 */
export interface QuoteFields {
  readonly price: number;
  readonly prevClose?: number;
  readonly pct?: number;
  readonly chg?: number;
  readonly timestamp: number;
}

/**
 * `/quote` 的响应 → 报价字段。
 *
 * `t === 0` 表示上游没有这只标的的报价（Finnhub 对未知代码回全 0），返回 undefined。
 * @param body - 上游 JSON。
 * @returns 报价；没有覆盖时 undefined。
 */
export function quoteOf(body: unknown): QuoteFields | undefined {
  const record = recordOf(body);
  if (record === undefined) return undefined;
  const seconds = numberOf(record['t']);
  const price = numberOf(record['c']);
  if (seconds === undefined || price === undefined || seconds <= 0 || price <= 0) return undefined;
  const prevClose = numberOf(record['pc']);
  const pct = numberOf(record['dp']);
  const chg = numberOf(record['d']);
  return {
    price,
    ...(prevClose === undefined || prevClose <= 0 ? {} : { prevClose }),
    ...(pct === undefined ? {} : { pct }),
    ...(chg === undefined ? {} : { chg }),
    timestamp: Math.floor(seconds * 1000),
  };
}

/**
 * 造 quote 切面。
 * @param options - 认证面、令牌闸、origin 与时钟。
 * @returns 批量报价。
 */
export function finnhubQuoteFacet(options: {
  readonly auth: FinnhubAuthOptions;
  readonly gate?: TokenGate;
  readonly base?: string;
  readonly now?: () => number;
}): QuoteFacet {
  const now = options.now ?? (() => Date.now());
  return {
    caps: { markets: ['stock'], batch: QUOTE_BATCH },
    async quote(targets: readonly QuoteTarget[], port): Promise<QuoteBatch> {
      const rows: QuoteRow[] = [];
      const missing: QuoteTarget[] = [];
      const key = await resolveKey(options.auth);
      if (key === undefined) throw tokenlessError();

      const covered = targets.slice(0, QUOTE_BATCH);
      for (const target of targets.slice(QUOTE_BATCH)) missing.push(target);

      for (const target of covered) {
        let body: unknown;
        try {
          body = await requestJson({
            fetch: port.fetchJson,
            url: quoteUrl({ symbol: target.ticker, ...(options.base === undefined ? {} : { base: options.base }) }),
            key,
            ...(options.gate === undefined ? {} : { gate: options.gate }),
          });
        } catch (error) {
          // 单只标的的 4xx/5xx 不该拖垮整批；Key 无效与限流会失败整批，那也是对的。
          if (error instanceof FinnhubError && (error.code === 'unauthorized' || error.code === 'forbidden')) {
            throw error;
          }
          missing.push(target);
          continue;
        }
        const quote = quoteOf(body);
        if (quote === undefined) {
          missing.push(target);
          continue;
        }
        rows.push({
          ...target,
          price: quote.price,
          timestamp: quote.timestamp,
          ...(quote.prevClose === undefined ? {} : { prevClose: quote.prevClose }),
          ...(quote.pct === undefined ? {} : { pct: quote.pct }),
          ...(quote.chg === undefined ? {} : { chg: quote.chg }),
        });
      }

      return {
        rows,
        asOf: now(),
        ...(missing.length === 0 ? {} : { missing }),
      };
    },
  };
}
