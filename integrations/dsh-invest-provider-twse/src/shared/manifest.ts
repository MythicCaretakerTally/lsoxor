// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `twse` venue 的 manifest。
 *
 * 一个身份、一个市场(`stock`)、目录(官方上市公司名录)、日线(官网
 * 个股日成交资讯)、收盘快照(每日收盘行情)，附日线模拟盘。没有分钟线、没有推送 —— 交易所的
 * 公开渠道不提供,声明了就是撒谎。
 *
 * @module dsh-invest-provider-twse/shared/manifest
 */

import { cashPaperExecution } from 'dsh-invest-executor-paper';
import type { VenueManifest } from 'dsh-invest';
import { PLUGIN_NAME, VENUE_ID, twseAccepts, twseCodeOf } from './descriptor.ts';
import { twseCatalogFacet } from '../host/catalog.ts';
import { twseHistoryFacet } from '../host/history.ts';
import { twseSnapshotFacet } from '../host/snapshot.ts';

/** 台湾证交所的交易时段:09:00–13:30,午间不休市。 */
export const SESSIONS = [{ open: '09:00', close: '13:30' }] as const;

/**
 * TWSE 的 manifest。
 * @returns 单元素数组。
 */
export function twseManifests(): VenueManifest[] {
  return [{
    id: VENUE_ID,
    plugin: PLUGIN_NAME,
    display: { zh: '台湾证交所', en: 'Taiwan Stock Exchange' },
    description: {
      zh: '台湾证券交易所上市公司名录、日线与收盘快照(官方开放数据,免 Key)',
      en: 'TWSE listed companies, daily candles and closing snapshot from the exchange’s own open data (no key)',
    },
    assetClass: 'equity',
    marketType: 'stock',
    order: 24,
    markets: [{
      family: 'stock',
      display: { zh: '台股', en: 'Taiwan stocks' },
      symbols: { matches: twseAccepts },
      clock: {
        timezone: 'Asia/Taipei',
        sessions: [...SESSIONS],
      },
    }],
    facets: {
      catalog: twseCatalogFacet(),
      history: twseHistoryFacet(),
      execution: cashPaperExecution(VENUE_ID, {
        market: 'stock', currency: 'TWD', tickerOf: twseCodeOf, daily: true, lotSize: 1000,
      }),
      snapshot: twseSnapshotFacet(),
    },
  }];
}
