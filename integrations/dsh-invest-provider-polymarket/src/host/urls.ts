// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 上游 URL 的拼法(只此一处)。
 *
 * Gamma 的列表页用 `offset` 分页、单页上限 100;`prices-history` 用
 * `market`(CLOB token id)+ `startTs`/`endTs`(秒)+ `fidelity`(分钟)。
 * token id 是 77 位十进制,`market` 参数必须原样发,不能截断或转成浮点。
 *
 * @module dsh-invest-provider-polymarket/host/urls
 */

import {
  CATALOG_PAGE_SIZE,
  CLOB_BASE,
  EVENT_KEYSET_PAGE_SIZE,
  GAMMA_BASE,
  PRICES_HISTORY_MAX_WINDOW_SECONDS,
} from '../shared/descriptor.ts';

/** 目录请求要的排序:24h 成交额从大到小。 */
const ORDER = 'volumeNum';

/**
 * 一页活跃市场。
 *
 * 过滤条件(`active` / `closed=false` / `enableOrderBook`)是目录的语义,不是优化:
 * 没有订单簿的市场画不出图,已关闭的市场不该出现在「可交易」的列表里。
 * @param page - 页码(0 起)。
 * @param base - Gamma origin(测试/镜像可换)。
 * @returns 请求 URL。
 */
export function marketListUrl(page: number, base: string = GAMMA_BASE): string {
  const offset = Math.max(0, Math.floor(page)) * CATALOG_PAGE_SIZE;
  const params = new URLSearchParams({
    limit: String(CATALOG_PAGE_SIZE),
    offset: String(offset),
    active: 'true',
    closed: 'false',
    enableOrderBook: 'true',
    order: ORDER,
    ascending: 'false',
  });
  return `${base}/markets?${params.toString()}`;
}

/**
 * 一个市场的详情(回查 token id / 展示字段)。
 * @param marketId - 已校验过的数字 market id。
 * @param base - Gamma origin。
 * @returns 请求 URL。
 */
export function eventKeysetUrl(cursor: string | undefined, base: string = GAMMA_BASE): string {
  const params = new URLSearchParams({
    limit: String(EVENT_KEYSET_PAGE_SIZE),
    active: 'true',
    closed: 'false',
  });
  if (cursor !== undefined) params.set('cursor', cursor);
  return `${base}/events/keyset?${params.toString()}`;
}

/**
 * 一个市场的详情(回查 token id / 展示字段)。
 * @param marketId - 已校验过的数字 market id。
 * @param base - Gamma origin。
 * @returns 请求 URL。
 */
export function marketUrl(marketId: string, base: string = GAMMA_BASE): string {
  return `${base}/markets/${encodeURIComponent(marketId)}`;
}

/**
 * 一段概率序列。
 *
 * 窗口由调用方切成 ≤15 天;超过上限时上游回 400
 * (`'startTs' and 'endTs' interval is too long`),所以这里**再夹一次** ——
 * 拼 URL 的函数自己保证不会发出一个必然被拒的请求。
 * @param tokenId - CLOB token id(十进制字符串)。
 * @param startSeconds - 窗口起点(秒,含)。
 * @param endSeconds - 窗口终点(秒,含)。
 * @param fidelityMinutes - 采样粒度(分钟)。
 * @param base - CLOB origin。
 * @returns 请求 URL。
 */
export function pricesHistoryUrl(
  tokenId: string,
  startSeconds: number,
  endSeconds: number,
  fidelityMinutes: number,
  base: string = CLOB_BASE,
): string {
  const end = Math.max(0, Math.floor(endSeconds));
  const start = Math.max(0, Math.floor(startSeconds));
  const clampedStart = Math.max(start, end - PRICES_HISTORY_MAX_WINDOW_SECONDS);
  const params = new URLSearchParams({
    market: tokenId,
    startTs: String(clampedStart),
    endTs: String(end),
    fidelity: String(Math.max(1, Math.floor(fidelityMinutes))),
  });
  return `${base}/prices-history?${params.toString()}`;
}
