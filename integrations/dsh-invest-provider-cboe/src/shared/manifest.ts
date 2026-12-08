// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `cboe` venue 的 manifest。
 *
 * Cboe 没有可枚举的目录接口（CSV 按指数名分文件），也没有推送与快照，所以
 * `catalog` 只是一份白名单种子，真正取数只有 `history`。市场轴用 `stock` 家族 ——
 * 指数日线的时钟与美股常规时段相同，而且 `assetClass: 'index'` 已经把它和个股分开。
 *
 * @module dsh-invest-provider-cboe/shared/manifest
 */

import type { VenueManifest } from 'dsh-invest';
import { PLUGIN_NAME, VENUE_ID, indexOf } from './descriptor.ts';
import { cboeCatalogFacet } from '../host/static-catalog.ts';
import { cboeHistoryFacet } from '../host/venue.ts';

/**
 * Cboe 的 manifest（一个 venue、一个市场族）。
 * @returns 单元素数组。
 */
export function cboeManifests(): VenueManifest[] {
  return [{
    id: VENUE_ID,
    plugin: PLUGIN_NAME,
    display: { zh: 'Cboe 指数', en: 'Cboe indices' },
    description: {
      zh: 'Cboe 自己计算、自己发布的波动率指数日线（VIX / VVIX / SKEW 等）',
      en: 'Daily candles for the volatility indices Cboe calculates and publishes itself (VIX / VVIX / SKEW and peers)',
    },
    assetClass: 'index',
    marketType: 'stock',
    markets: [{
      family: 'stock',
      display: { zh: 'Cboe 波动率指数', en: 'Cboe volatility indices' },
      // 白名单，不是正则：多一个不存在的代码只会换来一次 404 与一条「源坏了」的记录。
      symbols: { matches: (symbol) => indexOf(symbol) !== undefined },
      clock: {
        timezone: 'America/New_York',
        sessions: [{ open: '09:30', close: '16:00' }],
      },
    }],
    facets: {
      catalog: cboeCatalogFacet(),
      history: cboeHistoryFacet(),
    },
  }];
}
