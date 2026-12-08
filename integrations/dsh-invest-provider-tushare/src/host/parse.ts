// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 上游响应的收窄与数值解析。
 *
 * 一条规矩贯穿本文件：**不补 0**。缺字段、空串、`'-'`、`null` 都是「这个值没有」，
 * 把它们读成 `0` 会在图上画出价格为 0 的假 K 线（而且没有任何报错）。`0` 本身是
 * 合法值（当天没成交的成交量就是 0），所以判据是「解析出来是不是有限数」，
 * 不是「真值与否」。
 *
 * @module dsh-invest-provider-tushare/host/parse
 */

import { TushareError } from './errors.ts';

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
 * @param value - 上游给的值（数字或数字字符串）。
 * @param where - 出错时指明是哪一行哪一列，例如 `600519.SH 2026-10-20 的 close`。
 * @returns 有限数。
 * @throws {@link TushareError}:缺值 / 空串 / 非数 / `NaN` / `Infinity`。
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
    throw new TushareError('upstream-error', `TuShare 的 ${where} 不是有限数：${JSON.stringify(value)}`);
  }
  return parsed;
}

/** 选填数字：没有就是 undefined，有就必须是有限数。 */
export function optionalNumberOf(value: unknown, where: string): number | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'string' && value.trim() === '') return undefined;
  return numberOf(value, where);
}

/**
 * 告警式选填数字：认不出来的写法当缺失，不抛。
 *
 * 场景映射用：一行坏字段不该让整张榜（或整份两融明细）消失。
 * @param value - 上游给的值。
 * @returns 有限数；缺值、空串、非数（含 `'-'`）都返回 undefined。
 */
export function lenientNumberOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/** 一份上游表格：列名 + 行对象。 */
export interface TushareTable {
  readonly fields: readonly string[];
  readonly rows: readonly Readonly<Record<string, unknown>>[];
}

/**
 * 把 `data: { fields, items }` 收成行对象。
 *
 * `data` 为 `null` / `undefined` 是**合法的空表**（上游对「这段没有记录」就是这么回的），
 * 不是错误：空表要继续交给上层判断成「空页」。
 *
 * `items` 里的每一行必须与 `fields` 等长：少一列会让后面所有列**整体左移**，
 * 于是营收被读成成本、成交量被读成收盘价 —— 静默、且看起来完全正常。
 *
 * @param data - 响应里的 `data` 字段。
 * @param what - 接口名（诊断用）。
 * @returns 列名与行。
 * @throws {@link TushareError}:形状不认识或行宽与列名不一致。
 */
export function tableOf(data: unknown, what: string): TushareTable {
  if (data === null || data === undefined) return { fields: [], rows: [] };
  if (!isRecord(data)) {
    throw new TushareError('upstream-error', `TuShare ${what} 的 data 不是对象`);
  }
  const rawFields = data['fields'];
  const rawItems = data['items'];
  if (!Array.isArray(rawFields) || !Array.isArray(rawItems)) {
    throw new TushareError('upstream-error', `TuShare ${what} 的 data 缺少 fields/items`);
  }
  const fields = rawFields.map((field) => {
    const name = textOf(field);
    if (name === undefined) {
      throw new TushareError('upstream-error', `TuShare ${what} 的字段名里出现了非字符串`);
    }
    return name;
  });
  const rows: Record<string, unknown>[] = [];
  for (const [index, rawRow] of rawItems.entries()) {
    if (!Array.isArray(rawRow)) {
      throw new TushareError('upstream-error', `TuShare ${what} 第 ${String(index + 1)} 行不是数组`);
    }
    if (rawRow.length !== fields.length) {
      throw new TushareError(
        'upstream-error',
        `TuShare ${what} 第 ${String(index + 1)} 行有 ${String(rawRow.length)} 列，与列名（${String(fields.length)}）不一致`,
      );
    }
    const row: Record<string, unknown> = {};
    for (const [column, field] of fields.entries()) row[field] = rawRow[column];
    rows.push(row);
  }
  return { fields, rows };
}
