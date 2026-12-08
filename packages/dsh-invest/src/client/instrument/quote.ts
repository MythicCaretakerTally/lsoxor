// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * ticker → header 的报价投影。
 *
 * 只做字段归一：`baseVolume/quoteVolume` 折成 `volume/amount`，缺 `changePct` 时用
 * `prevClose` 推；不补 0，不跨源拼字段。
 *
 * @module dsh-invest/client/instrument/quote
 */

import type { StreamTicker } from '../../shared/invest/stream.ts';
import type { DetailQuote, QuoteHint } from './types.ts';

/** ticker 的一帧投影成 header 报价；ticker 未就绪时只回 hint。 */
export function detailQuoteOf(
  ticker: StreamTicker | undefined,
  hint?: QuoteHint,
): DetailQuote | undefined {
  const last = ticker?.last ?? ticker?.bid ?? ticker?.ask;
  const price = last ?? hint?.price;
  const prevClose = ticker?.prevClose;
  const derivedPct = last !== undefined && prevClose !== undefined && prevClose !== 0
    ? ((last - prevClose) / prevClose) * 100
    : undefined;
  const change = last !== undefined && prevClose !== undefined ? last - prevClose : undefined;
  const changePct = ticker?.changePct ?? derivedPct ?? hint?.changePct;
  const quote: DetailQuote = {
    ...(price === undefined ? {} : { price }),
    ...(changePct === undefined ? {} : { changePct }),
    ...(change === undefined ? {} : { change }),
    ...(prevClose === undefined ? {} : { prevClose }),
    ...(ticker?.open === undefined ? {} : { open: ticker.open }),
    ...(ticker?.high === undefined ? {} : { high: ticker.high }),
    ...(ticker?.low === undefined ? {} : { low: ticker.low }),
    ...(ticker?.baseVolume === undefined ? {} : { volume: ticker.baseVolume }),
    ...(ticker?.quoteVolume === undefined ? {} : { amount: ticker.quoteVolume }),
    ...(ticker === undefined ? {} : { asOf: ticker.timestamp }),
  };
  return Object.keys(quote).length === 0 ? undefined : quote;
}
