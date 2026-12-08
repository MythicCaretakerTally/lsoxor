// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * TWSE 的响应 → 目录行 / K 线 / 快照。
 *
 * 两个接口的形状完全不同:开放数据是「一个数组、键是中文或英文」;官网查询后端是
 * `{ stat, fields, data }`,列顺序由 `fields` 给出。所以这里按 `fields` 找列,不按
 * 位置硬编码 —— 上游加一列不会把收盘价读成开盘价。
 *
 * @module dsh-invest-provider-twse/host/parse
 */

import type { Bar } from 'dsh-invest';
import type { TwseError } from './errors.ts';

const DAY = 86_400_000;

/** 非对象一律当空。 */
function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/**
 * 读一个字符串字段。
 * @param value - 上游原始值。
 * @returns 去空白后的字符串;空串与缺省都是 undefined。
 */
export function textOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' || trimmed === '－' || trimmed === '-' ? undefined : trimmed;
}

/**
 * 读一个数值字段(带千分位、可能为空)。
 * @param value - 上游原始值。
 * @returns 有限数,或 undefined。
 */
export function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  const text = textOf(value);
  if (text === undefined) return undefined;
  const parsed = Number.parseFloat(text.replaceAll(',', ''));
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * 民国年日期 → 交易日 `00:00 UTC` 的毫秒。
 * @param value - `115/12/01` 这种写法。
 * @returns epoch ms;写法不对时 undefined。
 */
export function rocDayMs(value: unknown): number | undefined {
  const text = textOf(value);
  if (text === undefined) return undefined;
  const match = /^(\d{2,3})\/(\d{1,2})\/(\d{1,2})$/u.exec(text);
  if (match === null) return undefined;
  const year = Number(match[1]) + 1911;
  const month = Number(match[2]);
  const day = Number(match[3]);
  const ms = Date.UTC(year, month - 1, day);
  // 往返校验:2 月 30 日这种写法不能滚到 3 月去。
  const back = new Date(ms);
  if (back.getUTCFullYear() !== year || back.getUTCMonth() !== month - 1 || back.getUTCDate() !== day) {
    return undefined;
  }
  return Math.floor(ms / DAY) * DAY;
}

/** 一只股票的月度日线。 */
export interface DayBars {
  readonly bars: readonly Bar[];
  /** 上游的业务状态词(`stat`);`OK` 之外要看它说了什么。 */
  readonly stat: string;
}

/**
 * 解析「个股日成交资讯」的一个月。
 * @param body - 上游 JSON。
 * @param errorOf - 造错误的工厂(解析失败与业务码共用)。
 * @returns bars 与 `stat`。
 */
export function dayBarsOf(body: unknown, errorOf: (message: string) => TwseError): DayBars {
  const root = recordOf(body);
  if (root === undefined) throw errorOf('台湾证交所的日线响应不是对象');
  const stat = textOf(root['stat']) ?? '';
  const rawFields = root['fields'];
  const rawData = root['data'];
  if (!Array.isArray(rawFields) || !Array.isArray(rawData)) {
    // `stat` 不是 OK 时上游只给一句话(没有资料 / 日期越界),那不是解析失败。
    if (stat !== 'OK') return { bars: [], stat };
    throw errorOf(`台湾证交所的日线响应缺 fields/data(stat=${stat})`);
  }
  const fields = rawFields.map((one) => (typeof one === 'string' ? one.trim() : ''));
  const column = (name: string): number => fields.indexOf(name);

  const dateAt = column('日期');
  const openAt = column('開盤價');
  const highAt = column('最高價');
  const lowAt = column('最低價');
  const closeAt = column('收盤價');
  const volumeAt = column('成交股數');
  if (dateAt < 0 || openAt < 0 || highAt < 0 || lowAt < 0 || closeAt < 0) {
    throw errorOf(`台湾证交所的日线列名变了:${fields.join('/')}`);
  }

  const byTime = new Map<number, Bar>();
  for (const raw of rawData) {
    if (!Array.isArray(raw)) continue;
    const time = rocDayMs(raw[dateAt]);
    const open = numberOf(raw[openAt]);
    const high = numberOf(raw[highAt]);
    const low = numberOf(raw[lowAt]);
    const close = numberOf(raw[closeAt]);
    if (time === undefined || open === undefined || high === undefined
      || low === undefined || close === undefined) continue;
    const volume = volumeAt < 0 ? undefined : numberOf(raw[volumeAt]);
    byTime.set(time, {
      eventTime: time as unknown as Bar['eventTime'],
      open,
      high,
      low,
      close,
      ...(volume === undefined ? {} : { volume }),
    });
  }
  return {
    bars: [...byTime.values()].sort((left, right) => left.eventTime - right.eventTime),
    stat,
  };
}

/** 名录里的一行。 */
export interface ListedRow {
  readonly ticker: string;
  readonly name: string;
}

/**
 * 解析上市公司名录。
 * @param body - `t187ap03_L` 的 JSON 数组。
 * @param errorOf - 造错误的工厂。
 * @returns 四位数代码的行(六位 TDR 不收:市场语法只认四位数)。
 */
export function listedRowsOf(body: unknown, errorOf: (message: string) => TwseError): ListedRow[] {
  if (!Array.isArray(body)) throw errorOf('台湾证交所的名录响应不是数组');
  const rows: ListedRow[] = [];
  for (const raw of body) {
    const record = recordOf(raw);
    if (record === undefined) continue;
    const code = textOf(record['公司代號']);
    const short = textOf(record['公司簡稱']) ?? textOf(record['公司名稱']);
    if (code === undefined || short === undefined || !/^\d{4}$/u.test(code)) continue;
    rows.push({ ticker: code, name: short });
  }
  return rows;
}
