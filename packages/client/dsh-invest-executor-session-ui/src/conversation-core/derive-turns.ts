// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/** Client-side Turn outline from a contiguous activity window plus a seed outline. */
import type { ActivityEventView, ExecutorTurnStatus, ExecutorTurnView } from 'dsh-invest-executor-api';

function objectOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** Merge live turn boundaries into the seed outline without losing older turns. */
export function deriveTurns(
  entries: readonly ActivityEventView[],
  seed: readonly ExecutorTurnView[] = [],
): readonly ExecutorTurnView[] {
  const turns = new Map(seed.map((turn) => [turn.turn, turn]));
  const byStartSeq = new Map(seed.map((turn) => [turn.turnSeq, turn.turn]));
  const cycleOf = new Map<string, number>();
  let counter = Math.max(0, ...seed.map((turn) => turn.turn));
  let lastTick: { seq: number; time: number } | undefined;
  for (const entry of entries) {
    const data = objectOf(entry.data) ?? {};
    if (entry.type === 'scheduler/tick') {
      lastTick = { seq: entry.seq, time: entry.time };
      continue;
    }
    if (entry.type === 'cycle/start') {
      const cycleId = text(data['cycleId']);
      const turn = byStartSeq.get(entry.seq) ?? (counter += 1);
      if (cycleId !== '') cycleOf.set(cycleId, turn);
      const previous = turns.get(turn);
      turns.set(turn, {
        turn,
        anchorSeq: previous?.anchorSeq ?? lastTick?.seq ?? entry.seq,
        turnSeq: entry.seq,
        tickSeq: previous?.tickSeq ?? lastTick?.seq ?? null,
        time: previous?.time ?? lastTick?.time ?? entry.time,
        status: 'open',
        ...(previous?.endSeq === undefined ? {} : { endSeq: previous.endSeq }),
      });
      continue;
    }
    if (entry.type === 'cycle/end') {
      // 增量窗口里可能只有 cycle/end：按 cycleId 找不到时收口最近一个还开着的 turn。
      const turn = cycleOf.get(text(data['cycleId']))
        ?? [...turns.values()].filter((entry) => entry.status === 'open').at(-1)?.turn;
      const previous = turn === undefined ? undefined : turns.get(turn);
      if (turn === undefined || previous === undefined) continue;
      const reason = text(data['reason']);
      const status: ExecutorTurnStatus = reason === 'error' ? 'error'
        : reason === 'aborted' || reason === 'interrupted' ? 'interrupted' : 'closed';
      turns.set(turn, {
        ...previous,
        endSeq: entry.seq,
        status,
        ...(reason === '' ? {} : { reason }),
      });
    }
  }
  return [...turns.values()].sort((left, right) => left.anchorSeq - right.anchorSeq);
}
