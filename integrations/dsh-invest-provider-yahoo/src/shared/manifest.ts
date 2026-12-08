/**
 * Yahoo 的股票 venue（美股 / 港股 / A 股 / 日股 / 韩股 / 台股 / 印度股）与美股指数。
 *
 * `history` 之外只提供一份静态蓝筹目录：Yahoo 没有可用的目录端点，目录里的行由
 * `host/static-catalog.ts` 的种子投影而来。一个市场一个 id 而不是一个 venue 的多个
 * market —— 同一个 family 在一个 manifest 里出现两次会被 `marketKey` 去重拒掉。
 *
 * @module dsh-invest-provider-yahoo/shared/manifest
 */

import { ashareExchangeOf, cashPaperExecution } from 'dsh-invest-executor-paper';
import type { VenueManifest } from 'dsh-invest';
import { CN_MARKET_HOLIDAYS, US_MARKET_HOLIDAYS } from './calendar.ts';
import {
  SOURCE_DESCRIPTION,
  type YahooMarket,
} from './descriptor.ts';
import {
  yahooCatalogFacet,
  yahooIndexCatalogFacet,
  yahooWorldIndexCatalogFacet,
} from '../host/static-catalog.ts';
import { yahooHistoryFacet } from '../host/venue.ts';
import {
  yahooAccepts,
  yahooSymbolOf,
  yahooIndexAccepts,
  yahooIndexSymbolOf,
  yahooWorldIndexAccepts,
  yahooWorldIndexSymbolOf,
} from '../host/symbol.ts';

interface VenueSpec {
  readonly id: string;
  readonly label: { readonly zh: string; readonly en: string };
  readonly display: { readonly zh: string; readonly en: string };
  readonly timezone: string;
  readonly sessions: readonly { readonly open: string; readonly close: string }[];
  readonly holidays?: readonly string[];
}

const VENUES: Readonly<Record<YahooMarket, VenueSpec>> = {
  us: {
    id: 'yahoo.us',
    label: { zh: 'Yahoo 美股', en: 'Yahoo US' },
    display: { zh: '美股', en: 'US equities' },
    timezone: 'America/New_York',
    sessions: [{ open: '09:30', close: '16:00' }],
    holidays: US_MARKET_HOLIDAYS,
  },
  hk: {
    id: 'yahoo.hk',
    label: { zh: 'Yahoo 港股', en: 'Yahoo HK' },
    display: { zh: '港股', en: 'Hong Kong stocks' },
    timezone: 'Asia/Hong_Kong',
    sessions: [{ open: '09:30', close: '12:00' }, { open: '13:00', close: '16:00' }],
  },
  cn: {
    id: 'yahoo.cn',
    label: { zh: 'Yahoo A 股', en: 'Yahoo A-shares' },
    display: { zh: 'A 股', en: 'China A-shares' },
    timezone: 'Asia/Shanghai',
    sessions: [{ open: '09:30', close: '11:30' }, { open: '13:00', close: '15:00' }],
    holidays: CN_MARKET_HOLIDAYS,
  },
  jp: {
    id: 'yahoo.jp',
    label: { zh: 'Yahoo 日股', en: 'Yahoo Japan' },
    display: { zh: '日股', en: 'Japan equities' },
    timezone: 'Asia/Tokyo',
    sessions: [{ open: '09:00', close: '11:30' }, { open: '12:30', close: '15:30' }],
  },
  kr: {
    id: 'yahoo.kr',
    label: { zh: 'Yahoo 韩股', en: 'Yahoo Korea' },
    display: { zh: '韩股', en: 'Korea equities' },
    timezone: 'Asia/Seoul',
    sessions: [{ open: '09:00', close: '15:30' }],
  },
  tw: {
    id: 'yahoo.tw',
    label: { zh: 'Yahoo 台股', en: 'Yahoo Taiwan' },
    display: { zh: '台股', en: 'Taiwan equities' },
    timezone: 'Asia/Taipei',
    sessions: [{ open: '09:00', close: '13:30' }],
  },
  in: {
    id: 'yahoo.in',
    label: { zh: 'Yahoo 印度股', en: 'Yahoo India' },
    display: { zh: '印度股', en: 'India equities' },
    timezone: 'Asia/Kolkata',
    sessions: [{ open: '09:15', close: '15:30' }],
  },
};

