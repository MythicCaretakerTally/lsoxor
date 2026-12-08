// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * `tdx` venue 的身份、市场与日历（纯常量与纯函数）。
 *
 * 盘后包是横截面，但每只证券的连续日线可以从逐日包拼出来：本包把同一份
 * 上游同时注册成 dataset（横截面）与 venue（单标的序列 + 湖回填）。
 *
 * @module dsh-invest-provider-tdx/shared/venue
 */

import type { MarketCalendar } from 'dsh-invest';

/** venue id。 */
export const TDX_VENUE = 'tdx';

/** 唯一市场：沪深京 A 股（裸 6 位代码）。 */
export const TDX_MARKET = 'stock';

/** 盘后包可用的最早一天（实测 2022-05-05 的包只有沪深，05-06 起含京市）。 */
export const TDX_FIRST_DATE = '2022-05-05';

/** 包目录最早一天对应的 epoch（日线口径：UTC 00:00）。 */
export const TDX_FIRST_TS = Date.UTC(2022, 4, 5);

/** 一个盘后包约 2.7 MB；湖按窗口取数时最多一次读 480 天。 */
export const TDX_MAX_WINDOW_MS = 480 * 86_400_000;

/** 湖/图表一次最多读多少根日线（一个 480 天窗口约 320 个交易日）。 */
export const TDX_PAGE_SIZE = 320;

/** 交易日历的时区与 session 与会话面共用。 */
const SESSIONS = [
  { open: '09:30', close: '11:30' },
  { open: '13:00', close: '15:00' },
] as const;

/**
 * 2022–2026 年沪深交易所休市日（工作日）。
 *
 * 2022–2023 取自两所指数日线反推的旧清单，2024–2026 取自交易所公告。
 */
export const A_SHARE_HOLIDAYS: readonly string[] = [
  // 2022
  '2022-01-03', '2022-01-31', '2022-02-01', '2022-02-02', '2022-02-03', '2022-02-04',
  '2022-04-04', '2022-04-05', '2022-05-02', '2022-05-03', '2022-05-04', '2022-06-03',
  '2022-09-12', '2022-10-03', '2022-10-04', '2022-10-05', '2022-10-06', '2022-10-07',
  // 2023
  '2023-01-02', '2023-01-23', '2023-01-24', '2023-01-25', '2023-01-26', '2023-01-27',
  '2023-04-05', '2023-05-01', '2023-05-02', '2023-05-03', '2023-06-22', '2023-06-23',
  '2023-09-29', '2023-10-02', '2023-10-03', '2023-10-04', '2023-10-05', '2023-10-06',
  // 2024
  '2024-01-01', '2024-02-09', '2024-02-12', '2024-02-13', '2024-02-14', '2024-02-15',
  '2024-02-16', '2024-04-04', '2024-04-05', '2024-05-01', '2024-05-02', '2024-05-03',
  '2024-06-10', '2024-09-16', '2024-09-17', '2024-10-01', '2024-10-02', '2024-10-03',
  '2024-10-04', '2024-10-07',
  // 2025
  '2025-01-01', '2025-01-28', '2025-01-29', '2025-01-30', '2025-01-31', '2025-02-03',
  '2025-02-04', '2025-04-04', '2025-05-01', '2025-05-02', '2025-05-05', '2025-06-02',
  '2025-10-01', '2025-10-02', '2025-10-03', '2025-10-06', '2025-10-07', '2025-10-08',
  // 2026
  '2026-01-01', '2026-01-02', '2026-02-16', '2026-02-17', '2026-02-18', '2026-02-19',
  '2026-02-20', '2026-02-23', '2026-04-06', '2026-05-01', '2026-05-04', '2026-05-05',
  '2026-06-19', '2026-09-25', '2026-10-01', '2026-10-02', '2026-10-05', '2026-10-06',
  '2026-10-07',
];

/** 周末（湖的日历要求显式列出）。 */
function weekendHolidays(fromYear: number, toYear: number): string[] {
  const out: string[] = [];
  for (let time = Date.UTC(fromYear, 0, 1); time < Date.UTC(toYear + 1, 0, 1); time += 86_400_000) {
    const day = new Date(time).getUTCDay();
    if (day === 0 || day === 6) out.push(new Date(time).toISOString().slice(0, 10));
  }
  return out;
}

