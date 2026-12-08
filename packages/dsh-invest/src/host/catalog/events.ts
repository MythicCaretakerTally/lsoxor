/**
 * 目录事件：Coordinator 发，mux `catalog` kind 与 HTTP 诊断消费。
 *
 * @module dsh-invest/host/catalog/events
 */

import type { CatalogEvent } from '../../shared/invest/catalog.ts';

export type { CatalogEvent };

/** 事件面。 */
export interface CatalogEventHub {
  publish(event: CatalogEvent): void;
  subscribe(listener: (event: CatalogEvent) => void): () => void;
  close(): void;
}

/**
 * 造一个事件 hub。
 * @param options - 诊断出口。
 * @returns 事件面。
 */
export function createCatalogEventHub(options: { warn?: (message: string) => void } = {}): CatalogEventHub {
  const warn = options.warn ?? (() => { /* 静默 */ });
  const listeners = new Set<(event: CatalogEvent) => void>();
  let closed = false;
  return {
    publish(event) {
      if (closed) return;
      for (const listener of [...listeners]) {
        try {
          listener(event);
        } catch (error) {
          warn(`[catalog] 事件订阅者抛错:${String(error)}`);
        }
      }
    },
    subscribe(listener) {
      if (closed) return () => { /* 已关闭 */ };
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    close() {
      closed = true;
      listeners.clear();
    },
  };
}
