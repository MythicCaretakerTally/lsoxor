// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 新浪沪深代码的分时身份：venue、交易时段与 `getKLineData` 的 scale。
 *
 * `getKLineData` 一个端点同时给分钟与日/周：`scale` 是分钟数（1/5/15/30/60/240/1200）。
 * 1 分钟行带 `amount`（元），这是 A 股分时均价线的来源；日/周只有 volume。
 *
 * @module dsh-invest-provider-sina/shared/stock
 */

import type { VenueClock } from 'dsh-invest';

/** A 股 venue id；行情页/图表用它。 */
export const SINA_STOCK_VENUE = 'sina.cn';

/** 新浪 ETF venue id。 */
export const SINA_ETF_VENUE = 'sina.cn.etf';

/** 新浪指数 venue id。 */
export const SINA_INDEX_VENUE = 'sina.cn.index';

/** 沪深节假日（2024–2026；周末由宿主跳过）。 */
const A_SHARE_HOLIDAYS = [
  '2024-01-01',
  '2024-02-09', '2024-02-12', '2024-02-13', '2024-02-14', '2024-02-15', '2024-02-16',
  '2024-04-04', '2024-04-05',
  '2024-05-01', '2024-05-02', '2024-05-03',
  '2024-06-10',
  '2024-09-16', '2024-09-17',
  '2024-10-01', '2024-10-02', '2024-10-03', '2024-10-04', '2024-10-07',
  '2025-01-01',
  '2025-01-28', '2025-01-29', '2025-01-30', '2025-01-31', '2025-02-03', '2025-02-04',
  '2025-04-04',
  '2025-05-01', '2025-05-02', '2025-05-05',
  '2025-06-02',
  '2025-10-01', '2025-10-02', '2025-10-03', '2025-10-06', '2025-10-07', '2025-10-08',
  '2026-01-01', '2026-01-02',
  '2026-02-16', '2026-02-17', '2026-02-18', '2026-02-19', '2026-02-20', '2026-02-23',
  '2026-04-06',
  '2026-05-01', '2026-05-04', '2026-05-05',
  '2026-06-19',
  '2026-09-25',
  '2026-10-01', '2026-10-02', '2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08',
];

/** A 股时钟：09:30–11:30 / 13:00–15:00（北京时间）。 */
export const SINA_STOCK_CLOCK: VenueClock = {
  timezone: 'Asia/Shanghai',
  sessions: [{ open: '09:30', close: '11:30' }, { open: '13:00', close: '15:00' }],
  holidays: A_SHARE_HOLIDAYS,
};

/** 契约周期 → `scale`（分钟数）。 */
export const SINA_STOCK_SCALE: Readonly<Record<string, number>> = Object.freeze({
  '1m': 1,
  '5m': 5,
  '15m': 15,
  '30m': 30,
  '1h': 60,
  '1d': 240,
  '1w': 1200,
});

/** 上游的 A 股代码是 `sh600519` / `sz000001`。 */
export function sinaStockAccepts(ticker: string): boolean {
  return /^(sh|sz)\d{6}$/iu.test(ticker.trim());
}

/** 沪深场内基金的代码段：沪 51/52/53/55/56/58，深 158/159。 */
export function sinaEtfAccepts(ticker: string): boolean {
  return /^(?:sh5[123568]\d{4}|sz1(?:58|59)\d{3})$/iu.test(ticker.trim());
}

/** 沪深常见指数：沪 000xxx，深 399xxx。 */
export function sinaIndexAccepts(ticker: string): boolean {
  return /^(?:sh000\d{3}|sz399\d{3})$/iu.test(ticker.trim());
}
