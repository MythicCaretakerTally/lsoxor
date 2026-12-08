// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import type { ExecutorTurnStatus } from 'dsh-invest-executor-api';
import type { ReactElement } from 'react';
import type { ChatRow, ChatTurnOutcome } from './chat-row-model.ts';
import { formatChatClock } from './chat-clock.ts';
import type { Translate } from './i18n.ts';
import type { ChatMode } from './state.ts';

export interface ChatTurnHeaderProps {
  readonly t: Translate;
  readonly row: ChatRow;
  readonly status: ExecutorTurnStatus;
  readonly outcome?: ChatTurnOutcome;
  readonly open: boolean;
  readonly collapsible: boolean;
  readonly mode: ChatMode;
  readonly pending?: { readonly approvals: number; readonly reconciles: number };
  readonly anchorKey?: string;
  readonly tick?: boolean;
  onToggle?(): void;
}

const TRIGGER_PATH: Readonly<Record<string, ReactElement>> = {
  schedule: <><circle cx="12" cy="12" r="7" /><path d="M12 9v4l2.5 1.5" /></>,
  bar: <><path d="M3 17l6-6 4 4 8-8" /><path d="M17 7h4v4" /></>,
  manual: <><path d="M8 13V5a2 2 0 1 1 4 0v6" /><path d="M12 11V4a2 2 0 1 1 4 0v7" /><path d="M16 12V6a2 2 0 1 1 4 0v9a6 6 0 0 1-6 6h-2a6 6 0 0 1-4.5-2L4 14a2 2 0 0 1 3-3l2 2" /></>,
  error: <><path d="M12 9v4M12 17h.01" /><path d="M10.3 3.9 2.5 18a2 2 0 0 0 1.8 3h15.4a2 2 0 0 0 1.8-3L13.7 3.9a2 2 0 0 0-3.4 0Z" /></>,
  push: <><path d="M3 17l6-6 4 4 8-8" /><path d="M17 7h4v4" /></>,
  restore: <><path d="M20 12a8 8 0 1 1-2.3-5.7" /><path d="M20 4v4h-4" /></>,
};

const SHIELD_PATH = <><path d="M12 3 5 6v6c0 4 3 7 7 9 4-2 7-5 7-9V6Z" /><path d="m9 12 2 2 4-4" /></>;
const ALERT_PATH = <><path d="M12 9v4M12 17h.01" /><path d="M10.3 3.9 2.5 18a2 2 0 0 0 1.8 3h15.4a2 2 0 0 0 1.8-3L13.7 3.9a2 2 0 0 0-3.4 0Z" /></>;

function triggerOf(t: Translate, cause: string | undefined): string {
  if (cause === 'bar') return t('executor.chat.turn.causeBar');
  if (cause === 'schedule') return t('executor.chat.turn.causeSchedule');
  if (cause === 'manual') return t('executor.chat.turn.causeManual');
  if (cause === 'error') return t('executor.chat.turn.causeError');
  if (cause === 'restart' || cause === 'restore') return t('executor.chat.turn.causeRestore');
  if (cause === 'push') return t('executor.chat.turn.causePush');
  return t('executor.chat.turn.causeUnknown');
}

function durationOf(t: Translate, row: ChatRow): string | undefined {
  if (row.turnEndTime === undefined) return undefined;
  const span = row.turnEndTime - row.time;
  if (!Number.isFinite(span) || span < 0) return undefined;
  if (span < 60_000) return t('executor.chat.turn.durationSeconds', { seconds: Math.round(span / 1_000) });
  const minutes = Math.floor(span / 60_000);
  const seconds = Math.floor((span % 60_000) / 1_000);
  return t('executor.chat.turn.durationMinutesSeconds', { minutes, seconds: String(seconds).padStart(2, '0') });
}

function clockLabel(time: number, t: Translate): string {
  const label = formatChatClock(time, t);
  return /^\d{2}:\d{2}:\d{2}$/.test(label) ? label.slice(0, 5) : label;
}

function statusLabel(t: Translate, status: ExecutorTurnStatus, outcome?: ChatTurnOutcome): string {
  if (outcome === 'stopped') return t('executor.chat.turnNav.stopped');
  if (outcome === 'failed') return t('executor.chat.turnNav.failed');
  if (outcome === 'reconcile') return t('executor.chat.turnNav.reconcile');
  if (status === 'open') return t('executor.chat.turnNav.open');
  if (status === 'error' || status === 'aborted' || status === 'interrupted') return t('executor.chat.turnNav.failed');
  return t('executor.chat.turnNav.closed');
}

