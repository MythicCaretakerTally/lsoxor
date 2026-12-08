// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/** 按 Turn（cycle）对齐的向后历史分页。 */
import type { ExecutorEvent } from 'dsh-invest-executor-session-format';
import type { ActivityEventView, ExecutorHistoryWindow } from './view.ts';
import type { ExecutorChatBaseline } from './journal.ts';

/** Minimum events in one ordinary history page. */
export const HISTORY_MIN_EVENTS = 50;
/** Minimum complete turns in one ordinary history page. */
export const HISTORY_MIN_TURNS = 2;
/** Hard event cap even when one turn is longer. */
export const HISTORY_MAX_EVENTS = 500;

export interface ExecutorHistoryRequest {
  /** Exclusive upper seq of the page. */
  readonly beforeSeq: number;
  /** Inclusive log cut; pins a page while the tail is still appending. */
  readonly throughSeq?: number;
  readonly minEvents?: number;
  readonly minTurns?: number;
  readonly maxEvents?: number;
}

export interface ExecutorHistoryPage extends ExecutorHistoryWindow {
  readonly asOfSeq: number;
  readonly activity: readonly ActivityEventView[];
  readonly chatBaseline?: ExecutorChatBaseline;
}

export interface SelectedHistoryPage {
  readonly events: readonly ExecutorEvent[];
  readonly firstSeq: number;
  readonly hasMore: boolean;
  readonly totalEvents: number;
  readonly asOfSeq: number;
}

/**
 * 取 `beforeSeq` 以下最近一页。
 *
 * 从 `minEvents` 起，向前走到一个 cycle 边界直到含够 `minTurns` 个完整 cycle；
 * 再套 `maxEvents` 硬上限（可能切开一个超长 cycle）。`scheduler/tick` 紧挨在
 * `cycle/start` 前时是 turn header，跟着本页一起走。
 */
export function selectHistoryPage(
  events: readonly ExecutorEvent[],
  request: Partial<ExecutorHistoryRequest> & { beforeSeq: number },
): SelectedHistoryPage {
  const totalEvents = events.at(-1)?.seq ?? 0;
  const through = request.throughSeq ?? totalEvents;
  const asOfSeq = through;
  const eligible = events.filter((event) => event.seq < request.beforeSeq && event.seq <= through);
  if (eligible.length === 0) {
    return { events: [], firstSeq: 0, hasMore: false, totalEvents, asOfSeq };
  }
  const minEvents = Math.max(1, request.minEvents ?? HISTORY_MIN_EVENTS);
  const minTurns = Math.max(1, request.minTurns ?? HISTORY_MIN_TURNS);
  const maxEvents = Math.max(1, request.maxEvents ?? HISTORY_MAX_EVENTS);
  const end = eligible.length;
  let start = 0;
  let counted = 0;
  let turns = 0;
  for (let index = end - 1; index >= 0; index -= 1) {
    const event = eligible[index]!;
    if (event.type === 'cycle/start') {
      turns += 1;
      if (counted >= minEvents && turns >= minTurns) {
        start = index > 0 && eligible[index - 1]?.type === 'scheduler/tick' ? index - 1 : index;
        break;
      }
    }
    counted += 1;
    if (counted >= maxEvents) {
      start = index;
      break;
    }
  }
  const page = eligible.slice(start);
  const firstSeq = page[0]?.seq ?? 0;
  return {
    events: page,
    firstSeq,
    hasMore: start > 0,
    totalEvents,
    asOfSeq,
  };
}