/** 行情面的时钟（周末由宿主默认跳过，只列额外休市日）。 */
export const FEED_CLOCK = {
  timezone: 'Asia/Shanghai',
  sessions: SESSIONS,
  holidays: A_SHARE_HOLIDAYS,
} as const;

/** 湖的日历：日线标在 UTC 零点，周末与节假日都显式算休市。 */
export const LAKE_CALENDAR: MarketCalendar = {
  timezone: 'UTC',
  sessions: [{ open: '00:00', close: '24:00' }],
  holidays: [...weekendHolidays(2022, 2030), ...A_SHARE_HOLIDAYS],
  firstDay: TDX_FIRST_DATE,
};

/** 交易所前缀；同一 6 位代码在沪深京之间不重叠。 */
const EXCHANGE_PREFIXES: ReadonlyArray<readonly [market: 'sh' | 'sz' | 'bj', prefix: string]> = [
  ['sh', '600'], ['sh', '601'], ['sh', '603'], ['sh', '605'], ['sh', '688'], ['sh', '689'],
  ['sz', '000'], ['sz', '001'], ['sz', '002'], ['sz', '003'], ['sz', '300'], ['sz', '301'],
  ['bj', '430'], ['bj', '830'], ['bj', '831'], ['bj', '832'], ['bj', '833'], ['bj', '834'],
  ['bj', '835'], ['bj', '836'], ['bj', '837'], ['bj', '838'], ['bj', '839'],
  ['bj', '870'], ['bj', '871'], ['bj', '872'], ['bj', '873'], ['bj', '874'],
  ['bj', '875'], ['bj', '876'], ['bj', '877'], ['bj', '878'], ['bj', '879'],
  ['bj', '920'],
];

/** 一个 A 股代码。 */
export interface EquityRef {
  readonly market: 'sh' | 'sz' | 'bj';
  readonly code: string;
}

/**
 * 裸 6 位代码 → 交易所；非 A 股（ETF/指数/债券/自编板块）返回 undefined。
 *
 * TDX 代码表没有品种字段，只能按交易所公布的代码段判断。这里只收股票段，
 * 让目录、历史与湖三处用同一份 identity，避免 000001 在沪深之间串台。
 */
export function equityOf(ticker: string): EquityRef | undefined {
  if (!/^\d{6}$/.test(ticker)) return undefined;
  for (const [market, prefix] of EXCHANGE_PREFIXES) {
    if (ticker.startsWith(prefix)) return { market, code: ticker };
  }
  return undefined;
}

/** 目录与 `history` 的 ticker 谓词。 */
export function isEquity(ticker: string): boolean {
  return equityOf(ticker) !== undefined;
}

/** 代码表的 `market + code` 唯一键：同一个 000001 在沪是上证指数、在深是平安银行。 */
export function equityKeyOf(ref: EquityRef): number {
  const offset = ref.market === 'sh' ? 1_000_000 : ref.market === 'sz' ? 2_000_000 : 3_000_000;
  return offset + Number(ref.code);
}

/** 一条包内行是否属于「这个市场的这个股票段」。 */
export function isEquityRow(row: { readonly code: string; readonly market: string }): boolean {
  return equityOf(row.code)?.market === row.market;
}

/** 交易日判断：周末与公告休市日之外。 */
export function isTradingDay(date: string): boolean {
  const at = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(at)) return false;
  const day = new Date(at).getUTCDay();
  if (day === 0 || day === 6) return false;
  return !A_SHARE_HOLIDAYS.includes(date);
}

/** epoch ms → `YYYY-MM-DD`（UTC 日线口径）。 */
export function dayOf(ts: number): string {
  return new Date(ts).toISOString().slice(0, 10);
}

/** `YYYY-MM-DD` → UTC 零点 epoch ms。 */
export function tsOf(date: string): number {
  return Date.parse(`${date}T00:00:00Z`);
}
