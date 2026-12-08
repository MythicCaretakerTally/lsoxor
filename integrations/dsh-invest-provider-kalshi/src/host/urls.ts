// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 上游 URL 的拼法（只此一处）。
 *
 * 三个端点都是 `https://api.elections.kalshi.com/trade-api/v2` 下的 GET：
 *  · `/markets?status=open&mve_filter=exclude&limit=100&cursor=…`
 *  · `/markets/{ticker}`
 *  · `/series/{series}/markets/{ticker}/candlesticks?start_ts&end_ts&period_interval=60`
 *
 * ticker 与 series 都进路径段，所以逐段 encode；`start_ts`/`end_ts` 是**秒**。
 *
 * @module dsh-invest-provider-kalshi/host/urls
 */

import { BASE, CATALOG_PAGE_SIZE } from '../shared/descriptor.ts';

/**
 * 目录请求（一页）。
 *
 * `mve_filter=exclude` 是必需参数：不带它时上游返回的前 1000 个 open 市场
 * 全是 `KXMVE…` 组合（2026-11-28 实测），本地再过滤就只剩空目录。
 * @param cursor - 上一页的 cursor；首页省略。
 * @param base - 上游 origin（测试/镜像可换）。
 * @returns 请求 URL。
 */
export function marketsUrl(cursor: string | undefined, base: string = BASE): string {
  const params = new URLSearchParams({
    status: 'open',
    mve_filter: 'exclude',
    limit: String(CATALOG_PAGE_SIZE),
  });
  if (cursor !== undefined && cursor !== '') params.set('cursor', cursor);
  return `${base}markets?${params.toString()}`;
}

/**
 * 单个市场的详情（ticker → event_ticker / series / 价格 / 规则）。
 * @param ticker - 规范 ticker。
 * @param base - 上游 origin。
 * @returns 请求 URL。
 */
export function marketUrl(ticker: string, base: string = BASE): string {
  return `${base}markets/${encodeURIComponent(ticker)}`;
}

/**
 * 一段概率 K 线。
 *
 * `period_interval` 固定 60：`1440` 实测恒回空数组，`1` 可用但预测市场的阶梯价
 * 让分钟级只剩噪音。窗口由调用方切成 ≤5000 根（上游硬上限）。
 * @param series - series ticker（从 event_ticker 推）。
 * @param ticker - 规范 ticker。
 * @param startSeconds - 窗口起点（秒，含；按 `end_period_ts` 比较）。
 * @param endSeconds - 窗口终点（秒，含）。
 * @param base - 上游 origin。
 * @returns 请求 URL。
 */
export function candlesticksUrl(
  series: string,
  ticker: string,
  startSeconds: number,
  endSeconds: number,
  base: string = BASE,
): string {
  const params = new URLSearchParams({
    start_ts: String(Math.max(0, Math.floor(startSeconds))),
    end_ts: String(Math.max(0, Math.floor(endSeconds))),
    period_interval: '60',
  });
  return `${base}series/${encodeURIComponent(series)}/markets/${encodeURIComponent(ticker)}/candlesticks?${params.toString()}`;
}
