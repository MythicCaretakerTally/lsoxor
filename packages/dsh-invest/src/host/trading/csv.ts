// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * CSV 编解码与交易台账的字段格式。
 *
 * 台账文件是**人可读的**落盘面,所以这里不依赖第三方 CSV 库,也不做类型魔法:
 * 写侧只负责「字段 → 字符串」,读侧把一行拆回字符串,列的含义留在各自台账里。
 *
 * @module dsh-invest/host/trading/csv
 */

/** 一行的字段列表。 */
export type CsvRow = readonly string[];

/** 需要加引号的字段:逗号、引号、换行。 */
function quoteField(value: string): string {
  return /[",\n\r]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

/**
 * 编码一张 CSV 表。
 * @param rows - 字段行(含表头)。
 * @returns 带结尾换行的 CSV 文本。
 */
export function encodeCsv(rows: readonly CsvRow[]): string {
  return `${rows.map((row) => row.map(quoteField).join(',')).join('\n')}\n`;
}

/**
 * 解析 CSV 文本。支持引号、双引号转义、CRLF 与字段内换行。
 *
 * 坏行不在这里抛错:台账读侧需要能报告「第几行坏了」;这里只做语法拆行。
 * @param text - 文件内容。
 * @returns 行 × 字段。
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') { field += '"'; index += 1; }
        else quoted = false;
      } else field += char;
      continue;
    }
    if (char === '"') { quoted = true; continue; }
    if (char === ',') { row.push(field); field = ''; continue; }
    if (char === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      continue;
    }
    if (char === '\r') continue;
    field += char;
  }
  // 文件末尾没有换行时,最后一个字段仍是一行;纯空白尾行不算。
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/**
 * 数字字段:有限数字才写;缺失写 `-`(与示例一致),不把「不知道」写成 0。
 * @param value - 数字。
 * @param digits - 固定小数位;省略时用最短可回读表示。
 * @returns CSV 字段。
 */
export function csvNumber(value: number | undefined, digits?: number): string {
  if (value === undefined || !Number.isFinite(value)) return '-';
  // 无固定小数位时用 JS 的最短可回读表示:读回来是同一个 double,不做二次舍入。
  return digits === undefined ? String(value) : value.toFixed(digits);
}

/**
 * 百分比字段:同样保留完整数值,百分号只是单位。
 * @param value - 百分数(6.19 表示 6.19%)。
 * @returns CSV 字段。
 */
export function csvPercent(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return '-';
  return `${String(value)}%`;
}

/**
 * 台账时间:UTC `YYYY-MM-DD HH:mm:ss`。
 *
 * 用 UTC 而不是本机时区:交易文件会被拷到别的机器上复核,同一份记录不能因为
 * 机器时区不同显示成两个日期。
 * @param at - epoch 毫秒。
 * @returns CSV 时间字段;非法时间写 `-`。
 */
export function csvTime(at: number): string {
  if (!Number.isFinite(at) || at <= 0) return '-';
  const iso = new Date(at).toISOString();
  // 交易/回测的时刻可能落在毫秒上;整秒时保持示例的 `YYYY-MM-DD HH:mm:ss`。
  return iso.slice(0, 19).replace('T', ' ') + (at % 1000 === 0 ? '' : `.${iso.slice(20, 23)}`);
}

/** 台账日期:UTC `YYYY-MM-DD`。 */
export function csvDate(at: number): string {
  const text = csvTime(at);
  return text === '-' ? '-' : text.slice(0, 10);
}

/** 台账时刻:UTC `HH:mm:ss`。 */
export function csvClock(at: number): string {
  const text = csvTime(at);
  return text === '-' ? '-' : text.slice(11);
}

/**
 * 读回台账时间。
 * @param value - `YYYY-MM-DD HH:mm:ss`。
 * @returns epoch 毫秒;非法时 undefined。
 */
export function parseCsvTime(value: string): number | undefined {
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d{1,3})?$/.test(value)) return undefined;
  const at = Date.parse(`${value.replace(' ', 'T')}Z`);
  return Number.isFinite(at) ? at : undefined;
}
