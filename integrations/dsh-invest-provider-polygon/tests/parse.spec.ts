// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { barsOf } from '../src/host/parse.ts';

describe('barsOf', () => {
  it('升序、缺字段丢行、日线折零点', () => {
    const body = {
      resultsCount: 3,
      results: [
        { t: Date.UTC(2026, 10, 25, 2, 0), o: 10, h: 11, l: 9, c: 10.5, v: 100 },
        { t: Date.UTC(2026, 10, 25, 1, 0), o: 9, h: 10, l: 8, c: 9.5, v: 50 },
        { t: Date.UTC(2026, 10, 25, 3, 0), o: 11, h: 12 },
      ],
    };
    const bars = barsOf(body, '5m');
    expect(bars).toHaveLength(2);
    expect(bars[0]!.eventTime).toBe(Date.UTC(2026, 10, 25, 1, 0));

    const daily = barsOf({ results: [{ t: Date.UTC(2026, 10, 25, 14, 30), o: 1, h: 2, l: 0.5, c: 1.5 }] }, '1d');
    expect(daily[0]!.eventTime).toBe(Date.UTC(2026, 10, 25));
  });

  it('空结果与 404 形状都是空数组', () => {
    expect(barsOf({ resultsCount: 0, results: [] }, '1m')).toEqual([]);
    expect(barsOf({}, '1m')).toEqual([]);
  });
});
