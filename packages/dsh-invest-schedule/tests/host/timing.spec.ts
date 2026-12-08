// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { firstFutureOccurrence, nextAfter, normalizeTiming } from '../../src/host/recurrence.ts';

const T0 = Date.parse('2026-11-30T00:00:00Z');

describe('扩展时间规则', () => {
  it('daily 折成带时区的 cron', () => {
    const timing = normalizeTiming({ kind: 'daily', time: '09:20', timeZone: 'Asia/Shanghai' });
    expect(timing).toEqual({ kind: 'cron', expression: '20 9 * * *', timeZone: 'Asia/Shanghai' });
    expect(firstFutureOccurrence(timing, T0)).toBe('2026-11-30T01:20:00.000Z');
  });

  it('weekly 折成 cron 并规范星期顺序', () => {
    const timing = normalizeTiming({ kind: 'weekly', time: '09:20', weekdays: [5, 1, 5], timeZone: 'Asia/Shanghai' });
    expect(timing).toEqual({ kind: 'cron', expression: '20 9 * * 1,5', timeZone: 'Asia/Shanghai' });
    expect(firstFutureOccurrence(timing, T0)).toBe('2026-11-30T01:20:00.000Z');
  });

  it('once 折成 COUNT=1 的 rrule，跑完没有下一次', () => {
    const timing = normalizeTiming({ kind: 'once', at: '2026-11-30T02:00:00.000Z' });
    expect(firstFutureOccurrence(timing, T0)).toBe('2026-11-30T02:00:00.000Z');
    expect(nextAfter(timing, Date.parse('2026-11-30T02:00:00Z'))).toBeUndefined();
  });

  it('every 折成 MINUTELY，按锚点对齐', () => {
    const timing = normalizeTiming({ kind: 'every', everyMs: 5 * 60_000, anchor: '2026-11-30T01:00:00.000Z' });
    expect(firstFutureOccurrence(timing, Date.parse('2026-11-30T01:02:00Z'))).toBe('2026-11-30T01:05:00.000Z');
  });

  it('非法输入在规范化时拒绝', () => {
    expect(() => normalizeTiming({ kind: 'every', everyMs: 90_000, anchor: '2026-11-30T01:00:00.000Z' })).toThrow(/整分钟/);
    expect(() => normalizeTiming({ kind: 'daily', time: '25:00', timeZone: 'Asia/Shanghai' })).toThrow(/HH:mm/);
    expect(() => normalizeTiming({ kind: 'weekly', time: '09:20', weekdays: [], timeZone: 'Asia/Shanghai' })).toThrow(/weekdays/);
    expect(() => normalizeTiming({ kind: 'daily', time: '09:20', timeZone: 'Not/AZone' })).toThrow();
  });
});
