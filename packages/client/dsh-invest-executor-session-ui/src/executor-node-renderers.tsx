// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import type { ExecutorTurnStatus } from 'dsh-invest-executor-api';
import type { ReactElement } from 'react';
import { ChatRowView } from './chat-row-view.tsx';
import { ChatTurnHeader } from './chat-turn-header.tsx';
import { sessionOutcomeOf, turnCauseOf } from './chat-row-model.ts';
import type { ExecutorChatNode } from './conversation-core/index.ts';
import { registerExecutorNodeRenderer, resolveExecutorNodeRenderer, type ExecutorNodeRenderer, type ExecutorNodeRendererProps } from './conversation-core/index.ts';
import type { ExecutorChatNodeKind } from './conversation-core/index.ts';

/** Tick boundary: the Turn header. */
function turnHeader({ node, row, view, t, mode }: ExecutorNodeRendererProps): ReactElement | null {
  if (node.data.kind !== 'clock-tick') return null;
  const turn = view.turns?.find((entry) => entry.anchorSeq === node.anchorSeq);
  if (turn === undefined) return null;
  return (
    <ChatTurnHeader
      t={t}
      row={{ ...row, time: turn.time, turnCause: turnCauseOf(view, turn.turn) ?? row.turnCause ?? 'schedule' }}
      status={turn.status}
      outcome={sessionOutcomeOf(view, turn.turn)}
      open
      collapsible={false}
      mode={mode}
      pending={pendingOf(view)}
      anchorKey={`node:${node.key}`}
      tick
    />
  );
}

function pendingOf(view: ExecutorNodeRendererProps['view']): { readonly approvals: number; readonly reconciles: number } {
  return {
    approvals: view.approvals.filter((entry) => entry.outcome === undefined).length,
    reconciles: view.reconcile.filter((entry) => entry.status === 'drift').length,
  };
}

/** 轮次开始处的折叠控件；ChatView 只提供 open/onToggle。 */
function turnProcess({ node, row, view, t, mode, open = false, onToggle, empty = false, canCollapse = true }: ExecutorNodeRendererProps): ReactElement | null {
  const data = node.data;
  if (data.kind !== 'turn-process') return null;
  const turn = view.turns?.find((entry) => entry.turn === data.turn);
  const status: ExecutorTurnStatus = turn?.status ?? (data.status as ExecutorTurnStatus);
  /* 失败/停止的轮次没有 cycle/end；用 turn.endSeq 指向的事件补结束时间。 */
  const endEvent = turn?.endSeq === undefined ? undefined : (view.activity ?? []).find((entry) => entry.seq === turn.endSeq);
  const headerRow = status !== 'open' && row.turnEndTime === undefined && endEvent !== undefined
    ? { ...row, turnEndTime: endEvent.time, turnClosed: true }
    : row;
  return (
    <ChatTurnHeader
      t={t}
      row={{ ...headerRow, turnCause: turnCauseOf(view, data.turn) ?? headerRow.turnCause }}
      status={status}
      outcome={sessionOutcomeOf(view, data.turn)}
      open={open}
      collapsible={!(empty || !canCollapse)}
      mode={mode}
      pending={pendingOf(view)}
      anchorKey={`node:${node.key}`}
      {...(onToggle === undefined ? {} : { onToggle })}
    />
  );
}

/**
 * The remaining kinds differ in *what their row says* (`conversation-rows.ts`
 * owns that) and not in row anatomy, so they share one body. Each kind still gets
 * its own registration: that is the override point, and it is why the call sites
 * no longer carry per-kind fallbacks.
 */
function rowRenderer(kind: ExecutorChatNodeKind): ExecutorNodeRenderer {
  return (props: ExecutorNodeRendererProps) => props.node.kind === kind
    ? <ChatRowView row={props.row} view={props.view} t={props.t} mode={props.mode} />
    : null;
}

const ROW_KINDS: readonly ExecutorChatNodeKind[] = [
  'action', 'order', 'fill', 'approval', 'account', 'reconcile', 'system', 'error',
];

/** Register the built-in renderers; HMR may replace the same kind. */
export function registerDefaultExecutorNodeRenderers(): void {
  registerExecutorNodeRenderer('clock-tick', turnHeader);
  registerExecutorNodeRenderer('turn-process', turnProcess);
  for (const kind of ROW_KINDS) registerExecutorNodeRenderer(kind, rowRenderer(kind));
}

registerDefaultExecutorNodeRenderers();

/** @returns true only when every kind in the union has a registered renderer. */
export function allExecutorNodeKindsRendered(kinds: readonly ExecutorChatNodeKind[]): boolean {
  return kinds.every((kind) => resolveExecutorNodeRenderer(kind) !== undefined);
}
