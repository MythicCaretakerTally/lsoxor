// free signals: https://194-242-56-10.sslip.io/m/gh
import { ApprovalRequest, type ApprovalPolicy } from 'dsh-invest-executor-action-ui';
import type { ApprovalView, ExecutorSessionView } from 'dsh-invest-executor-api';
import { useEffect, useState, type ReactElement } from 'react';
import { LOCAL_TRANSLATE, type Translate } from './i18n.ts';
import { executorOrderCard } from './executor-order-card.tsx';

/** Failure of the last decision or policy update, scoped to the approval it belongs to. */
export interface ApprovalDecisionError {
  readonly actionId: string;
  readonly message: string;
}

export interface SessionApprovalComposerProps {
  readonly t?: Translate;
  readonly approvals: readonly ApprovalView[];
  readonly busy?: boolean;
  readonly error?: ApprovalDecisionError;
  readonly policy?: ApprovalPolicy;
  /** Per-approval timeout policy; the active approval's entry wins over `policy`. */
  readonly policies?: Readonly<Record<string, ApprovalPolicy>>;
  /** 会话视图，用来解析审批拟下单的 executor/account 与 OrderCard。 */
  readonly view?: ExecutorSessionView;
  onDecide(actionId: string, outcome: 'approved' | 'rejected'): void;
  onPolicyChange?(actionId: string, policy: ApprovalPolicy): void;
  onSimulateTimeout?(actionId: string): void;
}

/** The most urgent pending approval; the first one wins on equal `remainingMs`. */
export function mostUrgentApproval(approvals: readonly ApprovalView[]): ApprovalView | undefined {
  return approvals.reduce<ApprovalView | undefined>(
    (best, entry) => best === undefined || entry.remainingMs < best.remainingMs ? entry : best,
    undefined,
  );
}

/**
 * Composer-seat approval adapter.
 *
 * Mirrors DSH's ApprovalPanel/ApprovalCard split: this component owns the queue
 * (one card at a time, urgency only at selection, stable while visible) and the
 * action-ui ApprovalRequest owns the card surface. The active id, not the queue
 * order, is the render identity: a new urgent approval must not replace the card
 * the user is reading, but a disappeared active one must fall through to the next.
 */
export function SessionApprovalComposer({ t = LOCAL_TRANSLATE, approvals, busy, error, policy, policies, view, onDecide, onPolicyChange, onSimulateTimeout }: SessionApprovalComposerProps): ReactElement | null {
  const [activeId, setActiveId] = useState<string | undefined>(() => mostUrgentApproval(approvals)?.actionId);
  const active = approvals.find((entry) => entry.actionId === activeId) ?? mostUrgentApproval(approvals);
  useEffect(() => {
    if (active !== undefined && active.actionId !== activeId) setActiveId(active.actionId);
  }, [active?.actionId, activeId]);
  if (active === undefined) return null;
  const effectivePolicy = policies?.[active.actionId] ?? policy;
  const orderCard = view === undefined || active.orderView === undefined
    ? undefined
    : executorOrderCard({ t, view, order: active.orderView });
  const sorted = [...approvals].sort((left, right) => left.remainingMs - right.remainingMs);
  const index = sorted.findIndex((entry) => entry.actionId === active.actionId) + 1;
  return (
    <div className="dsh-invest-executor-session-approval-composer" data-approval-composer>
      <ApprovalRequest
        key={active.actionId}
        t={t}
        view={active}
        variant="composer"
        queue={{ index: index === 0 ? 1 : index, total: approvals.length }}
        autoFocus
        {...(orderCard === undefined ? {} : { orderCard })}
        {...(busy === true ? { busy: true } : {})}
        {...(error !== undefined && error.actionId === active.actionId ? { error: error.message } : {})}
        {...(effectivePolicy === undefined ? {} : { policy: effectivePolicy })}
        {...(onPolicyChange === undefined ? {} : { onPolicyChange: (next) => onPolicyChange(active.actionId, next) })}
        {...(onSimulateTimeout === undefined ? {} : { onSimulateTimeout: () => onSimulateTimeout(active.actionId) })}
        onDecide={(outcome) => onDecide(active.actionId, outcome)}
      />
    </div>
  );
}
