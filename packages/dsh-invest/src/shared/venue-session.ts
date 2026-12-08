// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 交易时段 → 开市窗口与「最近一场」。
 *
 * 输入是一个 `VenueClock`（时区 + 多段时段 + 可选假期），输出是 epoch 毫秒的
 * `[start, end)` 窗口。Vela 的 `DataProvider.getCalendar` 要的正是这个形状：
 * 市场状态徽标据此判断开市/午休/盘前/盘后/休市。
 *
 * **周末默认休市**：这与 `host/lake/market.ts` 的 `MarketCalendar` 口径不同 ——
 * 湖那边要求周末也显式列进 `holidays`，因为它的日历是「数据采集的交易日集合」；
 * 而这里回答的是「交易所有没有开门」，周六周日默认不开是市场常识。两套口径各自
 * 写在自己的文件里，不做合并。
 *
 * 时区/DST 换算与 `host/lake/market.ts:270-355` 是同一套算法（`Intl` 钟面 +
 * 迭代收敛）。刻意复制而不是 import：从 feed 引 lake 会把整个湖的模块图拖进
 * 行情路由，而这段算法只有几十行、两边各有测试钉住。
 *
 * @module dsh-invest/shared/venue-session
 */

import { normalizeVenueClock, velaSessionOf, type VenueClock } from './venue-clock.ts';

/** 一天多少毫秒。 */
const DAY_MS = 86_400_000;
/** 一天多少分钟。 */
const DAY_MINUTES = 24 * 60;

