// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/** 分钟走 `/iex/{t}/prices`，日线走 `/tiingo/daily/{t}/prices`。 */

import { BASE, RESAMPLE } from '../shared/descriptor.ts';

export function pricesUrl(input: {
  readonly symbol: string;
  readonly timeframe: string;
  readonly from: number;
  readonly to: number;
  readonly base?: string;
}): string {
  const day = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
  const params = new URLSearchParams({ startDate: day(input.from), endDate: day(input.to) });
  const origin = input.base ?? BASE;
  if (input.timeframe === '1d') {
    return `${origin}/tiingo/daily/${encodeURIComponent(input.symbol)}/prices?${params.toString()}`;
  }
  const freq = RESAMPLE[input.timeframe as keyof typeof RESAMPLE];
  if (freq === undefined) throw new Error(`tiingo 不支持周期 ${input.timeframe}`);
  params.set('resampleFreq', freq);
  params.set('columns', 'open,high,low,close,volume');
  return `${origin}/iex/${encodeURIComponent(input.symbol)}/prices?${params.toString()}`;
}
