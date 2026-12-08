/**
 * 上金所 `/graph/Dailyhq` 响应的纯解析。
 *
 * 上游一行一个交易日，列序是 `[date, open, close, low, high]` —— **不是 OHLC**。
 * 按 OHLC 读会让每根线的开收与高低互换，且不会报任何错。
 *
 * @module dsh-invest-provider-sge/host/parse
 */

import type { SpotBar } from '../shared/spot.ts';

/** 数据面错误码（核心按 `code` 折成客户端错误码）。 */
export class SgeError extends Error {
  readonly code: 'bad-args' | 'rate-limited' | 'upstream-error';

  constructor(code: 'bad-args' | 'rate-limited' | 'upstream-error', message: string) {
    super(message);
    this.name = 'SgeError';
    this.code = code;
  }
}

/** 上游的交易日：`YYYY-MM-DD`，本来就是北京时间，不做时区换算。 */
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** 价格单元格只认有限数；字符串、null、NaN 都算格式变了。 */
function priceOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * 拆 `time` 数组。
 *
 * 无成交日上游给一整行 0（date 正常、四个价格全 0）—— 那是「没有成交」，不是
 * 「成交价 0」，剔除。代码不存在时上游同样回全 0 行，剔除后就是一张空表。
 * 实测少数日子 close 落在 [low, high] 之外，原样保留：上游就是这么发的。
 *
 * @param body - `fetchJson` 解析后的响应体。
 * @returns 按日期升序的行；没有数据时是空数组。
 * @throws SgeError `upstream-error` 当响应形状不认识。
 */
export function parseDailyhq(body: unknown): SpotBar[] {
  const time = typeof body === 'object' && body !== null ? (body as { time?: unknown }).time : undefined;
  if (!Array.isArray(time)) {
    throw new SgeError('upstream-error', '上金所现货日线响应里没有 time 数组，接口可能已变。');
  }
  const rows: SpotBar[] = [];
  for (const [index, row] of (time as readonly unknown[]).entries()) {
    if (!Array.isArray(row) || row.length !== 5) {
      throw new SgeError('upstream-error', `上金所现货日线第 ${index + 1} 行不是 5 列 [date, open, close, low, high]。`);
    }
    const date = row[0];
    const open = priceOf(row[1]);
    const close = priceOf(row[2]);
    const low = priceOf(row[3]);
    const high = priceOf(row[4]);
    if (typeof date !== 'string' || !DAY.test(date)) {
      throw new SgeError('upstream-error', `上金所现货日线第 ${index + 1} 行的日期「${String(date)}」不是 YYYY-MM-DD。`);
    }
    if (open === undefined || close === undefined || low === undefined || high === undefined) {
      throw new SgeError('upstream-error', `上金所现货日线第 ${index + 1} 行有非数值价格。`);
    }
    if (open === 0 && close === 0 && low === 0 && high === 0) continue;
    rows.push({ date, open, high, low, close });
  }
  return rows.sort((left, right) => (left.date < right.date ? -1 : left.date > right.date ? 1 : 0));
}
