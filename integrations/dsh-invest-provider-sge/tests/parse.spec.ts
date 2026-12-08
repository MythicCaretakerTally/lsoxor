// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { SgeError, parseDailyhq } from '../src/host/parse.ts';
import { AG_DAILYHQ, AU_DAILYHQ, ZERO_ROW } from './fixture.ts';

describe('parseDailyhq', () => {
  it('列序是 [date, open, close, low, high]，不是 OHLC', () => {
    const rows = parseDailyhq({ time: [['2016-12-19', 262.45, 262.76, 262.02, 263.5]] });
    expect(rows).toEqual([{ date: '2016-12-19', open: 262.45, high: 263.5, low: 262.02, close: 262.76 }]);
  });

  it('按日期升序', () => {
    const rows = parseDailyhq({ time: [...AU_DAILYHQ.time].reverse() });
    expect(rows.map((row) => row.date)).toEqual(AU_DAILYHQ.time.map((row) => row[0]));
  });

  it('无成交日整行 0 剔除', () => {
    const rows = parseDailyhq({ time: [...AU_DAILYHQ.time, ZERO_ROW] });
    expect(rows).toHaveLength(AU_DAILYHQ.time.length);
    expect(rows.some((row) => row.date === '2026-12-05')).toBe(false);
  });

  it('代码不存在时上游回全 0，剔除后就是空表', () => {
    expect(parseDailyhq({ time: [ZERO_ROW, ['2026-12-08', 0, 0, 0, 0]] })).toEqual([]);
  });

  it('close 落在 low/high 之外也原样保留', () => {
    const rows = parseDailyhq({ time: AG_DAILYHQ.time });
    expect(rows[0]).toEqual({ date: '2016-12-16', open: 3984, high: 3985, low: 3984, close: 3981 });
  });

  it('空 time 是空表，不是错误', () => {
    expect(parseDailyhq({ time: [] })).toEqual([]);
  });

  it('格式变了就报 upstream-error', () => {
    for (const body of [
      {},
      { time: 'nope' },
      { time: [['2016-12-19', 262.45, 262.76, 262.02]] },
      { time: [['2016/12/19', 262.45, 262.76, 262.02, 263.5]] },
      { time: [['2016-12-19', '262.45', 262.76, 262.02, 263.5]] },
      { time: [['2016-12-19', 262.45, 262.76, null, 263.5]] },
      null,
    ]) {
      expect(() => parseDailyhq(body)).toThrow(SgeError);
      expect(() => parseDailyhq(body)).toThrow(/上金所现货日线/);
    }
  });
});
