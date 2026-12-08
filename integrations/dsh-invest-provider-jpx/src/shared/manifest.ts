/**
 * `jpx` venue 的 manifest。
 *
 * 一个身份、一个市场(`stock`)、目录(上場銘柄一覧)与日线(J-Quants)，附日线模拟盘。
 * 目录免 Key;日线要 `JQUANTS_API_KEY`。
 *
 * @module dsh-invest-provider-jpx/shared/manifest
 */

import { cashPaperExecution } from 'dsh-invest-executor-paper';
import type { VenueManifest } from 'dsh-invest';
import { PLUGIN_NAME, VENUE_ID, jpxAccepts, jpxCodeOf } from './descriptor.ts';
import { jpxCatalogFacet } from '../host/catalog.ts';
import { jpxHistoryFacet } from '../host/history.ts';

/**
 * JPX 的 manifest。
 * @returns 单元素数组。
 */
export function jpxManifests(): VenueManifest[] {
  return [{
    id: VENUE_ID,
    plugin: PLUGIN_NAME,
    display: { zh: '东京证交所', en: 'Tokyo Stock Exchange' },
    description: {
      zh: '东京证券交易所上市名录(免 Key)与 J-Quants 日线(需 API Key,免费档延迟 12 周)',
      en: 'JPX listed companies (no key) and J-Quants daily candles (API key required; the free plan is delayed 12 weeks)',
    },
    assetClass: 'equity',
    marketType: 'stock',
    order: 25,
    requiresApiKey: true,
    markets: [{
      family: 'stock',
      display: { zh: '日股', en: 'Japan stocks' },
      symbols: { matches: jpxAccepts },
      clock: {
        timezone: 'Asia/Tokyo',
        // 前场 09:00–11:30、后场 12:30–15:30(2024 年 11 月起收盘延到 15:30)。
        sessions: [{ open: '09:00', close: '11:30' }, { open: '12:30', close: '15:30' }],
      },
    }],
    facets: {
      catalog: jpxCatalogFacet(),
      history: jpxHistoryFacet(),
      execution: cashPaperExecution(VENUE_ID, {
        market: 'stock', currency: 'JPY', tickerOf: jpxCodeOf, daily: true, lotSize: 100,
      }),
    },
  }];
}
