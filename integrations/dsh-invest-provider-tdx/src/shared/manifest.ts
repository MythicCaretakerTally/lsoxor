/**
 * `tdx` venue 的登记：目录、日线历史、横截面快照与湖回填。
 *
 * @module dsh-invest-provider-tdx/shared/manifest
 */

import { cashPaperExecution } from 'dsh-invest-executor-paper';
import type { DataKind, Timeframe, VenueManifest } from 'dsh-invest';
import type { TdxDays } from '../host/days.ts';
import { tdxCatalog, tdxHistory, tdxSnapshot } from '../host/facets.ts';
import { createTdxLakeDriver } from '../host/lake.ts';
import {
  FEED_CLOCK,
  isEquity,
  LAKE_CALENDAR,
  TDX_MARKET,
  TDX_VENUE,
} from './venue.ts';

export interface TdxVenueOptions {
  /** 逐日包缓存（四个面共享）。 */
  readonly days: TdxDays;
}

/**
 * 造 `tdx` venue。
 *
 * @param options - 逐日包缓存。
 * @returns 一份带 catalog/history/snapshot/lake 的 manifest。
 */
export function tdxVenue(options: TdxVenueOptions): VenueManifest {
  return {
    id: TDX_VENUE,
    display: { zh: '通达信盘后包', en: 'TDX end-of-day packages' },
    description: {
      zh: '通达信官网按日发布的沪深京 A 股盘后包：全市场日行情，单标的日线由逐日包拼出',
      en: 'TDX daily packages: whole-market A-share end-of-day quotes; single-symbol bars are stitched from the daily packages',
    },
    assetClass: 'equity',
    marketType: 'stock',
    // 热读的冷启动要逐日包，排在 tencent 之后；显式 `tdx:600519` 不受影响。
    order: 50,
    markets: [{
      family: 'stock',
      display: { zh: '沪深京 A 股', en: 'A-shares (SSE/SZSE/BSE)' },
      symbols: { matches: (ticker) => isEquity(ticker) },
      clock: FEED_CLOCK,
      tick: { price: 0.01, amount: 1 },
    }],
    facets: {
      catalog: tdxCatalog(options.days),
      history: tdxHistory(options.days),
      execution: cashPaperExecution(TDX_VENUE, {
        market: TDX_MARKET, currency: 'CNY', daily: true, tickerOf: (raw) => isEquity(raw) ? raw : undefined,
      }),
      snapshot: tdxSnapshot(options.days),
      lake: {
        caps: {
          markets: [TDX_MARKET],
          kinds: ['trade'],
          weightPerMinute: 60,
          calendars: { [TDX_MARKET]: LAKE_CALENDAR },
        },
        create(port) {
          const bars = createTdxLakeDriver(port, options.days);
          // `create()` 的对象是核心读市场元数据的那一层；只把 bars 放进去会丢掉 timeframes。
          const driver: {
            readonly id: string;
            readonly marketTypes: readonly string[];
            readonly kinds: readonly DataKind[];
            readonly timeframes: readonly Timeframe[];
            readonly bars: typeof bars;
          } = {
            id: bars.id,
            marketTypes: bars.marketTypes,
            kinds: bars.kinds,
            timeframes: bars.timeframes,
            bars,
          };
          return driver;
        },
        map: { venue: TDX_VENUE, marketType: TDX_MARKET },
      },
    },
  };
}
