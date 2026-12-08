// free signals: https://194-242-56-10.sslip.io/m/gh
/** 调度事实全部在 scheduler/* 事件里；header 只提供周期。 */
import type { ExecutorEvent } from 'dsh-invest-executor-session-format';
import type { ClockView } from './view.ts';

export interface SchedulerState {
  readonly running: boolean;
  readonly stopped: boolean;
  readonly nextAt: number | null;
  readonly lastTickAt: number | null;
  readonly lastCause: 'schedule' | 'bar' | 'restart' | 'manual' | null;
  readonly coalescedCount: number;
  readonly barCount: number;
}

export const EMPTY_SCHEDULER: SchedulerState = {
  running: false,
  stopped: false,
  nextAt: null,
  lastTickAt: null,
  lastCause: null,
  coalescedCount: 0,
  barCount: 0,
};

function plain(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function numberField(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** 折一条事件；不是 scheduler 组时原样返回。 */
export function foldScheduler(state: SchedulerState, event: ExecutorEvent): SchedulerState {
  const data = plain(event.data);
  switch (event.type) {
    case 'scheduler/armed':
      return {
        ...state,
        running: true,
        stopped: false,
        nextAt: numberField(data?.['nextAt']) ?? state.nextAt,
      };
    case 'scheduler/tick':
      return {
        ...state,
        running: true,
        lastTickAt: numberField(data?.['at']) ?? event.at,
        nextAt: numberField(data?.['nextAt']) ?? state.nextAt,
        lastCause: typeof data?.['cause'] === 'string' ? data['cause'] as SchedulerState['lastCause'] : null,
        coalescedCount: numberField(data?.['coalescedCount']) ?? state.coalescedCount,
        barCount: numberField(data?.['barCount']) ?? state.barCount,
      };
    case 'scheduler/coalesced':
      return { ...state, coalescedCount: state.coalescedCount + 1 };
    case 'scheduler/stopped':
      return { ...state, stopped: true, running: false, nextAt: null };
    default:
      return state;
  }
}

/** 冷折。 */
export function schedulerStateOf(events: readonly ExecutorEvent[], initial: SchedulerState = EMPTY_SCHEDULER): SchedulerState {
  let state = initial;
  for (const event of events) state = foldScheduler(state, event);
  return state;
}

/** 投影成 view 的 clock。 */
export function schedulerFactsOf(
  state: SchedulerState,
  status: 'created' | 'running' | 'stopped' | 'failed',
): ClockView['status'] {
  return state.stopped ? 'stopped'
    : state.running ? 'running'
      : status === 'stopped' || status === 'failed' ? 'stopped' : 'idle';
}
