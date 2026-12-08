// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 美股的交易日历：NYSE 假期 + 周末。
 *
 * **两套口径**（核心 `host/feed/session.ts` 的注释写得很清楚）：
 * - 行情时钟（`market[].clock.holidays`）只列假期，周末由 `openWindows` 默认跳过；
 * - 湖的 `MarketCalendar.holidays` 是「不开门的日期集合」，**周末必须显式列出**，
 *   否则回填调度会把周六周日当成交易日。
 *
 * 所以这里既给 `US_MARKET_HOLIDAYS`（时钟用，只含假期），也给
 * `usLakeHolidays()`（湖用，假期 + 周末）。
 *
 * @module dsh-invest-provider-fmp/shared/calendar
 */

/** NYSE 假期（2024–2026；2027 的安排通常要到当年 12 月才公布）。 */
export const US_MARKET_HOLIDAYS: readonly string[] = [
  // 2024
  '2024-01-01', '2024-01-15', '2024-02-19', '2024-03-29', '2024-05-27',
  '2024-06-19', '2024-07-04', '2024-09-02', '2024-11-28', '2024-12-25',
  // 2025
  '2025-01-01', '2025-01-20', '2025-02-17', '2025-04-18', '2025-05-26',
  '2025-06-19', '2025-07-04', '2025-09-01', '2025-11-27', '2025-12-25',
  // 2026
  '2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03', '2026-05-25',
  '2026-06-19', '2026-07-03', '2026-09-07', '2026-11-26', '2026-12-25',
];

/**
 * 湖日历的休市日：假期 + 2024–2027 的每个周六周日。
 *
 * 周末在湖里是「显式休市」而不是默认值；少列一天，调度器就会在不开门的日子
 * 排一轮必然空转的回填。
 * @param years - 需要展开周末的年份。
 * @returns 升序、去重的 `YYYY-MM-DD`。
 */
export function usLakeHolidays(years: readonly number[] = [2024, 2025, 2026, 2027]): readonly string[] {
  const dates = new Set<string>(US_MARKET_HOLIDAYS);
  for (const year of years) {
    for (let time = Date.UTC(year, 0, 1); time < Date.UTC(year + 1, 0, 1); time += 86_400_000) {
      const date = new Date(time);
      const weekday = date.getUTCDay();
      if (weekday === 0 || weekday === 6) dates.add(date.toISOString().slice(0, 10));
    }
  }
  return [...dates].sort();
}

/** FMP 行情时钟与湖共用的交易时段。 */
export const US_STOCK_CALENDAR = {
  timezone: 'America/New_York',
  sessions: [{ open: '09:30', close: '16:00' }],
  holidays: usLakeHolidays(),
} as const;
