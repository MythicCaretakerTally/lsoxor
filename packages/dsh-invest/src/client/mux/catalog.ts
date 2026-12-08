// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * catalog kind 的浏览器端口：把 mux 订阅收成「按 slot 收目录事件」。
 *
 * @module dsh-invest/client/mux/catalog
 */

import type { CatalogEvent } from '../../shared/invest/catalog.ts';
import type { MuxClient, MuxSubscription } from './client.ts';

/** 订阅面。 */
export interface CatalogEventPort {
  subscribe(slot: string | undefined, listener: (event: CatalogEvent) => void): () => void;
}

/**
 * 用一条 mux 连接实现 catalog 事件端口。
 * @param mux - 页面级 mux 客户端。
 * @returns 端口。
 */
export function createMuxCatalogPort(mux: MuxClient): CatalogEventPort {
  return {
    subscribe(slot, listener) {
      let subscription: MuxSubscription | undefined;
      subscription = mux.subscribe(
        { kind: 'catalog', key: slot === undefined ? {} : { slot } },
        {
          onFrame(payload) {
            if (payload === null || typeof payload !== 'object' || !('type' in payload)) return;
            listener(payload as CatalogEvent);
          },
          onError() { /* 状态由 mux 自己报 */ },
        },
      );
      return () => {
        subscription?.stop();
        subscription = undefined;
      };
    },
  };
}
