/** `/v2/stocks/{symbol}/bars`：RFC3339 窗口、raw 复权、IEX feed。 */

import { BASE, FEED, TIMEFRAME } from '../shared/descriptor.ts';

export function barsUrl(input: {
  readonly symbol: string;
  readonly timeframe: string;
  readonly from: number;
  readonly to: number;
  readonly limit: number;
  readonly base?: string;
}): string {
  const timeframe = TIMEFRAME[input.timeframe as keyof typeof TIMEFRAME];
  if (timeframe === undefined) throw new Error(`alpaca 不支持周期 ${input.timeframe}`);
  const params = new URLSearchParams({
    timeframe,
    start: new Date(input.from).toISOString(),
    end: new Date(input.to).toISOString(),
    limit: String(input.limit),
    adjustment: 'raw',
    feed: FEED,
  });
  return `${input.base ?? BASE}/v2/stocks/${encodeURIComponent(input.symbol)}/bars?${params.toString()}`;
}
