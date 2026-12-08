// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import type { MarketObservationPort, MarketSeries } from 'dsh-invest-executor-loop';
import type { CacheMark } from '../feed/bars-cache.ts';

export interface MarketObservationHostOptions {
  readonly marks: (series: MarketSeries) => Promise<readonly CacheMark[]>;
}

export function createMarketObservationPort(options: MarketObservationHostOptions): MarketObservationPort {
  return {
    async observe(series: readonly MarketSeries[]) {
      const quotes = [];
      for (const entry of series) {
        try {
          const marks = await options.marks(entry);
          const newest = [...marks].sort((left, right) => right.at - left.at).find((mark) => Number.isFinite(mark.price));
          if (newest !== undefined) quotes.push({ ...entry, at: newest.at, last: newest.price });
        } catch {
          // 单个 series 的行情缺失不影响其它 series。
        }
      }
      return quotes;
    },
  };
}
