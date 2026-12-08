// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 上游响应的收窄、数值解析与时间轴换算。
 *
 * 一条规矩贯穿本文件:**不补 0**。缺字段、空串、`null` 都是「这个值没有」,
 * 把它们读成 `0` 会在图上画出价格为 0 的假 K 线。`0` 本身是合法值(当天没有
 * 成交的成交量就是 0),所以判据是「解析出来是不是有限数」,不是「真值与否」。
 *
 * ## 日/周/月的 `eventTime` 为什么要换算
 *
 * 上游的 `t` 是**当地日界**:美股日线给 `05:00Z`(纽约零点)、A 股给前一天
 * `16:00Z`(上海零点)、加密给 `00:00Z`。而契约要求所有市场的日线都是
 * **交易日 `00:00 UTC`**,周/月是**周一 / 1 日 `00:00 UTC`**。
 *
 * 所以不能直接拿 `t` 当日线时间戳(那会让 A 股整体早一天),也不能「加 8 小时」
 * (夏令时会让美股差一小时)。正确做法是把 `t` 按**市场时区**读成当地日历日,
 * 再用 `Date.UTC` 从分量构造那一天的 UTC 零点 —— 这正是 {@link localDateOf}
 * 与 {@link eventTimeOf} 做的事。
 *
 * 分钟/小时 K 的 `t` 是 bar 开始的绝对时刻(带真实 DST 的 epoch 秒),原样保留。
 *
 * @module dsh-invest-provider-infoway/host/parse
 */

import type { Bar } from 'dsh-invest';
import { InfowayError } from './errors.ts';

const DAY_MS = 86_400_000;

/** 普通对象判定。 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 非空字符串。 */
export function textOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return text === '' ? undefined : text;
}

/**
 * 必填数字。
 *
 * @param value - 上游给的值(数字或数字字符串)。
 * @param where - 出错时指明是哪一行哪一列。
 * @returns 有限数。
 * @throws {@link InfowayError}:缺值 / 空串 / 非数 / `NaN` / `Infinity`。
 */
export function numberOf(value: unknown, where: string): number {
  const parsed = value === null || value === undefined
    ? Number.NaN
    : typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value.trim())
        : Number.NaN;
  if (!Number.isFinite(parsed)) {
    throw new InfowayError('upstream-error', `Infoway 的 ${where} 不是有限数:${JSON.stringify(value)}`);
  }
  return parsed;
}

/** 选填数字:没有就是 undefined,有就必须是有限数。 */
export function optionalNumberOf(value: unknown, where: string): number | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'string' && value.trim() === '') return undefined;
  return numberOf(value, where);
}

/** 时间区格式化器缓存(每个时区一个)。 */
const FORMATTERS = new Map<string, Intl.DateTimeFormat>();

/** 一个当地日历日。 */
export interface LocalDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

/**
 * `epoch 毫秒` → **市场时区**里的日历日。
 *
 * 不用「加固定偏移」:纽约的偏移在夏令时是 -4、冬令时是 -5,加错了会让日线在
 * 切换那天差一天。`Intl` 带完整的时区数据库。
 *
 * @param ms - epoch 毫秒。
 * @param timeZone - IANA 时区。
 * @returns 当地年/月/日。
 */
export function localDateOf(ms: number, timeZone: string): LocalDate {
  let formatter = FORMATTERS.get(timeZone);
  if (formatter === undefined) {
    try {
      formatter = new Intl.DateTimeFormat('en-US', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      });
    } catch {
      // 时区名写错了不该让整条读取失败:退回 UTC 并让日界至少是稳定的。
      formatter = new Intl.DateTimeFormat('en-US', {
        timeZone: 'UTC',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      });
    }
    FORMATTERS.set(timeZone, formatter);
  }
  let year = Number.NaN;
  let month = Number.NaN;
  let day = Number.NaN;
  for (const part of formatter.formatToParts(new Date(ms))) {
    if (part.type === 'year') year = Number(part.value);
    else if (part.type === 'month') month = Number(part.value);
    else if (part.type === 'day') day = Number(part.value);
  }
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) {
    throw new InfowayError('upstream-error', `Infoway 无法把时间戳 ${String(ms)} 换算成 ${timeZone} 的日历日`);
  }
  return { year, month, day };
}

/**
 * 年/月/日 → 当日 `00:00 UTC` 的毫秒,带往返校验。
 *
 * `2026-02-31` 会被 `Date.UTC` 滚到 3 月,所以构造完要读回来比一遍。
 * @returns epoch 毫秒;不是真实日期时 undefined。
 */
