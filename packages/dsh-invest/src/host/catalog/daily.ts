// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 目录刷新的交易日历换算：下一次「收盘 + delay」，按交易所时区。
 *
 * 只做换算，不读状态。周末默认休市（与 `host/feed/session.ts` 同口径）；
 * `holidays` 是 `clock.holidays` 的原样搬运，不再补周末。
 *
 * `period` 决定落在哪一天：日更取下一个交易日，周更取本周最后一个交易日，
 * 月更取本月最后一个交易日。时点始终是该日最后一个交易时段收盘 + delay。
 *
 * @module dsh-invest/host/catalog/daily
 */

import type { CatalogCadence, CatalogPeriod } from '../../shared/invest/catalog.ts';

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
const FORMATTERS = new Map<string, Intl.DateTimeFormat>();

/** 向前找多少天；月更跨年也要够。 */
const LOOKAHEAD: Readonly<Record<CatalogPeriod, number>> = {
  day: 14,
  week: 70,
  month: 400,
};

interface LocalDay {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly minutes: number;
}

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
    hourCycle: 'h23',
  });
  FORMATTERS.set(timezone, formatter);
  return formatter;
}

/** 某一时刻在 timezone 的当地日期与钟面分钟。 */
function wallAt(timezone: string, at: number): LocalDay {
  const parts = formatterOf(timezone).formatToParts(at);
  const pick = (type: string): number => Number(parts.find((part) => part.type === type)?.value ?? 0);
  return {
    year: pick('year'),
    month: pick('month'),
    day: pick('day'),
    minutes: pick('hour') * 60 + pick('minute'),
  };
}

/** 当地日期 + 当天第几分钟 → epoch 毫秒。两次收敛覆盖 DST。 */
function epochOfLocal(timezone: string, day: LocalDay, minutes: number): number {
  const target = Date.UTC(
    day.year,
    day.month - 1,
    day.day,
    Math.floor(minutes / 60),
    minutes % 60,
  );
  let at = target;
  for (let pass = 0; pass < 3; pass += 1) {
    const wall = wallAt(timezone, at);
    const wallMs = Date.UTC(
      wall.year,
      wall.month - 1,
      wall.day,
      Math.floor(wall.minutes / 60),
      wall.minutes % 60,
    );
    const next = target - (wallMs - at);
    if (next === at) break;
    at = next;
  }
  return at;
}

function addDays(day: LocalDay, offset: number): LocalDay {
  const at = new Date(Date.UTC(day.year, day.month - 1, day.day + offset));
  return {
    year: at.getUTCFullYear(),
    month: at.getUTCMonth() + 1,
    day: at.getUTCDate(),
    minutes: day.minutes,
  };
}

function dayKey(day: LocalDay): string {
  return `${String(day.year).padStart(4, '0')}-${String(day.month).padStart(2, '0')}-${String(day.day).padStart(2, '0')}`;
}

/** 当地星期；0 = 周日。 */
function weekdayOf(day: LocalDay): number {
  return new Date(Date.UTC(day.year, day.month - 1, day.day)).getUTCDay();
}

function isTradingDay(day: LocalDay, holidays: ReadonlySet<string>): boolean {
  const weekday = weekdayOf(day);
  if (weekday === 0 || weekday === 6) return false;
  return !holidays.has(dayKey(day));
}

/** 同周（周一到周日）里，从 day 的次日开始还有没有交易日。 */
function hasTradingDayLaterInWeek(day: LocalDay, holidays: ReadonlySet<string>): boolean {
  // 周一 = 0 … 周日 = 6。
  const weekday = (weekdayOf(day) + 6) % 7;
  const remaining = 6 - weekday;
  for (let offset = 1; offset <= remaining; offset += 1) {
    if (isTradingDay(addDays(day, offset), holidays)) return true;
  }
  return false;
}

/** 同月里，从 day 的次日开始还有没有交易日。 */
function hasTradingDayLaterInMonth(day: LocalDay, holidays: ReadonlySet<string>): boolean {
  const daysInMonth = new Date(Date.UTC(day.year, day.month, 0)).getUTCDate();
  for (let offset = 1; day.day + offset <= daysInMonth; offset += 1) {
    if (isTradingDay(addDays(day, offset), holidays)) return true;
  }
  return false;
}

/** `HH:MM`（或 `24:00`）→ 当天第几分钟；非法时 undefined。 */
function minutesOf(clock: string): number | undefined {
  const match = /^(\d{2}):(\d{2})$/.exec(clock.trim());
  if (match === null) return undefined;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (minute > 59 || hour > 24 || (hour === 24 && minute !== 0)) return undefined;
  return hour * 60 + minute;
}

function fallbackGap(period: CatalogPeriod): number {
  if (period === 'week') return WEEK_MS;
  if (period === 'month') return 30 * DAY_MS;
  return DAY_MS;
}

/**
 * 下一次「收盘后 delay」的时刻。
 * @param cadence - `daily` 节奏。
 * @param from - 从这里之后找；通常是当前时刻。
 * @param period - 基础周期；缺省 `day`。
 * @returns epoch 毫秒；节奏不合法时退回一个周期之后。
 */
export function nextDailyAt(
  cadence: Extract<CatalogCadence, { kind: 'daily' }>,
  from: number,
  period: CatalogPeriod = 'day',
): number {
  const close = minutesOf(cadence.close);
  if (close === undefined) return from + fallbackGap(period);
  const target = close + Math.max(0, Math.round(cadence.delayMs / 60_000));
  const holidays = new Set(cadence.holidays ?? []);
  const today = wallAt(cadence.timezone, from);
  for (let offset = 0; offset <= LOOKAHEAD[period]; offset += 1) {
    const day = addDays(today, offset);
    if (!isTradingDay(day, holidays)) continue;
    const at = epochOfLocal(cadence.timezone, day, target);
    if (at <= from) continue;
    if (period === 'week' && hasTradingDayLaterInWeek(day, holidays)) continue;
    if (period === 'month' && hasTradingDayLaterInMonth(day, holidays)) continue;
    return at;
  }
  return from + fallbackGap(period);
}
