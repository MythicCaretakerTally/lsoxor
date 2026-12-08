// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { retryDelayMs } from '../../../src/host/catalog/backoff.ts';

const flat = (): number => 0.5;

describe('retryDelayMs', () => {
  it('上游错误从 1 分钟指数翻倍', () => {
    expect(retryDelayMs({ failures: 1, code: 'upstream-error', random: flat })).toBe(60_000);
    expect(retryDelayMs({ failures: 2, code: 'upstream-error', random: flat })).toBe(120_000);
    expect(retryDelayMs({ failures: 3, code: 'upstream-error', random: flat })).toBe(240_000);
  });

  it('限速 15 分钟起', () => {
    expect(retryDelayMs({ failures: 1, code: 'rate-limited', random: flat })).toBe(15 * 60_000);
  });

  it('封顶 6 小时，并带 ±20% 抖动', () => {
    expect(retryDelayMs({ failures: 30, code: 'upstream-error', random: flat })).toBe(6 * 60 * 60_000);
    expect(retryDelayMs({ failures: 1, code: 'upstream-error', random: () => 0 })).toBe(60_000);
    expect(retryDelayMs({ failures: 1, code: 'upstream-error', random: () => 1 })).toBe(72_000);
  });
});
