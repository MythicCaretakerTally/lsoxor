/**
 * 预警事件流的内存实现：按 alertId 过滤，监听器之间互不影响。
 *
 * mux `alerts` kind 只在这里挂一条 listener；浏览器/agent 的引用计数在 mux broker，
 * 所以本模块不需要宽限、last 或重连。
 *
 * @module dsh-invest/host/invest/alerts
 */

import type {
  InvestAlertEvent,
  InvestAlertStream,
  InvestAlertStreamKey,
} from '../../shared/invest/alerts.ts';

/** 造一条空的事件流。 */
export function createInvestAlertStream(): InvestAlertStream {
  const listeners = new Map<number, { readonly key: InvestAlertStreamKey; readonly listener: (event: InvestAlertEvent) => void }>();
  let seq = 0;
  return {
    publish(event) {
      let delivered = 0;
      for (const entry of listeners.values()) {
        if (entry.key.alertId !== undefined && entry.key.alertId !== event.alertId) continue;
        try {
          entry.listener(event);
          delivered += 1;
        } catch {
          /* 单个订阅者抛错不影响其它订阅者；mux 侧会自己记诊断。 */
        }
      }
      return delivered;
    },
    subscribe(key, listener) {
      const id = ++seq;
      const normalized: InvestAlertStreamKey = key.alertId === undefined || key.alertId === ''
        ? {}
        : { alertId: key.alertId };
      listeners.set(id, { key: normalized, listener });
      let stopped = false;
      return {
        stop() {
          if (stopped) return;
          stopped = true;
          listeners.delete(id);
        },
      };
    },
  };
}
