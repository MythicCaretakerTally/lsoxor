// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { barsOf } from '../src/host/parse.ts';

describe('barsOf', () => {
  it('UTC 时间戳、升序、日线折零点', () => {
    const body = {
      status: 'ok',
      values: [
        { datetime: '2026-11-25 14:31:00', open: '10', high: '11', low: '9', close: '10.5', volume: '100' },
        { datetime: '2026-11-25 14:30:00', open: '9', high: '10', low: '8', close: '9.5', volume: '50' },
      ],
    };
    const bars = barsOf(body, '1m');
    expect(bars.map((bar) => bar.eventTime)).toEqual([
      Date.UTC(2026, 10, 25, 14, 30),
      Date.UTC(2026, 10, 25, 14, 31),
    ]);
    expect(bars[0]!.volume).toBe(50);

    const daily = barsOf({ status: 'ok', values: [{ datetime: '2026-11-25', open: '1', high: '2', low: '0.5', close: '1.5' }] }, '1d');
    expect(daily[0]!.eventTime).toBe(Date.UTC(2026, 10, 25));
  });

  it('200 + status:error 必须抛', () => {
    expect(() => barsOf({ status: 'error', code: 401, message: 'bad key' }, '1m')).toThrow(/401/);
  });

  it('空 values 与缺 values 都是空页', () => {
    expect(barsOf({ status: 'ok', values: [] }, '1m')).toEqual([]);
    expect(barsOf({}, '1m')).toEqual([]);
  });
});
