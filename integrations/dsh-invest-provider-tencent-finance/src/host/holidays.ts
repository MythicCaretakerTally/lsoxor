// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 沪深交易所休市日（周末由 `openWindows` 默认跳过）。
 *
 * **数据在 `holidays.json`，不在这个文件里**：它是每年更新一次的官方清单，
 * 手写进代码只会让「今年忘更新」变成一次静默错判（周末之外的休市日会被当成
 * 交易日，图表开在空数据上）。`scripts/update-holidays.mjs <年份>` 从深交所
 * 官方 `monthList` 生成，一次一年。
 *
 * 覆盖到哪一年是**可测的**：`tests/holidays.spec.ts` 钉住「每年 5–25 天、
 * 不含周末、已排序去重」，新增年份由脚本落盘。
 *
 * @module dsh-invest-provider-tencent-finance/host/holidays
 */

import data from './holidays.json' with { type: 'json' };

/** 数据文件的形状：年份 → 该年休市日（`YYYY-MM-DD`）。 */
export type HolidayYears = Readonly<Record<string, readonly string[]>>;

/** 全部休市日，按日期升序。 */
export const A_SHARE_HOLIDAYS: readonly string[] = Object.values(data as HolidayYears)
  .flat()
  .sort();

/** 数据文件里已有的年份（升序）。 */
export const A_SHARE_HOLIDAY_YEARS: readonly string[] = Object.keys(data as HolidayYears).sort();
