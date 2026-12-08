// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { barsOf } from '../src/host/parse.ts';

describe('barsOf', () => {
  it('RFC3339 时间、升序、日线折零点', () => {
    const body = {
      symbol: 'AAPL',
      bars: [
        { t: '2026-11-25T14:31:00Z', o: 10, h: 11, l: 9, c: 10.5, v: 100 },
        { t: '2026-11-25T14:30:00Z', o: 9, h: 10, l: 8, c: 9.5, v: 50 },
      ],
    };
    const bars = barsOf(body, '1m');
    expect(bars.map((bar) => bar.eventTime)).toEqual([
      Date.UTC(2026, 10, 25, 14, 30),
      Date.UTC(2026, 10, 25, 14, 31),
    ]);
    const daily = barsOf({ bars: [{ t: '2026-11-25T14:30:00Z', o: 1, h: 2, l: 0.5, c: 1.5 }] }, '1d');
    expect(daily[0]!.eventTime).toBe(Date.UTC(2026, 10, 25));
  });

  it('空 bars 是合法空页', () => {
    expect(barsOf({ bars: [], symbol: 'AAPL' }, '5m')).toEqual([]);
  });
});
