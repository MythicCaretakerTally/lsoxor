// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 分时用的「最近一场」：进行中/收盘/周末/节假日/24x7。
 *
 * @module tests/shared/venue-session
 */

import { describe, expect, it } from 'vitest';
import { nextOpenAt, sessionAt } from '../../src/shared/venue-session.ts';

const A_SHARE = {
  timezone: 'Asia/Shanghai',
  sessions: [
    { open: '09:30', close: '11:30' },
    { open: '13:00', close: '15:00' },
  ],
} as const;

const US = {
  timezone: 'America/New_York',
  sessions: [{ open: '09:30', close: '16:00' }],
} as const;

describe('sessionAt', () => {
  it('进行中：返回这一场并标 open', () => {
    // 2026-11-05（周四）10:00 上海 = 02:00 UTC。
    const now = Date.UTC(2026, 10, 5, 2, 0);
    const session = sessionAt(A_SHARE, now);
    expect(session).toEqual({
      start: Date.UTC(2026, 10, 5, 1, 30),
      end: Date.UTC(2026, 10, 5, 7, 0),
      date: '2026-11-05',
      open: true,
    });
  });

  it('午休中：仍是这一场，open 为 true（窗口覆盖整段）', () => {
    const now = Date.UTC(2026, 10, 5, 4, 0); // 12:00 上海
    const session = sessionAt(A_SHARE, now);
    expect(session?.open).toBe(true);
    expect(session?.start).toBe(Date.UTC(2026, 10, 5, 1, 30));
  });

  it('收盘后：返回最近一场、open=false，日期是那一场', () => {
    const now = Date.UTC(2026, 10, 5, 10, 0); // 18:00 上海
    const session = sessionAt(A_SHARE, now);
    expect(session?.open).toBe(false);
    expect(session?.date).toBe('2026-11-05');
  });

  it('周末：返回周五那一场', () => {
    const now = Date.UTC(2026, 10, 7, 4, 0); // 周六
    const session = sessionAt(A_SHARE, now);
    expect(session?.date).toBe('2026-11-06');
    expect(session?.open).toBe(false);
  });

  it('24x7 / 无时钟：undefined', () => {
    expect(sessionAt({ timezone: 'Etc/UTC', sessions: [{ open: '00:00', close: '24:00' }] }, Date.now())).toBeUndefined();
    expect(sessionAt(undefined, Date.now())).toBeUndefined();
  });

  it('纽约夏令时：09:30 ET 的窗口按 DST 换算', () => {
    // 2026-07-06（周一）10:00 ET = 14:00 UTC。
    const now = Date.UTC(2026, 6, 6, 14, 0);
    const session = sessionAt(US, now);
    expect(session?.open).toBe(true);
    expect(session?.start).toBe(Date.UTC(2026, 6, 6, 13, 30));
  });
});

describe('nextOpenAt', () => {
  it('盘前返回当天开盘', () => {
    const now = Date.UTC(2026, 10, 5, 0, 0); // 08:00 上海
    expect(nextOpenAt(A_SHARE, now)).toBe(Date.UTC(2026, 10, 5, 1, 30));
  });

  it('盘中返回下一场开盘（明天）', () => {
    const now = Date.UTC(2026, 10, 5, 2, 0);
    expect(nextOpenAt(A_SHARE, now)).toBe(Date.UTC(2026, 10, 6, 1, 30));
  });
});
