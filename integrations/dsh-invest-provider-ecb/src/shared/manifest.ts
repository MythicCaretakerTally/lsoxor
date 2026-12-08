// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * `ecb.fx` 的 manifest：一个外汇市场 + 静态目录 + 日线。
 *
 * 与同包的三个 dataset 分开注册：dataset 是「一条统计序列」，venue 是「可以画 K 线
 * 的标的」。参考汇率虽然是央行发布的，但它有交易日的日频值，可以按外汇市场画图。
 *
 * @module dsh-invest-provider-ecb/shared/manifest
 */

import { cashPaperExecution } from 'dsh-invest-executor-paper';
import type { VenueManifest } from 'dsh-invest';
import { ecbFxCatalogFacet } from '../host/fx-catalog.ts';
import { ecbFxHistoryFacet } from '../host/fx-history.ts';
import { ECB_FX_DEFAULT_INSTRUMENT, ECB_FX_VENUE, ecbFxAccepts, ecbFxPairOf } from './fx.ts';

/** 外汇的时钟：一天 24 小时；周末休市由宿主的 openWindows 过滤。 */
const FX_CLOCK = Object.freeze({
  timezone: 'UTC',
  sessions: [{ open: '00:00', close: '24:00' }],
});

/** `ecb.fx` 的注册项。 */
export function ecbManifests(): readonly VenueManifest[] {
  return [{
    id: ECB_FX_VENUE,
    display: { zh: 'ECB 外汇参考汇率', en: 'ECB FX reference rates' },
    description: {
      zh: '欧元区每日参考汇率：欧元直盘与主要交叉盘（日线；周/月由日线聚合）',
      en: 'ECB daily euro reference rates: euro pairs and major crosses (daily; weekly/monthly aggregated)',
    },
    assetClass: 'fx',
    marketType: 'fx',
    order: 59,
    defaultInstrument: ECB_FX_DEFAULT_INSTRUMENT,
    markets: [{
      family: 'fx',
      display: { zh: '外汇', en: 'Forex' },
      symbols: { matches: (ticker: string) => ecbFxAccepts(ticker) },
      clock: FX_CLOCK,
    }],
    facets: {
      catalog: ecbFxCatalogFacet(),
      history: ecbFxHistoryFacet(),
      execution: cashPaperExecution(ECB_FX_VENUE, {
        market: 'fx', currency: 'USD', daily: true,
        tickerOf(raw) {
          const pair = ecbFxPairOf(raw);
          return pair?.quote === 'USD' ? pair.ticker : undefined;
        },
      }),
    },
  }];
}
