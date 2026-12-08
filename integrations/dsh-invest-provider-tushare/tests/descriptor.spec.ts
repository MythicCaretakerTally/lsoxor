// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { MINUTE_FREQ, MINUTE_PAGE_SIZE, MINUTE_TIMEFRAMES } from '../src/shared/descriptor.ts';

describe('分钟周期常量', () => {
  it('五档，映射到上游 freq', () => {
    expect([...MINUTE_TIMEFRAMES]).toEqual(['1m', '5m', '15m', '30m', '1h']);
    expect(MINUTE_FREQ['1m']).toBe('1min');
    expect(MINUTE_FREQ['1h']).toBe('60min');
  });

  it('单页不超过上游 8000 行与现有 4500 的保守值', () => {
    expect(MINUTE_PAGE_SIZE).toBeLessThanOrEqual(4500);
  });
});
