/**
 * 日期与周期的换算：`YYYYMMDD` ↔ epoch 毫秒，以及周/月的周期起点。
 *
 * 三条口径写死在这里，因为它们错了会静默偏移一整天：
 *
 *  1. **日线 `eventTime` = 交易日 `00:00 UTC`**（所有市场都一样，A 股也是）。核心的
 *     日界、自选的「上一交易日」都按 UTC 对齐；改成北京时间零点会让日界在另一个
 *     方向差一天。
 *  2. **周线起点 = 那一周的周一 `00:00 UTC`；月线起点 = 当月 1 日 `00:00 UTC`。**
 *     上游 `weekly`/`monthly` 的 `trade_date` 是**期内某个交易日**（通常是期末），
 *     直接拿它当 `eventTime` 会让同一周在不同请求里落到不同日期（周中入库时是周三、
 *     周五收盘后变成周五），翻页就会重根或缺根。
 *  3. **日期串一律用分量构造 + 往返校验**（`Date.UTC(y, m-1, d)`），不依赖
 *     `new Date('2026-10-20')` 的解析口味。
 *
 * @module dsh-invest-provider-tushare/host/time
 */

const DAY_MS = 86_400_000;

/**
 * `YYYYMMDD` → 当日 `00:00 UTC` 的毫秒。
 * @param ymd - 上游的日期串（`20261020`）。
 * @returns epoch 毫秒；形状不符或不是真实日期（`20260231`）时 undefined。
 */
export function dayOfYmd(ymd: string): number | undefined {
  const text = ymd.trim();
  if (!/^\d{8}$/.test(text)) return undefined;
  const year = Number(text.slice(0, 4));
  const month = Number(text.slice(4, 6));
  const day = Number(text.slice(6, 8));
  return dayOf(year, month, day);
}

/**
 * 年/月/日 → 当日 `00:00 UTC` 的毫秒，带往返校验。
 * @param year - 四位数年份。
 * @param month - 1–12。
 * @param day - 1–31。
 * @returns epoch 毫秒；不是真实日期时 undefined（`2026-02-31` 会被 `Date.UTC` 滚到 3 月）。
 */
export function dayOf(year: number, month: number, day: number): number | undefined {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return undefined;
  if (year < 1900 || year > 2200 || month < 1 || month > 12 || day < 1 || day > 31) return undefined;
  const ms = Date.UTC(year, month - 1, day);
  const date = new Date(ms);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return undefined;
  }
  return ms;
}

/**
 * epoch 毫秒 → `YYYYMMDD`（UTC 日）。
 * @param ms - epoch 毫秒。
 * @returns 上游要的日期串。
 */
export function ymdOf(ms: number): string {
  const date = new Date(ms);
  const year = String(date.getUTCFullYear()).padStart(4, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}${month}${day}`;
}

/**
 * 当日 `00:00 UTC`（把任意时刻归到日）。
 * @param ms - epoch 毫秒。
 * @returns 当日零点。
 */
export function startOfUtcDay(ms: number): number {
  return Math.floor(ms / DAY_MS) * DAY_MS;
}

/**
 * 那一周的周一 `00:00 UTC`。
 * @param ms - epoch 毫秒（任意时刻）。
 * @returns 周起点。
 */
export function startOfUtcWeek(ms: number): number {
  const day = startOfUtcDay(ms);
  // `getUTCDay()`: 0 = 周日。A 股的一周从周一开始，所以周日要回退 6 天。
  const weekday = new Date(day).getUTCDay();
  const back = weekday === 0 ? 6 : weekday - 1;
  return day - back * DAY_MS;
}

/**
 * 当月 1 日 `00:00 UTC`。
 * @param ms - epoch 毫秒（任意时刻）。
 * @returns 月起点。
 */
export function startOfUtcMonth(ms: number): number {
  const date = new Date(ms);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
}

/**
 * 上游的 `trade_date` → 这个周期的 `eventTime`（周期起点）。
 * @param tradeDate - 上游的 `YYYYMMDD`。
 * @param timeframe - 契约层周期（`1d` / `1w` / `1M`）。
 * @returns epoch 毫秒；日期非法或周期不认识时 undefined。
 */
export function eventTimeOf(tradeDate: string, timeframe: string): number | undefined {
  const day = dayOfYmd(tradeDate);
  if (day === undefined) return undefined;
  if (timeframe === '1d') return day;
  if (timeframe === '1w') return startOfUtcWeek(day);
  if (timeframe === '1M') return startOfUtcMonth(day);
  return undefined;
}

/** 一天的毫秒数（上游窗口放宽时用）。 */
export const ONE_DAY_MS = DAY_MS;
