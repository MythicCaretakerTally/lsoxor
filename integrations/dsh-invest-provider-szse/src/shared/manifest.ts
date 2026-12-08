/**
 * 深交所的 manifest：一个身份 + 两个切面。
 *
 * 身份（`szse` / 深市 ETF）只在这里出现一次；核心把 catalog / history 反投影成
 * 旧的 `Venue`，老的 `/data/*`、图表与设置页一行不改。
 *
 * @module dsh-invest-provider-szse/shared/manifest
 */

import type { LakeFacet, VenueManifest } from 'dsh-invest';
import { szseCatalogFacet, szseHistoryFacet, szseMarkets } from '../host/facets.ts';
import { createSzseStream } from '../host/stream.ts';
import { createSzseEtfDriver, LAKE_CALENDAR, LAKE_MARKET_TYPE } from '../host/lake.ts';
import { szseExecutionFacet } from '../host/execution.ts';
import { SITE_BASE, SOURCE_DESCRIPTION, SOURCE_ID, SOURCE_LABEL } from './descriptor.ts';

/** 湖切面：只回填日线；周/月由历史切面聚合，不进湖。 */
function szseLakeFacet(): LakeFacet {
  return {
    caps: {
      markets: [LAKE_MARKET_TYPE],
      kinds: ['trade'],
      weightPerMinute: 60,
      calendars: { [LAKE_MARKET_TYPE]: LAKE_CALENDAR },
    },
    map: { venue: SOURCE_ID, marketType: LAKE_MARKET_TYPE },
    create(port) {
      const bars = createSzseEtfDriver(port.fetchJson as never);
      return { id: bars.id, marketTypes: bars.marketTypes, kinds: bars.kinds, timeframes: ['1d'], bars };
    },
  };
}

/** manifest 工厂的可选端口。 */
export interface SzseManifestOptions {
  /** 诊断出口（插件入口接宿主 logger；缺省由目录切面回退 console）。 */
  readonly warn?: (message: string) => void;
}

/**
 * 深交所的注册项。
 * @param options - 诊断出口；目录中途失败时用它说明中断位置。
 * @returns 单元素数组（一个 venue 一份 manifest）。
 */
export function szseManifests(options: SzseManifestOptions = {}): readonly VenueManifest[] {
  return [{
    id: SOURCE_ID,
    display: SOURCE_LABEL,
    description: SOURCE_DESCRIPTION,
    assetClass: 'etf',
    marketType: 'stock',
    // 与东财、上交所等 ETF 源同一族；数字只决定设置页的排列顺序。
    order: 22,
    markets: szseMarkets(),
    facets: {
      catalog: szseCatalogFacet(SITE_BASE, options.warn === undefined ? {} : { warn: options.warn }),
      history: szseHistoryFacet(),
      stream: createSzseStream(),
      lake: szseLakeFacet(),
      execution: szseExecutionFacet(SOURCE_ID, LAKE_MARKET_TYPE),
    },
  }];
}
