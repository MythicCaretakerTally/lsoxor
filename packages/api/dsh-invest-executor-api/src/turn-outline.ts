// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/** 完整日志里的 Turn 轮廓：一次 cycle 就是一个 Turn。 */
import type { ExecutorEvent } from 'dsh-invest-executor-session-format';
import type { ExecutorTurnStatus, ExecutorTurnView } from './view.ts';

function objectOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function statusOf(reason: string | undefined): ExecutorTurnStatus {
  if (reason === 'error' || reason === 'failed') return 'error';
  if (reason === 'interrupted' || reason === 'aborted') return 'interrupted';
  return 'closed';
}

/**
 * `scheduler/tick` 紧挨在 `cycle/start` 之前时是 Turn 的锚点；tickSeq 就是那个 tick。
 * cycle/end 按 cycleId 收口，reason 决定 closed/error/interrupted。
 */
export function turnsOf(events: readonly ExecutorEvent[]): ExecutorTurnView[] {
  const turns: ExecutorTurnView[] = [];
  const byCycle = new Map<string, number>();
  let lastTick: { seq: number; at: number } | undefined;
  for (const event of events) {
    if (event.type === 'scheduler/tick') {
      lastTick = { seq: event.seq, at: event.at };
      continue;
    }
    const data = objectOf(event.data);
    if (event.type === 'cycle/start') {
      const cycleId = text(data?.['cycleId']);
      const index = turns.length + 1;
      const turn: ExecutorTurnView = {
        turn: index,
        anchorSeq: lastTick?.seq ?? event.seq,
        turnSeq: event.seq,
        tickSeq: lastTick?.seq ?? null,
        time: lastTick?.at ?? event.at,
        status: 'open',
      };
      turns.push(turn);
      if (cycleId !== undefined) byCycle.set(cycleId, index - 1);
      continue;
    }
    if (event.type === 'cycle/end') {
      const cycleId = text(data?.['cycleId']);
      const index = cycleId === undefined ? undefined : byCycle.get(cycleId);
      if (index === undefined) continue;
      const previous = turns[index]!;
      const reason = text(data?.['reason']);
      const counts = objectOf(data?.['counts']);
      const steps = typeof counts?.['steps'] === 'number' && Number.isFinite(counts['steps'])
        ? counts['steps']
        : undefined;
      turns[index] = {
        ...previous,
        endSeq: event.seq,
        endTime: event.at,
        status: statusOf(reason),
        ...(reason === undefined ? {} : { reason }),
        ...(steps === undefined ? {} : { steps }),
      };
    }
  }
  return turns;
}
