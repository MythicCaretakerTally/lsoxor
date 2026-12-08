// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { canvasSparkIntervalOf } from '../../src/client/card-contract.ts';

describe('canvasSparkIntervalOf', () => {
  it('保留全部日内周期并拒绝未知值', () => {
    for (const interval of ['1m', '5m', '15m', '30m', '1h', '1d']) {
      expect(canvasSparkIntervalOf(interval)).toBe(interval);
    }
    expect(canvasSparkIntervalOf('2m')).toBeUndefined();
    expect(canvasSparkIntervalOf(undefined)).toBeUndefined();
  });
});
