// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 行情 spark 与核心历史库的接缝：自选和会话持仓共用同一条价格链。
 *
 * 持久副本在 IndexedDB 历史库；写盘前摘掉 spark/average/times/volume，
 * 首帧缺 spark 时再异步水合回来。
 *
 * @module dsh-invest/client/quote-spark-history
 */

import type { InvestHistoryApi, WatchlistQuote } from './service.ts';

const MINUTE = 60_000;

const SPARK_INTERVAL_MS: Readonly<Record<string, number>> = {
  '1m': MINUTE,
  '5m': 5 * MINUTE,
  '15m': 15 * MINUTE,
  '30m': 30 * MINUTE,
  '1h': 60 * MINUTE,
  '1d': 24 * 60 * MINUTE,
};

function queryOf(quote: WatchlistQuote): {
  venue: string;
  ticker: string;
  timeframe: string;
  session: string;
} | undefined {
  const venue = quote.venue?.trim() ?? '';
  const ticker = quote.ticker?.trim() ?? '';
  if (venue === '' || ticker === '') return undefined;
  return { venue, ticker, timeframe: quote.sparkInterval ?? '1m', session: 'spark' };
}

function pointsOf(quote: WatchlistQuote): readonly {
  time: number;
  value: number;
  average?: number;
  volume?: number;
}[] {
  const values = quote.spark;
  if (values === undefined || values.length < 2) return [];
  const average = quote.sparkAverage;
  const volumes = quote.sparkVolume;
  const times = quote.sparkTimes;
  const step = (quote.sparkInterval === undefined ? MINUTE : SPARK_INTERVAL_MS[quote.sparkInterval]) ?? MINUTE;
  const start = quote.asOf - (values.length - 1) * step;
  return values.map((value, index) => ({
    time: times?.[index] ?? start + index * step,
    value,
    ...(average !== undefined && average.length === values.length && Number.isFinite(average[index])
      ? { average: average[index]! }
      : {}),
    ...(volumes !== undefined && volumes.length === values.length && Number.isFinite(volumes[index])
      ? { volume: volumes[index]! }
      : {}),
  }));
}

/** 把行情里的 spark 写进历史库；失败静默（spark 只是走势列）。 */
export function rememberQuoteSparks(quotes: readonly WatchlistQuote[], history: InvestHistoryApi): void {
  for (const quote of quotes) {
    const query = queryOf(quote);
    if (query === undefined) continue;
    const points = pointsOf(quote);
    if (points.length === 0) continue;
    void history.writeLine(query, points).catch(() => { /* 缓存写失败不影响行情 */ });
  }
}

/** 行情落盘前摘掉 spark/average/times/volume：持久副本只在历史库。 */
export function stripQuoteSpark(quote: WatchlistQuote): WatchlistQuote {
  if (quote.spark === undefined && quote.sparkAverage === undefined && quote.sparkTimes === undefined
    && quote.sparkVolume === undefined) {
    return quote;
  }
  const {
    spark: _spark,
    sparkAverage: _average,
    sparkTimes: _times,
    sparkVolume: _volume,
    ...rest
  } = quote;
  return rest;
}

/**
 * 从历史库补齐缺少 spark 的行情。
 * @param quotes - 缺 spark 的行。
 * @param history - 核心历史库面。
 * @returns 补好的行（补不到的保持原样）。
 */
export async function hydrateQuoteSparks(
  quotes: readonly WatchlistQuote[],
  history: InvestHistoryApi,
): Promise<readonly WatchlistQuote[]> {
  const out: WatchlistQuote[] = [];
  for (const quote of quotes) {
    if (quote.spark !== undefined) {
      out.push(quote);
      continue;
    }
    const query = queryOf(quote);
    if (query === undefined) {
      out.push(quote);
      continue;
    }
    let points: Awaited<ReturnType<InvestHistoryApi['readLine']>>;
    try {
      points = await history.readLine(query);
    } catch {
      points = undefined;
    }
    if (points === undefined || points.length < 2) {
      out.push(quote);
      continue;
    }
    const spark = points.map((point) => point.value);
    const sparkTimes = points.map((point) => point.time);
    const average = points.every((point) => point.average !== undefined)
      ? points.map((point) => point.average!)
      : undefined;
    const volume = points.every((point) => point.volume !== undefined)
      ? points.map((point) => point.volume!)
      : undefined;
    out.push({
      ...quote,
      spark,
      sparkTimes,
      ...(average === undefined ? {} : { sparkAverage: average }),
      ...(volume === undefined ? {} : { sparkVolume: volume }),
    });
  }
  return out;
}
