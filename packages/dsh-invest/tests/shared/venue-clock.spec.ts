/**
 * 交易所时钟的纯换算。
 *
 * 这一层不碰网络、不碰 React，只回答两个问题：provider 给的时钟能不能用；
 * 以及它该映射成 Vela 的哪一组 `session` 字段。失败开放是刻意的：一个拼错的
 * 时区应该只让时段功能关掉，不该让图表空白。
 * @module tests/shared/venue-clock
 */

import { describe, expect, it } from 'vitest';
import { normalizeVenueClock, velaSessionOf } from '../../src/shared/venue-clock.ts';

/** A 股连续竞价：09:30–11:30、13:00–15:00。 */
const A_SHARE = {
  timezone: 'Asia/Shanghai',
  sessions: [
    { open: '09:30', close: '11:30' },
    { open: '13:00', close: '15:00' },
  ],
} as const;

describe('normalizeVenueClock', () => {
  it('规整 A 股时钟并补空的 holidays', () => {
    expect(normalizeVenueClock(A_SHARE)).toEqual({
      timezone: 'Asia/Shanghai',
      sessions: [
        { open: '09:30', close: '11:30' },
        { open: '13:00', close: '15:00' },
      ],
      holidays: [],
    });
  });

  it('按 open 排序并复制数组（调用方改返回值不污染输入）', () => {
    const input = {
      timezone: 'Asia/Shanghai',
      sessions: [
        { open: '13:00', close: '15:00' },
        { open: '09:30', close: '11:30' },
      ],
    };
    const normalized = normalizeVenueClock(input);
    expect(normalized?.sessions.map((session) => session.open)).toEqual(['09:30', '13:00']);
    input.sessions[1]!.open = '10:00';
    expect(normalized?.sessions[0]?.open).toBe('09:30');
  });

  it('逐项丢掉非法假期，而不是让整个时钟作废', () => {
    expect(normalizeVenueClock({ ...A_SHARE, holidays: ['2026-01-01', '2026-1-1', 7] })?.holidays)
      .toEqual(['2026-01-01']);
  });

  it.each([
    ['未知时区', { ...A_SHARE, timezone: 'Asia/Shanghia' }],
    ['空 sessions', { ...A_SHARE, sessions: [] }],
    ['收盘早于开盘', { timezone: 'Asia/Shanghai', sessions: [{ open: '15:00', close: '09:30' }] }],
    ['跨午夜', { timezone: 'Asia/Shanghai', sessions: [{ open: '22:00', close: '02:00' }] }],
    ['非 HH:MM', { timezone: 'Asia/Shanghai', sessions: [{ open: '9:30', close: '15:00' }] }],
    ['extended 形状坏', { ...A_SHARE, extended: [{ open: '04:00' }] }],
    ['不是对象', 'Asia/Shanghai'],
  ])('非法时钟（%s）返回 undefined', (_name, value) => {
    expect(normalizeVenueClock(value)).toBeUndefined();
  });
});

describe('velaSessionOf', () => {
  it('缺省是 24x7', () => {
    expect(velaSessionOf(undefined)).toEqual({ session: '24x7' });
  });

  it('A 股两段折成 0930-1500，扩展时段与常规相同', () => {
    expect(velaSessionOf(normalizeVenueClock(A_SHARE))).toEqual({
      session: '0930-1500',
      sessionExtended: '0930-1500',
    });
  });

  it('美股扩展时段包住常规时用它的跨度', () => {
    const clock = normalizeVenueClock({
      timezone: 'America/New_York',
      sessions: [{ open: '09:30', close: '16:00' }],
      extended: [{ open: '04:00', close: '20:00' }],
    });
    expect(velaSessionOf(clock)).toEqual({
      session: '0930-1600',
      sessionExtended: '0400-2000',
    });
  });

  it('扩展时段不包住常规时回退成常规（Vela 会判非法并整日回退）', () => {
    const clock = normalizeVenueClock({
      timezone: 'America/New_York',
      sessions: [{ open: '09:30', close: '16:00' }],
      extended: [{ open: '10:00', close: '15:00' }],
    });
    expect(velaSessionOf(clock)).toEqual({
      session: '0930-1600',
      sessionExtended: '0930-1600',
    });
  });

  it('一段 00:00–24:00 仍按 24x7（Vela 只认字面量）', () => {
    const clock = normalizeVenueClock({
      timezone: 'Etc/UTC',
      sessions: [{ open: '00:00', close: '24:00' }],
    });
    expect(velaSessionOf(clock)).toEqual({ session: '24x7' });
  });

  it('坏时钟按 24x7 处理', () => {
    expect(velaSessionOf({
      timezone: 'Asia/Shanghia',
      sessions: [{ open: '09:30', close: '15:00' }],
    })).toEqual({ session: '24x7' });
  });
});
