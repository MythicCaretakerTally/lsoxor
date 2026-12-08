// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { A_SHARE_HOLIDAYS, A_SHARE_HOLIDAY_YEARS } from '../src/host/holidays.ts';
// @ts-expect-error 脚本是 .mjs（构建期工具），没有类型声明。
import { closedDaysOf } from '../scripts/update-holidays.mjs';

describe('A 股休市日清单', () => {
  it('升序、去重、不含周末', () => {
    expect([...A_SHARE_HOLIDAYS].sort()).toEqual([...A_SHARE_HOLIDAYS]);
    expect(new Set(A_SHARE_HOLIDAYS).size).toBe(A_SHARE_HOLIDAYS.length);
    for (const day of A_SHARE_HOLIDAYS) {
      const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
      expect(weekday, day).not.toBe(0);
      expect(weekday, day).not.toBe(6);
    }
  });

  it('每年 5–25 天（春节/国庆一周 + 若干单日，少了说明漏抓、多了说明混进周末）', () => {
    for (const year of A_SHARE_HOLIDAY_YEARS) {
      const days = A_SHARE_HOLIDAYS.filter((one) => one.startsWith(year));
      expect(days.length, year).toBeGreaterThanOrEqual(5);
      expect(days.length, year).toBeLessThanOrEqual(25);
    }
  });

  it('覆盖到 2026（2027 的安排通常当年 12 月才公布，用脚本补）', () => {
    expect(A_SHARE_HOLIDAY_YEARS).toContain('2026');
  });
});

describe('update-holidays 的纯函数', () => {
  const row = (day: string, open: boolean) => ({ jyrq: day, jybz: open ? '1' : '0' });

  it('只收工作日里的休市日', () => {
    const payload = {
      data: [
        row('2027-01-01', false), // 周五
        row('2027-01-02', false), // 周六 —— 周末不进清单
        row('2027-01-04', true),  // 周一开市
      ],
    };
    expect(closedDaysOf(payload, 2027, 1)).toEqual(['2027-01-01']);
  });

  it('空月历、跨月、坏日期都抛错', () => {
    expect(() => closedDaysOf({ data: [] }, 2027, 1)).toThrow(/为空/);
    expect(() => closedDaysOf({ data: [row('2027-02-01', false)] }, 2027, 1)).toThrow(/认不出/);
    expect(() => closedDaysOf({ data: [{ jyrq: 20270101, jybz: '0' }] }, 2027, 1)).toThrow(/认不出/);
  });
});
