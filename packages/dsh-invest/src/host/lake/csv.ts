// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 湖里两份**人工可编辑** CSV 的最小读写。
 *
 * 只按**单行**解析：缺口台账与交易日历都是一行一记录，支持跨行引号字段的代价是
 * 「无法解析的行」不能再原样保留 —— 而原样保留正是用户手改这两份文件的前提。
 * 于是引号不闭合、引号闭合后又跟着普通字符（`"x"y`）、引号出现在字段中间、列数不对，
 * 统统算「无法解析」，由调用方原样写回。
 *
 * 反过来的约束：**字段里不能有换行**。序列化遇到 `\r`/`\n` 直接抛（写入口据此回 400），
 * 否则会把一行写成两行，读回来就少一条记录。
 *
 * @module dsh-invest/host/lake/csv
 */

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

/** 把一个 CSV 行拆成字段；无法解析返回 `undefined`（调用方原样保留该行）。 */
export function splitCsvLine(line: string): string[] | undefined {
  const fields: string[] = [];
  let current = '';
  let quoted = false;
  let closed = false;
  const push = (): void => {
    // 引号内的首尾空白是内容；引号外的首尾空白是排版。不分开就会把 `" a "` 读成 `a`。
    fields.push(closed ? current : current.trim());
    current = '';
    closed = false;
  };
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]!;
    if (quoted) {
      if (char === '"') {
        if (line[index + 1] === '"') {
          current += '"';
          index += 1;
        } else {
          quoted = false;
          closed = true;
        }
      } else {
        current += char;
      }
      continue;
    }
    if (char === ',') {
      push();
      continue;
    }
    if (char === '"') {
      // 引号只能开在字段开头，前面允许排版空白（`, "x"` 是手写 CSV 的常态）；
      // `a"b"` 这种残行不猜它想表达什么。
      if (closed || current.trim() !== '') return undefined;
      quoted = true;
      // 开引号前的空白是排版，不能漏进值里 —— 否则 `, "Asia/Shanghai",`
      // 会读成 ` Asia/Shanghai`，整行被当成坏行静默丢掉。
      current = '';
      continue;
    }
    if (closed) {
      // 闭合引号后到分隔符之间允许空白排版；非空白（`"x"y`）仍然不是合法字段。
      if (char === ' ' || char === '\t') continue;
      return undefined;
    }
    current += char;
  }
  if (quoted) return undefined;
  push();
  return fields;
}

/**
 * 一个字段的 CSV 形式：含逗号/引号或首尾空白时加引号。
 *
 * @throws 字段含换行（单行文件装不下，且它会让一条记录变成两条）。
 */
export function csvField(value: string): string {
  if (/[\r\n]/.test(value)) throw new TypeError('lake: CSV 字段不能含换行（文件是一行一条记录）');
  if (value === '') return '';
  if (/[",]/.test(value) || value !== value.trim()) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

/** 把若干字段拼成一行。 */
export function csvOf(fields: readonly string[]): string {
  return fields.map(csvField).join(',');
}

/** 这一行是不是表头（逐字段比较，大小写不敏感）。 */
export function isCsvHeader(line: string, columns: readonly string[]): boolean {
  const fields = splitCsvLine(line);
  if (fields === undefined || fields.length !== columns.length) return false;
  return fields.every((field, index) => field.toLowerCase() === columns[index]!.toLowerCase());
}

/**
 * 读一个文本文件的行；文件不存在返回 `undefined`（不是错误）。
 *
 * **原样返回**（保留空行、行内空白与缩进），只去掉末尾换行造出来的那个空元素：
 * 改写时除了被替换的行，其余行要能按字节写回去。
 */
export async function readCsvLines(path: string): Promise<string[] | undefined> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if (isNotFound(error)) return undefined;
    throw error;
  }
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

/** 原子写（同目录临时文件 + rename）；父目录不存在时先建。 */
export async function writeCsvLines(path: string, lines: readonly string[]): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(tmp, `${lines.join('\n')}\n`, 'utf8');
  await rename(tmp, path);
}

/** `YYYY-MM-DD` 是否是一个真实存在的日期。 */
export function isDateKey(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

function isNotFound(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'ENOENT';
}
