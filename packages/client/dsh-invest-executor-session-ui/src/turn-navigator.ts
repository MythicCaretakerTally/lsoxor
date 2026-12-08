// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/** Fixed-pitch Turn rail windowing and keyboard focus helpers. */
import type { ExecutorTurnView } from 'dsh-invest-executor-api';

export const TURN_NAV_RADIUS = 12;
export const TURN_NAV_MAX = 36;

export interface TurnNavWindow {
  readonly turns: readonly ExecutorTurnView[];
  readonly start: number;
  readonly total: number;
}

/** Keep a bounded DOM window around the active Turn for long sessions. */
export function turnNavWindow(
  turns: readonly ExecutorTurnView[],
  activeTurn: number | null,
  radius = TURN_NAV_RADIUS,
): TurnNavWindow {
  if (turns.length <= TURN_NAV_MAX) return { turns, start: 0, total: turns.length };
  const activeIndex = activeTurn === null ? turns.length - 1 : Math.max(0, turns.findIndex((turn) => turn.turn === activeTurn));
  const start = Math.max(0, Math.min(turns.length - TURN_NAV_MAX, activeIndex - radius));
  return { turns: turns.slice(start, start + TURN_NAV_MAX), start, total: turns.length };
}

/** Arrow-key movement across the rail; returns the next index or null at an edge. */
export function nextTurnNavIndex(index: number, key: string, total: number): number | null {
  if (key === 'ArrowUp' || key === 'ArrowLeft') return index <= 0 ? null : index - 1;
  if (key === 'ArrowDown' || key === 'ArrowRight') return index >= total - 1 ? null : index + 1;
  return null;
}
