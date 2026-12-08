/**
 * `nse` venue 的 manifest。
 *
 * 一个身份、一个市场(`stock`)、目录(上市名录)、日线(逐日全市场文件)、
 * 收盘快照，附日线模拟盘。没有分钟线、没有推送。
 *
 * @module dsh-invest-provider-nse/shared/manifest
 */

import { cashPaperExecution } from 'dsh-invest-executor-paper';
import type { VenueManifest } from 'dsh-invest';
import { PLUGIN_NAME, VENUE_ID, nseAccepts, nseSymbolOf } from './descriptor.ts';
import { nseCatalogFacet } from '../host/catalog.ts';
import { nseHistoryFacet } from '../host/history.ts';
import { nseSnapshotFacet } from '../host/snapshot.ts';

/**
 * NSE 的 manifest。
 * @returns 单元素数组。
 */
export function nseManifests(): VenueManifest[] {
  return [{
    id: VENUE_ID,
    plugin: PLUGIN_NAME,
    display: { zh: '印度国家证券交易所', en: 'National Stock Exchange of India' },
    description: {
      zh: '印度国家证券交易所(NSE)上市名录、日线与收盘快照(官方归档文件,免 Key)',
      en: 'NSE listed equities, daily candles and closing snapshot from the exchange’s own archive files (no key)',
    },
    assetClass: 'equity',
    marketType: 'stock',
    order: 26,
    markets: [{
      family: 'stock',
      display: { zh: '印股', en: 'India stocks' },
      symbols: { matches: nseAccepts },
      clock: {
        timezone: 'Asia/Kolkata',
        // 常规时段;盘前 09:00–09:15 与盘后不单独声明。
        sessions: [{ open: '09:15', close: '15:30' }],
      },
    }],
    facets: {
      catalog: nseCatalogFacet(),
      history: nseHistoryFacet(),
      execution: cashPaperExecution(VENUE_ID, {
        market: 'stock', currency: 'INR', tickerOf: nseSymbolOf, daily: true,
      }),
      snapshot: nseSnapshotFacet(),
    },
  }];
}