export function dayMsOf(year: number, month: number, day: number): number | undefined {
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
 * 那一周的周一 `00:00 UTC`(输入是某一天的 UTC 零点)。
 * @param day - 当日零点。
 * @returns 周起点。
 */
export function startOfUtcWeek(day: number): number {
  const weekday = new Date(day).getUTCDay();
  // 0 = 周日。一周从周一开始,所以周日要回退 6 天。
  const back = weekday === 0 ? 6 : weekday - 1;
  return day - back * DAY_MS;
}

/**
 * 当月 1 日 `00:00 UTC`。
 * @param day - 当日零点。
 * @returns 月起点。
 */
export function startOfUtcMonth(day: number): number {
  const date = new Date(day);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
}

/** 日线族:只有这三档需要把当地日界换成 UTC 日界。 */
function isDailyFamily(timeframe: string): boolean {
  return timeframe === '1d' || timeframe === '1w' || timeframe === '1M';
}

/**
 * 上游的 `t`(秒)→ 契约层的 `eventTime`(毫秒)。
 *
 * - 分钟/小时:原样,bar 开始的绝对时刻;
 * - 日线:交易日 `00:00 UTC`;
 * - 周/月:周一 / 1 日 `00:00 UTC`。
 *
 * @param tSeconds - 上游的秒时间戳。
 * @param timeframe - 契约层周期。
 * @param timeZone - 这个市场的 IANA 时区。
 * @returns epoch 毫秒。
 */
export function eventTimeOf(tSeconds: number, timeframe: string, timeZone: string): number {
  if (!Number.isFinite(tSeconds)) {
    throw new InfowayError('upstream-error', `Infoway 的 t 不是有限数:${JSON.stringify(tSeconds)}`);
  }
  const ms = Math.floor(tSeconds * 1000);
  if (!isDailyFamily(timeframe)) return ms;

  const local = localDateOf(ms, timeZone);
  const day = dayMsOf(local.year, local.month, local.day);
  if (day === undefined) {
    throw new InfowayError(
      'upstream-error',
      `Infoway 的 t=${String(tSeconds)} 在 ${timeZone} 里不是一个真实日期`,
    );
  }
  if (timeframe === '1w') return startOfUtcWeek(day);
  if (timeframe === '1M') return startOfUtcMonth(day);
  return day;
}

/** 一根还没解析成 `Bar` 的上游行。 */
export type RawBarRow = Readonly<Record<string, unknown>>;

/**
 * 从 `data` 里取出某只标的的 `respList`。
 *
 * `data` 为 `null` / 空数组是**合法的空页**(上游对「这段没有数据」就是这么回的),
 * 不是错误。找不到这只标的也按空页处理:上游在 `ret=508` 时才说「不存在」,
 * 走到这里说明它已经认了这次请求。
 *
 * @param data - 响应里的 `data`。
 * @param symbol - 请求的标的。
 * @returns 上游的行(时间从新到旧)。
 */
export function rowsOf(data: unknown, symbol: string): readonly RawBarRow[] {
  if (data === null || data === undefined) return [];
  if (!Array.isArray(data)) {
    throw new InfowayError('upstream-error', 'Infoway K 线的 data 不是数组');
  }
  const wanted = symbol.trim();
  for (const entry of data) {
    if (!isRecord(entry)) continue;
    const label = textOf(entry['s']);
    if (label !== undefined && label !== wanted) continue;
    const rows = entry['respList'];
    if (rows === null || rows === undefined) return [];
    if (!Array.isArray(rows)) {
      throw new InfowayError('upstream-error', `Infoway K 线的 ${wanted} 的 respList 不是数组`);
    }
    return rows.filter(isRecord);
  }
  return [];
}

/**
 * 一行 → 契约层 `Bar`。
 *
 * `v` 是成交量(股 / 基础币),`vw` 是**成交额**(计价货币)—— 文档逐字写着它
 * 「不是均价 / VWAP」,所以映射到 `amount` 而不是 `volume`。
 *
 * @param row - 上游的一行。
 * @param timeframe - 契约层周期。
 * @param timeZone - 市场时区。
 * @param where - 诊断前缀(`AAPL.US 的 1d`)。
 * @returns K 线。
 */
export function barOf(row: RawBarRow, timeframe: string, timeZone: string, where: string): Bar {
  const t = numberOf(row['t'], `${where} 的 t`);
  const volume = optionalNumberOf(row['v'], `${where} 的 v`);
  const amount = optionalNumberOf(row['vw'], `${where} 的 vw`);
  return {
    // 核心没有从入口导出 `epochMs()`,所以这里本地转一次(先例:tencent / tushare)。
    eventTime: Math.floor(eventTimeOf(t, timeframe, timeZone)) as unknown as Bar['eventTime'],
    open: numberOf(row['o'], `${where} 的 o`),
    high: numberOf(row['h'], `${where} 的 h`),
    low: numberOf(row['l'], `${where} 的 l`),
    close: numberOf(row['c'], `${where} 的 c`),
    ...(volume === undefined ? {} : { volume }),
    ...(amount === undefined ? {} : { amount }),
  };
}

/**
 * 把一页 bar 处理成契约要的形状:升序 → 按 `eventTime` 去重(留最后一条)
 * → 裁到窗口 → 留尾部 `limit` 根。
 *
 * 去重**在 slice 之前**:重复行会让这一页少几根,而少的那几根恰好是下一页
 * 不会补回来的(下一页从 updated `to` 开始)。
 *
 * @param bars - 上游顺序(新→旧)解析出的 bar。
 * @param from - 窗口起点(毫秒,含)。
 * @param to - 窗口终点(毫秒,含)。
 * @param limit - 最多留几根。
 * @returns 升序的一页。
 */
export function pageOf(
  bars: readonly Bar[],
  from: number,
  to: number,
  limit: number,
): readonly Bar[] {
  const byTime = new Map<number, Bar>();
  for (const bar of bars) byTime.set(bar.eventTime, bar);
  const ordered = [...byTime.values()].sort((left, right) => left.eventTime - right.eventTime);
  const inside = ordered.filter((bar) => bar.eventTime >= from && bar.eventTime <= to);
  return inside.length > limit ? inside.slice(inside.length - limit) : inside;
}
