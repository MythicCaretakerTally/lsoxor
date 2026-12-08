/**
 * 人类待审批队列。
 *
 * HTTP 下单在 human-approval 模式下先入队，人决定后再用 approvalId 消费；队列
 * 只在宿主内存里，TTL 到期即失效。它是“人点了按钮”这一路径的显式凭据，不是
 * 第二个订单门 —— 真正下单仍只走 runtime.placeOrder。
 *
 * @module dsh-invest/host/trading/approval-queue
 */

import { randomUUID } from 'node:crypto';

/** 审批决定。 */
export type ApprovalDecision = 'allowed-once' | 'rejected';

/** 待审批条目。 */
/** 审批队列保存的原始订单公共字段。 */
export interface ApprovalOrderBase {
  readonly executorSessionId: string;
  readonly instrument: import('../../shared/trading/types.ts').OrderInstrumentRef;
  readonly side: 'buy' | 'sell';
  readonly qty: number;
  readonly clientOrderId?: string;
  readonly basis?: string;
  readonly stopPrice?: number;
  readonly stopKind?: 'stop' | 'take-profit';
  readonly timeInForce?: 'GTC' | 'IOC' | 'FOK';
  readonly postOnly?: boolean;
  readonly trailingStop?: { readonly percent: number; readonly activationPrice?: number };
}

/** 审批队列保存的原始订单；旧快照没有 type，按限价读出。 */
export type ApprovalOrder = ApprovalOrderBase & (
  | { readonly type?: 'limit'; readonly limitPrice: number; readonly referencePrice?: number }
  | { readonly type: 'market'; readonly referencePrice: number; readonly limitPrice?: number }
);

/** 持久化条目与公开形态相同。 */
export type StoredApproval = PendingApproval;

/** 待审批公开形态。 */
export interface PendingApproval {
  readonly id: string;
  readonly executorSessionId: string;
  readonly summary: string;
  readonly order: ApprovalOrder;
  readonly createdAt: number;
  readonly status: 'pending' | 'approved' | 'rejected';
  /** 过期时刻；到点后 list/decide 都会把它当作不存在。 */
  readonly expiresAt: number;
}

/** 队列。 */
export interface ApprovalQueue {
  open(input: { executorSessionId: string; summary: string; order: ApprovalOrder }): PendingApproval;
  list(): readonly PendingApproval[];
  decide(id: string, decision: ApprovalDecision): PendingApproval | undefined;
  consume(id: string): PendingApproval | undefined;
  snapshot(): readonly StoredApproval[];
  restore(entries: readonly StoredApproval[]): void;
  cancel(id: string): boolean;
}

/** 构造参数。 */
export interface ApprovalQueueOptions {
  readonly now?: () => number;
  readonly ttlMs?: number;
  readonly limit?: number;
  /** 变更出口；抛错不影响队列。 */
  readonly onEvent?: (event: { type: 'approval.opened' | 'approval.decided' | 'approval.expired' | 'approval.cancelled'; id: string; executorSessionId: string; status: string }) => void;
}

/**
 * 造一个待审批队列。
 * @param options - 时钟/ttl/容量。
 * @returns 队列。
 */
export function createApprovalQueue(options: ApprovalQueueOptions = {}): ApprovalQueue {
  const now = options.now ?? (() => Date.now());
  const ttlMs = options.ttlMs ?? 5 * 60_000;
  const limit = options.limit ?? 100;
  const entries = new Map<string, StoredApproval>();

  function prune(): void {
    const at = now();
    for (const [id, entry] of entries) {
      if (entry.expiresAt <= at) {
        entries.delete(id);
        try { options.onEvent?.({ type: 'approval.expired', id: entry.id, executorSessionId: entry.executorSessionId, status: 'expired' }); } catch { /* 通知失败不影响清理 */ }
      }
    }
  }

  return {
    open(input) {
      prune();
      const pending = [...entries.values()].filter((entry) => entry.status === 'pending');
      if (pending.length >= limit) throw new Error('approval-queue-full');
      const at = now();
      const entry = {
        id: `appr_${randomUUID().replaceAll('-', '').slice(0, 12)}`,
        executorSessionId: input.executorSessionId,
        summary: input.summary.slice(0, 500),
        order: input.order,
        createdAt: at,
        expiresAt: at + ttlMs,
        status: 'pending' as const,
      };
      entries.set(entry.id, entry);
      try { options.onEvent?.({ type: 'approval.opened', id: entry.id, executorSessionId: entry.executorSessionId, status: entry.status }); } catch { /* 通知失败不影响队列 */ }
      return { id: entry.id, executorSessionId: entry.executorSessionId, summary: entry.summary, order: entry.order, createdAt: entry.createdAt, status: entry.status, expiresAt: entry.expiresAt };
    },
    list() {
      prune();
      return [...entries.values()];
    },
    decide(id, decision) {
      prune();
      const entry = entries.get(id);
      if (entry === undefined || entry.status !== 'pending') return undefined;
      const next = { ...entry, status: decision === 'allowed-once' ? 'approved' as const : 'rejected' as const };
      entries.set(id, next);
      try { options.onEvent?.({ type: 'approval.decided', id: next.id, executorSessionId: next.executorSessionId, status: next.status }); } catch { /* 通知失败不影响队列 */ }
      return { id: next.id, executorSessionId: next.executorSessionId, summary: next.summary, order: next.order, createdAt: next.createdAt, status: next.status, expiresAt: next.expiresAt };
    },
    consume(id) {
      prune();
      const entry = entries.get(id);
      if (entry === undefined) return undefined;
      if (entry.status !== 'pending') entries.delete(id);
      return { id: entry.id, executorSessionId: entry.executorSessionId, summary: entry.summary, order: entry.order, createdAt: entry.createdAt, status: entry.status, expiresAt: entry.expiresAt };
    },

    snapshot() {
      prune();
      return [...entries.values()];
    },

    cancel(id) {
      prune();
      const entry = entries.get(id);
      if (entry === undefined || entry.status !== 'pending') return false;
      entries.delete(id);
      try { options.onEvent?.({ type: 'approval.cancelled', id: entry.id, executorSessionId: entry.executorSessionId, status: 'cancelled' }); } catch { /* 通知失败不影响取消 */ }
      return true;
    },

    restore(entriesToRestore) {
      prune();
      for (const entry of entriesToRestore) {
        if (entry.expiresAt <= now()) continue;
        if (entries.has(entry.id)) continue;
        entries.set(entry.id, { ...entry, summary: String(entry.summary).slice(0, 500) });
      }
    },
  };
}
