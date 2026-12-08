// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { nextDailyAt } from '../../../src/host/catalog/daily.ts';

const shanghai = {
  kind: 'daily' as const,
  close: '15:00',
  delayMs: 15 * 60_000,
  timezone: 'Asia/Shanghai',
};

describe('nextDailyAt', () => {
  it('收盘后再涨一天：A 股收盘 + 15 分钟', () => {
    expect(nextDailyAt(shanghai, Date.UTC(2026, 10, 30, 8, 32))).toBe(Date.UTC(2026, 11, 1, 7, 15));
  });

  it('周末跳到周一', () => {
    expect(nextDailyAt(shanghai, Date.UTC(2026, 11, 4, 8, 0))).toBe(Date.UTC(2026, 11, 7, 7, 15));
  });

  it('休市日跳过', () => {
    expect(nextDailyAt({ ...shanghai, holidays: ['2026-12-01'] }, Date.UTC(2026, 10, 30, 8, 32)))
      .toBe(Date.UTC(2026, 11, 2, 7, 15));
  });

  it('跨 DST 仍落在当地 16:15', () => {
    expect(nextDailyAt({
      kind: 'daily',
      close: '16:00',
      delayMs: 15 * 60_000,
      timezone: 'America/New_York',
    }, Date.UTC(2026, 2, 6, 22, 0))).toBe(Date.UTC(2026, 2, 9, 20, 15));
  });

  it('坏 close 退回 24 小时后', () => {
    const from = Date.UTC(2026, 10, 30, 8, 32);
    expect(nextDailyAt({ ...shanghai, close: '25:00' }, from)).toBe(from + 86_400_000);
  });
});
