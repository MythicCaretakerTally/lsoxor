/**
 * 图表请求的 URL 与保留期。
 *
 * 保留期（`1m` 7 天、`5m–1h` 60 天）是相对 `now` 的上游限制，不是相对 `to` 的窗口属性，
 * 所以夹取在 `venue.ts` 里按 `now` 做；这里只负责把给定的窗口折成请求参数。
 *
 * @module dsh-invest-provider-yahoo/host/url
 */

import { CHART_BASE, CHART_PATH } from '../shared/descriptor.ts';

const DAY = 86_400_000;

/**
 * 一个周期能回溯多远。
 * @param timeframe - 契约周期。
 * @returns 毫秒；日线及以上没有限制。
 */
export function retentionMsOf(timeframe: string): number | undefined {
  if (timeframe === '1m') return 7 * DAY;
  if (timeframe === '5m' || timeframe === '15m' || timeframe === '30m' || timeframe === '1h') return 60 * DAY;
  return undefined;
}

/**
 * 造图表请求 URL。
 * @param input - 符号、周期、窗口与可选源站。
 * @returns 完整 URL。
 */
export function chartUrl(input: {
  readonly symbol: string;
  readonly timeframe: string;
  readonly from: number;
  readonly to: number;
  readonly base?: string;
}): string {
  const params = new URLSearchParams({
    interval: input.timeframe,
    period1: String(Math.floor(input.from / 1000)),
    // 上游的 period2 是右开区间：不 +1s，`to` 正好落在边界时最后一根会消失。
    period2: String(Math.floor((input.to + 1000) / 1000)),
    includePrePost: 'false',
    events: 'div,splits',
  });
  return `${input.base ?? CHART_BASE}${CHART_PATH}${encodeURIComponent(input.symbol)}?${params.toString()}`;
}
