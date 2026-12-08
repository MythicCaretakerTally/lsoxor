// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 回购定盘利率 CSV 的纯解析。
 *
 * 上游是 UTF-8，一行一个交易日、按日期降序：
 * `日期,,,,,,FR001,FR007,FR014` —— 第 2–6 列恒为空，是官网页面的占位列。
 * 这里不碰网络：文本 → 行对象，`datasets.ts` 负责取数与错误分类。
 *
 * @module dsh-invest-provider-chinamoney/host/parse
 */

import type { RepoFixingRow, RepoKind } from '../shared/datasets.ts';

/** 数据面错误码（核心按 `code` 折成客户端错误码）。 */
export class ChinamoneyError extends Error {
  readonly code: 'bad-args' | 'rate-limited' | 'upstream-error';

  constructor(code: 'bad-args' | 'rate-limited' | 'upstream-error', message: string) {
    super(message);
    this.name = 'ChinamoneyError';
    this.code = code;
  }
}

/** 上游固定 9 列。列数变了就整表不可信 —— 宁可报错，不要错列。 */
export const FIELD_COUNT = 9;

/** 恒为空的 5 列（第 2–6 列）。 */
const BLANK_COLUMNS = [1, 2, 3, 4, 5] as const;

/** `YYYY-MM-DD` 且真实存在。 */
function isDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const at = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(at) && new Date(at).toISOString().slice(0, 10) === value;
}

/** 利率单元格：空串不是 0，非数值也不能变成 NaN。 */
function rateOf(cell: string, kind: RepoKind, date: string, column: number): number {
  const text = cell.trim();
  if (text === '') {
    throw new ChinamoneyError('upstream-error', `中国货币网 ${kind} 在 ${date} 的第 ${column} 列为空。`);
  }
  const value = Number(text);
  if (!Number.isFinite(value)) {
    throw new ChinamoneyError('upstream-error', `中国货币网 ${kind} 在 ${date} 的第 ${column} 列不是数值（${text}）。`);
  }
  return value;
}

/**
 * 拆一份回购定盘利率 CSV。
 *
 * 整行为空（上游首行就是空行）跳过；其余任何形状变化都是 `upstream-error`。
 *
 * @param text - 已解码的 CSV。
 * @param kind - 口径（只用于错误说明）。
 * @returns 按日期升序的行。
 * @throws ChinamoneyError `upstream-error` 当字段数、占位列、日期或利率不合法。
 */
export function parseRepoFixingCsv(text: string, kind: RepoKind): RepoFixingRow[] {
  const rows: RepoFixingRow[] = [];
  const seen = new Set<string>();
  for (const [index, raw] of text.replace(/^\uFEFF/, '').split('\n').entries()) {
    const line = raw.replace(/\r$/, '');
    if (line.trim() === '') continue;
    const cells = line.split(',').map((cell) => cell.trim());
    if (cells.length !== FIELD_COUNT) {
      throw new ChinamoneyError(
        'upstream-error',
        `中国货币网 ${kind} 第 ${index + 1} 行有 ${cells.length} 个字段，不是 ${FIELD_COUNT} 个。`,
      );
    }
    for (const at of BLANK_COLUMNS) {
      const cell = cells[at] ?? '';
      if (cell !== '') {
        throw new ChinamoneyError(
          'upstream-error',
          `中国货币网 ${kind} 第 ${index + 1} 行的第 ${at + 1} 列有值（${cell}），格式变了。`,
        );
      }
    }
    const date = cells[0] ?? '';
    if (!isDay(date)) {
      throw new ChinamoneyError('upstream-error', `中国货币网 ${kind} 出现了不认识的交易日「${date}」。`);
    }
    if (seen.has(date)) {
      throw new ChinamoneyError('upstream-error', `中国货币网 ${kind} 的交易日 ${date} 重复了。`);
    }
    seen.add(date);
    rows.push({
      date,
      r001: rateOf(cells[6] ?? '', kind, date, 7),
      r007: rateOf(cells[7] ?? '', kind, date, 8),
      r014: rateOf(cells[8] ?? '', kind, date, 9),
    });
  }
  return rows.sort((a, b) => (a.date < b.date ? -1 : 1));
}
