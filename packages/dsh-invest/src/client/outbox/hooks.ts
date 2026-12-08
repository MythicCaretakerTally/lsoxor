// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * outbox 的 React 绑定。
 *
 * @module dsh-invest/client/outbox/hooks
 */

import { useSyncExternalStore } from 'react';
import { outboxStore } from './singleton.ts';
import type { OutboxSnapshot } from './store.ts';

/**
 * 订阅列表快照。
 * @returns 当前快照；没有变化时引用不变。
 */
export function useOutbox(): OutboxSnapshot {
  const store = outboxStore();
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}

/**
 * 未读数（首页 Bell 徽标用）。
 * @returns 当前未读数。
 */
export function useOutboxUnread(): number {
  return useOutbox().unread;
}
