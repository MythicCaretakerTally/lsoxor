// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/** Wire contract for the executor chat journal and its page baselines. */
import type { ActionCall } from 'dsh-invest-executor';
import type {
  ActivityEventView, ApprovalView, ExecutorSessionView, ExecutorTurnView, OrderView,
} from './view.ts';

/** Projection slice carried by an opening journal page. */
export type ExecutorProjectionsBaseline = Omit<ExecutorSessionView, 'activity' | 'history' | 'turns'>;

/** A synthetic action anchor for a page that starts after its action/call. */
export interface ExecutorActionBaseline {
  readonly actionId: string;
  readonly name: string;
  readonly actor: ActionCall['actor'];
  readonly admission: ActionCall['admission'];
  readonly target: ActionCall['target'];
  readonly seq: number;
  readonly time: number;
}

/** Open Turn prefix; the executor equivalent of an assistant baseline. */
export interface ExecutorOpenTurnBaseline {
  readonly turn: number;
  readonly tickSeq: number | null;
  readonly anchorSeq: number;
  readonly turnSeq: number;
  readonly processStartSeq: number;
  readonly stepKeys: readonly string[];
  readonly actionKeys: readonly string[];
  readonly lastSeq: number;
}

/** Chat-local state needed to render one older page without replaying all projections. */
export interface ExecutorChatBaseline {
  readonly projectionAsOfSeq: number;
  readonly turns: readonly ExecutorTurnView[];
  readonly openTurn: ExecutorOpenTurnBaseline | null;
  readonly openActions: readonly ExecutorActionBaseline[];
  readonly openOrders: readonly OrderView[];
  readonly activeApprovals: readonly ApprovalView[];
}

/** Opening or live journal frames. History itself is fetched unary. */
export type ExecutorJournalFrame =
  | {
    readonly type: 'opened';
    readonly cursor: number;
    readonly entries: readonly ActivityEventView[];
    readonly hasMore: boolean;
    readonly projections: ExecutorProjectionsBaseline;
    readonly chatBaseline: ExecutorChatBaseline;
  }
  | { readonly type: 'entry'; readonly entry: ActivityEventView };
