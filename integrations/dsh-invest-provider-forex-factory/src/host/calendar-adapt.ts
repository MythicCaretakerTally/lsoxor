// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * Forex Factory 经济日历 → 首页「财经日历」卡的行。
 *
 * 两边都是「一周内的宏观事件」，差异只在字段名与时区：上游给带时区的 ISO 时间，
 * 卡片要北京时间 `YYYY-MM-DD` + `HH:MM`。`High/Medium/Low` 折成东财的 1–4 档。
 *
 * @module dsh-invest-provider-forex-factory/host/calendar-adapt
 */

import type { CalendarEvent } from '../shared/datasets.ts';

/** 卡片的一行。 */
export interface CalendarCardRow {
  readonly date: string;
  readonly time?: string;
  readonly event: string;
  readonly importance?: number;
  readonly country?: string;
  readonly previous?: string;
  readonly forecast?: string;
}

function textOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return text === '' ? undefined : text;
}

/** ISO 时间 → 北京时间日期与时刻；非法时间返回 undefined。 */
function shanghaiOf(iso: string): { readonly date: string; readonly time: string } | undefined {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return undefined;
  const stamp = new Date(ms + 8 * 3_600_000).toISOString();
  return { date: stamp.slice(0, 10), time: stamp.slice(11, 16) };
}

/** 上游的影响级别 → 东财的 1–4。 */
function importanceOf(impact: string | undefined): number | undefined {
  switch (impact) {
    case 'High': return 4;
    case 'Medium': return 3;
    case 'Low': return 2;
    case 'Holiday': return 1;
    default: return undefined;
  }
}

/**
 * `forex-factory:calendar` → 首页卡片的 `{ rows }`。
 * @param data - dataset 载荷。
 * @returns 卡片载荷；缺日期或标题的事件丢弃。
 */
export function calendarRowsOf(data: unknown): { rows: readonly CalendarCardRow[] } {
  const events = (data as { events?: unknown } | null | undefined)?.events;
  if (!Array.isArray(events)) return { rows: [] };
  const rows: CalendarCardRow[] = [];
  for (const raw of events) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue;
    const event = raw as Partial<CalendarEvent> & Record<string, unknown>;
    const title = textOf(event.title);
    const iso = textOf(event.date);
    if (title === undefined || iso === undefined) continue;
    const stamp = shanghaiOf(iso);
    if (stamp === undefined) continue;
    const importance = importanceOf(textOf(event.impact));
    const country = textOf(event.country);
    const previous = textOf(event.previous);
    const forecast = textOf(event.forecast);
    rows.push({
      date: stamp.date,
      time: stamp.time,
      event: title,
      ...(importance === undefined ? {} : { importance }),
      ...(country === undefined ? {} : { country }),
      ...(previous === undefined ? {} : { previous }),
      ...(forecast === undefined ? {} : { forecast }),
    });
  }
  return { rows };
}
