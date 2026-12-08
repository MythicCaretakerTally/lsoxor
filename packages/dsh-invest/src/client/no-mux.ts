/**
 * 没有 mux 时的空端口：让图表回退 HTTP 轮询，而不是再开一条旧 WS。
 *
 * @module dsh-invest/client/no-mux
 */

import type { DatasetPort, MarketPort } from './mux/port.ts';
import type { DatasetStreamHandle, StreamStatus } from './stream-types.ts';

const NOOP = (): void => {};

/** 永远断开的行情端口。 */
export function createNullMarketPort(): MarketPort {
  const subscribe = (): (() => void) => NOOP;
  return {
    subscribeSeries: subscribe,
    subscribeBook: subscribe,
    subscribeTicker: subscribe,
    subscribeTrades: subscribe,
    subscribeMarkPrice: subscribe,
    subscribeFundingRate: subscribe,
    subscribeLiquidations: subscribe,
    subscribeBidsAsks: subscribe,
    subscribeBalance: subscribe,
    subscribeOrders: subscribe,
    subscribePositions: subscribe,
    subscribeMyTrades: subscribe,
    onStatus(callback) {
      callback(false);
      return NOOP;
    },
    connected: false,
  };
}

/** 永远断开的 dataset 端口。 */
export function createNullDatasetPort(): DatasetPort {
  return {
    subscribeDataset(): DatasetStreamHandle {
      const status: StreamStatus = 'down';
      return {
        stop: NOOP,
        refresh: NOOP,
        onStatus(callback) {
          callback(status);
          return NOOP;
        },
        status,
      };
    },
    onStatus(callback) {
      callback(false);
      return NOOP;
    },
    connected: false,
    status: 'down',
  };
}
