// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * JPX 的表格与 JSON → 目录行 / 日线。
 *
 * 名录的表头是日文单行:`日付 / コード / 銘柄名 / 市場・商品区分 / …`。按表头找列,
 * 不按位置硬编码 —— 交易所加一列不会把板块读成代码。
 *
 * @module dsh-invest-provider-jpx/host/parse
 */

import type { Bar } from 'dsh-invest';
import { STOCK_CATEGORIES } from '../shared/descriptor.ts';

/** 名录里的一行。 */
export interface JpxRow {
  readonly ticker: string;
  readonly name: string;
}

const DAY = 86_400_000;

/**
 * 读一个单元格的文本。
 * @param value - 原始值。
 * @returns 去空白后的字符串,或 undefined。
 */
function textOf(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

/**
 * 代码补到四位。
 * @param value - 单元格里的代码(可能是数字)。
 * @returns 四位数代码,或 undefined。
 */
function codeOf(value: unknown): string | undefined {
  const text = textOf(value);
  if (text === undefined) return undefined;
  if (!/^\d{1,4}$/u.test(text)) return undefined;
  return text.padStart(4, '0');
}

/**
 * 解析「上場銘柄一覧」的工作表。
 * @param rows - `sheet_to_json(..., { header: 1 })` 的行。
 * @returns 三个内国股票板块的四位数代码与名称。
 */
export function catalogRowsOf(rows: readonly (readonly unknown[])[]): JpxRow[] {
  const header = rows.findIndex((row) => row.some((cell) => textOf(cell) === 'コード'));
  if (header < 0) return [];
  const titles = rows[header]!.map((cell) => textOf(cell) ?? '');
  const codeAt = titles.indexOf('コード');
  const nameAt = titles.indexOf('銘柄名');
  const categoryAt = titles.indexOf('市場・商品区分');
  if (codeAt < 0 || nameAt < 0 || categoryAt < 0) return [];

  const categories = new Set<string>(STOCK_CATEGORIES);
  const seen = new Set<string>();
  const out: JpxRow[] = [];
  for (const row of rows.slice(header + 1)) {
    const category = textOf(row[categoryAt]);
    if (category === undefined || !categories.has(category)) continue;
    const ticker = codeOf(row[codeAt]);
    const name = textOf(row[nameAt]);
    if (ticker === undefined || name === undefined || seen.has(ticker)) continue;
    seen.add(ticker);
    out.push({ ticker, name });
  }
  return out;
}

/**
 * `YYYY-MM-DD` 或 `YYYYMMDD` → 交易日 `00:00 UTC`。
 * @param value - 上游的日期写法。
 * @returns epoch ms,或 undefined。
 */
function dayMsOf(value: unknown): number | undefined {
  const text = textOf(value);
  if (text === undefined) return undefined;
  const match = /^(\d{4})-?(\d{2})-?(\d{2})$/u.exec(text);
  if (match === null) return undefined;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const ms = Date.UTC(year, month - 1, day);
  const back = new Date(ms);
  if (back.getUTCFullYear() !== year || back.getUTCMonth() !== month - 1 || back.getUTCDate() !== day) {
    return undefined;
  }
  return Math.floor(ms / DAY) * DAY;
}

/**
 * 读一个价格字段(J-Quants 用 `O`/`H`/`L`/`C`/`Vo`)。
 * @param value - 原始值。
 * @returns 有限数,或 undefined。
 */
function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  const text = textOf(value);
  if (text === undefined) return undefined;
  const parsed = Number.parseFloat(text.replaceAll(',', ''));
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * 解析 J-Quants 的日线响应。
 * @param body - `{ data: [...], pagination_key? }`。
 * @returns 升序、去重后的 bar 与下一页游标。
 */
export function barsOf(body: unknown): { bars: Bar[]; next?: string } {
  if (typeof body !== 'object' || body === null) return { bars: [] };
  const record = body as Record<string, unknown>;
  const data = Array.isArray(record['data']) ? record['data'] : [];
  const byTime = new Map<number, Bar>();
  for (const raw of data) {
    if (typeof raw !== 'object' || raw === null) continue;
    const row = raw as Record<string, unknown>;
    const time = dayMsOf(row['Date']);
    const open = numberOf(row['O']);
    const high = numberOf(row['H']);
    const low = numberOf(row['L']);
    const close = numberOf(row['C']);
    if (time === undefined || open === undefined || high === undefined
      || low === undefined || close === undefined) continue;
    const volume = numberOf(row['Vo']);
    byTime.set(time, {
      eventTime: time as unknown as Bar['eventTime'],
      open,
      high,
      low,
      close,
      ...(volume === undefined ? {} : { volume }),
    });
  }
  const next = typeof record['pagination_key'] === 'string' ? record['pagination_key'] : undefined;
  return {
    bars: [...byTime.values()].sort((left, right) => left.eventTime - right.eventTime),
    ...(next === undefined || next === '' ? {} : { next }),
  };
}
