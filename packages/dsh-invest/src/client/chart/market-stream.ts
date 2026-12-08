// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 图表侧的行情门面：只认 mux 的 `MarketPort`。
 *
 * W7 之后页面没有第二条行情 socket；没有 mux 端口时用空实现，图表按既有 3s
 * 节奏退回 HTTP 轮询（`host-provider` 已经按 `connected` 决定）。
 *
 * @module dsh-invest/client/chart/market-stream
 */

import type { OHLCV } from '@luxalgo/vela';
import type { MarketPort } from '../mux/port.ts';
import { muxMarketPort } from '../mux/port.ts';
import { createNullMarketPort } from '../no-mux.ts';
import type {
  BalanceHandler,
  BidsAsksHandler,
  BidsAsksQuery,
  BookHandler,
  BookQuery,
  FundingRateHandler,
  FundingRateQuery,
  LiquidationHandler,
  LiquidationQuery,
  MarkPriceHandler,
  MarkPriceQuery,
  MyTradeHandler,
  OrderHandler,
  PositionHandler,
  PrivateQuery,
  SeriesBarHandler,
  SeriesErrorHandler,
  SeriesQuery,
  TickerHandler,
  TickerQuery,
  TradeHandler,
  TradeQuery,
} from '../stream-types.ts';

/** 一次订阅的查询。 */
export type MarketStreamQuery = SeriesQuery;

/** 客户端推送面。 */
export interface MarketStream extends Omit<MarketPort, 'subscribeSeries'> {
  /** 订阅一条 `(venue, ticker, timeframe)`；返回退订。 */
  subscribe(query: MarketStreamQuery, onBar: SeriesBarHandler, onError?: SeriesErrorHandler): () => void;
  /** 释放本门面自己的订阅；共享连接本身不在这里关闭。 */
  dispose(): void;
}

/**
 * 把一个「取当前端口」的解析器收成行情门面。
 * @param resolve - 每次调用都返回当下的端口。
 * @returns 行情推送面。
 */
function facadeOf(resolve: () => MarketPort): MarketStream {
  const subscriptions = new Set<() => void>();
  const statusOffs = new Set<() => void>();
  let disposed = false;

  const track = (off: () => void): (() => void) => {
    const stop = (): void => {
      if (!subscriptions.delete(stop)) return;
      off();
    };
    subscriptions.add(stop);
    return stop;
  };

  return {
    subscribe(query, onBar, onError) {
      if (disposed) return () => {};
      return track(resolve().subscribeSeries(query, onBar, onError));
    },
    subscribeBook(query: BookQuery, onBook: BookHandler, onError?: SeriesErrorHandler) {
      if (disposed) return () => {};
      return track(resolve().subscribeBook(query, onBook, onError));
    },
    subscribeTicker(query: TickerQuery, onTicker: TickerHandler, onError?: SeriesErrorHandler) {
      if (disposed) return () => {};
      return track(resolve().subscribeTicker(query, onTicker, onError));
    },
    subscribeTrades(query: TradeQuery, onTrade: TradeHandler, onError?: SeriesErrorHandler) {
      if (disposed) return () => {};
      return track(resolve().subscribeTrades(query, onTrade, onError));
    },
    subscribeMarkPrice(query: MarkPriceQuery, onPrice: MarkPriceHandler, onError?: SeriesErrorHandler) {
      if (disposed) return () => {};
      return track(resolve().subscribeMarkPrice(query, onPrice, onError));
    },
    subscribeFundingRate(query: FundingRateQuery, onRate: FundingRateHandler, onError?: SeriesErrorHandler) {
      if (disposed) return () => {};
      return track(resolve().subscribeFundingRate(query, onRate, onError));
    },
    subscribeLiquidations(query: LiquidationQuery, onLiquidation: LiquidationHandler, onError?: SeriesErrorHandler) {
      if (disposed) return () => {};
      return track(resolve().subscribeLiquidations(query, onLiquidation, onError));
    },
    subscribeBidsAsks(query: BidsAsksQuery, onQuote: BidsAsksHandler, onError?: SeriesErrorHandler) {
      if (disposed) return () => {};
      return track(resolve().subscribeBidsAsks(query, onQuote, onError));
    },
    subscribeBalance(query: PrivateQuery, onBalance: BalanceHandler, onError?: SeriesErrorHandler) {
      if (disposed) return () => {};
      return track(resolve().subscribeBalance(query, onBalance, onError));
    },
    subscribeOrders(query: PrivateQuery, onOrder: OrderHandler, onError?: SeriesErrorHandler) {
      if (disposed) return () => {};
      return track(resolve().subscribeOrders(query, onOrder, onError));
    },
    subscribePositions(query: PrivateQuery, onPosition: PositionHandler, onError?: SeriesErrorHandler) {
      if (disposed) return () => {};
      return track(resolve().subscribePositions(query, onPosition, onError));
    },
    subscribeMyTrades(query: PrivateQuery, onTrade: MyTradeHandler, onError?: SeriesErrorHandler) {
      if (disposed) return () => {};
      return track(resolve().subscribeMyTrades(query, onTrade, onError));
    },
    onStatus(callback) {
      if (disposed) {
        callback(false);
        return () => {};
      }
      const off = resolve().onStatus(callback);
      const stop = (): void => {
        if (!statusOffs.delete(stop)) return;
        off();
      };
      statusOffs.add(stop);
      return stop;
    },
    get connected() {
      return disposed ? false : resolve().connected;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const stop of [...subscriptions]) stop();
      for (const stop of [...statusOffs]) stop();
    },
  };
}

/** 页面级单例。 */
let shared: MarketStream | undefined;

/** 取页面级行情面：有 mux 端口走它，否则是永远断开的空实现。 */
export function sharedMarketStream(): MarketStream {
  if (shared === undefined) shared = facadeOf(() => muxMarketPort() ?? createNullMarketPort());
  return shared;
}

/** 丢掉行情门面单例；不处置页面连接。 */
export function resetSharedMarketStream(): void {
  shared?.dispose();
  shared = undefined;
}
