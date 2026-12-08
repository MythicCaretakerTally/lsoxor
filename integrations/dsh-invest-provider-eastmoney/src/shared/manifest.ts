// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 东方财富的 manifest：一个身份 + 四个切面（catalog / history / detail / lake）。
 *
 * 详情切面原先走 `ctx.invest.provideDetail`（跨 venue），现在并进同一份 manifest：
 * 它认的是**目标标的** `{ venue, symbol }`（CN 四家 venue 上的 A 股/场内基金），
 * 而不是本 venue 自己的市场 —— 所以 `accepts` 仍按原 provider 的规则判断。
 *
 * @module dsh-invest-provider-eastmoney/shared/manifest
 */

import type { DetailFacet, LakeFacet, VenueManifest } from 'dsh-invest';
import { eastmoneyDetailPlaneOf, eastmoneyDetailProvider } from '../host/detail.ts';
import { createEastmoneyStream } from '../host/stream.ts';
import { createEastmoneyQuoteFacet } from '../host/datasets.ts';
import { eastmoneyExecutionFacet } from '../host/execution.ts';
import { eastmoneyCatalogFacet, eastmoneyHistoryFacet, eastmoneyMarkets } from '../host/facets.ts';
import { createEastmoneyEtfDriver, lakeCalendarOf, lakeMarketTypeOf } from '../host/lake.ts';
import { pacedFetch } from '../host/pacing.ts';
import { SOURCE_DESCRIPTION, SOURCE_ID, SOURCE_LABEL, VENUES } from './descriptor.ts';
import { eastmoneyIndexManifests } from './index-manifest.ts';
import { eastmoneyOverseasManifests } from './overseas-manifest.ts';

/**
 * 造东方财富的详情切面。
 *
 * 取数/解析全部留在 `host/detail.ts`；这里只做 manifest 要求的形状转换。
 * @returns 声明 `news` / `profile` 的详情切面。
 */
export function eastmoneyDetailFacet(): DetailFacet {
  const provider = eastmoneyDetailProvider();
  return {
    caps: { sections: ['news', 'profile'], planes: ['stock:cn', 'etf:cn'] },
    priority: provider.priority ?? 100,
    planeOf: (ref) => eastmoneyDetailPlaneOf(ref),
    accepts: (ref) => provider.accepts({ venue: ref.venue, ticker: ref.symbol }),
    news: (query, ports) => provider.news!(query, ports),
    profile: (query, ports) => provider.profile!(query, ports),
  };
}

/**
 * 湖切面：场内基金日线回填。
 *
 * `map` 是「读写同一份身份」的唯一来源：湖按它落盘，热读按它反查。市场类型必须与
 * manifest 的 `family`（`etf`）一致，否则 `/markets` 上会出现一个没有驱动认领的格子。
 * @returns 只回填 `etf` / 日线的湖切面。
 */
export function eastmoneyLakeFacet(venue: string): LakeFacet {
  return {
    caps: {
      markets: [lakeMarketTypeOf(venue)],
      kinds: ['trade'],
      weightPerMinute: 60,
      calendars: { [lakeMarketTypeOf(venue)]: lakeCalendarOf(venue) },
    },
    map: { venue, marketType: lakeMarketTypeOf(venue) },
    create(port) {
      const bars = createEastmoneyEtfDriver(venue, pacedFetch(port.fetchJson) as never);
      // 湖读市场元数据时看的是这一层；只给 bars 会丢掉 timeframes。
      return { id: bars.id, marketTypes: bars.marketTypes, kinds: bars.kinds, bars };
    },
  };
}

/**
 * 东方财富的注册项。
 * @returns 单元素数组（一个 venue 一份 manifest）。
 */
export function eastmoneyManifests(): readonly VenueManifest[] {
  const listed: VenueManifest[] = VENUES.map((venue, index) => ({
    id: venue.id,
    display: venue.display,
    description: venue.description,
    assetClass: venue.marketType === 'etf' ? 'etf' : 'equity',
    marketType: 'stock',
    order: 20 + index,
    markets: eastmoneyMarkets(venue.id),
    facets: {
      catalog: eastmoneyCatalogFacet(venue.id),
      history: eastmoneyHistoryFacet(venue.id),
      // 同一份 detail 注册三次会让合并式 profile 把上游读三遍；只挂一份。
      ...(venue.id === 'eastmoney.sh.stock' ? { detail: eastmoneyDetailFacet() } : {}),
      stream: createEastmoneyStream({ venue: venue.id, warn: (message) => console.warn(`[eastmoney] ${message}`) }),
      quote: createEastmoneyQuoteFacet(),
      lake: eastmoneyLakeFacet(venue.id),
      // 执行切面的市场键与湖一致（etf/stock）：模拟盘 id 是
      // `paper:<venue>:<market>`，核心按湖推导的 id 也是同一拼法。
      execution: eastmoneyExecutionFacet(venue.id, lakeMarketTypeOf(venue.id)),
    },
  }));
  return [...listed, ...eastmoneyIndexManifests(), ...eastmoneyOverseasManifests()];
}