function statusTone(status: ExecutorTurnStatus, outcome?: ChatTurnOutcome): 'ok' | 'warn' | 'bad' {
  if (outcome === 'stopped' || outcome === 'reconcile') return 'warn';
  if (outcome === 'failed') return 'bad';
  if (status === 'open') return 'warn';
  if (status === 'error' || status === 'aborted' || status === 'interrupted') return 'bad';
  return 'ok';
}

/**
 * Two-line turn header: the trigger owns line one, state/time/pending owns line
 * two. It deliberately does not render the turn number — the sequence is the
 * navigator's job, not the row's.
 */
export function ChatTurnHeader({ t, row, status, outcome, open, collapsible, mode, pending, anchorKey, tick = false, onToggle }: ChatTurnHeaderProps): ReactElement {
  const duration = status === 'open' ? undefined : durationOf(t, row);
  const start = clockLabel(row.time, t);
  const end = row.turnEndTime === undefined ? undefined : clockLabel(row.turnEndTime, t);
  const line = end === undefined ? start : `${start}–${end}`;
  const badges = status === 'open' && pending !== undefined
    ? [
      pending.approvals > 0 ? { key: 'approval', icon: SHIELD_PATH, label: t('executor.chat.turn.badgeApproval', { count: pending.approvals }) } : undefined,
      pending.reconciles > 0 ? { key: 'reconcile', icon: ALERT_PATH, label: t('executor.chat.turn.badgeReconcile', { count: pending.reconciles }) } : undefined,
    ].filter((entry): entry is { key: string; icon: ReactElement; label: string } => entry !== undefined)
    : [];
  const meta = (
    <>
      <span className="dsh-invest-executor-session-chat-turn-state" data-tone={statusTone(status, outcome)}>{statusLabel(t, status, outcome)}</span>
      <span className="dsh-invest-executor-session-chat-turn-time">{line}</span>
      {duration === undefined ? null : <span className="dsh-invest-executor-session-chat-turn-duration">{t('executor.chat.turn.duration', { duration })}</span>}
      {badges.map((entry) => (
        <span key={entry.key} className="dsh-invest-executor-session-chat-turn-badge" data-chat-turn-badge={entry.key}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{entry.icon}</svg>
          {entry.label}
        </span>
      ))}
      {collapsible ? <span className="dsh-invest-executor-session-chat-turn-chev" data-open={open} aria-hidden="true">›</span> : null}
    </>
  );
  const body = (
    <>
      <span className="dsh-invest-executor-session-chat-turn-trigger">
        <span className="dsh-invest-executor-session-chat-turn-trigger-label">{t('executor.chat.turn.trigger')}</span>
        <span className="dsh-invest-executor-session-chat-turn-trigger-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{TRIGGER_PATH[row.turnCause ?? 'manual'] ?? TRIGGER_PATH['manual']}</svg>
        </span>
        <span>{triggerOf(t, row.turnCause)}</span>
        {row.turnBars === undefined ? null : <small>{t('executor.chat.turn.bars', { count: row.turnBars })}</small>}
      </span>
      <span className="dsh-invest-executor-session-chat-turn-meta">{meta}</span>
    </>
  );
  const data = {
    'data-chat-row': '',
    'data-chat-anchor-key': anchorKey ?? `row:${row.id}`,
    'data-kind': 'turn',
    'data-align': 'center',
    'data-density': mode,
    ...(row.turnKey === undefined ? {} : { 'data-chat-turn-key': row.turnKey }),
    ...(tick ? { 'data-chat-turn-header': '' } : {}),
  };
  if (!collapsible) {
    return (
      <div className="dsh-invest-executor-session-chat-row" {...data}>
        <div className="dsh-invest-executor-session-chat-turn-head" data-chat-turn>{body}</div>
      </div>
    );
  }
  return (
    <div className="dsh-invest-executor-session-chat-row" {...data}>
      <button
        type="button"
        className="dsh-invest-executor-session-chat-turn-head dsh-invest-executor-session-chat-turn-control"
        data-chat-turn
        data-chat-turn-control
        aria-expanded={open}
        onClick={(event) => { event.currentTarget.focus(); onToggle?.(); }}
      >{body}</button>
    </div>
  );
}
