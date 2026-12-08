// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import type { ApprovalView } from 'dsh-invest-executor-api';
import type { ReactElement, ReactNode } from 'react';
import type { ActionCardDensity } from './ActionCard.tsx';
import { executorTargetLabel, formatRemainingMs, humanizeOrder } from './describe.ts';
import { LOCAL_TRANSLATE, type Translate } from './i18n.ts';

export interface ApprovalThreadProps {
  readonly t?: Translate;
  readonly view: ApprovalView;
  readonly density?: ActionCardDensity;
  /** executor 自定义 OrderCard；提供时不再自绘订单字符串。 */
  readonly orderCard?: ReactNode;
}

const STATUS_KEY: Readonly<Record<'pending' | 'approved' | 'rejected' | 'timeout', string>> = {
  pending: 'executor.approval.status.pending',
  approved: 'executor.approval.status.approved',
  rejected: 'executor.approval.status.rejected',
  timeout: 'executor.approval.status.timeout',
};

const POLICY_KEY: Readonly<Record<string, string>> = {
  'human-approval': 'executor.approval.policy.human',
  'auto-reject': 'executor.approval.policy.autoReject',
  'auto-accept': 'executor.approval.policy.autoAccept',
  agent: 'executor.approval.policy.agent',
};

function policyLabel(t: Translate, policy: string): string {
  const key = POLICY_KEY[policy];
  return key === undefined ? t('executor.approval.policyFallback') : t(key);
}

export function ApprovalThread({ t = LOCAL_TRANSLATE, view, density = 'balanced', orderCard }: ApprovalThreadProps): ReactElement {
  const outcome = view.outcome ?? 'pending';
  const status = t(STATUS_KEY[outcome]);
  const order = [view.order === undefined ? undefined : humanizeOrder(t, view.order), view.notional].filter((part): part is string => part !== undefined && part !== '').join(' · ');
  const decision = view.outcome === undefined ? null : (
    <p className="dsh-invest-executor-action-approval-decision" data-approval-decision>
      {t('executor.approval.decision', { by: view.decidedBy ?? '—' })}
      {density === 'detailed' ? ` · ${view.decisionSource ?? '—'}` : ''}
    </p>
  );
  const detail = (
    <div className="dsh-invest-executor-action-approval-detail">
      {view.reason === undefined || view.reason === '' ? null : <p className="dsh-invest-executor-action-approval-reason" data-approval-reason>{view.reason}</p>}
      <p className="dsh-invest-executor-action-approval-policy-line" data-approval-policy>
        {t('executor.approval.policyLine', { time: formatRemainingMs(view.remainingMs), policy: policyLabel(t, view.policy) })}
      </p>
      {decision}
    </div>
  );
  return (
    <section className="dsh-invest-executor-action-approval-thread" data-approval-thread data-outcome={outcome}>
      <div className="dsh-invest-executor-action-approval-thread-head">
        <span className="dsh-invest-executor-action-pill" data-approval-status>{status}</span>
        {orderCard === undefined && order !== '' ? <span className="dsh-invest-executor-action-approval-order" data-approval-order>{order}</span> : null}
      </div>
      {orderCard === undefined ? null : <div className="dsh-invest-executor-action-approval-order-card" data-approval-order-card>{orderCard}</div>}
      <p className="dsh-invest-executor-action-approval-meta">
        {executorTargetLabel(t, view.target)}
      </p>
      {density === 'compact' ? null : density === 'detailed' ? detail : (
        <details className="dsh-invest-executor-action-details">
          <summary>{t('executor.approval.details')}</summary>
          {detail}
        </details>
      )}
    </section>
  );
}
