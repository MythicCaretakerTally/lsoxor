import { barKey, type BarAggregate } from './bars.ts';

export interface MarketSeries {
  readonly venue: string;
  readonly instrument: string;
  readonly timeframe: string;
  /** 规范市场键；同 venue 下同 ticker 的现货/永续靠它区分。 */
  readonly market?: string;
}

export interface MarketQuote extends MarketSeries {
  readonly at: number;
  readonly last: number;
  readonly changePct?: number;
}

export interface MarketObservationPort {
  observe(series: readonly MarketSeries[]): Promise<readonly MarketQuote[]> | readonly MarketQuote[];
}

export interface MarketObservation {
  readonly venue: string;
  readonly instrument: string;
  readonly timeframe: string;
  readonly at: number;
  readonly first: number;
  readonly last: number;
  readonly high: number;
  readonly low: number;
  readonly count: number;
  readonly volume: number;
  readonly changePct?: number;
}

export const observationKey = (series: MarketSeries): string => barKey(series);

/** bar 优先 OHLC；quote-only 用 last 填四价。 */
export function mergeObservation(
  tickAt: number,
  aggregate: BarAggregate | undefined,
  quote: MarketQuote | undefined,
): MarketObservation | undefined {
  if (aggregate === undefined && quote === undefined) return undefined;
  if (aggregate !== undefined) {
    return {
      venue: aggregate.venue, instrument: aggregate.instrument, timeframe: aggregate.timeframe,
      at: tickAt, first: aggregate.first, last: aggregate.last, high: aggregate.high, low: aggregate.low,
      count: aggregate.count, volume: aggregate.volume,
      ...(quote?.changePct === undefined ? {} : { changePct: quote.changePct }),
    };
  }
  return {
    venue: quote!.venue, instrument: quote!.instrument, timeframe: quote!.timeframe,
    at: tickAt, first: quote!.last, last: quote!.last, high: quote!.last, low: quote!.last,
    count: 0, volume: 0,
    ...(quote!.changePct === undefined ? {} : { changePct: quote!.changePct }),
  };
}
