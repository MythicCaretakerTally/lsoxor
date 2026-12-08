// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 把 dataset 载荷折成 `RankingRow`：点路径取值、normalize、排序、行 key。
 *
 * @module dsh-invest-home/client/rankings/rows
 */

import { asRecord } from '../services.ts';
import type { RankingEntry, RankingInstrument, RankingRow } from './types.ts';

/** 点路径取值；任一段不是对象就返回 undefined。 */
function readPath(value: unknown, path: string): unknown {
  let current = value;
  for (const part of path.split('.')) {
    const record = asRecord(current);
    if (record === null) return undefined;
    current = record[part];
  }
  return current;
}

function textOf(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim() !== '') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
}

function valueOf(value: unknown): string | number | null {
  if (typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value))) return value;
  return null;
}

function instrumentOf(
  row: Readonly<Record<string, unknown>>,
  entry: RankingEntry,
): RankingInstrument | undefined {
  if (entry.instrumentOf === undefined) return undefined;
  try {
    const result = entry.instrumentOf(row);
    return result !== undefined && typeof result.id === 'string' && result.id !== ''
      ? result
      : undefined;
  } catch {
    return undefined;
  }
}

function compare(left: unknown, right: unknown): number {
  const leftNumber = typeof left === 'number' ? left : typeof left === 'string' ? Number(left) : Number.NaN;
  const rightNumber = typeof right === 'number' ? right : typeof right === 'string' ? Number(right) : Number.NaN;
  if (Number.isFinite(leftNumber) && Number.isFinite(rightNumber)) return leftNumber - rightNumber;
  if (left === undefined || left === null) return right === undefined || right === null ? 0 : 1;
  if (right === undefined || right === null) return -1;
  return String(left).localeCompare(String(right));
}

/**
 * 折行。
 * @param value - dataset 载荷。
 * @param entry - 榜单描述符。
 * @returns 已排序、带 key 的行。
 */
export function rowsOf(value: unknown, entry: RankingEntry): readonly RankingRow[] {
  const items = readPath(value, entry.itemsPath ?? 'items');
  if (!Array.isArray(items)) return [];
  const records: Array<{ readonly row: Readonly<Record<string, unknown>>; readonly index: number }> = [];
  items.forEach((item, index) => {
    const raw = asRecord(item);
    if (raw === null) return;
    let row: Readonly<Record<string, unknown>> = raw;
    if (entry.normalize !== undefined) {
      try {
        const next = entry.normalize(raw);
        if (next === undefined) return;
        row = next;
      } catch {
        return;
      }
    }
    if (textOf(readPath(row, entry.row.idPath)) === undefined) return;
    records.push({ row, index });
  });
  if (entry.sort !== undefined) {
    const { by, dir } = entry.sort;
    records.sort((left, right) => {
      const order = compare(readPath(left.row, by), readPath(right.row, by));
      return dir === 'desc' ? -order : order;
    });
  }
  return records.map(({ row }, index) => {
    const id = textOf(readPath(row, entry.row.idPath)) ?? '';
    const values: Record<string, string | number | null> = {};
    for (const column of entry.columns) values[column.key] = valueOf(readPath(row, column.path));
    const name = textOf(readPath(row, entry.row.namePath)) ?? id;
    const code = entry.row.codePath === undefined ? undefined : textOf(readPath(row, entry.row.codePath));
    const subtitle = entry.row.subtitlePath === undefined
      ? undefined
      : textOf(readPath(row, entry.row.subtitlePath));
    const instrument = instrumentOf(row, entry);
    return {
      key: `${id}#${index}`,
      name,
      ...(code === undefined ? {} : { code }),
      ...(subtitle === undefined ? {} : { subtitle }),
      values,
      ...(instrument === undefined ? {} : { instrument }),
    };
  });
}
