import { beforeEach, describe, expect, it } from 'vitest';
import {
  COACH_STORAGE_KEY,
  coachSeen,
  markCoachSeen,
  readCoachState,
  touchCoachActive,
} from '../../src/client/coach-storage.ts';

beforeEach(() => { globalThis.localStorage?.clear(); });

describe('教学卡状态', () => {
  it('没有记录时是空表，且不抛错', () => {
    expect(readCoachState()).toEqual({ version: 1, seen: {} });
    expect(coachSeen('receipt')).toBe(false);
  });

  it('标记已读；不同 id 互不影响', () => {
    markCoachSeen('receipt', 1000);
    expect(coachSeen('receipt')).toBe(true);
    expect(coachSeen('watchlist.empty')).toBe(false);
    expect(readCoachState().lastActiveAt).toBe(1000);
  });

  it('坏 JSON / 未知形状回空表', () => {
    globalThis.localStorage.setItem(COACH_STORAGE_KEY, '{oops');
    expect(readCoachState()).toEqual({ version: 1, seen: {} });
    globalThis.localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify([1, 2]));
    expect(readCoachState()).toEqual({ version: 1, seen: {} });
  });

  it('活跃时刻不丢已读', () => {
    markCoachSeen('receipt', 1000);
    touchCoachActive(2000);
    expect(coachSeen('receipt')).toBe(true);
    expect(readCoachState().lastActiveAt).toBe(2000);
  });
});
