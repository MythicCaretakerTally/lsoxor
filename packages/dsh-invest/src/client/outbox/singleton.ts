// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 页面级 outbox 单例：核心 `apply` 启动一次，首页/图表页共用。
 *
 * @module dsh-invest/client/outbox/singleton
 */

import { showToast } from '../notifications.ts';
import { createOutboxApi } from './api.ts';
import { createIdbOutboxPersistence } from './persistence.ts';
import { createOutboxStore, type OutboxStore } from './store.ts';

let singleton: OutboxStore | undefined;

/**
 * 取本页的 outbox store。
 * @param warn - 第一次创建时的诊断出口；之后的调用忽略。
 * @returns store；第一次调用时创建。
 */
export function outboxStore(warn?: (message: string) => void): OutboxStore {
  if (singleton === undefined) {
    singleton = createOutboxStore({
      api: createOutboxApi(),
      persistence: createIdbOutboxPersistence(warn === undefined ? {} : { warn }),
      notify: showToast,
    });
  }
  return singleton;
}

/**
 * 启动同步；返回停止器（页面卸载时调用）。
 * @param options - 诊断出口。
 * @returns 幂等停止器。
 */
export function startOutbox(options: { readonly warn?: (message: string) => void } = {}): () => void {
  return outboxStore(options.warn).start();
}
