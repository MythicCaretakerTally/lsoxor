// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 下载窗口的日期算术：一律按**本地日**，不按固定毫秒。
 *
 * 为什么单独成文件：`startOfDay` / `addDays` / `endOfDay` 是提交值的一部分，
 * 日期控件只是它们的展示面。把算术和控件拆开后，控件换成原生输入时不必再动
 * 提交口径。
 *
 * @module dsh-invest/client/components/downloads/date
 */

/**
 * 某一天在**本地**时区的零点。
 * @param ts - 任意时刻。
 * @returns 同一本地日的零点。
 */
export function startOfDay(ts: number): number {
  const date = new Date(ts);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

/**
 * 某一天按**日历日**平移。
 *
 * ⚠️ 不用 `ts ± n × 86_400_000`：夏令时的那两天一天不是 24 小时，加减固定毫秒会把
 * 结果落到前/后一天的 23:00 或 01:00，于是「近 30 天」的起点不再是一个日界。
 * @param day - 任一天（取它的本地日）。
 * @param delta - 平移天数，负数往前。
 * @returns 平移后的本地零点。
 */
export function addDays(day: number, delta: number): number {
  const date = new Date(day);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + delta).getTime();
}

/**
 * 某一天的最后时刻（本地 23:59:59.999）。
 *
 * 用「下一天的零点」作为开区间上界：上一根 bar 的收盘正好落在这里，减 1ms 会让
 * 1h/5m 的最后一根被误判成未收线（E2E 里表现为永远 99%）。
 * @param day - 本地零点。
 * @returns 那天最后一毫秒。
 */
export function endOfDay(day: number): number {
  return addDays(day, 1);
}

/**
 * 本地日的 `YYYY-MM-DD`。
 * @param ts - 任意时刻。
 * @returns 日期文本。
 */
export function formatDay(ts: number): string {
  const date = new Date(ts);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/**
 * 把原生日期输入的值读回**本地日零点**。
 *
 * `Date.parse('YYYY-MM-DD')` 按 UTC 解释，东八区会把它变成前一天 08:00；这里必须
 * 用本地构造器。非法日期（`2026-02-31`、空串、半截输入）返回 `undefined`，由
 * 表单校验给出可读错误，而不是悄悄挪到 3 月 3 日。
 * @param value - `<input type="date">` 的 `YYYY-MM-DD` 值。
 * @returns 本地零点，或 `undefined`。
 */
export function parseDay(value: string): number | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (match === null) return undefined;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return undefined;
  return date.getTime();
}
