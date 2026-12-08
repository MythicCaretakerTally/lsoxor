// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { ApprovalThread } from 'dsh-invest-executor-action-ui';
import type { ApprovalView, ExecutorSessionView } from 'dsh-invest-executor-api';
import type { ReactElement } from 'react';
import type { ChatField, ChatFill, ChatRow, ChatTone } from './chat-row-model.ts';
import { executorOrderCard } from './executor-order-card.tsx';
import { formatChatClock } from './chat-clock.ts';
import { sessionOutcomeOf } from './chat-row-model.ts';
import { ChatAvatar } from './chat-avatar.tsx';
import { ChatRowActions } from './chat-row-actions.tsx';
import { useChatDockActions, type ChatDockActions } from './chat-dock-actions.tsx';
import { useChatAgentActions } from './chat-agent-actions.tsx';
import { ChatTurnHeader } from './chat-turn-header.tsx';
import { ChatUnknownPayload } from './chat-unknown-payload.tsx';
import { reconcileCopy } from './reconcile-facts.ts';
import { createTrajectoryCopy, eventTitle } from './trajectory-copy.ts';
import { type Translate } from './i18n.ts';
import type { ChatMode } from './state.ts';

/**
 * The generic stream row: bubble / notice / approval thread / turn divider.
 *
 * Every NodeKind renderer ends here (or in its own specialised body), so this
 * component owns the row anatomy and the per-mode density; the kind renderers own
 * which facts the row carries.
 *
 * 这仍是 Telegram 的行结构：头像在左、sender 在气泡上方、气泡通栏。设计稿的
 * 区别只在气泡内部的块（headline / 风控块 / 订单预览 / 差异 / 处理方式）与
 * 操作者、服务日志两种更窄的行，不是换一套视觉。
 */
export interface ChatRowViewProps {
  readonly row: ChatRow;
  readonly view: ExecutorSessionView;
  readonly t: Translate;
  readonly mode: ChatMode;
}

function whoLabel(t: Translate, kind: ChatRow['kind']): string {
  if (kind === 'user') return t('executor.chat.who.user');
  if (kind === 'agent') return t('executor.chat.who.agent');
  if (kind === 'executor') return t('executor.chat.who.executor');
  if (kind === 'venue') return t('executor.chat.who.venue');
  if (kind === 'session') return t('executor.chat.who.session');
  if (kind === 'approval') return t('executor.chat.who.approval');
  if (kind === 'reconcile') return t('executor.chat.who.reconcile');
  return '';
}

const OPERATOR_ICON = <><path d="m5 12 4 4 10-10" /></>;
const STOP_ICON = <><rect x="6" y="6" width="12" height="12" rx="2" /></>;
const HAND_ICON = <><path d="M8 13V5a2 2 0 1 1 4 0v6" /><path d="M12 11V4a2 2 0 1 1 4 0v7" /><path d="M16 12V6a2 2 0 1 1 4 0v9a6 6 0 0 1-6 6h-2a6 6 0 0 1-4.5-2L4 14a2 2 0 0 1 3-3l2 2" /></>;
const SPARK_ICON = <><path d="m12 3 1.5 4.5L18 9l-4.5 1.5L12 15l-1.5-4.5L6 9l4.5-1.5Z" /></>;
const BAN_ICON = <><circle cx="12" cy="12" r="8" /><path d="m6.5 6.5 11 11" /></>;
const MINUS_ICON = <><path d="M5 12h14" /></>;

/* 图标按动作名选：标题已经过翻译，拿本地化文案做比较只在中文下成立。 */
function operatorIcon(name: string | undefined): ReactElement {
  if (name === 'session.stop') return STOP_ICON;
  return OPERATOR_ICON;
}

