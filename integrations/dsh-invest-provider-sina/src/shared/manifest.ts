// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 新浪期货的 manifest：一个身份 + 静态目录 + 一条 history 切面。
 *
 * 行情快照（`sina:futures` / `sina:metals`）与 K 线是**两套身份**：
 * 快照没有标的与周期轴，塞进 venue 会把「一张表」写成「N 条序列」。所以这里只
 * 注册 K 线与它的静态目录 —— 没有盘口、没有快照。目录就是已认过的连续合约表，
 * 不额外请求上游；否则标的搜索里这一页永远是空的。
 *
 * 市场家族用 `stock`：连续合约（`AU0` / `GC`）没有到期日，而 `future` 家族的
 * `MarketDecl` 必须带 `ContractSpec`（expiry）。把连续合约写成 `future` 只能编
 * 一个假到期日；`assetClass: 'future'` 才是给界面看的正确分类。
 *
 * @module dsh-invest-provider-sina/shared/manifest
 */

import { ashareExchangeOf, cashPaperExecution } from 'dsh-invest-executor-paper';
import type { VenueManifest } from 'dsh-invest';
import { sinaFuturesCatalogFacet } from '../host/futures-catalog.ts';
import { sinaFuturesHistoryFacet } from '../host/futures-history.ts';
import { createSinaStream } from '../host/stream.ts';
import { createSinaQuoteFacet } from '../host/datasets.ts';
import { sinaFuturesAccepts } from './futures.ts';
import {
  SINA_ETF_VENUE,
  SINA_INDEX_VENUE,
  SINA_STOCK_CLOCK,
  SINA_STOCK_VENUE,
  sinaEtfAccepts,
  sinaIndexAccepts,
  sinaStockAccepts,
} from './stock.ts';
import { sinaStockHistoryFacet } from '../host/stock-history.ts';
import {
  sinaEtfCatalogFacet,
  sinaIndexCatalogFacet,
  sinaStockCatalogFacet,
} from '../host/stock-catalog.ts';
import { sinaStockQuoteFacet } from '../host/stock-quote.ts';
import { createSinaStockStream } from '../host/stock-stream.ts';
import { sinaDetailFacet } from '../host/detail.ts';

/** venue id；行情页的详情 target 用它。 */
export const SINA_FUTURES_VENUE = 'sina.futures';

/** 新浪期货的注册项。 */
export function sinaManifests(): readonly VenueManifest[] {
  return [{
    /*
     * A 股：只做 history（1m/5m/…/1d/1w）。没有目录/快照/推送，所以不抢
     * 东财/腾讯的目录位；图表可以用 `sina.cn:sh600519` 直接画，分时的 1m 带 amount。
     */
    id: SINA_STOCK_VENUE,
    display: { zh: '新浪 A 股', en: 'Sina A-shares' },
    description: {
      zh: '沪深 A 股 1 分钟到周线的历史（新浪公开端点；1 分钟带成交额）',
      en: 'History for China A-shares from 1-minute to weekly (public Sina endpoint; 1m includes turnover)',
    },
    assetClass: 'equity',
    marketType: 'stock',
    order: 35,
    markets: [{
      family: 'stock',
      display: { zh: 'A 股', en: 'China A-shares' },
      symbols: { matches: (ticker: string) => sinaStockAccepts(ticker) },
      clock: SINA_STOCK_CLOCK,
    }],
    facets: {
      catalog: sinaStockCatalogFacet(),
      history: sinaStockHistoryFacet(),
      execution: cashPaperExecution(SINA_STOCK_VENUE, {
        market: 'stock', currency: 'CNY',
        tickerOf(raw) {
          const ticker = raw.trim().toLowerCase();
          return sinaStockAccepts(ticker) && ashareExchangeOf(ticker.slice(2)) === ticker.slice(0, 2).toUpperCase()
            ? ticker : undefined;
        },
      }),
      quote: sinaStockQuoteFacet(),
      stream: createSinaStockStream(),
      detail: sinaDetailFacet(),
    },
  }, {
    id: SINA_ETF_VENUE,
    display: { zh: '新浪 ETF', en: 'Sina ETFs' },
    description: {
      zh: '沪深场内基金 1 分钟到周线（新浪公开端点；1 分钟带成交额）',
      en: 'China listed funds from 1-minute to weekly (public Sina endpoint; 1m includes turnover)',
    },
    assetClass: 'etf',
    marketType: 'stock',
    order: 36,
    markets: [{
      family: 'etf',
      display: { zh: '沪深 ETF', en: 'China ETFs' },
      symbols: { matches: (ticker: string) => sinaEtfAccepts(ticker) },
      clock: SINA_STOCK_CLOCK,
    }],
    facets: {
      catalog: sinaEtfCatalogFacet(),
      execution: cashPaperExecution(SINA_ETF_VENUE, {
        market: 'etf', currency: 'CNY',
        tickerOf: (raw) => sinaEtfAccepts(raw) ? raw.trim().toLowerCase() : undefined,
      }),
      history: sinaStockHistoryFacet({ markets: ['etf'], planes: { etf: 'etf:cn' } }),
      quote: sinaStockQuoteFacet(),
      stream: createSinaStockStream({ venue: SINA_ETF_VENUE, markets: ['etf'] }),
    },
  }, {
    id: SINA_INDEX_VENUE,
    display: { zh: '新浪指数', en: 'Sina indices' },
    description: {
      zh: '沪深指数 1 分钟到周线（新浪公开端点；1 分钟带成交额）',
      en: 'China indices from 1-minute to weekly (public Sina endpoint; 1m includes turnover)',
    },
    assetClass: 'index',
    marketType: 'stock',
    order: 37,
    markets: [{
      family: 'stock',
      display: { zh: '沪深指数', en: 'China indices' },
      symbols: { matches: (ticker: string) => sinaIndexAccepts(ticker) },
      clock: SINA_STOCK_CLOCK,
    }],
    facets: {
      catalog: sinaIndexCatalogFacet(),
      history: sinaStockHistoryFacet({ markets: ['stock'], planes: { stock: 'index:cn' } }),
      quote: sinaStockQuoteFacet(),
      stream: createSinaStockStream({ venue: SINA_INDEX_VENUE }),
    },
  }, {
    id: SINA_FUTURES_VENUE,
    display: { zh: '新浪期货', en: 'Sina futures' },
    description: {
      zh: '中金所 / 国内商品连续合约与纽约、伦敦、新加坡外盘期货的日线（周/月由日线聚合）',
      en: 'Daily candles for CFFEX / domestic continuous contracts and overseas futures; weekly and monthly are aggregated',
    },
    assetClass: 'future',
    marketType: 'future',
    // 腾讯 10、东财 20 起：期货排在它们之后，设置页不抢前面几行。
    order: 40,
    markets: [{
      family: 'stock',
      display: { zh: '期货连续合约', en: 'Futures continuous contracts' },
      symbols: { matches: (ticker: string) => sinaFuturesAccepts(ticker) },
    }],
    facets: {
      catalog: sinaFuturesCatalogFacet(),
      history: sinaFuturesHistoryFacet(),
      stream: createSinaStream(),
      quote: createSinaQuoteFacet(),
    },
  }];
}
