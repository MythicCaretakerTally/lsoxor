/** Stable conversation nodes derived from the executor journal. */
import type { AccountView, ActivityEventView, ApprovalView, ClockView, ExecutorChatBaseline, ExecutorSessionStatus, ExecutorTurnView } from 'dsh-invest-executor-api';

export type ExecutorChatNodeKind =
  | 'clock-tick'
  | 'turn-process'
  | 'action'
  | 'order'
  | 'fill'
  | 'approval'
  | 'account'
  | 'reconcile'
  | 'system'
  | 'error';

/** Node-owned, renderer-facing data. Presentation decisions stay out of this. */
export type ExecutorNodeData =
  | { readonly kind: 'clock-tick'; readonly tickSeq: number | null; readonly cause?: string; readonly barCount?: number }
  | { readonly kind: 'turn-process'; readonly turn: number; readonly status: ExecutorTurnView['status']; readonly reason?: string }
  | { readonly kind: 'action'; readonly actionId?: string; readonly name?: string; readonly actor?: string; readonly admission?: string; readonly status?: string }
  | { readonly kind: 'order'; readonly clientOrderId?: string; readonly status?: string; readonly instrument?: string; readonly side?: string }
  | { readonly kind: 'fill'; readonly fillId?: string; readonly status?: string }
  | { readonly kind: 'approval' | 'account' | 'session'; readonly projection: ExecutorProjectionNode }
  | { readonly kind: 'reconcile' | 'system' | 'error'; readonly eventType?: string; readonly data?: Readonly<Record<string, unknown>> };

/** Language-independent presentation inputs; renderers still own copy/layout. */
export interface ExecutorNodePresentation {
  readonly at: number;
  readonly tickSeq?: number | null;
  readonly turn?: number;
  readonly status?: string;
}

/** One keyed conversation node; lifecycle events are retained in source order. */
export interface ExecutorChatNode {
  readonly key: string;
  readonly kind: ExecutorChatNodeKind;
  readonly source: 'activity' | 'projection';
  readonly anchorSeq: number;
  readonly lastSeq: number;
  readonly time: number;
  readonly turn?: number;
  readonly events: readonly ActivityEventView[];
  /** Node-owned rendering input; never derived from a global row scan. */
  readonly data: ExecutorNodeData;
  /** Derived presentation inputs, never copy. */
  readonly presentation: ExecutorNodePresentation;
  /** Present only for a projection-backed Node. */
  readonly projection?: ExecutorProjectionNode;
}

export type ExecutorProjectionNode =
  | { readonly kind: 'session'; readonly executorSessionId: string; readonly status: ExecutorSessionStatus; readonly clock: ClockView }
  | { readonly kind: 'approval'; readonly approval: ApprovalView }
  | { readonly kind: 'account'; readonly account: AccountView };

export interface ExecutorProjectionInput {
  readonly executorSessionId: string;
  readonly status: ExecutorSessionStatus;
  readonly clock: ClockView;
  readonly approvals: readonly ApprovalView[];
  readonly accounts: readonly AccountView[];
  readonly activity: readonly ActivityEventView[];
  readonly baseline?: ExecutorChatBaseline;
}

/** Build input shared by the node store and the group definition. */
export interface ExecutorNodeBuildInput {
  readonly activity: readonly ActivityEventView[];
  readonly turns: readonly ExecutorTurnView[];
}
