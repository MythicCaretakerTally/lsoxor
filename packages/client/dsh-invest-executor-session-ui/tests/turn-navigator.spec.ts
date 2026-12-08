import { describe, expect, it } from 'vitest';
import type { ExecutorTurnView } from 'dsh-invest-executor-api';
import { nextTurnNavIndex, turnNavWindow } from '../src/turn-navigator.ts';

const turn = (value: number): ExecutorTurnView => ({
  turn: value, anchorSeq: value, turnSeq: value, tickSeq: value, time: value, status: 'closed', endSeq: value,
});

describe('turn navigator', () => {
  it('bounds the rail around the active turn', () => {
    const turns = Array.from({ length: 100 }, (_, index) => turn(index + 1));
    const window = turnNavWindow(turns, 60);
    expect(window.turns).toHaveLength(36);
    expect(window.start).toBe(47);
    expect(window.turns[0]?.turn).toBe(48);
  });

  it('moves focus without wrapping at an edge', () => {
    expect(nextTurnNavIndex(3, 'ArrowDown', 10)).toBe(4);
    expect(nextTurnNavIndex(3, 'ArrowUp', 10)).toBe(2);
    expect(nextTurnNavIndex(0, 'ArrowUp', 10)).toBeNull();
    expect(nextTurnNavIndex(9, 'ArrowDown', 10)).toBeNull();
  });
});
