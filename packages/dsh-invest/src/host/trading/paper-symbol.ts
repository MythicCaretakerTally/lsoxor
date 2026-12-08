// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 交易面身份 → 湖里可能的 symbol 写法。
 *
 * 湖的 symbol 由 provider 的驱动决定：币安是大写 `BTCUSDT`，腾讯 A 股是裸 6 位
 * 或 `sh/sz/bj/hk` 前缀的小写写法，Polymarket 是大写 hex。这里只拿**结构化字段**
 * 组合候选，不拆交易面的 `instrumentId`：怎么从订单里取出 exchange/ticker 是
 * provider 自己的协议知识。
 *
 * @module dsh-invest/host/trading/paper-symbol
 */

import type { PaperMarketRef } from './executors.ts';

/** 湖里会用交易所前缀的 A 股/港股 exchange id。 */
const PREFIXED_EXCHANGES: ReadonlySet<string> = new Set(['sh', 'sz', 'bj', 'hk']);

/**
 * 构造湖 symbol 的候选写法。
 *
 * 顺序：交易面 ticker 原样、大写、小写；A 股/港股再补 exchange + ticker 的三种
 * 大小写组合。调用方按顺序试，命中即止。
 * @param ref - 结构化的行情身份（至少给 exchange 与 ticker）。
 * @returns 去重后的候选；ticker 为空时返回空数组。
 */
export function paperLakeSymbolsOf(ref: Pick<PaperMarketRef, 'exchange' | 'ticker'>): readonly string[] {
  const ticker = ref.ticker.trim();
  if (ticker === '') return [];
  const exchange = ref.exchange.trim().toLowerCase();
  const prefixed = PREFIXED_EXCHANGES.has(exchange) ? `${exchange}${ticker}` : undefined;
  const candidates = [ticker, ticker.toUpperCase(), ticker.toLowerCase()];
  if (prefixed !== undefined) candidates.push(prefixed, prefixed.toUpperCase(), prefixed.toLowerCase());
  return [...new Set(candidates)];
}
