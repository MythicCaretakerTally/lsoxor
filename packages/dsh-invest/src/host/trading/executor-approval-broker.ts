/**
 * 新执行会话的人工审批中转。
 *
 * loop 的 ApprovalGate 是一次 await；UI 的批准/拒绝是另一条 HTTP 请求。这里把两者
 * 接在一起：按 `(sessionId, actionId)` 保存 resolver，超时/abort 都会唤醒等待，
 * 不把 loop 永远挂住。
 */

import type { ApprovalGate } from 'dsh-invest-executor-loop';
import type { ApprovalRequest, ApprovalStamp, InboxItem } from 'dsh-invest-executor';

export type ApprovalDecision = 'approved' | 'rejected';
export type ApprovalTimeoutPolicy = 'auto-reject' | 'auto-accept' | 'agent';

interface Pending {
  readonly resolve: (stamp: ApprovalStamp) => void;
  readonly timer: ReturnType<typeof setTimeout>;
  readonly signal: AbortSignal;
  readonly cleanup: () => void;
  policy: ApprovalTimeoutPolicy;
}

export interface ExecutorApprovalBroker {
  /** 绑定某个执行会话的 gate。 */
  gateFor(sessionId: string): ApprovalGate;
  /** UI 的决定；找不到/已决定返回 false。 */
  decide(sessionId: string, actionId: string, outcome: ApprovalDecision): boolean;
  /** 设置超时策略；返回是否命中等待中的审批。 */
  setPolicy(sessionId: string, actionId: string, policy: ApprovalTimeoutPolicy): boolean;
  /** 当前等待中的 actionId（诊断）。 */
  pending(sessionId: string): readonly string[];
}

export interface ExecutorApprovalBrokerOptions {
  readonly now?: () => number;
  /** 超时策略：默认安全拒绝（loop 收到 timeout）。 */
  readonly onTimeout?: (request: ApprovalRequest) => ApprovalStamp['outcome'];
}

export function createExecutorApprovalBroker(options: ExecutorApprovalBrokerOptions = {}): ExecutorApprovalBroker {
  const now = options.now ?? Date.now;
  const pending = new Map<string, Pending>();
  const keyOf = (sessionId: string, actionId: string): string => `${sessionId}\u0000${actionId}`;

  function settle(sessionId: string, actionId: string, stamp: ApprovalStamp): boolean {
    const key = keyOf(sessionId, actionId);
    const entry = pending.get(key);
    if (entry === undefined) return false;
    pending.delete(key);
    clearTimeout(entry.timer);
    entry.cleanup();
    entry.resolve(stamp);
    return true;
  }

  return {
    gateFor(sessionId) {
      return (request, item, signal) => new Promise<ApprovalStamp>((resolve) => {
        const actionId = (item as InboxItem).actionId;
        const key = keyOf(sessionId, actionId);
        const previous = pending.get(key);
        if (previous !== undefined) {
          clearTimeout(previous.timer);
          previous.cleanup();
          pending.delete(key);
        }
        const stampOf = (outcome: ApprovalStamp['outcome'], source: ApprovalStamp['decisionSource']): ApprovalStamp => ({
          outcome, decidedBy: outcome === 'timeout' ? 'policy' : 'human', decidedAt: now(),
          decisionSource: source, policy: request.policy, deadline: request.deadline,
        });
        const onAbort = (): void => {
          settle(sessionId, actionId, stampOf('timeout', 'timeout'));
        };
        signal.addEventListener('abort', onAbort, { once: true });
        let policy: ApprovalTimeoutPolicy = 'auto-reject';
        const timer = setTimeout(() => {
          const current = pending.get(key);
          const effective = current?.policy ?? policy;
          const outcome = options.onTimeout?.(request)
            ?? (effective === 'auto-accept' ? 'approved' : effective === 'auto-reject' ? 'rejected' : 'timeout');
          settle(sessionId, actionId, stampOf(outcome, effective === 'agent' ? 'timeout' : 'policy'));
        }, Math.max(0, request.deadline - now()));
        pending.set(key, {
          resolve, timer, signal, policy,
          cleanup: () => { signal.removeEventListener('abort', onAbort); },
        });
      });
    },
    decide(sessionId, actionId, outcome) {
      return settle(sessionId, actionId, {
        outcome, decidedBy: 'human', decidedAt: now(), decisionSource: 'human',
        policy: 'human', deadline: now(),
      });
    },
    setPolicy(sessionId, actionId, policy) {
      const entry = pending.get(keyOf(sessionId, actionId));
      if (entry === undefined) return false;
      entry.policy = policy;
      return true;
    },
    pending(sessionId) {
      const prefix = `${sessionId}\u0000`;
      return [...pending.keys()].filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length));
    },
  };
}
