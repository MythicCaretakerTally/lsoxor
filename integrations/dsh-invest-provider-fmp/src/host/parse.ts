/**
 * FMP 响应的解析:日线 EOD 与盘中 `/historical-chart`。
 *
 * 三件必须写对、且都会静默画错的事:
 *
 *  · **日线的时间戳是 UTC 零点**(`2026-10-30` → 该日 00:00 UTC)。核心的
 *    HostFeed / 自选把日界对齐到 UTC;用美东零点会让每个交易日都差 4~5 小时,
 *    跨桶后「上一交易日」与「今天」的判断全部偏一天。
 *  · **盘中时间戳是美东时间**,而响应里**不带时区**。证据是 FMP 自己的示例响应:
 *    4 小时周期的第一根是 `09:30:00`(开盘),30 分钟周期有 `13:00:00` —— 若那是
 *    UTC,两根都会落在开盘前(04:30/09:00 ET),不可能存在。所以按 `America/New_York`
 *    解释,夏令时由本包按美国规则(3 月第二个周日 / 11 月第一个周日)换算。
 *  · **盘中响应里 low 在 high 前面**(`open, low, high, close, volume`)。按字段名
 *    读,不按列序;按列序会把高低点对调,图能画出来、影线全反。
 *
 * @module dsh-invest-provider-fmp/host/parse
 */

import type { FeedBar } from 'dsh-invest';

/** 一天的毫秒数。 */
const DAY_MS = 86_400_000;

/** 一小时的毫秒数。 */
const HOUR_MS = 3_600_000;

/**
 * 把上游的一个数字字段读成有限数。
 *
 * FMP 正常给 JSON 数,但历史接口偶尔给字符串;而 `Number('')` / `Number(null)`
 * 都是 0 —— 照单全收会把「漏了一列」画成价格为 0 的 K 线。
 * @param value - 上游字段。
 * @param where - 出错时指回哪一行/哪个字段。
 * @returns 有限数。
 */
export function numberOf(value: unknown, where: string): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  throw new Error(`${where} 不是数字:${String(value)}`);
}

/** 可选数字:缺席/`null` 返回 undefined,形状不对抛错。 */
function optionalNumberOf(value: unknown, where: string): number | undefined {
  if (value === undefined || value === null) return undefined;
  return numberOf(value, where);
}

/** 对象但不是数组。 */
function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** 响应必须是数组(空数组合法:窗口内没有交易日)。 */
function rowsOf(payload: unknown): readonly unknown[] {
  if (!Array.isArray(payload)) throw new Error('FMP 响应不是数组。');
  return payload;
}

/**
 * epoch 毫秒 → `YYYY-MM-DD`(UTC 日界)。
 *
 * 请求的 `from/to` 与湖驱动共用这一条,免得两处各写一次 `toISOString()` 后漂开。
 * @param time - epoch 毫秒。
 * @returns 日期串。
 */
export function utcDateOf(time: number): string {
  return new Date(time).toISOString().slice(0, 10);
}

/**
 * `YYYY-MM-DD` → 该日 00:00 UTC。
 *
 * 必须过一遍 `Date.UTC` 的往返:`2026-02-31` 形状合法,而 `Date.UTC` 会把它滚到
 * 3 月 —— 不校验就会把一根 K 线画到一个不存在的交易日上。
 * @param value - 上游的日期字段。
 * @param where - 出错时指回哪一行。
 * @returns epoch 毫秒。
 */
export function utcDayOf(value: unknown, where: string): number {
  if (typeof value !== 'string') throw new Error(`${where}的日期不是字符串:${String(value)}`);
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
  if (match === null) throw new Error(`${where}的日期不合法:${value}`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const time = Date.UTC(year, month - 1, day);
  const date = new Date(time);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new Error(`${where}的日期不合法:${value}`);
  }
  return time;
}

/**
 * 某月第 n 个周日是几号。
 * @param year - 年。
 * @param month - 月(1-12)。
 * @param n - 第几个(1 起)。
 * @returns 日(1-31)。
 */
function nthSunday(year: number, month: number, n: number): number {
  const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  return 1 + ((7 - firstWeekday) % 7) + (n - 1) * 7;
}

/**
 * 判断一个**美东墙钟**时刻是否在夏令时里。
 *
 * 规则自 2007 年起未变:3 月第二个周日 02:00 开始,11 月第一个周日 02:00 结束。
 * 比较的是墙钟毫秒本身(不是 UTC),所以不需要先知道偏移就能判 —— 这正是避免
 * 循环依赖的那一步。凌晨 2 点前后那一小时被跳过/重复,而美股在 02:00-03:00 不
 * 交易,所以 K 线不会落进这段。
 * @param wallMs - 把美东墙钟当作 UTC 读出来的毫秒数。
 * @returns 夏令时 true(-4),否则 false(-5)。
 */
