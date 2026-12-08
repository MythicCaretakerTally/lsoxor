/**
 * 港股 / 美股个股的 history-only venue。
 *
 * 为什么单独两个 venue：市场号、交易时钟、代码形状都不同（港股 5 位数字 +
 * `Asia/Hong_Kong`，美股字母 + `America/New_York`）。塞进一个 venue 会让
 * 「这个代码属于哪个市场」变成猜；行情页的详情图本来就知道自己打开的是港股
 * 还是美股（来自 `sina:hk` / `sina:us` 的行），所以拆开是免费的。
 *
 * 目录走各自市场的 `clist` 全量列表；history 只回答「这一段 K 线是什么」。
 * 周期按市场分开声明 —— 港股有 5–60 分钟，美股只有日/周/月，两者都靠
 * `trends2` 提供 1 分钟。
 *
 * @module dsh-invest-provider-eastmoney/shared/overseas-manifest
 */

import type { MarketDecl, VenueManifest } from 'dsh-invest';
import { eastmoneyOverseasHistoryFacet } from '../host/stock-history.ts';
import { eastmoneyOverseasCatalogFacet } from '../host/overseas-catalog.ts';

/** 港股交易时钟；节假日表由上游行情日自己体现，不在这里维护。 */
const HK_CLOCK = {
  timezone: 'Asia/Hong_Kong',
  sessions: [{ open: '09:30', close: '12:00' }, { open: '13:00', close: '16:00' }],
};

/** 美股常规时段；盘前/盘后不在日线里。 */
const US_CLOCK = {
  timezone: 'America/New_York',
  sessions: [{ open: '09:30', close: '16:00' }],
};

/** 单市场声明。 */
function market(
  display: { zh: string; en: string },
  matches: (ticker: string) => boolean,
  clock: typeof HK_CLOCK | typeof US_CLOCK,
): readonly MarketDecl[] {
  return [{ family: 'stock', display, symbols: { matches }, clock }];
}

/** 两个 history-only venue。 */
export function eastmoneyOverseasManifests(): readonly VenueManifest[] {
  return [
    {
      id: 'eastmoney.hk.stock',
      display: { zh: '东方财富·港股', en: 'Eastmoney · Hong Kong stocks' },
      description: {
        zh: '港股个股 K 线（push2his 116.<5 位代码>；日/周/月、5–60 分钟，1 分钟为最近 5 个交易日的分时）',
        en: 'Hong Kong stock candles (push2his 116.<5-digit code>): daily/weekly/monthly, 5m–1h, and 1m for the last 5 sessions',
      },
      assetClass: 'equity',
      marketType: 'stock',
      defaultMarket: 'stock',
      order: 83,
      markets: market({ zh: '港股', en: 'Hong Kong stocks' }, (ticker) => /^\d{5}$/.test(ticker), HK_CLOCK),
      facets: {
        history: eastmoneyOverseasHistoryFacet('hk'),
        catalog: eastmoneyOverseasCatalogFacet('hk'),
      },
    },
    {
      id: 'eastmoney.us.stock',
      display: { zh: '东方财富·美股', en: 'Eastmoney · US stocks' },
      description: {
        zh: '美股个股 K 线（push2his 105/106/107.<代码>，按交易所自动探测；日/周/月与 1 分钟分时，无 5–60 分钟）',
        en: 'US stock candles (push2his 105/106/107.<code>, exchange probed automatically): daily/weekly/monthly and 1m, no 5m–1h',
      },
      assetClass: 'equity',
      marketType: 'stock',
      defaultMarket: 'stock',
      order: 84,
      markets: market(
        { zh: '美股', en: 'US stocks' },
        (ticker) => /^[A-Za-z][A-Za-z0-9.-]{0,9}$/.test(ticker),
        US_CLOCK,
      ),
      facets: {
        history: eastmoneyOverseasHistoryFacet('us'),
        catalog: eastmoneyOverseasCatalogFacet('us'),
      },
    },
  ];
}
