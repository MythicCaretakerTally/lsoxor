import type { ApprovalView } from 'dsh-invest-executor-api';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode } from 'react';
import { executorTargetLabel, formatRemainingMs, humanizeOrder } from './describe.ts';
import { LOCAL_TRANSLATE, type Translate } from './i18n.ts';

export type ApprovalPolicy = 'auto-reject' | 'auto-accept' | 'agent';

/** One-based queue position shown in the composer approval strip. */
export interface ApprovalQueuePosition {
  readonly index: number;
  readonly total: number;
}

export interface ApprovalRequestProps {
  readonly t?: Translate;
  readonly view: ApprovalView;
  onDecide(outcome: 'approved' | 'rejected'): void;
  readonly busy?: boolean;
  readonly policy?: ApprovalPolicy;
  onPolicyChange?(policy: ApprovalPolicy): void;
  onSimulateTimeout?(): void;
  readonly variant?: 'inline' | 'composer';
  readonly queue?: ApprovalQueuePosition;
  readonly error?: string;
  readonly autoFocus?: boolean;
  /** executor 自定义 OrderCard；提供时不再自绘 order/notional 行。 */
  readonly orderCard?: ReactNode;
}

const POLICY_KEY: Readonly<Record<ApprovalPolicy, string>> = {
  'auto-reject': 'executor.approval.policy.autoReject',
  'auto-accept': 'executor.approval.policy.autoAccept',
  agent: 'executor.approval.policy.agent',
};
const STATUS_KEY: Readonly<Record<'approved' | 'rejected' | 'timeout', string>> = {
  approved: 'executor.approval.status.approved',
  rejected: 'executor.approval.status.rejected',
  timeout: 'executor.approval.status.timeout',
};

const POLICY_ATTR: Readonly<Record<ApprovalPolicy, string>> = {
  'auto-reject': 'reject', 'auto-accept': 'accept', agent: 'agent',
};

function targetText(t: Translate, view: ApprovalView): string {
  return executorTargetLabel(t, view.target);
}

