// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Cboe 指数日线 CSV 的解析。
 *
 * 两种表头都要认（2026-11-28 实测）：VIX 一族的 `DATE,OPEN,HIGH,LOW,CLOSE`，以及
 * VVIX / SKEW 的 `DATE,<SYMBOL>`（只有收盘价）。后者把四个价格都填成收盘价 ——
 * 造一个假振幅比留空更糟，等于凭空多给出一个不存在的日内区间。
 *
 * @module dsh-invest-provider-cboe/host/csv
 */

/** 一行日线（价格是上游原文，未做任何缩放）。 */
export interface CboeRow {
  /** 交易日 `00:00 UTC`。 */
  readonly time: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
}

/** 非空字符串。 */
function textOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

/** 有限数；空串与 `ND` 都不算。 */
function numberOf(value: unknown): number | undefined {
  const text = textOf(value);
  if (text === undefined) return undefined;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * `MM/DD/YYYY` → epoch ms（`00:00 UTC`）。
 *
 * 用分量构造再往返校验：`Date.parse('02/30/2020')` 这类会静默滚到下个月，
 * 而一行错日期会污染整段区间比较。
 * @param value - 日期文本。
 * @returns epoch ms，或 undefined。
 */
export function parseCboeDate(value: unknown): number | undefined {
  const text = textOf(value);
  if (text === undefined) return undefined;
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text);
  if (match === null) return undefined;
  const month = Number(match[1]);
  const day = Number(match[2]);
  const year = Number(match[3]);
  const time = Date.UTC(year, month - 1, day);
  const date = new Date(time);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return undefined;
  }
  return time;
}

/**
 * 解析一份 CSV。
 *
 * 空文件、坏表头、`<SYMBOL>_History.csv` 变成 HTML 错误页都返回 undefined ——
 * 调用方据此折 `upstream-error`。只有表头没有数据行是合法的空序列。
 *
 * @param body - 响应体；非字符串（例如核心解析成了 JSON）视为形状不对。
 * @returns 文件顺序的行，或 undefined。
 */
export function parseCboeCsv(body: unknown): CboeRow[] | undefined {
  if (typeof body !== 'string') return undefined;
  const lines = body
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '');
  if (lines.length === 0) return undefined;

  const header = lines[0]!.split(',').map((cell) => cell.trim().toUpperCase());
  const ohlc = header.length === 5
    && header[0] === 'DATE'
    && header[1] === 'OPEN'
    && header[2] === 'HIGH'
    && header[3] === 'LOW'
    && header[4] === 'CLOSE';
  const closeOnly = header.length === 2 && header[0] === 'DATE' && header[1] !== '';
  if (!ohlc && !closeOnly) return undefined;

  const rows: CboeRow[] = [];
  for (const line of lines.slice(1)) {
    const cells = line.split(',');
    const time = parseCboeDate(cells[0]);
    if (time === undefined) continue;
    if (ohlc) {
      const open = numberOf(cells[1]);
      const high = numberOf(cells[2]);
      const low = numberOf(cells[3]);
      const close = numberOf(cells[4]);
      if (open === undefined || high === undefined || low === undefined || close === undefined) continue;
      rows.push({ time, open, high, low, close });
    } else {
      const close = numberOf(cells[1]);
      if (close === undefined) continue;
      rows.push({ time, open: close, high: close, low: close, close });
    }
  }

  // 有数据行却一行都认不出 = 上游改了列序或日期格式，不能当成「这天没有交易」。
  if (rows.length === 0 && lines.length > 1) return undefined;
  return rows;
}

/**
 * 升序并按日期去重，同一交易日保留**最后**出现的那条。
 * @param rows - 文件顺序的行。
 * @returns 升序、唯一的行。
 */
export function orderRows(rows: readonly CboeRow[]): CboeRow[] {
  const ordered = [...rows].sort((left, right) => left.time - right.time);
  const byTime = new Map<number, CboeRow>();
  for (const row of ordered) byTime.set(row.time, row);
  return [...byTime.values()];
}
