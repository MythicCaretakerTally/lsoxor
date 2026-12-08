/**
 * 自选行情里的分时 spark 与核心历史库的接缝。
 *
 * 实际读写逻辑在核心的 `quote-spark-history`，自选和会话持仓共用；
 * 这里保留自选自己的历史库端口，并把模块级入口挂到 globalThis（入口 bundle
 * 与 lazy chunk 各有一份模块实例，不能各存一份端口）。
 *
 * @module dsh-invest-watchlist/client/history
 */

import type { InvestHistoryApi, WatchlistQuote } from 'dsh-invest/client/service';
import {
  hydrateQuoteSparks,
  rememberQuoteSparks,
  stripQuoteSpark,
} from 'dsh-invest/client';

const PORT_KEY = '__dshInvestWatchlistHistory';

function portOf(): InvestHistoryApi | undefined {
  return (globalThis as Record<string, unknown>)[PORT_KEY] as InvestHistoryApi | undefined;
}

/** 核心服务晚到/HMR 重挂时替换。 */
export function setWatchlistHistory(next: InvestHistoryApi | undefined): void {
  (globalThis as Record<string, unknown>)[PORT_KEY] = next;
}

/** 当前历史库面。 */
export function watchlistHistory(): InvestHistoryApi | undefined {
  return portOf();
}

/** 把行情里的 spark 写进历史库；失败静默。 */
export function rememberSparks(quotes: readonly WatchlistQuote[]): void {
  const target = portOf();
  if (target === undefined) return;
  rememberQuoteSparks(quotes, target);
}

/** 行情落盘前摘掉 spark/average/times/volume：持久副本只在历史库。 */
export function stripSpark(quote: WatchlistQuote): WatchlistQuote {
  return stripQuoteSpark(quote);
}

/** 从历史库补齐缺少 spark 的行情。 */
export async function hydrateSparks(quotes: readonly WatchlistQuote[]): Promise<readonly WatchlistQuote[]> {
  const target = portOf();
  return target === undefined ? quotes : hydrateQuoteSparks(quotes, target);
}
