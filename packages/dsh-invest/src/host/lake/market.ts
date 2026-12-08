// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 市场归一化与市场时钟。
 *
 * provider 注册时给的是**可选**元数据（`venues/types.ts` 的 `MarketMeta`），调用点拿到的是
 * 字段全必填的 {@link Market}：「这个市场有没有日历」不该由每个调用点各判一次。
 *
 * {@link lastClosedBar} / {@link openRanges} 是纯函数，不是端口：它们只读
 * `calendar` 与入参，不碰时钟、不发请求，所以调度器与读接口能对同一时刻得出同一答案。
 *
 * @module dsh-invest/host/lake/market
 */

import {
  DEFAULT_LAKE_TIMEFRAMES,
  lakeTimeframeMs,
  lakeTimeframeOf,
  type DataKind,
  type Timeframe,
} from './types.ts';
import type { MarketCalendar, MarketDriver, MarketSession } from './venues/types.ts';
import type { TimeframeInput } from '../../shared/market/time.ts';

/** 一个市场（注册边界补齐后，字段全必填）。 */
export interface Market {
  readonly venue: string;
  readonly marketType: string;
  readonly label: string;
  readonly kinds: readonly DataKind[];
  readonly timeframes: readonly Timeframe[];
  readonly calendar: MarketCalendar;
  readonly volumeOf?: (symbol: string) => Promise<number | undefined>;
  /** 驱动声明的单请求最大跨度；缺省由 `planWork` 取 90 天。 */
  readonly maxWindowMs?: number;
}

/** 造一个市场所需的输入；只有前三个字段必填。 */
export interface MarketInput {
  readonly venue: string;
  readonly marketType: string;
  readonly kinds: readonly DataKind[];
  readonly label?: string;
  readonly timeframes?: readonly TimeframeInput[];
  /** 交易日历；必填，24x7 市场也要显式给。 */
  readonly calendar: MarketCalendar;
  readonly volumeOf?: (symbol: string) => Promise<number | undefined>;
  /** 驱动声明的单请求最大跨度；缺省由 `planWork` 取 90 天。 */
  readonly maxWindowMs?: number;
}

/** 闭区间（两端闭）。 */
export interface TimeRange {
  readonly from: number;
  readonly to: number;
}

const DAY_MINUTES = 24 * 60;

/** 往前找已收盘 bar 的上限。超过一年没有交易日的日历只可能是配置错。 */
const MAX_LOOKBACK_DAYS = 400;

const HOLIDAY = /^\d{4}-\d{2}-\d{2}$/;
const CLOCK = /^(\d{2}):(\d{2})$/;

/** 当地钟面：`minutes` 是当天的第几分钟。 */
interface WallClock {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly minutes: number;
  readonly seconds: number;
}

/** `YYYY-MM-DD` → 当地日期。 */
function dayOfKey(key: string): LocalDay {
  const [year, month, day] = key.split('-').map(Number);
  return { year: year!, month: month!, day: day! };
}

