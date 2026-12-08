/**
 * 上交所的 manifest：一个身份 + 两个切面。
 *
 * 身份（`sse` / 沪市 ETF）只在这里出现一次；`catalog` 与 `history` 是同一份
 * 注册的切面，由核心反投影成旧的 `Venue`。这里不碰注册表、不碰 effect ——
 * 那是 `src/index.ts` 的事。
 *
 * @module dsh-invest-provider-sse/shared/manifest
 */

import type { LakeFacet, VenueManifest } from 'dsh-invest';
import { sseCatalogFacet, sseHistoryFacet, sseMarkets } from '../host/facets.ts';
import { createSseStream } from '../host/stream.ts';
import { createSseEtfDriver, LAKE_CALENDAR, LAKE_MARKET_TYPE } from '../host/lake.ts';
import { sseExecutionFacet } from '../host/execution.ts';
import { SOURCE_DESCRIPTION, SOURCE_ID, SOURCE_LABEL } from './descriptor.ts';

/** 湖切面：只回填日线；周/月由历史切面聚合，不进湖。 */
function sseLakeFacet(): LakeFacet {
  return {
    caps: {
      markets: [LAKE_MARKET_TYPE],
      kinds: ['trade'],
      weightPerMinute: 60,
      calendars: { [LAKE_MARKET_TYPE]: LAKE_CALENDAR },
    },
    map: { venue: SOURCE_ID, marketType: LAKE_MARKET_TYPE },
    create(port) {
      const bars = createSseEtfDriver(port.fetchJson as never);
      return { id: bars.id, marketTypes: bars.marketTypes, kinds: bars.kinds, timeframes: ['1d'], bars };
    },
  };
}

/**
 * 上交所的注册项。
 * @returns 单元素数组（一个 venue 一份 manifest）。
 */
export function sseManifests(): readonly VenueManifest[] {
  return [{
    id: SOURCE_ID,
    display: SOURCE_LABEL,
    description: SOURCE_DESCRIPTION,
    assetClass: 'etf',
    marketType: 'stock',
    // 东财 20、腾讯 10：沪市 ETF 排在它们之后，设置页不抢前面两行。
    order: 30,
    markets: sseMarkets(),
    facets: {
      catalog: sseCatalogFacet(),
      history: sseHistoryFacet(),
      stream: createSseStream(),
      lake: sseLakeFacet(),
      execution: sseExecutionFacet(SOURCE_ID, LAKE_MARKET_TYPE),
    },
  }];
}
