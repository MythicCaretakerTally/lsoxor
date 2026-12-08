// free signals: https://194-242-56-10.sslip.io/m/gh
/** 聚合端点：`/v2/aggs/ticker/{ticker}/range/{multiplier}/{timespan}/{from}/{to}`。 */

import { AGG, BASE } from '../shared/descriptor.ts';

export function aggsUrl(input: {
  readonly ticker: string;
  readonly timeframe: string;
  readonly from: number;
  readonly to: number;
  readonly limit: number;
  readonly apiKey: string;
  readonly base?: string;
}): string {
  const agg = AGG[input.timeframe as keyof typeof AGG];
  if (agg === undefined) throw new Error(`polygon 不支持周期 ${input.timeframe}`);
  const day = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
  const params = new URLSearchParams({
    adjusted: 'false',
    sort: 'asc',
    limit: String(input.limit),
    apiKey: input.apiKey,
  });
  return `${input.base ?? BASE}/v2/aggs/ticker/${encodeURIComponent(input.ticker)}`
    + `/range/${agg.multiplier}/${agg.timespan}/${day(input.from)}/${day(input.to)}?${params.toString()}`;
}