/** 一个当地日期（不含时刻）。 */
interface LocalDay {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

/** session 的当地分钟数（`close` 可以是 1440）。 */
interface SessionBounds {
  readonly open: number;
  readonly close: number;
}

/**
 * 归一化一个市场：补齐 label / timeframes，校验日历。
 *
 * 日历**必须由驱动提供**，这里不再补 24x7 缺省 —— 「忘了配」和「真的 24x7」不能
 * 长得一样。日历在这里校验一次（时区、session 形状、假期形状），坏日历是注册期
 * 的配置错误，不该等到第一次 tick 才炸。
 */
export function createMarket(input: MarketInput): Market {
  if (input.calendar === undefined) {
    throw new TypeError(`lake: ${input.venue} · ${input.marketType} 没有交易日历`);
  }
  const calendar = normalizeCalendar(input.calendar);
  const timeframes: Timeframe[] = [];
  for (const timeframe of input.timeframes ?? DEFAULT_LAKE_TIMEFRAMES) {
    const canonical = lakeTimeframeOf(timeframe);
    if (canonical === undefined) {
      throw new TypeError(
        `lake: ${input.venue} · ${input.marketType} 的周期 ${String(timeframe)} 不是固定时长且不超过 1 天`,
      );
    }
    if (!timeframes.includes(canonical)) timeframes.push(canonical);
  }
  if (timeframes.length === 0) {
    throw new TypeError(`lake: ${input.venue} · ${input.marketType} 至少需要一个周期`);
  }
  return {
    venue: input.venue,
    marketType: input.marketType,
    label: input.label ?? `${input.venue} · ${input.marketType}`,
    kinds: [...input.kinds],
    timeframes,
    calendar,
    ...(input.volumeOf === undefined ? {} : { volumeOf: input.volumeOf }),
    ...(input.maxWindowMs === undefined ? {} : { maxWindowMs: input.maxWindowMs }),
  };
}

/** 从一个驱动归一化出市场；`driver` 没给的元数据走缺省。 */
export function marketOfDriver(driver: MarketDriver, marketType: string): Market {
  return createMarket({
    venue: driver.id,
    marketType,
    kinds: driver.kinds,
    ...(driver.label === undefined ? {} : { label: driver.label }),
    ...(driver.timeframes === undefined ? {} : { timeframes: driver.timeframes }),
    calendar: driver.calendar,
    ...(driver.volumeOf === undefined ? {} : { volumeOf: driver.volumeOf }),
    ...(driver.limits.maxWindowMs === undefined ? {} : { maxWindowMs: driver.limits.maxWindowMs }),
  });
}

/**
 * 最后一根**已收盘** bar 的起点。
 *
 * 口径是「起点 + 周期 <= now」，与 `Bar.eventTime` 一致（不是收盘时刻）。两点必须记住：
 *
 * - 网格锚在 **session 开盘**：09:30 起的 1h 是 09:30 / 10:30，不是 10:00 / 11:00。
 *   按当地零点取整会让每根 bar 都掉进午休或开盘前。
 * - 日线标在**交易日 00:00 UTC**（现有 provider 的日线口径），收盘判定用当天最后
 *   一个 session 的收盘时刻，所以 `eventTime + 1d <= now` 不适用。
 * - 24x7 的市场没有 session 可锚，按 epoch 整除（UTC 整点）向下取整再退一根。
 */
export function lastClosedBar(market: Market, tf: Timeframe, now: number): number {
  if (!Number.isFinite(now)) throw new TypeError('lake: now 必须是有限数');
  const tfMs = lakeTimeframeMs(tf);
  const calendar = market.calendar;
  if (calendar.firstDay !== undefined
    && now < epochOfLocal(calendar.timezone, dayOfKey(calendar.firstDay), 0)) {
    throw new RangeError(`lake: ${market.venue} · ${market.marketType} 在 ${calendar.firstDay} 前没有交易日`);
  }
  if (isAlwaysOpen(calendar)) return Math.floor(now / tfMs) * tfMs - tfMs;

  const timezone = calendar.timezone;
  const holidays = new Set(calendar.holidays);
  const sessions = sortedSessions(calendar);
  const today = localDayAt(timezone, now);

  if (tf === '1d') {
    for (let offset = 0; offset <= MAX_LOOKBACK_DAYS; offset += 1) {
      const day = addLocalDays(today, -offset);
      if (holidays.has(dayKey(day))) continue;
      const lastClose = sessions.at(-1);
      if (lastClose === undefined) break;
      if (epochOfLocal(timezone, day, lastClose.close) <= now) {
        return Date.UTC(day.year, day.month - 1, day.day);
      }
    }
    throw new RangeError(`lake: ${market.venue} · ${market.marketType} 在 ${MAX_LOOKBACK_DAYS} 天内没有已收盘的日线`);
  }

  const span = sessions.at(-1) === undefined
    ? 0
    : Math.max(...sessions.map((session) => session.close - session.open));
  if (tfMs > span * 60_000) {
    throw new TypeError(`lake: ${market.venue} · ${market.marketType} 的 session 装不下一根 ${tf}`);
  }

  for (let offset = 0; offset <= MAX_LOOKBACK_DAYS; offset += 1) {
    const day = addLocalDays(today, -offset);
    if (holidays.has(dayKey(day))) continue;
    for (let index = sessions.length - 1; index >= 0; index -= 1) {
      const session = sessions[index]!;
      const open = epochOfLocal(timezone, day, session.open);
      const close = epochOfLocal(timezone, day, session.close);
      // 只在 session 内、且整根都在 session 内开过的 bar 才算数（最后的残根不存在）。
      const full = Math.floor((close - open) / tfMs);
      const closed = Math.floor((Math.min(now, close) - open) / tfMs);
      const bars = Math.min(full, closed);
      if (bars <= 0) continue;
      return open + (bars - 1) * tfMs;
    }
  }
  throw new RangeError(`lake: ${market.venue} · ${market.marketType} 在 ${MAX_LOOKBACK_DAYS} 天内没有已收盘的 ${tf} bar`);
}

/**
 * 不晚于 `at` 的最后一根 bar 的起点（**落在网格上**，不要求已收盘）。
 *
 * 与 {@link lastClosedBar} 只差「收没收盘」：这里回答「`at` 这一刻落在哪根 bar 上」。
 * 下载目标必须落在这条网格上 —— bar 的 `eventTime` 是它的起点，终点留在两根 bar 之间
 * 时，请求窗口、尝试记录与进度分母都停在一个下不到的时刻上。日线按 UTC 00:00 取整；
 * 分钟/小时线锚在 session 开盘（09:30 起的 1h 是 09:30 / 10:30）。
 *
 * 往前 400 天都找不到 session 时原样返回 `at`；这种日历下整段都是 closed。
 */
export function barOpenAtOrBefore(market: Market, tf: Timeframe, at: number): number {
  if (!Number.isFinite(at)) throw new TypeError('lake: at 必须是有限数');
  const tfMs = lakeTimeframeMs(tf);
  if (tf === '1d') return Math.floor(at / tfMs) * tfMs;
  const calendar = market.calendar;
  if (isAlwaysOpen(calendar)) return Math.floor(at / tfMs) * tfMs;

  const timezone = calendar.timezone;
  const holidays = new Set(calendar.holidays);
  const sessions = sortedSessions(calendar);
  const today = localDayAt(timezone, at);
  for (let offset = 0; offset <= MAX_LOOKBACK_DAYS; offset += 1) {
    const day = addLocalDays(today, -offset);
    if (holidays.has(dayKey(day))) continue;
    for (let index = sessions.length - 1; index >= 0; index -= 1) {
      const session = sessions[index]!;
      const open = epochOfLocal(timezone, day, session.open);
      if (at < open) continue;
      const close = epochOfLocal(timezone, day, session.close);
      const full = Math.floor((close - open) / tfMs);
      if (full <= 0) continue;
      // 收盘之后属于本 session 最后一根完整 bar；收盘之前就是这一刻所在的那根。
      const slot = Math.min(full - 1, Math.floor((Math.min(at, close) - open) / tfMs));
      return open + slot * tfMs;
    }
  }
  // 整段都休市（400 天没有 session）：原样返回，覆盖会把它判成 closed，不抛错带垮调度。
  return at;
}

/**
 * 一根 bar 占到的区间右端（开区间）：下一根 bar 的起点，或本段 session 的收盘。
 *
 * 网格锚在 session 开盘，所以「下一根」不总是 `open + tf`：收盘前放不下整根时
 * （美股 1h 的 14:30、5m session 的 11:25）最后一根要占到收盘，否则收盘前那一小段
 * 没有任何 bar 能覆盖，下载端会永远重取最后一根。日线的时间戳是**交易日标签**
 * （00:00 UTC），不落在 session 里，按整日算。
 *
 * 覆盖索引把 bar 点段还原成它真正占的时间时用它（见 `coverage.ts`）；差值再减一毫秒
 * 就是闭区间右端，于是下一根 bar 的时间戳**不**在覆盖里，真缺一根不会被盖掉。
 */
export function barCoverEnd(market: Pick<Market, 'calendar'>, tf: Timeframe, open: number): number {
  if (!Number.isFinite(open)) throw new TypeError('lake: open 必须是有限数');
  const tfMs = lakeTimeframeMs(tf);
  const calendar = market.calendar;
  if (tf === '1d' || isAlwaysOpen(calendar)) return open + tfMs;

  const timezone = calendar.timezone;
  const day = localDayAt(timezone, open);
  for (const session of sortedSessions(calendar)) {
    const sessionOpen = epochOfLocal(timezone, day, session.open);
    const sessionClose = epochOfLocal(timezone, day, session.close);
    if (open < sessionOpen || open >= sessionClose) continue;
    const next = open + tfMs;
    return next + tfMs <= sessionClose ? next : sessionClose;
  }
  // 数据里出现 session 之外的 bar（provider 不规范）：只能按周期算，不猜收盘。
  return open + tfMs;
}

/**
 * 区间内所有开盘时段（epoch 毫秒，闭整数区间），已裁到输入区间并按相交/相邻合并。
 *
 * session 的 `close` 是**开区间右端**：返回的右端是 `close - 1`，那才是可交易的最后一
 * 毫秒。返回值要参与覆盖减法（`closed` 段），差这一毫秒就会在收盘处留下一条谁也盖不住
 * 的 missing。
 *
 * 24x7 的市场原样返回输入区间——它没有「时段」，展开只会得到同一段。
 */
export function openRanges(market: Pick<Market, 'calendar'>, range: TimeRange): TimeRange[] {
  if (!Number.isFinite(range.from) || !Number.isFinite(range.to)) {
    throw new TypeError('lake: 区间端点必须是有限数');
  }
  const calendar = market.calendar;
  const start = calendar.firstDay === undefined
    ? range.from
    : Math.max(range.from, epochOfLocal(calendar.timezone, dayOfKey(calendar.firstDay), 0));
  if (range.to <= start) return [];
  if (isAlwaysOpen(calendar)) return [{ from: start, to: range.to }];

  const timezone = calendar.timezone;
  const holidays = new Set(calendar.holidays);
  const sessions = sortedSessions(calendar);
  const lastDay = localDayAt(timezone, range.to);
  const out: { from: number; to: number }[] = [];
  for (let day = localDayAt(timezone, start); compareLocalDays(day, lastDay) <= 0; day = addLocalDays(day, 1)) {
    if (holidays.has(dayKey(day))) continue;
    for (const session of sessions) {
      const from = Math.max(start, epochOfLocal(timezone, day, session.open));
      // 收盘那一毫秒已经不归这段 session（闭整数区间的精确右端），与 `barCoverEnd` 同口径。
      const to = Math.min(range.to, epochOfLocal(timezone, day, session.close) - 1);
      // `to === from` 要留：区间正好收在 session 开盘那一刻时，那一点的 bar 仍然存在。
      if (to < from) continue;
      const previous = out.at(-1);
      if (previous !== undefined && from <= previous.to + 1) previous.to = Math.max(previous.to, to);
      else out.push({ from, to });
    }
  }
  return out;
}

function normalizeCalendar(input: MarketCalendar): MarketCalendar {
  if (input === undefined) throw new TypeError('lake: 市场没有交易日历');
  try {
    formatterOf(input.timezone);
  } catch {
    throw new TypeError(`lake: 未知时区 "${input.timezone}"`);
  }
  if (input.sessions.length === 0) throw new TypeError('lake: 日历至少要有 open session');
  const sessions: MarketSession[] = input.sessions
    .map((session) => {
      const bounds = sessionBounds(session);
      return { bounds, session };
    })
    .sort((left, right) => left.bounds.open - right.bounds.open)
    .map(({ session }) => ({ open: session.open, close: session.close }));
  const holidays = input.holidays.map((holiday) => {
    if (!HOLIDAY.test(holiday)) throw new TypeError(`lake: holiday "${holiday}" 不是 YYYY-MM-DD`);
    return holiday;
  });
  if (input.firstDay !== undefined && !HOLIDAY.test(input.firstDay)) {
    throw new TypeError(`lake: firstDay "${input.firstDay}" 不是 YYYY-MM-DD`);
  }
  return {
    timezone: input.timezone,
    sessions,
    holidays,
    ...(input.firstDay === undefined ? {} : { firstDay: input.firstDay }),
  };
}

function sessionBounds(session: MarketSession): SessionBounds {
  const open = clockMinutes(session.open);
  const close = clockMinutes(session.close);
  if (close <= open) {
    throw new TypeError(`lake: session ${session.open}–${session.close} 必须当天内收盘`);
  }
  return { open, close };
}

/** `HH:MM`（`24:00` 等于当天最后一刻）→ 当天的第几分钟。 */
function clockMinutes(value: string): number {
  const match = CLOCK.exec(value);
  if (match === null) throw new TypeError(`lake: session 时间 "${value}" 不是 HH:MM`);
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  if (Number(match[2]) > 59 || minutes > DAY_MINUTES) {
    throw new TypeError(`lake: session 时间 "${value}" 越界`);
  }
  return minutes;
}

function sortedSessions(calendar: MarketCalendar): SessionBounds[] {
  return calendar.sessions
    .map((session) => sessionBounds(session))
    .sort((left, right) => left.open - right.open);
}

function isAlwaysOpen(calendar: MarketCalendar): boolean {
  if (calendar.holidays.length > 0) return false;
  if (calendar.sessions.length !== 1) return false;
  const session = calendar.sessions[0]!;
  return session.open === '00:00' && session.close === '24:00';
}

const FORMATTERS = new Map<string, Intl.DateTimeFormat>();

/**
 * 按 IANA 时区取当地钟面所需的格式化器。
 *
 * 每个市场都读同一个时区，而 `Intl.DateTimeFormat` 的构造远贵于格式化，所以缓存；
 * 它只缓存「解析结果」，不影响两个纯函数的确定性。
 */
function formatterOf(timezone: string): Intl.DateTimeFormat {
  const cached = FORMATTERS.get(timezone);
  if (cached !== undefined) return cached;
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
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

function wallClockAt(timezone: string, time: number): WallClock {
  let year = 0;
  let month = 0;
  let day = 0;
  let hour = 0;
  let minute = 0;
  let second = 0;
  for (const part of formatterOf(timezone).formatToParts(time)) {
    const value = Number(part.value);
    switch (part.type) {
      case 'year': year = value; break;
      case 'month': month = value; break;
      case 'day': day = value; break;
      case 'hour': hour = value; break;
      case 'minute': minute = value; break;
      case 'second': second = value; break;
      default: break;
    }
  }
  // h23 下 0 点是 "00"；个别 ICU 数据仍给 "24"，这里一并归一。
  return { year, month, day, minutes: (hour % 24) * 60 + minute, seconds: second };
}

function localDayAt(timezone: string, time: number): LocalDay {
  const wall = wallClockAt(timezone, time);
  return { year: wall.year, month: wall.month, day: wall.day };
}

/**
 * 当地日期 + 当天第几分钟 → epoch 毫秒。
 *
 * 先按 UTC 猜一次，再把「当地钟面与目标钟面的差」补回去。跨夏令时的那一天猜一次会
 * 差一小时，迭代几次就收敛；夏令时**跳过**的当地时刻不存在，迭代到上限就停在最后一步
 * （市场的 session 开在盘中，不会落进凌晨被跳过的那一小段）。
 */
function epochOfLocal(timezone: string, day: LocalDay, minutes: number): number {
  const shift = Math.floor(minutes / DAY_MINUTES);
  const wallMinutes = minutes - shift * DAY_MINUTES;
  const target = Date.UTC(day.year, day.month - 1, day.day + shift, Math.floor(wallMinutes / 60), wallMinutes % 60);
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
