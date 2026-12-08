// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 宽屏分栏比例的读取/夹取。存的是百分比,像素不会被存下来。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clampSplitPct,
  readSplitPct,
  writeSplitPct,
  SPLIT_DEFAULT_PCT,
  SPLIT_MAX_PCT,
  SPLIT_MIN_PCT,
  SPLIT_STORAGE_KEY,
} from '../../src/client/split-prefs.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  try { localStorage.clear(); } catch { /* 没有存储 */ }
});

describe('split-prefs', () => {
  it('越界值夹到区间,非有限数退回默认值', () => {
    expect(clampSplitPct(10)).toBe(SPLIT_MIN_PCT);
    expect(clampSplitPct(99)).toBe(SPLIT_MAX_PCT);
    expect(clampSplitPct(55.6)).toBe(56);
    expect(clampSplitPct(Number.NaN)).toBe(SPLIT_DEFAULT_PCT);
    expect(clampSplitPct(Number.POSITIVE_INFINITY)).toBe(SPLIT_DEFAULT_PCT);
  });

  it('没存过/存了坏值 → 默认;写入后读回同一个整数', () => {
    expect(readSplitPct()).toBe(SPLIT_DEFAULT_PCT);
    localStorage.setItem(SPLIT_STORAGE_KEY, 'nonsense');
    expect(readSplitPct()).toBe(SPLIT_DEFAULT_PCT);
    expect(writeSplitPct(61.4)).toBe(true);
    expect(readSplitPct()).toBe(61);
    localStorage.setItem(SPLIT_STORAGE_KEY, '5');
    expect(readSplitPct()).toBe(SPLIT_MIN_PCT);
  });

  it('存储不可用时不抛,读回默认、写入返回 false', () => {
    vi.stubGlobal('localStorage', {
      getItem(): string { throw new Error('blocked'); },
      setItem(): void { throw new Error('blocked'); },
    });
    expect(readSplitPct()).toBe(SPLIT_DEFAULT_PCT);
    expect(writeSplitPct(60)).toBe(false);
  });
});
