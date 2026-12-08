// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 保护单存储：只在内存里维护状态，持久化由 runtime 负责。
 *
 * @module dsh-invest/host/trading/protective
 */

import type { ProtectiveOrder, ProtectiveStatus } from '../../shared/trading/index.ts';

/** 保护单存储面。 */
export interface ProtectiveOrderStore {
  add(order: ProtectiveOrder): ProtectiveOrder;
  list(executorSessionId?: string): readonly ProtectiveOrder[];
  get(id: string): ProtectiveOrder | undefined;
  cancel(id: string): boolean;
  mark(id: string, status: ProtectiveStatus, patch?: {
    triggeredAt?: number;
    failureCode?: string;
    venueClientOrderId?: string;
    venueArmed?: boolean;
  }): ProtectiveOrder | undefined;
  cancelGroup(group: string, exceptId: string): number;
  restore(orders: readonly ProtectiveOrder[]): void;
  snapshot(): readonly ProtectiveOrder[];
}

const STATUSES: readonly ProtectiveStatus[] = ['armed', 'triggered', 'cancelled', 'failed'];

function validate(order: ProtectiveOrder): void {
  for (const field of ['id', 'executorSessionId', 'accountId', 'clientOrderId'] as const) {
    if (order[field].trim() === '') throw new Error('protective order is invalid');
  }
  if (order.instrument.ticker.trim() === '') throw new Error('protective order is invalid');
  if (!Number.isFinite(order.qty) || order.qty <= 0) throw new Error('protective order is invalid');
  if (!Number.isFinite(order.triggerPrice) || order.triggerPrice <= 0) throw new Error('protective order is invalid');
  if (order.direction !== 'above' && order.direction !== 'below') throw new Error('protective order is invalid');
  if (!STATUSES.includes(order.status)) throw new Error('protective order is invalid');
}

/**
 * 造一个保护单存储。
 * @returns 存储。
 */
export function createProtectiveOrderStore(): ProtectiveOrderStore {
  const entries = new Map<string, ProtectiveOrder>();

  return {
    add(order) {
      validate(order);
      if (entries.has(order.id) || [...entries.values()].some((item) => item.clientOrderId === order.clientOrderId)) {
        throw new Error('protective-duplicate');
      }
      const stored = { ...order };
      entries.set(stored.id, stored);
      return stored;
    },

    list(executorSessionId) {
      return [...entries.values()].filter((order) => executorSessionId === undefined || order.executorSessionId === executorSessionId);
    },

    get(id) {
      return entries.get(id);
    },

    cancel(id) {
      const order = entries.get(id);
      if (order === undefined || order.status !== 'armed') return false;
      entries.set(id, { ...order, status: 'cancelled' });
      return true;
    },

    mark(id, status, patch = {}) {
      const order = entries.get(id);
      if (order === undefined) return undefined;
      const next: ProtectiveOrder = {
        ...order,
        status,
        ...(patch.triggeredAt === undefined ? {} : { triggeredAt: patch.triggeredAt }),
        ...(patch.failureCode === undefined ? {} : { failureCode: patch.failureCode }),
        ...(patch.venueClientOrderId === undefined ? {} : { venueClientOrderId: patch.venueClientOrderId }),
        ...(patch.venueArmed === undefined ? {} : { venueArmed: patch.venueArmed }),
      };
      entries.set(id, next);
      return next;
    },

    cancelGroup(group, exceptId) {
      if (group === '') return 0;
      let count = 0;
      for (const [id, order] of entries) {
        if (id === exceptId || order.status !== 'armed' || order.ocoGroup !== group) continue;
        entries.set(id, { ...order, status: 'cancelled' });
        count += 1;
      }
      return count;
    },

    restore(orders) {
      const next = new Map<string, ProtectiveOrder>();
      for (const raw of orders) {
        try {
          validate(raw);
        } catch {
          throw new Error('protective snapshot corrupt');
        }
        if (next.has(raw.id) || [...next.values()].some((item) => item.clientOrderId === raw.clientOrderId)) {
          throw new Error('protective snapshot corrupt');
        }
        next.set(raw.id, { ...raw });
      }
      entries.clear();
      for (const [id, order] of next) entries.set(id, order);
    },

    snapshot() {
      return [...entries.values()];
    },
  };
}
