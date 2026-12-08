/**
 * 交易时段 → 开市窗口。
 *
 * 这里钉的是「当地日期 + 时区 + DST」的算术，不是业务策略：A 股午休必须两段、
 * 周末必须空、纽约夏令时那两天 09:30 必须差一小时。上游与路由都不在这层。
 * @module tests/host/feed/session
 */

import { describe, expect, it } from 'vitest';
import { openWindows } from '../../../src/host/feed/session.ts';

/** A 股连续竞价：09:30–11:30、13:00–15:00。 */
const A_SHARE = {
  timezone: 'Asia/Shanghai',
  sessions: [
    { open: '09:30', close: '11:30' },
    { open: '13:00', close: '15:00' },
  ],
} as const;

/** 一天（UTC）的宽度。 */
const DAY = 86_400_000;

describe('openWindows', () => {
  it('A 股午休拆成两段（当地 09:30/11:30/13:00/15:00 → UTC 01:30/03:30/05:00/07:00）', () => {
    expect(openWindows(A_SHARE, {
      from: Date.UTC(2026, 10, 5),
      to: Date.UTC(2026, 10, 6),
    }, 'regular')).toEqual([
      [Date.UTC(2026, 10, 5, 1, 30), Date.UTC(2026, 10, 5, 3, 30)],
      [Date.UTC(2026, 10, 5, 5, 0), Date.UTC(2026, 10, 5, 7, 0)],
    ]);
  });

  it('周末为空', () => {
    expect(openWindows(A_SHARE, {
      from: Date.UTC(2026, 10, 7),
      to: Date.UTC(2026, 10, 8),
    }, 'regular')).toEqual([]);
  });

  it('声明的假期为空', () => {
    expect(openWindows({ ...A_SHARE, holidays: ['2026-11-05'] }, {
      from: Date.UTC(2026, 10, 5),
      to: Date.UTC(2026, 10, 6),
    }, 'regular')).toEqual([]);
  });

  it('没有时钟（连续市场）回整段；非法时钟同样回整段', () => {
    const range = { from: 1_700_000_000_000, to: 1_700_000_000_000 + DAY };
    expect(openWindows(undefined, range, 'regular')).toEqual([[range.from, range.to]]);
    expect(openWindows({ timezone: 'Asia/Shanghia', sessions: [{ open: '09:30', close: '15:00' }] }, range, 'regular'))
      .toEqual([[range.from, range.to]]);
  });

  it('纽约夏令时：3/6 的 09:30 是 14:30Z，3/9 的 09:30 是 13:30Z', () => {
    const newYork = { timezone: 'America/New_York', sessions: [{ open: '09:30', close: '16:00' }] };
    const before = openWindows(newYork, { from: Date.UTC(2026, 2, 6), to: Date.UTC(2026, 2, 7) }, 'regular');
    const after = openWindows(newYork, { from: Date.UTC(2026, 2, 9), to: Date.UTC(2026, 2, 10) }, 'regular');
    expect(before[0]?.[0]).toBe(Date.UTC(2026, 2, 6, 14, 30));
    expect(after[0]?.[0]).toBe(Date.UTC(2026, 2, 9, 13, 30));
  });

  it('扩展时段是盘前 + 常规 + 盘后的并集', () => {
    const us = {
      timezone: 'America/New_York',
      sessions: [{ open: '09:30', close: '16:00' }],
      extended: [{ open: '04:00', close: '20:00' }],
    };
    expect(openWindows(us, {
      // 只框住 11-05 这一个当地交易日：前一天盘后到 01:00Z 结束，下一天从 09:00Z 开始。
      from: Date.UTC(2026, 10, 5, 2),
      to: Date.UTC(2026, 10, 6, 1),
    }, 'extended')).toEqual([
      // 2026-11-05 是 EST（UTC-5）：04:00 → 09:00Z，20:00 → 次日 01:00Z。
      [Date.UTC(2026, 10, 5, 9), Date.UTC(2026, 10, 6, 1)],
    ]);
  });

  it('扩展时段不包住常规时退成常规', () => {
    const us = {
      timezone: 'America/New_York',
      sessions: [{ open: '09:30', close: '16:00' }],
      extended: [{ open: '10:00', close: '15:00' }],
    };
    const windows = openWindows(us, { from: Date.UTC(2026, 10, 5), to: Date.UTC(2026, 10, 6) }, 'extended');
    expect(windows).toEqual([
      [Date.UTC(2026, 10, 5, 14, 30), Date.UTC(2026, 10, 5, 21)],
    ]);
  });

  it('区间非法返回空', () => {
    expect(openWindows(A_SHARE, { from: 10, to: 10 }, 'regular')).toEqual([]);
    expect(openWindows(A_SHARE, { from: Number.NaN, to: 10 }, 'regular')).toEqual([]);
  });
});
