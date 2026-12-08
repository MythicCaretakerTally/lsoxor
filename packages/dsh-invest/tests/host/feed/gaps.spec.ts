// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 周/月线缺口：按「有交易日的那一周/那个月」算，整段休市不算缺。
 *
 * @module tests/host/feed/gaps
 */

import { describe, expect, it } from 'vitest';
import { calendarGaps } from '../../../src/host/feed/gaps.ts';

const DAY = 86_400_000;
const at = (year: number, month: number, day: number, hour = 0): number => Date.UTC(year, month, day, hour);
const session = (year: number, month: number, day: number): readonly [number, number] =>
  [at(year, month, day, 1.5), at(year, month, day, 7)] as const;

describe('周/月线缺口', () => {
  it('整周休市（春节）不算缺口', () => {
    // 2026-02-16 起春节休市一周：这周没有任何开市窗口，也就不该期望 bar。
    const windows = [9, 10, 11, 12, 13, 23, 24, 25, 26, 27].map((day) => session(2026, 1, day));
    const weekly = [at(2026, 1, 9), at(2026, 1, 23)];
    expect(calendarGaps({ from: at(2026, 1, 9), to: at(2026, 1, 27, 23) }, windows, weekly, 7 * DAY)).toEqual([]);
  });

  it('有交易的整周没有 bar 仍然报缺口', () => {
    const windows = [9, 10, 11, 12, 13, 23, 24, 25, 26, 27].map((day) => session(2026, 1, day));
    const weekly = [at(2026, 1, 9)];
    expect(calendarGaps({ from: at(2026, 1, 9), to: at(2026, 1, 27, 23) }, windows, weekly, 7 * DAY))
      .toEqual([{ from: at(2026, 1, 23, 1.5), to: at(2026, 1, 27, 7) - 1 }]);
  });

  it('整月休市不算缺口，有交易的月份缺 bar 才算', () => {
    // 12 月整月没有窗口，1 月 4 日恢复交易。
    const windows = [session(2026, 10, 30), session(2027, 0, 4)];
    const monthly = [at(2026, 10, 1), at(2027, 0, 1)];
    // 月线的时间戳是月起点，可能早于第一个开市窗口（11-30），所以区间从月起点算。
    expect(calendarGaps({ from: at(2026, 10, 1), to: at(2027, 0, 4, 7) }, windows, monthly, 30 * DAY))
      .toEqual([]);
    expect(calendarGaps({ from: at(2026, 10, 1), to: at(2027, 0, 4, 7) }, windows, [at(2026, 10, 1)], 30 * DAY))
      .toEqual([{ from: at(2027, 0, 4, 1.5), to: at(2027, 0, 4, 7) - 1 }]);
  });
});
