// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * `fortytwo` venue 的 manifest：一个身份 + 五个切面。
 *
 * 仅本地模拟盘（不调用链上合约）；不声明 `stream`
 * （没有公开 WS）；不声明 `lake`（还没验证回填价值）；不声明 `snapshot`（价格走
 * 批量 `quote`）。
 *
 * @module dsh-invest-provider-fortytwo/shared/manifest
 */

import { cashPaperExecution } from 'dsh-invest-executor-paper';
import type { VenueManifest } from 'dsh-invest';
import { createFortytwoCatalog } from '../host/catalog.ts';
import { createFortytwoDetail } from '../host/detail.ts';
import { createFortytwoHistory } from '../host/history.ts';
import { createFortytwoQuote } from '../host/quote.ts';
import { acceptsFortytwoTicker, parseTicker, tickerOf } from '../host/ticker.ts';
import {
  ASSET_CLASS,
  MARKET_DISPLAY,
  MARKET_KEY,
  MARKET_TYPE,
  PLUGIN_NAME,
  VENUE_DESCRIPTION,
  VENUE_ID,
  VENUE_LABEL,
  VENUE_LINKS,
  VENUE_ORDER,
} from './descriptor.ts';

/** manifest 工厂的可注入面（测试/镜像用）。 */
export interface FortytwoManifestOptions {
  readonly base?: string;
  readonly pages?: number;
  readonly now?: () => number;
  readonly warn?: (message: string) => void;
}

/**
 * 42.space 的注册项。
 * @param options - origin、页数、时钟与诊断出口。
 * @returns 单元素数组。
 */
export function fortytwoManifests(options: FortytwoManifestOptions = {}): readonly VenueManifest[] {
  const base = options.base;
  const pages = options.pages;
  const now = options.now;
  return [{
    id: VENUE_ID,
    plugin: PLUGIN_NAME,
    display: VENUE_LABEL,
    description: VENUE_DESCRIPTION,
    assetClass: ASSET_CLASS,
    marketType: MARKET_TYPE,
    order: VENUE_ORDER,
    defaultMarket: MARKET_KEY,
    links: VENUE_LINKS,
    markets: [{
      family: 'prediction',
      display: MARKET_DISPLAY,
      // 24/7：事件结果代币一直可撮合（市场生命周期由结果与结算决定）。
      symbols: { matches: acceptsFortytwoTicker },
    }],
    facets: {
      catalog: createFortytwoCatalog({
        ...(base === undefined ? {} : { base }),
        ...(pages === undefined ? {} : { pages }),
        ...(options.warn === undefined ? {} : { warn: options.warn }),
      }),
      execution: cashPaperExecution(VENUE_ID, {
        market: MARKET_KEY, currency: 'USDT',
        tickerOf(raw) {
          const parsed = parseTicker(raw);
          return parsed && tickerOf(parsed.market, parsed.tokenId);
        },
      }),
      history: createFortytwoHistory({
        ...(base === undefined ? {} : { base }),
        ...(now === undefined ? {} : { now }),
      }),
      quote: createFortytwoQuote({
        ...(base === undefined ? {} : { base }),
        ...(now === undefined ? {} : { now }),
      }),
      detail: createFortytwoDetail({
        ...(base === undefined ? {} : { base }),
        ...(now === undefined ? {} : { now }),
      }),
    },
  }];
}