function ChatFields({ fields }: { readonly fields: readonly ChatField[] }): ReactElement {
  return (
    <dl className="dsh-invest-executor-session-chat-fields" data-chat-fields>
      {fields.map((entry) => (
        <div key={`${entry.label}:${entry.value}`} className="dsh-invest-executor-session-chat-field" data-chat-field>
          <dt>{entry.label}</dt>
          <dd {...(entry.tone === undefined ? {} : { 'data-tone': entry.tone })}>{entry.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function ChatFillLine({ fill }: { readonly fill: ChatFill }): ReactElement {
  return (
    <div className="dsh-invest-executor-session-chat-fill" data-chat-fill>
      <span className="dsh-invest-executor-session-chat-fill-bar" aria-hidden="true">
        <i style={{ width: `${Math.max(0, Math.min(100, fill.pct))}%` }} />
      </span>
      <span>{fill.text}</span>
      {fill.value === undefined ? null : <span className="dsh-invest-executor-session-chat-fill-value">{fill.value}</span>}
    </div>
  );
}

/** 服务事实：时间 · 圆点 · 一行人话，像设计稿的 log-event。 */
function ChatServiceLine({ row, t }: ChatRowViewProps): ReactElement {
  return (
    <div className="dsh-invest-executor-session-chat-service" data-chat-service data-tone={row.tone ?? 'muted'}>
      <time>{formatChatClock(row.time, t)}</time>
      <span className="dsh-invest-executor-session-chat-service-dot" aria-hidden="true" />
      <span>{row.body === undefined ? row.title : `${row.title} · ${row.body}`}</span>
    </div>
  );
}

/** 系统通知：详细显示正文与原始事件名；平衡只给关键/错误；精简只留一行状态。 */
function ChatNotice({ row, mode, t }: ChatRowViewProps): ReactElement {
  const showDetail = mode === 'detailed' || (mode === 'balanced' && (row.tone === 'bad' || row.priority === 'high'));
  const meta = mode === 'detailed' && row.meta !== undefined && row.meta.length > 0 ? row.meta.join(' · ') : undefined;
  return (
    <div key={row.id} className="dsh-invest-executor-session-chat-row" data-chat-row data-chat-anchor-key={`row:${row.id}`} data-kind="system" data-align="start" data-density={mode} data-tone={row.tone ?? 'muted'}>
      <div className="dsh-invest-executor-session-chat-notice" data-chat-notice data-tone={row.tone ?? 'muted'}>
        <span className="dsh-invest-executor-session-chat-notice-dot" aria-hidden="true" />
        <span className="dsh-invest-executor-session-chat-notice-text" data-chat-title>{row.title}</span>
        {showDetail && row.body !== undefined ? <span className="dsh-invest-executor-session-chat-notice-detail">{row.body}</span> : null}
        {meta === undefined ? null : <span className="dsh-invest-executor-session-chat-notice-detail">{meta}</span>}
        {mode === 'detailed' && row.rawType !== undefined ? <code className="dsh-invest-executor-session-chat-notice-raw" title={row.rawType}>{eventTitle(createTrajectoryCopy(t), row.rawType)}</code> : null}
        {row.status === undefined ? null : <span className="dsh-invest-executor-session-chat-notice-status">{row.status.label}</span>}
        <time className="dsh-invest-executor-session-chat-notice-time">{formatChatClock(row.time, t)}</time>
        <ChatRowActions row={row} t={t} />
        {row.unknown === undefined ? null : <ChatUnknownPayload unknown={row.unknown} t={t} />}
      </div>
    </div>
  );
}

/**
 * 审批只画一条线程：head/状态/订单/超时/决定都在 ApprovalThread 里，
 * 外层不再复制 title/status/notional（旧实现会同时出现两套）。
 */
function ChatApproval({ row, view, t, mode }: ChatRowViewProps, approval: ApprovalView, dock: ChatDockActions): ReactElement {
  /* 聊天里的审批是引用，不是执行面：用执行器自己的订单卡，但取 history 紧凑档。 */
  const orderCard = approval.orderView === undefined ? undefined : executorOrderCard({ t, view, order: approval.orderView, variant: 'history' });
  const decided = approval.outcome !== undefined;
  const timedOut = approval.outcome === 'timeout' || approval.decisionSource === 'timeout';
  const withdrawn = approval.decisionSource === 'withdrawn';
  const sender = decided
    ? `${t('executor.chat.who.approval')} · ${timedOut ? t('executor.chat.approval.timeout') : withdrawn ? t('executor.chat.approval.withdrawn') : approval.outcome === 'approved' ? t('executor.chat.approval.approved') : t('executor.chat.approval.rejected')}`
    : t('executor.chat.approval.waitBottom');
  return (
    <div key={row.id} className="dsh-invest-executor-session-chat-row" data-chat-row data-chat-anchor-key={`row:${row.id}`} data-kind="approval" data-align="start" data-density={mode}>
      <ChatAvatar role="approval" />
      <div className="dsh-invest-executor-session-chat-stack">
        <div className="dsh-invest-executor-session-chat-aside">
          <span className="dsh-invest-executor-session-chat-who">{sender}</span>
        </div>
        <div className="dsh-invest-executor-session-chat-bubble" data-tone={row.tone ?? 'warn'}>
          <time className="dsh-invest-executor-session-chat-card-time" data-chat-time>{formatChatClock(row.time, t)}</time>
          <ApprovalThread t={t} view={approval} density={mode === 'compact' ? 'compact' : 'detailed'} {...(orderCard === undefined ? {} : { orderCard })} />
          {decided || dock.onFocusApproval === undefined ? null : (
            <button type="button" className="dsh-invest-executor-session-chat-dock-link" data-chat-dock-link="approval" onClick={dock.onFocusApproval}>{t('executor.chat.approval.openDock')}</button>
          )}
          {decided ? null : (approval.remainingMs > 0 ? null : <span className="dsh-invest-executor-session-chat-overdue">{t('executor.chat.approval.overdue')}</span>)}
        </div>
      </div>
    </div>
  );
}

/** 已决定的审批落成一条操作者动作（批准/拒绝）或一条策略回执（超时/撤回）。 */
function ApprovalAftermath({ row, approval, t, mode }: ChatRowViewProps & { readonly approval: ApprovalView }): ReactElement {
  const dock = useChatDockActions();
  const decidedByTimeout = approval.outcome === 'timeout' || approval.decisionSource === 'timeout';
  const withdrawn = approval.decisionSource === 'withdrawn';
  const target = row.title === '' ? (approval.order ?? '') : row.title;
  if (decidedByTimeout || withdrawn) {
    return (
      <div className="dsh-invest-executor-session-chat-policy-wrap">
        <div className="dsh-invest-executor-session-chat-policy" data-chat-policy data-tone="warn">
          <span className="dsh-invest-executor-session-chat-policy-icon" aria-hidden="true">{t('executor.chat.approval.policyBadge')}</span>
          <div className="dsh-invest-executor-session-chat-policy-copy">
            <b>{decidedByTimeout ? t('executor.chat.approval.timeoutLabel') : withdrawn ? t('executor.chat.approval.withdrawnLabel') : t('executor.chat.approval.rejected')}</b>
            <span>{target}{approval.reason === undefined ? '' : ` · ${approval.reason}`}</span>
          </div>
          <time>{formatChatClock(row.time, t)}</time>
        </div>
        {dock.onOpenDock === undefined ? null : <button type="button" className="dsh-invest-executor-session-chat-dock-link" data-chat-dock-link="order" onClick={() => dock.onOpenDock?.('order')}>{t('executor.chat.approval.openOrder')} →</button>}
      </div>
    );
  }
  const verb = approval.outcome === 'approved' ? t('executor.chat.approval.approvedVerb') : t('executor.chat.approval.rejectedVerb');
  const tone: ChatTone = approval.outcome === 'approved' ? 'ok' : 'bad';
  return (
    <div className="dsh-invest-executor-session-chat-row" data-chat-row data-chat-anchor-key={`row:${row.id}`} data-kind="user" data-align="start" data-density={mode}>
      <ChatAvatar role="user" />
      <div className="dsh-invest-executor-session-chat-stack">
        <div className="dsh-invest-executor-session-chat-operator" data-chat-operator data-tone={tone}>
          <div className="dsh-invest-executor-session-chat-operator-head">
            <span className="dsh-invest-executor-session-chat-operator-verb">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{OPERATOR_ICON}</svg>
              {verb}
            </span>
            <span className="dsh-invest-executor-session-chat-operator-target">{target}</span>
            <time>{formatChatClock(row.time, t)}</time>
          </div>
          <div className="dsh-invest-executor-session-chat-operator-fields">
            <span><b>{t('executor.chat.field.approval')}</b>{approval.actionId}</span>
            <span><b>{t('executor.chat.field.way')}</b>{approval.decidedBy ?? t('executor.chat.actor.human')}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

/** 操作者动作：Telegram 行里的一张窄卡。 */
function ChatOperator({ row, t, mode, operatorTarget }: ChatRowViewProps & { readonly operatorTarget?: string }): ReactElement {
  const target = operatorTarget ?? (() => {
    const fields = row.fields ?? [];
    const instrument = fields.find((entry) => entry.label === t('executor.chat.field.instrument'))?.value;
    const qty = fields.find((entry) => entry.label === t('executor.chat.field.qty'))?.value;
    if (instrument === undefined) return row.status?.label ?? '';
    return qty === undefined ? instrument : `${instrument} ${qty}`;
  })();
  return (
    <div key={row.id} className="dsh-invest-executor-session-chat-row" data-chat-row data-chat-anchor-key={`row:${row.id}`} data-kind="user" data-align="start" data-density={mode}>
      <ChatAvatar role="user" />
      <div className="dsh-invest-executor-session-chat-stack">
        <div className="dsh-invest-executor-session-chat-operator" data-chat-operator data-tone={row.tone ?? 'info'}>
          <div className="dsh-invest-executor-session-chat-operator-head">
            <span className="dsh-invest-executor-session-chat-operator-verb">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{operatorIcon(row.actionName)}</svg>
              {row.title}
            </span>
            {target === '' ? null : <span className="dsh-invest-executor-session-chat-operator-target">{target}</span>}
            <time>{formatChatClock(row.time, t)}</time>
          </div>
          {row.risk === undefined ? null : (
            <div className="dsh-invest-executor-session-chat-risk" data-chat-risk data-tone={row.risk.tone}>
              <b>{row.risk.label}</b>
              <span>{row.risk.rule}</span>
            </div>
          )}
          {row.fields === undefined || row.fields.length === 0 ? null : (
            <div className="dsh-invest-executor-session-chat-operator-fields">
              {row.fields.map((entry) => <span key={`${entry.label}:${entry.value}`}><b>{entry.label}</b>{entry.value}</span>)}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function AgentFollowup({ view, row, t }: ChatRowViewProps): ReactElement | null {
  const reconcile = view.reconcile.find((entry) => entry.status === 'drift' && (row.driftId === undefined || entry.driftId === row.driftId))
    ?? view.reconcile.find((entry) => entry.status === 'drift');
  const injects = view.injects.filter((entry) => entry.source.kind === 'reconcile'
    && (reconcile === undefined || entry.source.key === reconcile.driftId || entry.source.key.startsWith(reconcile.driftId)));
  const inject = injects.at(-1);
  if (inject === undefined) return null;
  const failed = inject.status === 'failed';
  const resolved = reconcile === undefined || reconcile.status === 'resolved' || reconcile.outstanding === false;
  const status = failed ? t('executor.chat.agent.offline')
    : resolved && inject.status === 'delivered' ? t('executor.chat.agent.delivered')
      : t('executor.chat.agent.processing');
  const now = Date.now();
  const seconds = Math.max(0, Math.round((now - inject.preparedAt) / 1_000));
  const elapsed = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  return (
    <div className="dsh-invest-executor-session-chat-agent-handoff" data-chat-agent-handoff data-tone={failed ? 'bad' : 'info'}>
      <span className="dsh-invest-executor-session-chat-agent-status">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{SPARK_ICON}</svg>
        Agent {status}
      </span>
      {failed ? <span>{t('executor.chat.agent.failedHint')}</span> : (
        <>
          <span>{t('executor.chat.agent.since', { time: formatChatClock(inject.preparedAt, t) })}</span>
          <span className="dsh-invest-executor-session-chat-agent-elapsed">{t('executor.chat.agent.elapsed', { duration: elapsed })}</span>
          <span>{t('executor.chat.agent.attempts', { count: Math.max(1, injects.length) })}</span>
        </>
      )}
    </div>
  );
}

const FOLLOWUP_ICONS: Readonly<Record<string, ReactElement>> = {
  adopt: OPERATOR_ICON,
  ignore: MINUS_ICON,
  retry: <><path d="M20 12a8 8 0 1 1-2.3-5.7" /><path d="M20 4v4h-4" /></>,
  halt: BAN_ICON,
  flatten: MINUS_ICON,
};
const FOLLOWUP_LABEL: Readonly<Record<string, string>> = {
  adopt: 'executor.chat.followup.adopt',
  ignore: 'executor.chat.followup.ignore',
  retry: 'executor.chat.followup.retry',
  halt: 'executor.chat.followup.halt',
  flatten: 'executor.chat.followup.flatten',
};

/*
 * 动作卡的状态来自 action/result；被审批拦下的动作不会再有结果，
 * 审批结算后必须改用审批结论，否则卡片会一直停在「等待处理」。
 */
function approvalStatus(t: Translate, approval: ApprovalView): { readonly label: string; readonly tone: ChatTone } | undefined {
  if (approval.outcome === undefined) return undefined;
  if (approval.decisionSource === 'timeout') return { label: t('executor.chat.approval.timeout'), tone: 'warn' };
  if (approval.decisionSource === 'withdrawn') return { label: t('executor.chat.approval.withdrawn'), tone: 'muted' };
  return approval.outcome === 'approved'
    ? { label: t('executor.chat.approval.approved'), tone: 'ok' }
    : { label: t('executor.chat.approval.rejected'), tone: 'bad' };
}

/** 对账异常卡：具体差异做标题、两侧事实、处理方式与处理链。 */
function ChatReconcile({ row, view, t, mode }: ChatRowViewProps): ReactElement {
  const actions = useChatAgentActions();
  const reconcile = row.driftId === undefined ? undefined : view.reconcile.find((entry) => entry.driftId === row.driftId);
  const copy = reconcile === undefined ? undefined : reconcileCopy(t, view, reconcile, { detailed: mode === 'detailed' });
  /* 差异之外的 Agent 交接只属于某条 driftId；对账失败没有它，不能借别的差异的行。 */
  const injects = reconcile === undefined ? [] : view.injects.filter((entry) => entry.source.kind === 'reconcile'
    && (entry.source.key === reconcile.driftId || entry.source.key.startsWith(reconcile.driftId)));
  const inject = injects.at(-1);
  /*
   * 已处理以投影为准：policy/用户结算后事件可能晚一步到，卡片不能还停在
   * 「需要你处理」并留着已经点不动的按钮。outstanding 仍为真表示差异还在，
   * 那不是已处理。
   */
  const stillOutstanding = reconcile?.outstanding === true || row.status?.label === t('executor.chat.reconcile.outstanding');
  const handled = stillOutstanding ? false : (reconcile?.status === 'resolved' || row.reconcileState === 'resolved');
  const assigned = !handled && inject !== undefined && inject.status !== 'failed';
  const offline = !handled && inject !== undefined && inject.status === 'failed';
  /* 系统重试只属于 failed；escalate 还没人接就是「需要你处理」，不是机器在重试。 */
  const retrying = !handled && row.reconcileState === 'failed';
  const diff = reconcile?.diff ?? [];
  const options: readonly string[] = handled || assigned ? []
    : offline ? ['adopt', 'ignore', 'retry', 'halt', 'flatten']
      : retrying || row.reconcileDecision === 'halt' ? ['halt', 'flatten']
        : ['adopt', 'ignore', 'retry', 'halt', 'flatten'];
  const state = handled ? t('executor.chat.reconcile.doneState') : assigned ? t('executor.chat.reconcile.agentState') : offline ? t('executor.chat.reconcile.offlineState') : retrying ? t('executor.chat.reconcile.retryState') : t('executor.chat.reconcile.manualState');
  const title = copy?.subject ?? row.title;
  const body = copy?.body ?? row.body;
  const localLabel = copy?.localLabel ?? t('executor.chat.field.local');
  const venueLabel = copy?.venueLabel ?? t('executor.chat.field.venue');
  /* 对账把「这一侧没有」写成 missing；这是哨兵值，不是用户要读的字面量。 */
  const valueText = (value: string): string => value === 'missing' ? t('executor.chat.reconcile.missing') : value;
  return (
    <div key={row.id} className="dsh-invest-executor-session-chat-row" data-chat-row data-chat-anchor-key={`row:${row.id}`} data-kind="reconcile" data-align="start" data-density={mode}>
      <ChatAvatar role="reconcile" />
      <div className="dsh-invest-executor-session-chat-stack">
        <div className="dsh-invest-executor-session-chat-aside">
          <span className="dsh-invest-executor-session-chat-who">{t('executor.chat.who.reconcile')} · {state}</span>
        </div>
        <div className="dsh-invest-executor-session-chat-bubble" data-tone={row.tone ?? 'warn'}>
          <time className="dsh-invest-executor-session-chat-card-time" data-chat-time>{formatChatClock(row.time, t)}</time>
          {row.meta === undefined || row.meta.length === 0 ? null : <div className="dsh-invest-executor-session-chat-meta" data-chat-meta>{row.meta.join(' · ')}</div>}
          <div className="dsh-invest-executor-session-chat-exception-label" data-chat-exception-label>{t('executor.chat.reconcile.exceptionLabel')}</div>
          <div className="dsh-invest-executor-session-chat-head">
            <div className="dsh-invest-executor-session-chat-title" data-chat-title>{title}</div>
            {handled ? <span className="dsh-invest-executor-session-chat-status" data-chat-reconcile-status data-tone="ok">{t('executor.chat.reconcile.doneState')}</span> : null}
          </div>
          {body === undefined ? null : <div className="dsh-invest-executor-session-chat-body" data-chat-body>{body}</div>}
          {diff.length === 0 ? null : (
            <div className="dsh-invest-executor-session-chat-diff" data-chat-diff>
              {diff.length === 1 ? (
                <>
                  <div className="dsh-invest-executor-session-chat-diff-item"><b>{localLabel}</b><span>{valueText(diff[0]!.local)}</span></div>
                  <div className="dsh-invest-executor-session-chat-diff-item"><b>{venueLabel}</b><span>{valueText(diff[0]!.external)}</span></div>
                </>
              ) : diff.map((entry) => (
                <div key={entry.field} className="dsh-invest-executor-session-chat-diff-item">
                  <b>{entry.field === '' ? t('executor.chat.field.diff') : entry.field}</b>
                  <span>{valueText(entry.local)}</span>
                  <span className="dsh-invest-executor-session-chat-diff-arrow" aria-hidden="true">→</span>
                  <span>{valueText(entry.external)}</span>
                </div>
              ))}
            </div>
          )}
          {copy === undefined || copy.fields.length === 0 ? null : <ChatFields fields={copy.fields} />}
          {reconcile === undefined || handled ? null : <AgentFollowup row={row} view={view} t={t} mode={mode} />}
          {options.length === 0 ? null : (
            <div className="dsh-invest-executor-session-chat-followup" data-chat-followup>
              {options.map((key) => (
                <button key={key} type="button" data-chat-followup-action={key} data-tone={key === 'halt' || key === 'flatten' ? 'bad' : undefined}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{FOLLOWUP_ICONS[key]}</svg>
                  {t(FOLLOWUP_LABEL[key] ?? 'executor.chat.followup.adopt')}
                </button>
              ))}
            </div>
          )}
          {assigned ? (
            <div className="dsh-invest-executor-session-chat-followup" data-chat-followup>
              {actions.onOpenAgentSession === undefined ? null : (
                <button type="button" data-chat-agent-open onClick={() => actions.onOpenAgentSession?.(inject?.agentSessionId ?? '')}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{SPARK_ICON}</svg>
                  {t('executor.chat.agent.open')}
                </button>
              )}
              <button type="button" data-chat-followup-action="takeover">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{HAND_ICON}</svg>
                {t('executor.chat.followup.takeover')}
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function ChatRowView(props: ChatRowViewProps): ReactElement {
  const { row, view, t, mode } = props;
  const dock = useChatDockActions();
  if (row.kind === 'turn') {
    const turn = view.turns?.find((entry) => String(entry.turn) === row.turnKey);
    const pending = {
      approvals: view.approvals.filter((entry) => entry.outcome === undefined).length,
      reconciles: view.reconcile.filter((entry) => entry.status === 'drift').length,
    };
    return (
      <ChatTurnHeader
        t={t}
        row={row}
        status={turn?.status ?? (row.turnClosed === true ? 'closed' : 'open')}
        outcome={sessionOutcomeOf(view, turn?.turn ?? row.turnNumber)}
        open
        collapsible={false}
        mode={mode}
        pending={pending}
        anchorKey={`row:${row.id}`}
        tick={row.turnHeader === true}
      />
    );
  }
  if (row.kind === 'system') return row.service === true ? <ChatServiceLine {...props} /> : <ChatNotice {...props} />;
  const approval = row.actionId === undefined ? undefined : view.approvals.find((entry) => entry.actionId === row.actionId);
  if (row.kind === 'approval' && approval !== undefined) {
    if (approval.outcome === undefined) return ChatApproval(props, approval, dock);
    if (approval.outcome === 'approved') return <ChatOperator {...props} row={{ ...row, kind: 'user', title: t('executor.chat.approval.approvedVerb') }} operatorTarget={row.title} />;
    if (approval.outcome === 'rejected' && approval.decisionSource !== 'timeout' && approval.decisionSource !== 'withdrawn') {
      return <ChatOperator {...props} row={{ ...row, kind: 'user', title: t('executor.chat.approval.rejectedVerb') }} operatorTarget={row.title} />;
    }
    return <ApprovalAftermath {...props} approval={approval} />;
  }
  if (row.kind === 'reconcile') return <ChatReconcile {...props} />;
  if (row.kind === 'user') return <ChatOperator {...props} />;

  /*
   * 信息量按模式分层：详细给全量元信息与字段；平衡只留前两个关键 kv，
   * 且不给 dashboard 式的 meta；精简只留标题/正文与一个状态点。
   */
  /* 决策卡在平衡/精简不再重复订单卡里的字段；详细模式才摊开。 */
  const decision = row.kind === 'executor' || row.kind === 'agent';
  const fields = row.fields === undefined || mode === 'compact' || (decision && mode !== 'detailed') ? [] : row.fields;
  const meta = mode === 'detailed' && row.meta !== undefined && row.meta.length > 0 ? row.meta.join(' · ') : undefined;
  const relatedApproval = row.actionId === undefined ? undefined : view.approvals.find((entry) => entry.actionId === row.actionId);
  /* 已裁决的审批不再显示「等待审批/去底部审批」：超时/撤回由回执行承担。 */
  const waiting = relatedApproval?.outcome === undefined;
  const pendingApproval = waiting ? relatedApproval : undefined;
  /* 审批结算后动作卡改用审批结论；已有动作结果时以动作结果为准。 */
  const settled = relatedApproval === undefined ? undefined : approvalStatus(t, relatedApproval);
  const stillPending = row.status === undefined || row.status.label === t('executor.chat.result.pending');
  const status = stillPending ? settled ?? row.status : row.status;
  const title = pendingApproval === undefined ? row.title : t('executor.chat.approval.waitingHeadline');
  const minutes = pendingApproval === undefined ? 0 : Math.max(1, Math.ceil(pendingApproval.remainingMs / 60_000));
  const pendingHint = minutes > 0 && pendingApproval !== undefined && pendingApproval.remainingMs > 0
    ? t('executor.chat.approval.pendingHint', { minutes })
    : t('executor.chat.approval.pendingHintExpired');
  return (
    <div key={row.id} className="dsh-invest-executor-session-chat-row" data-chat-row data-chat-anchor-key={`row:${row.id}`} data-kind={row.kind} data-align="start" data-density={mode}>
      <ChatAvatar role={row.kind} />
      <div className="dsh-invest-executor-session-chat-stack">
        <div className="dsh-invest-executor-session-chat-aside">
          <span className="dsh-invest-executor-session-chat-who">{whoLabel(t, row.kind)}</span>
        </div>
        <div className="dsh-invest-executor-session-chat-bubble" data-tone={row.tone ?? 'muted'} data-chat-decision={row.kind === 'executor' || row.kind === 'agent' ? 'true' : undefined}>
          {meta === undefined ? null : <div className="dsh-invest-executor-session-chat-meta" data-chat-meta>{meta}</div>}
          <div className="dsh-invest-executor-session-chat-head">
            <span className="dsh-invest-executor-session-chat-title" data-chat-title>{title}</span>
            {status === undefined ? null : mode === 'compact' ? (
              <span className="dsh-invest-executor-session-chat-status-dot" data-chat-status data-tone={status.tone} title={status.label} aria-label={status.label} />
            ) : (
              <span className="dsh-invest-executor-session-chat-status" data-chat-status data-tone={status.tone}>{status.label}</span>
            )}
            <time className="dsh-invest-executor-session-chat-card-time" data-chat-time>{formatChatClock(row.time, t)}</time>
          </div>
          {mode === 'detailed' && row.rawType !== undefined ? (
            <div className="dsh-invest-executor-session-chat-debug" data-chat-debug>
              <span title={row.id}>{eventTitle(createTrajectoryCopy(t), row.rawType)}</span>
            </div>
          ) : null}
          {row.body === undefined || mode === 'compact' ? null : (
            <div className="dsh-invest-executor-session-chat-body" data-chat-body>{row.body}</div>
          )}
          {row.risk === undefined ? null : (
            <div className="dsh-invest-executor-session-chat-risk" data-chat-risk data-tone={row.risk.tone}>
              <b>{row.risk.label}</b>
              <span>{row.risk.rule}</span>
            </div>
          )}
          {pendingApproval === undefined ? null : (
            <div className="dsh-invest-executor-session-chat-pending" data-chat-pending>
              <b>{t('executor.chat.approval.pending')}</b>
              <span>{pendingHint}</span>
            </div>
          )}
          {pendingApproval === undefined || dock.onFocusApproval === undefined ? null : (
            <button type="button" className="dsh-invest-executor-session-chat-dock-link" data-chat-dock-link="approval" onClick={dock.onFocusApproval}>{t('executor.chat.approval.openDock')}</button>
          )}
          {row.risk === undefined || row.risk.tone !== 'bad' || dock === undefined || dock.onOpenDock === undefined ? null : (
            <button type="button" className="dsh-invest-executor-session-chat-dock-link" data-chat-dock-link="order" onClick={() => dock.onOpenDock?.('order')}>{t('executor.chat.risk.openDock')}</button>
          )}
          {fields.length === 0 ? null : <ChatFields fields={fields} />}
          {row.fill === undefined || mode === 'compact' ? null : <ChatFillLine fill={row.fill} />}
          {mode !== 'detailed' || row.stages === undefined || row.stages.length < 2 ? null : (
            <div className="dsh-invest-executor-session-chat-stages" data-chat-stages>{row.stages.join(' → ')}</div>
          )}
          {row.orderKind !== 'order' || row.status?.tone !== 'bad' || dock.onOpenDock === undefined ? null : (
            <button type="button" className="dsh-invest-executor-session-chat-dock-link" data-chat-dock-link="order" onClick={() => dock.onOpenDock?.('order')}>{t('executor.chat.order.openDock')}</button>
          )}
        </div>
      </div>
    </div>
  );
}
