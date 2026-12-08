// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { barsOf } from '../src/host/parse.ts';

describe('barsOf', () => {
  it('带偏移的 date、升序、日线折零点', () => {
    const body = [
      { date: '2026-11-25T09:31:00-05:00', open: 10, high: 11, low: 9, close: 10.5, volume: 100 },
      { date: '2026-11-25T09:30:00-05:00', open: 9, high: 10, low: 8, close: 9.5, volume: 50 },
    ];
    const bars = barsOf(body, '1m');
    expect(bars.map((bar) => bar.eventTime)).toEqual([
      Date.UTC(2026, 10, 25, 14, 30),
      Date.UTC(2026, 10, 25, 14, 31),
    ]);
    const daily = barsOf([{ date: '2026-11-25T00:00:00-05:00', open: 1, high: 2, low: 0.5, close: 1.5 }], '1d');
    expect(daily[0]!.eventTime).toBe(Date.UTC(2026, 10, 25));
  });

  it('错误体（detail）抛错，空数组是空页', () => {
    expect(() => barsOf({ detail: 'Invalid token' }, '1m')).toThrow(/Invalid token/);
    expect(barsOf([], '1m')).toEqual([]);
  });
});