export function ApprovalRequest(props: ApprovalRequestProps): ReactElement {
  const { t = LOCAL_TRANSLATE, view, onDecide, busy, policy, onPolicyChange, onSimulateTimeout, variant = 'inline', queue, error, autoFocus, orderCard } = props;
  const panelRef = useRef<HTMLElement | null>(null);
  const waiting = useRef(false);
  const effective = policy ?? 'auto-reject';
  const decided = view.outcome !== undefined;
  const [answered, setAnswered] = useState(false);
  /*
   * 一次请求只允许一个决定，且请求成功后也要保持 —— 服务端结算到视图刷新之间
   * 卡片仍在，过早解锁会让第二次点击落到一个已经没有待审批的 actionId 上。
   * 只有失败（error 到达）或换了一张审批时才重新可点。
   */
  useEffect(() => {
    if (error === undefined || error === '') return;
    waiting.current = false;
    setAnswered(false);
  }, [error]);
  useEffect(() => {
    waiting.current = false;
    setAnswered(false);
  }, [view.actionId]);
  useEffect(() => {
    if (autoFocus !== true) return;
    const active = document.activeElement;
    /* 不把正在输入的手从输入框里抢走；否则紧接着的 Enter 会批准一笔用户没在看的单。 */
    if (active instanceof HTMLElement && active.matches('input, textarea, select, [contenteditable="true"], [contenteditable=""]')) return;
    panelRef.current?.focus({ preventScroll: true });
  }, [autoFocus]);
  const disabled = busy === true || decided || answered;
  /*
   * 视图里的 remainingMs 是快照；审批卡的倒计时必须在两次快照之间自己走。
   * 以「最近一次快照的剩余 + 本地经过时间」为准，快照一变就重新锚定。
   */
  const [clock, setClock] = useState(() => Date.now());
  const [base, setBase] = useState(() => ({ remainingMs: view.remainingMs, at: Date.now() }));
  useEffect(() => {
    setBase({ remainingMs: view.remainingMs, at: Date.now() });
    setClock(Date.now());
  }, [view.actionId, view.remainingMs]);
  useEffect(() => {
    if (decided) return undefined;
    const timer = setInterval(() => setClock(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [decided, view.actionId]);
  const displayRemainingMs = decided ? 0 : Math.max(0, base.remainingMs - (clock - base.at));
  const decide = (outcome: 'approved' | 'rejected'): void => {
    if (disabled || waiting.current) return;
    waiting.current = true;
    setAnswered(true);
    onDecide(outcome);
  };
  const keydown = (event: KeyboardEvent<HTMLElement>): void => {
    const element = event.target as Element;
    if (event.defaultPrevented || !event.currentTarget.contains(document.activeElement)
      || element.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]') !== null) return;
    if (event.key !== 'Enter' && event.key !== 'Escape') return;
    if (event.key === 'Enter' && element.closest('button, a[href], [role="button"], summary') !== null) return;
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat || event.nativeEvent.isComposing) return;
    decide(event.key === 'Enter' ? 'approved' : 'rejected');
  };
  return (
    <section
      ref={panelRef}
      className="dsh-invest-executor-action-approval-panel"
      data-approval-panel
      data-approval-variant={variant}
      data-outcome={view.outcome ?? 'pending'}
      aria-busy={disabled}
      tabIndex={0}
      onKeyDown={keydown}
    >
      <div className="dsh-invest-executor-action-approval-head">
        <span className="dsh-invest-executor-action-warning-dot" aria-hidden="true" />
        <b className="dsh-invest-executor-action-approval-title">{t('executor.approval.title')}</b>
        <span className="dsh-invest-executor-action-pill" data-approval-status>{decided ? t(STATUS_KEY[view.outcome!]) : t('executor.approval.status.pending')}</span>
        {queue === undefined || queue.total <= 1 ? null : (
          <span className="dsh-invest-executor-action-approval-queue" data-approval-queue>{t('executor.approval.queue', { index: queue.index, total: queue.total })}</span>
        )}
      </div>
      <div className="dsh-invest-executor-action-approval-body" data-approval-body>
        <div className="dsh-invest-executor-action-approval-grid">
          <span>{t('executor.approval.executor')}</span><b>{targetText(t, view)}</b>
          {orderCard === undefined ? (
            <>
              {view.order === undefined || view.order === '' ? null : <><span>{t('executor.approval.order')}</span><b data-approval-order>{humanizeOrder(t, view.order)}</b></>}
              {view.notional === undefined || view.notional === '' ? null : <><span>{t('executor.approval.notional')}</span><b>{view.notional}</b></>}
            </>
          ) : (
            <div className="dsh-invest-executor-action-approval-order-card" data-approval-order-card>{orderCard}</div>
          )}
        </div>
        {view.reason === undefined || view.reason === '' ? null : (
          <p className="dsh-invest-executor-action-approval-reason" data-approval-reason>{view.reason}</p>
        )}
        {decided ? (
          <p className="dsh-invest-executor-action-approval-result" data-approval-result>
            {t(STATUS_KEY[view.outcome!])} · {view.decidedBy ?? '—'} · {view.decisionSource ?? '—'}
          </p>
        ) : (
          <>
            <div className="dsh-invest-executor-action-approval-timeout">
              <span>{t('executor.approval.timeout')}</span>
              <b data-approval-countdown>{t('executor.approval.remaining', { time: formatRemainingMs(displayRemainingMs) })}</b>
              <span className="dsh-invest-executor-action-sep" aria-hidden="true">·</span>
              <span>{t('executor.approval.onTimeoutPrefix')} <b data-approval-policy-line>{t(POLICY_KEY[effective])}</b></span>
              {variant === 'composer' || onSimulateTimeout === undefined ? null : (
                <button className="dsh-invest-executor-action-timeout-now" type="button" data-approval-timeout-now onClick={onSimulateTimeout}>{t('executor.approval.simulateTimeout')}</button>
              )}
            </div>
            {variant === 'composer' ? (
              <details className="dsh-invest-executor-action-approval-settings" data-approval-settings>
                <summary>{t('executor.approval.settings')}</summary>
                <div className="dsh-invest-executor-action-approval-policy" role="group" aria-label={t('executor.approval.policyGroup')}>
                  {(Object.keys(POLICY_KEY) as ApprovalPolicy[]).map((item) => (
                    <button
                      key={item}
                      type="button"
                      data-approval-policy={POLICY_ATTR[item]}
                      aria-pressed={effective === item}
                      disabled={onPolicyChange === undefined}
                      onClick={() => {
                        if (onPolicyChange === undefined) return;
                        onPolicyChange(item);
                      }}
                    >
                      {t(POLICY_KEY[item])}
                    </button>
                  ))}
                </div>
                {onSimulateTimeout === undefined ? null : (
                  <button className="dsh-invest-executor-action-timeout-now" type="button" data-approval-timeout-now onClick={onSimulateTimeout}>{t('executor.approval.simulateTimeout')}</button>
                )}
              </details>
            ) : (
              <div className="dsh-invest-executor-action-approval-policy" role="group" aria-label={t('executor.approval.policyGroup')}>
                {(Object.keys(POLICY_KEY) as ApprovalPolicy[]).map((item) => (
                  <button
                    key={item}
                    type="button"
                    data-approval-policy={POLICY_ATTR[item]}
                    aria-pressed={effective === item}
                    disabled={onPolicyChange === undefined}
                    onClick={() => {
                      if (onPolicyChange === undefined) return;
                      onPolicyChange(item);
                    }}
                  >
                    {t(POLICY_KEY[item])}
                  </button>
                ))}
              </div>
            )}
            {error === undefined || error === '' ? null : (
              <p className="dsh-invest-executor-action-approval-error" data-approval-error role="alert">{t('executor.approval.error', { message: error })}</p>
            )}
          </>
        )}
      </div>
      {decided ? null : (
        <div className="dsh-invest-executor-action-approval-actions">
          <button className="dsh-invest-executor-action-button" type="button" data-approval-action="reject" disabled={disabled} onClick={() => decide('rejected')}>{t('executor.approval.reject')}</button>
          <button className="dsh-invest-executor-action-button dsh-invest-executor-action-button-primary" type="button" data-approval-action="allow" disabled={disabled} onClick={() => decide('approved')}>{t('executor.approval.approveOnce')}</button>
        </div>
      )}
    </section>
  );
}
