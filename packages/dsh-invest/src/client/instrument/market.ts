/**
 * 详情实例提供给插件 tab 的只读行情端口。
 *
 * 与图表贡献的 `MarketApi` 同形：bars 走详情 bars 的宿主/直连 provider，
 * subscribe 复用页面唯一的行情 WS。插件因此不需要自己解析 venue，也不该
 * 自己 fetch 上游。
 *
 * @module dsh-invest/client/instrument/market
 */

import type { MarketApi } from '../../shared/chart-contributions/types.ts';
import { timeframeOfVela } from '../../shared/invest/timeframe.ts';
import type { ContractSpec, MarketFamily } from '../../shared/invest/identity.ts';
import { sharedMarketStream } from '../chart/market-stream.ts';
import { muxMarketPort } from '../mux/port.ts';
import { marketIdentityIn, marketIdentityOfTicker, tickerWithoutMarket } from '../chart/venue-market.ts';
import { hostVenueInfo } from '../chart/host-provider.ts';
import { detailProviderOf, loadDetailBars } from '../detail-bars.ts';

/**
 * 拆 ticker 上的市场轴：显式市场键优先，其次才是 ticker 自带的前缀。
 *
 * 优先顺序就是「结构 > 串」：调用方手里的 `market` 是声明，ticker 前缀是旧文档的
 * 兼容写法。只剥**认得的**市场键；`BTC/USDT:USDT` 这种结算段不是市场，原样保留。
 * @param ticker - 行情面 ticker（可能带市场键前缀）。
 * @param market - 调用方已知的规范市场键。
 * @returns 裸 ticker 与市场身份。
 */
export function marketOfTicker(
  ticker: string,
  market?: string,
  venue?: string,
): { ticker: string; family?: MarketFamily; contract?: ContractSpec } {
  const info = venue === undefined ? undefined : hostVenueInfo(venue);
  const identity = marketIdentityIn(info, market) ?? marketIdentityOfTicker(ticker, info);
  /*
   * ticker 前缀是旧写法：只剥**认得的**市场键，交易对自带的冒号原样保留。
   * 身份（family/contract）走上面的结构字段，不依赖这次剥离。
   */
  const bare = tickerWithoutMarket(ticker);
  return {
    ticker: bare,
    ...(identity === undefined
      ? {}
      : { family: identity.family, ...(identity.contract === undefined ? {} : { contract: identity.contract }) }),
  };
}

/**
 * 造一个详情行情端口。
 * @returns `MarketApi`；bars 与订阅都复用详情页已有的数据面。
 */
export function createDetailMarketApi(): MarketApi {
  return {
    async bars({ venue, ticker, market, timeframe, limit, from, to }) {
      const range = {
        ...(limit === undefined ? {} : { limit }),
        ...(from === undefined ? {} : { from }),
        ...(to === undefined ? {} : { to }),
      };
      return loadDetailBars(
        { venue, ticker, ...(market === undefined ? {} : { market }) },
        timeframe,
        Object.keys(range).length === 0 ? {} : range,
      );
    },
    async symbols() {
      return [];
    },
    async symbolInfo() {
      return undefined;
    },
    async capabilities() {
      return { enumerate: false, stream: true, symbolInfo: false };
    },
    book(query, onBook, onError) {
      if (muxMarketPort() === undefined) return undefined;
      const market = marketOfTicker(query.ticker, undefined, query.venue);
      return sharedMarketStream().subscribeBook({
        venue: query.venue,
        ticker: market.ticker,
        ...(query.session === undefined ? {} : { session: query.session }),
        ...(market.family === undefined ? {} : { family: market.family }),
        ...(market.contract === undefined ? {} : { contract: market.contract }),
      }, onBook, onError);
    },
    subscribe({ venue, ticker, market, timeframe }, onBar) {
      const scoped = marketOfTicker(ticker, market, venue);
      const resolution = timeframeOfVela(timeframe) ?? timeframe;
      return sharedMarketStream().subscribe({
        venue,
        ticker: scoped.ticker,
        timeframe: resolution,
        ...(scoped.family === undefined ? {} : { family: scoped.family }),
        ...(scoped.contract === undefined ? {} : { contract: scoped.contract }),
      }, onBar, () => {
        // 推送失败时保留已有 bars;下一次重连会重新订阅。
      });
    },
  };
}

/** 取某个 venue 的 provider（诊断/测试用）。 */
export { detailProviderOf };