export function isEasternDaylightTime(wallMs: number): boolean {
  const year = new Date(wallMs).getUTCFullYear();
  const start = Date.UTC(year, 2, nthSunday(year, 3, 2), 2, 0, 0);
  const end = Date.UTC(year, 10, nthSunday(year, 11, 1), 2, 0, 0);
  return wallMs >= start && wallMs < end;
}

/**
 * 美东墙钟 → epoch 毫秒。
 * @param year - 年。
 * @param month - 月(1-12)。
 * @param day - 日。
 * @param hour - 时。
 * @param minute - 分。
 * @param second - 秒。
 * @returns epoch 毫秒。
 */
export function easternToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
): number {
  const wall = Date.UTC(year, month - 1, day, hour, minute, second);
  // UTC = 墙钟 - 偏移;EDT 是 -4,EST 是 -5。
  return wall + (isEasternDaylightTime(wall) ? 4 : 5) * HOUR_MS;
}

/**
 * FMP 盘中的 `date` 字段 → epoch 毫秒。
 *
 * 取 `/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/`:
 * 文档示例是 `2026-07-30 13:16:00`,个别端点给 `T` 分隔或省掉秒。
 * @param value - 上游的 `date`。
 * @param where - 出错时指回哪一行。
 * @returns epoch 毫秒。
 */
export function easternTimeOf(value: unknown, where: string): number {
  if (typeof value !== 'string') throw new Error(`${where}的时间不是字符串:${String(value)}`);
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(value.trim());
  if (match === null) throw new Error(`${where}的时间不合法:${value}`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] === undefined ? 0 : Number(match[6]);
  if (hour > 23 || minute > 59 || second > 59) throw new Error(`${where}的时间不合法:${value}`);
  return easternToUtc(year, month, day, hour, minute, second);
}

/**
 * 按开盘时间升序、同一时间只留最后一条。
 *
 * FMP 的 EOD 是**倒序**给的(最新在前),而且请求区间可能让相邻两页给出同一根;
 * 留最后一条是因为正在形成的那根会改写。
 * @param bars - 上游顺序可能乱、可能重复。
 * @returns 新数组(升序)。
 */
export function normalizeBars(bars: readonly FeedBar[]): FeedBar[] {
  const byTime = new Map<number, FeedBar>();
  for (const bar of bars) byTime.set(bar.time, bar);
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

/**
 * 解析日线 EOD。
 *
 * `vwap` 有就折成计价成交额(`quoteVolume = vwap × volume`):自选的「成交额」列
 * 读它,没有时才退回 `volume × 现价` 的近似。缺 `vwap` 不算错(老数据可能没有)。
 * @param payload - `/historical-price-eod/full` 的响应。
 * @returns 升序、去重的日线。
 */
export function parseEod(payload: unknown): FeedBar[] {
  const bars = rowsOf(payload).map((raw, index) => {
    const where = `FMP 日线第 ${index} 行`;
    const row = recordOf(raw);
    if (row === undefined) throw new Error(`${where}不是对象。`);
    const volume = optionalNumberOf(row['volume'], `${where}的 volume`);
    const vwap = optionalNumberOf(row['vwap'], `${where}的 vwap`);
    const bar: FeedBar = {
      time: utcDayOf(row['date'], where),
      open: numberOf(row['open'], `${where}的 open`),
      high: numberOf(row['high'], `${where}的 high`),
      low: numberOf(row['low'], `${where}的 low`),
      close: numberOf(row['close'], `${where}的 close`),
      ...(volume === undefined ? {} : { volume }),
      ...(vwap === undefined || volume === undefined
        ? {}
        : { quoteVolume: vwap * volume }),
    };
    return bar;
  });
  return normalizeBars(bars);
}

/**
 * 解析盘中 K 线。
 * @param payload - `/historical-chart/*` 的响应。
 * @returns 升序、去重的 K 线。
 */
export function parseIntraday(payload: unknown): FeedBar[] {
  const bars = rowsOf(payload).map((raw, index) => {
    const where = `FMP 盘中第 ${index} 行`;
    const row = recordOf(raw);
    if (row === undefined) throw new Error(`${where}不是对象。`);
    const volume = optionalNumberOf(row['volume'], `${where}的 volume`);
    return {
      time: easternTimeOf(row['date'], where),
      open: numberOf(row['open'], `${where}的 open`),
      // 字段名读取:盘中响应里 low 排在 high 前面。
      high: numberOf(row['high'], `${where}的 high`),
      low: numberOf(row['low'], `${where}的 low`),
      close: numberOf(row['close'], `${where}的 close`),
      ...(volume === undefined ? {} : { volume }),
    } satisfies FeedBar;
  });
  return normalizeBars(bars);
}

/** 一天。 */
export { DAY_MS };
