// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 页面级 catalog 事件：核心把 mux 帧转成 DOM 事件，其他插件只监听。
 *
 * 跨插件事件用 `CustomEvent`，避免子插件 value-import 核心的客户端包。
 *
 * @module dsh-invest/client/catalog-events
 */

import type { CatalogEvent } from '../shared/invest/catalog.ts';
import type { CatalogEventPort } from './mux/catalog.ts';

/** 事件名。 */
export const CATALOG_EVENT = 'dsh-invest:catalog';

let port: CatalogEventPort | undefined;
let stopBridge: (() => void) | undefined;

/**
 * 安装/卸载端口；安装时订一条只用于 DOM 广播的桥。
 * @param next - 端口；undefined 表示卸载。
 * @returns 幂等卸载。
 */
export function installCatalogEventPort(next: CatalogEventPort | undefined): () => void {
  stopBridge?.();
  stopBridge = undefined;
  port = next;
  if (next !== undefined) {
    stopBridge = next.subscribe(undefined, (event) => {
      const scope = globalThis as { dispatchEvent?: (event: Event) => boolean; CustomEvent?: typeof CustomEvent };
      if (typeof scope.dispatchEvent === 'function' && typeof scope.CustomEvent === 'function') {
        scope.dispatchEvent(new scope.CustomEvent(CATALOG_EVENT, { detail: event }));
      }
    });
  }
  return () => {
    if (port !== next) return;
    stopBridge?.();
    stopBridge = undefined;
    port = undefined;
  };
}

/**
 * 订阅目录事件。
 * @param listener - 事件回调。
 * @param slot - 只收这个 slot；缺省全部。
 * @returns 幂等 disposer。
 */
export function subscribeCatalogEvents(
  listener: (event: CatalogEvent) => void,
  slot?: string,
): () => void {
  if (port === undefined) return () => { /* 没有 mux：不退回轮询 */ };
  return port.subscribe(slot, listener);
}
