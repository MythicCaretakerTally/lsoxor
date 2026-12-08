/**
 * 指数/板块/全球指数的 history-only venue。
 *
 * 它们没有拉取式 catalog/snapshot/detail：`catalog` 只是一份写死的蓝筹种子，
 * 市场页只把它们当 K 线源；详情页的 header 用 quoteHint，tab 用 dataset。这样
 * 不会把「一张指数快照」伪装成一条可交易标的。
 *
 * `eastmoney.index` 只认沪深 6 位代码（`1.000300`）；海外指数在 `100.` 下、代码
 * 是字母串（`N225` / `FTSE` / `GDAXI` / `FCHI`），所以是第三个 venue，而不是把
 * 两种代码塞进同一个 matcher —— 混在一起会让 `000001` 与 `N225` 争同一个轴。
 *
 * @module dsh-invest-provider-eastmoney/shared/index-manifest
 */

import type { VenueManifest } from 'dsh-invest';
import { eastmoneyIndexHistoryFacet } from '../host/index-history.ts';
import { eastmoneyMarkets } from '../host/facets.ts';
import { eastmoneyStaticCatalogFacet } from '../host/static-catalog.ts';

/** 两个只读 venue。 */
export function eastmoneyIndexManifests(): readonly VenueManifest[] {
  const stockMarket = eastmoneyMarkets('eastmoney.sh.stock')[0]!;
  const markets = (matches: (ticker: string) => boolean) => [{
    ...stockMarket,
    symbols: { matches },
  }];
  const marketsWithoutClock = (matches: (ticker: string) => boolean) => [{
    family: stockMarket.family,
    display: stockMarket.display,
    symbols: { matches },
  }];
  return [
    {
      id: 'eastmoney.index',
      display: { zh: '东财指数', en: 'Eastmoney index' },
      description: { zh: '指数 K 线（push2his），用于详情页图表', en: 'Index candles from push2his' },
      assetClass: 'index',
      marketType: 'stock',
      defaultMarket: 'stock',
      order: 80,
      markets: markets((ticker) => /^\d{6}$/.test(ticker)),
      facets: {
        history: eastmoneyIndexHistoryFacet('index'),
        catalog: eastmoneyStaticCatalogFacet('eastmoney.index'),
      },
    },
    {
      id: 'eastmoney.board',
      display: { zh: '东财板块', en: 'Eastmoney board' },
      description: { zh: '板块 K 线与成员（push2his / slist）', en: 'Board candles and members' },
      // 板块是成分集合，不是个股；用 index 类避免被个股详情模板误匹配。
      assetClass: 'index',
      marketType: 'stock',
      defaultMarket: 'stock',
      order: 81,
      markets: markets((ticker) => /^BK\d{4}$/.test(ticker)),
      facets: {
        history: eastmoneyIndexHistoryFacet('board'),
        catalog: eastmoneyStaticCatalogFacet('eastmoney.board'),
      },
    },
    {
      id: 'eastmoney.index.world',
      aliases: ['eastmoney.world'],
      display: { zh: '东财全球指数', en: 'Eastmoney world indices' },
      description: {
        zh: '海外指数 K 线（日经 / 富时 / DAX / CAC 等，push2his 100.<CODE>）',
        en: 'World index candles (Nikkei, FTSE, DAX, CAC…) from push2his 100.<CODE>',
      },
      assetClass: 'index',
      marketType: 'stock',
      defaultMarket: 'stock',
      order: 82,
      // 大写字母代码（`N225` / `GDAXI`）；排除 `BKxxxx` 板块，别让板块从这条轴进来。
      markets: marketsWithoutClock((ticker) => /^[A-Z][A-Z0-9.]{1,9}$/i.test(ticker) && !/^BK\d{4}$/i.test(ticker)),
      facets: {
        history: eastmoneyIndexHistoryFacet('world'),
        catalog: eastmoneyStaticCatalogFacet('eastmoney.index.world'),
      },
    },
  ];
}
