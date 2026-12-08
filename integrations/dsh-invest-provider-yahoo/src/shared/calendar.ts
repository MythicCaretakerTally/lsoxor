// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 三个市场的休市日。
 *
 * 美股与 A 股的清单随上游数据来源（NYSE 安排 / 沪深交易所公告）取自本仓库已有的两个
 * provider（fmp 的 `shared/calendar.ts`、tencent 的 `host/holidays.json`），只到 2026 年。
 *
 * **港股没有可靠的本地清单**：这里不拿 A 股清单去凑（两地的假期并不一样），宁可让港股
 * 的时钟只有周末休市，并在 README 里写明。核心的周末跳过是默认行为，所以缺表只会让
 * 假期当天显示成开市，不会把周末当交易日。
 *
 * @module dsh-invest-provider-yahoo/shared/calendar
 */

import data from './holidays.json' with { type: 'json' };

/** NYSE 假期（2024–2026）。 */
export const US_MARKET_HOLIDAYS: readonly string[] = [
  '2024-01-01', '2024-01-15', '2024-02-19', '2024-03-29', '2024-05-27',
  '2024-06-19', '2024-07-04', '2024-09-02', '2024-11-28', '2024-12-25',
  '2025-01-01', '2025-01-20', '2025-02-17', '2025-04-18', '2025-05-26',
  '2025-06-19', '2025-07-04', '2025-09-01', '2025-11-27', '2025-12-25',
  '2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03', '2026-05-25',
  '2026-06-19', '2026-07-03', '2026-09-07', '2026-11-26', '2026-12-25',
];

/** 沪深交易所休市日（2024–2026，周末由核心跳过）。 */
export const CN_MARKET_HOLIDAYS: readonly string[] = Object.values(
  data as Readonly<Record<string, readonly string[]>>,
).flat().sort();
