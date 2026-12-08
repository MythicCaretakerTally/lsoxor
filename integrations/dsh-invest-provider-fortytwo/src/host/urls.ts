// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 上游 URL 的拼法（只此一处）。
 *
 * 全部是 `https://rest.ft.42.space/api/v1` 下的 GET：
 *  · `/markets?limit&offset&order&ascending&status` —— 目录
 *  · `/markets/{address}?locale=` —— 简况
 *  · `/market-data/ohlc?market&token_id&interval&start_ts&end_ts&limit` —— K 线（秒）
 *  · `/market-data/prices?market&token_ids=` —— 当前价格（最多 50 个 token）
 *
 * @module dsh-invest-provider-fortytwo/host/urls
 */

import { BASE, CATALOG_PAGE_SIZE } from '../shared/descriptor.ts';

/** 目录请求（一页）。 */
export function marketsUrl(offset: number, base: string = BASE): string {
  const params = new URLSearchParams({
    limit: String(CATALOG_PAGE_SIZE),
    offset: String(Math.max(0, Math.floor(offset))),
    order: 'volume',
    ascending: 'false',
    status: 'live',
  });
  return `${base}api/v1/markets?${params.toString()}`;
}

/** 单个市场详情。 */
export function marketUrl(address: string, base: string = BASE, locale?: 'zh' | 'en'): string {
  const url = `${base}api/v1/markets/${encodeURIComponent(address)}`;
  return locale === undefined ? url : `${url}?${new URLSearchParams({ locale }).toString()}`;
}

/** 一段 OHLC（时间参数一律是 Unix 秒）。 */
export function ohlcUrl(input: {
  readonly market: string;
  readonly tokenId: string;
  readonly interval: string;
  readonly startSeconds: number;
  readonly endSeconds: number;
  readonly limit: number;
}, base: string = BASE): string {
  const params = new URLSearchParams({
    market: input.market,
    token_id: input.tokenId,
    interval: input.interval,
    start_ts: String(Math.max(0, Math.floor(input.startSeconds))),
    end_ts: String(Math.max(0, Math.floor(input.endSeconds))),
    limit: String(Math.max(1, Math.floor(input.limit))),
  });
  return `${base}api/v1/market-data/ohlc?${params.toString()}`;
}

/** 当前价格（一个市场内的一批 token id）。 */
export function pricesUrl(market: string, tokenIds: readonly string[], base: string = BASE): string {
  const params = new URLSearchParams({
    market,
    token_ids: tokenIds.join(','),
    projection: 'full',
  });
  return `${base}api/v1/market-data/prices?${params.toString()}`;
}