/** 一个当地日期（不含时刻）。 */
interface LocalDay {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

/** 当地钟面。 */
interface WallClock extends LocalDay {
  readonly minutes: number;
  readonly seconds: number;
  readonly weekday: string;
}

const FORMATTERS = new Map<string, Intl.DateTimeFormat>();

function formatterOf(timezone: string): Intl.DateTimeFormat {
  const cached = FORMATTERS.get(timezone);
  if (cached !== undefined) return cached;
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  FORMATTERS.set(timezone, formatter);
  return formatter;
}

/** 某个时刻在指定时区的钟面。`normalizeVenueClock` 已经验证过时区。 */
function wallClockAt(timezone: string, time: number): WallClock {
  let year = 0;
  let month = 0;
  let day = 0;
  let hour = 0;
  let minute = 0;
  let second = 0;
  let weekday = '';
  for (const part of formatterOf(timezone).formatToParts(time)) {
    const value = Number(part.value);
    switch (part.type) {
      case 'year': year = value; break;
      case 'month': month = value; break;
      case 'day': day = value; break;
      case 'hour': hour = value; break;
      case 'minute': minute = value; break;
      case 'second': second = value; break;
      case 'weekday': weekday = part.value; break;
      default: break;
    }
  }
  return {
    year,
    month,
    day,
    minutes: hour * 60 + minute,
    seconds: second,
    weekday,
  };
}

function localDayAt(timezone: string, time: number): LocalDay {
  const wall = wallClockAt(timezone, time);
  return { year: wall.year, month: wall.month, day: wall.day };
}

/**
 * 当地日期 + 当天第几分钟 → epoch 毫秒。
 *
 * 先按 UTC 猜一次，再把「当地钟面与目标钟面的差」补回去。跨夏令时的那一天猜一次
 * 会差一小时，迭代几次就收敛；夏令时**跳过**的当地时刻不存在，迭代到上限就停在
 * 最后一步（市场的 session 开在盘中，不会落进凌晨被跳过的那一小段）。
 */
function epochOfLocal(timezone: string, day: LocalDay, minutes: number): number {
  const shift = Math.floor(minutes / DAY_MINUTES);
  const wallMinutes = minutes - shift * DAY_MINUTES;
  const target = Date.UTC(
    day.year,
    day.month - 1,
    day.day + shift,
    Math.floor(wallMinutes / 60),
    wallMinutes % 60,
  );
  let time = target;
  for (let round = 0; round < 3; round += 1) {
    const wall = wallClockAt(timezone, time);
    const seen = Date.UTC(
      wall.year,
      wall.month - 1,
      wall.day,
      Math.floor(wall.minutes / 60),
      wall.minutes % 60,
      wall.seconds,
    );
    const diff = seen - target;
    if (diff === 0) break;
    time -= diff;
  }
  return time;
}

function addLocalDays(day: LocalDay, count: number): LocalDay {
  const date = new Date(Date.UTC(day.year, day.month - 1, day.day + count));
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

function compareLocalDays(left: LocalDay, right: LocalDay): number {
  return Date.UTC(left.year, left.month - 1, left.day) - Date.UTC(right.year, right.month - 1, right.day);
}

function dayKey(day: LocalDay): string {
  return `${day.year}-${String(day.month).padStart(2, '0')}-${String(day.day).padStart(2, '0')}`;
}

/** `HH:MM` → 当天第几分钟。时钟已由 `normalizeVenueClock` 校验过。 */
function minutesOf(value: string): number {
  const [hours = '0', minutes = '0'] = value.split(':');
  return Number(hours) * 60 + Number(minutes);
}

/** 一段本地分钟窗口。 */
interface MinuteWindow {
  readonly start: number;
  readonly end: number;
}

/** 常规时段。 */
function regularWindows(clock: VenueClock): MinuteWindow[] {
  return clock.sessions.map((session) => ({ start: minutesOf(session.open), end: minutesOf(session.close) }));
}

/**
 * 扩展时段的全集：盘前 + 常规 + 盘后。
 *
 * Vela 的 `deriveMarketStatus` 把 `getCalendar(..., session:'extended')` 当作
 * 「整条带子」，再用常规窗口把它切成 pre/regular/post。所以这里返回的是并集，
 * 不是单独一段 `extended`。
 */
function extendedWindows(clock: VenueClock): MinuteWindow[] {
  const regular = regularWindows(clock);
  const extended = clock.extended;
  if (extended === undefined || extended.length === 0) return regular;
  const extStart = Math.min(...extended.map((session) => minutesOf(session.open)));
  const extEnd = Math.max(...extended.map((session) => minutesOf(session.close)));
  const regStart = Math.min(...regular.map((window) => window.start));
  const regEnd = Math.max(...regular.map((window) => window.end));
  // 不包住常规的扩展时段在 Vela 里会被判非法并退成整日；这里同样退成常规。
  if (extStart > regStart || extEnd < regEnd) return regular;
  const out: MinuteWindow[] = [];
  if (extStart < regStart) out.push({ start: extStart, end: regStart });
  out.push(...regular);
  if (regEnd < extEnd) out.push({ start: regEnd, end: extEnd });
  return out;
}

/** 合并相邻/重叠的区间。 */
function merge(windows: ReadonlyArray<readonly [number, number]>): Array<[number, number]> {
  const sorted = [...windows].sort((left, right) => left[0] - right[0]).map((one) => [one[0], one[1]] as [number, number]);
  const out: Array<[number, number]> = [];
  for (const [start, end] of sorted) {
    const last = out.at(-1);
    if (last !== undefined && start <= last[1]) last[1] = Math.max(last[1], end);
    else out.push([start, end]);
  }
  return out;
}

/**
 * 一个时钟在 `[from, to)` 里的开市窗口。
 *
 * - 没有时钟（连续市场）⇒ 整段；
 * - 时钟非法 ⇒ 整段（失败开放，与 `normalizeVenueClock` 同一口径）；
 * - 周末与 `holidays` 跳过；多段时段（A 股午休）各成一段；相邻窗口合并。
 * @param clock - 交易所时钟（可未规整）。
 * @param range - 查询区间（epoch 毫秒，半开）。
 * @param session - `regular` 或 `extended`。
 * @returns 升序、两端半开的窗口；区间非法时为空。
 */
export function openWindows(
  clock: VenueClock | undefined,
  range: { readonly from: number; readonly to: number },
  session: 'regular' | 'extended',
): ReadonlyArray<readonly [number, number]> {
  if (!Number.isFinite(range.from) || !Number.isFinite(range.to) || range.to <= range.from) return [];
  const normalized = normalizeVenueClock(clock);
  if (normalized === undefined || velaSessionOf(normalized).session === '24x7') {
    return [[range.from, range.to]];
  }
  const windows = session === 'extended' ? extendedWindows(normalized) : regularWindows(normalized);
  if (windows.length === 0) return [];
  const timezone = normalized.timezone;
  const holidays = new Set(normalized.holidays ?? []);
  const first = addLocalDays(localDayAt(timezone, range.from), -1);
  const last = addLocalDays(localDayAt(timezone, range.to), 1);
  const out: Array<[number, number]> = [];
  for (let day = first; compareLocalDays(day, last) <= 0; day = addLocalDays(day, 1)) {
    // 用当地正午取星期：DST 切换日的凌晨可能落在被跳过/重复的钟面上。
    const weekday = wallClockAt(timezone, epochOfLocal(timezone, day, 12 * 60)).weekday;
    if (weekday === 'Sat' || weekday === 'Sun') continue;
    if (holidays.has(dayKey(day))) continue;
    for (const window of windows) {
      const start = Math.max(range.from, epochOfLocal(timezone, day, window.start));
      const end = Math.min(range.to, epochOfLocal(timezone, day, window.end));
      if (end > start) out.push([start, end]);
    }
  }
  return merge(out);
}

/** 最近一场（进行中就给到收盘）与当地交易日。 */
export interface VenueSession {
  readonly start: number;
  readonly end: number;
  /** 当地 `YYYY-MM-DD`。 */
  readonly date: string;
  readonly open: boolean;
}

/** 现在是否在集合竞价时段。集合竞价按常规交易日的节假日/周末过滤。 */
export function auctionAt(clock: VenueClock | undefined, now: number): boolean {
  const normalized = normalizeVenueClock(clock);
  if (normalized?.auctions === undefined || normalized.auctions.length === 0) return false;
  return openWindows({ ...normalized, sessions: normalized.auctions }, { from: now, to: now + 1 }, 'regular').length > 0;
}

/** 查询窗口：往前 14 天足够覆盖长假，往后 14 天足够找到下一次开盘。 */
const SESSION_LOOKBACK_MS = 14 * 86_400_000;

function localDateOf(clock: VenueClock, time: number): string {
  return dayKey(localDayAt(clock.timezone, time));
}

/** 一个交易日：当天第一段开盘到末段收盘（午休合并进同一场）。 */
interface TradingDay {
  readonly date: string;
  readonly start: number;
  readonly end: number;
}

/** 把窗口按当地日期合成交易日；窗口已升序。 */
function tradingDaysOf(clock: VenueClock, windows: ReadonlyArray<readonly [number, number]>): TradingDay[] {
  const days = new Map<string, { start: number; end: number }>();
  for (const [start, end] of windows) {
    const date = localDateOf(clock, start);
    const day = days.get(date);
    if (day === undefined) days.set(date, { start, end });
    else days.set(date, { start: Math.min(day.start, start), end: Math.max(day.end, end) });
  }
  return [...days.entries()]
    .map(([date, day]) => ({ date, ...day }))
    .sort((left, right) => left.start - right.start);
}

/**
 * 「现在」落在哪一场。
 *
 * 一场 = 当地交易日从第一段开盘到末段收盘（A 股午休仍是同一场）。进行中返回
 * 这一场并标 `open`；收盘/盘前/周末返回**最近一场已收盘**的会话。24x7、无时钟
 * 或时钟非法时返回 undefined（分时不适用）。
 * @param clock - venue 时钟（可未规整）。
 * @param now - 当前时刻（epoch 毫秒）。
 * @returns 会话与当地交易日；没有可展示的场次时 undefined。
 */
export function sessionAt(clock: VenueClock | undefined, now: number): VenueSession | undefined {
  const normalized = normalizeVenueClock(clock);
  if (normalized === undefined || velaSessionOf(normalized).session === '24x7') return undefined;
  const windows = openWindows(normalized, {
    from: now - SESSION_LOOKBACK_MS,
    to: now + SESSION_LOOKBACK_MS,
  }, 'regular');
  const days = tradingDaysOf(normalized, windows);
  if (days.length === 0) return undefined;
  const current = days.find((day) => now >= day.start && now < day.end);
  if (current !== undefined) return { ...current, open: true };
  let latest: TradingDay | undefined;
  for (const day of days) {
    if (day.end <= now) latest = day;
  }
  if (latest === undefined) return undefined;
  return { ...latest, open: false };
}

/**
 * 下一次开盘的时刻（严格晚于 now）。
 *
 * 盘中返回下一个交易日的开盘（不是当天下午那一段）；盘前返回当天开盘。
 * @param clock - venue 时钟。
 * @param now - 当前时刻。
 * @returns epoch 毫秒；24x7/无时钟/窗口内没有下一次时 undefined。
 */
export function nextOpenAt(clock: VenueClock | undefined, now: number): number | undefined {
  const normalized = normalizeVenueClock(clock);
  if (normalized === undefined || velaSessionOf(normalized).session === '24x7') return undefined;
  const windows = openWindows(normalized, {
    from: now,
    to: now + SESSION_LOOKBACK_MS,
  }, 'regular');
  const days = tradingDaysOf(normalized, windows);
  return days.find((day) => day.start > now)?.start;
}