/** 全球指数按地区后缀分派时钟；US 复用美股假期。 */
const WORLD_INDEX_CLOCKS = {
  '.JP': { timezone: VENUES.jp.timezone, sessions: [...VENUES.jp.sessions] },
  '.HK': { timezone: VENUES.hk.timezone, sessions: [...VENUES.hk.sessions] },
  '.UK': { timezone: 'Europe/London', sessions: [{ open: '08:00', close: '16:30' }] },
  '.DE': { timezone: 'Europe/Berlin', sessions: [{ open: '09:00', close: '17:30' }] },
  '.FR': { timezone: 'Europe/Paris', sessions: [{ open: '09:00', close: '17:30' }] },
  '.US': {
    timezone: VENUES.us.timezone,
    sessions: [...VENUES.us.sessions],
    holidays: [...US_MARKET_HOLIDAYS],
  },
};

/**
 * 股票 venue 的 manifest。
 * @returns 七个股票市场各一份，最后追加美股指数。
 */
export function yahooManifests(): VenueManifest[] {
  const stocks: VenueManifest[] = (Object.keys(VENUES) as YahooMarket[]).map((market) => {
    const venue = VENUES[market];
    return {
      id: venue.id,
      display: venue.label,
      description: SOURCE_DESCRIPTION,
      assetClass: 'equity',
      marketType: 'stock',
      markets: [{
        family: 'stock',
        display: venue.display,
        symbols: { matches: yahooAccepts(market) },
        clock: {
          timezone: venue.timezone,
          sessions: [...venue.sessions],
          ...(venue.holidays === undefined ? {} : { holidays: [...venue.holidays] }),
        },
      }],
      facets: {
        catalog: yahooCatalogFacet(market),
        history: yahooHistoryFacet(market),
        execution: cashPaperExecution(venue.id, {
          market: 'stock',
          currency: { us: 'USD', cn: 'CNY', hk: 'HKD', jp: 'JPY', kr: 'KRW', tw: 'TWD', in: 'INR' }[market],
          lotSize: market === 'jp' ? 100 : market === 'tw' ? 1_000 : undefined,
          tickerOf(raw) {
            const ticker = yahooSymbolOf(market, raw);
            if (market === 'cn' && ticker) {
              const exchange = ticker.endsWith('.SS') ? 'SH' : 'SZ';
              if (ashareExchangeOf(ticker.slice(0, 6)) !== exchange) return undefined;
            }
            return ticker;
          },
        }),
      },
    };
  });
  const us = VENUES.us;
  const index: VenueManifest = {
    id: 'yahoo.index',
    display: { zh: 'Yahoo 美股指数', en: 'Yahoo US indices' },
    description: { zh: '美股指数分钟与日线（Yahoo 图表接口，免 Key）', en: 'US index intraday and daily candles from the Yahoo chart endpoint' },
    assetClass: 'index',
    marketType: 'stock',
    order: 36,
    markets: [{
      family: 'stock',
      display: { zh: '美股指数', en: 'US indices' },
      symbols: { matches: (ticker: string) => yahooIndexAccepts(ticker) },
      clock: {
        timezone: us.timezone,
        sessions: [...us.sessions],
        ...(us.holidays === undefined ? {} : { holidays: [...us.holidays] }),
      },
    }],
    facets: {
      catalog: yahooIndexCatalogFacet(),
      history: yahooHistoryFacet('us', {
        symbolOf: yahooIndexSymbolOf,
        planes: { stock: 'index:us' },
      }),
    },
  };
  const indexWorld: VenueManifest = {
    id: 'yahoo.index.world',
    display: { zh: 'Yahoo 全球指数', en: 'Yahoo world indices' },
    description: {
      zh: '全球主要指数的分钟与日线（Yahoo 图表接口，免 Key）',
      en: 'Global index intraday and daily candles from the Yahoo chart endpoint',
    },
    assetClass: 'index',
    marketType: 'stock',
    order: 37,
    markets: [{
      family: 'stock',
      display: { zh: '全球指数', en: 'World indices' },
      symbols: { matches: (ticker: string) => yahooWorldIndexAccepts(ticker) },
      clocks: WORLD_INDEX_CLOCKS,
    }],
    facets: {
      catalog: yahooWorldIndexCatalogFacet(),
      history: yahooHistoryFacet('us', {
        symbolOf: yahooWorldIndexSymbolOf,
        planes: { stock: 'index:world' },
      }),
    },
  };
  return [...stocks, index, indexWorld];
}
