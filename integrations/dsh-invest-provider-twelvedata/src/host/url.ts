/** `/time_series`：`timezone=UTC` 让 `datetime` 可直接解析；`end_date` 截止到满秒。 */

import { BASE, INTERVAL } from '../shared/descriptor.ts';

export function seriesUrl(input: {
  readonly symbol: string;
  readonly timeframe: string;
  readonly from: number;
  readonly to: number;
  readonly limit: number;
  readonly apiKey: string;
  readonly base?: string;
}): string {
  const interval = INTERVAL[input.timeframe as keyof typeof INTERVAL];
  if (interval === undefined) throw new Error(`twelvedata 不支持周期 ${input.timeframe}`);
  const stamp = (ms: number): string => new Date(ms).toISOString().replace('.000Z', 'Z');
  const params = new URLSearchParams({
    symbol: input.symbol,
    interval,
    timezone: 'UTC',
    outputsize: String(input.limit),
    start_date: stamp(input.from),
    end_date: stamp(input.to),
    apikey: input.apiKey,
  });
  return `${input.base ?? BASE}/time_series?${params.toString()}`;
}
