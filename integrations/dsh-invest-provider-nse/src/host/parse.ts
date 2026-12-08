// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * NSE 的 CSV → 目录行 / 日线 / 快照。
 *
 * 两份文件的表头都带前导空格(`"\u0020SYMBOL"`),公司名里也可能有逗号 —— 所以先
 * 把表头去空白,再用一个认引号的拆分器,不要 `split(',')`。
 *
 * @module dsh-invest-provider-nse/host/parse
 */

/** 一行 CSV。 */
export type CsvRow = Readonly<Record<string, string>>;

/** 全市场文件里的一个标的。 */
export interface BhavRow {
  readonly symbol: string;
  readonly series: string;
  readonly name?: string;
  readonly open?: number;
  readonly high?: number;
  readonly low?: number;
  readonly close?: number;
  readonly prevClose?: number;
  readonly volume?: number;
  readonly turnoverLacs?: number;
}

/** 名录里的一行。 */
export interface EquityRow {
  readonly symbol: string;
  readonly name: string;
  readonly series: string;
}

/**
 * 拆一行 CSV(认双引号包裹的字段)。
 * @param line - 一行文本。
 * @returns 字段数组。
 */
export function splitCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]!;
    if (quoted) {
      if (char === '"') {
        if (line[index + 1] === '"') {
          current += '"';
          index += 1;
        } else {
          quoted = false;
        }
        continue;
      }
      current += char;
      continue;
    }
    if (char === '"') {
      quoted = true;
      continue;
    }
    if (char === ',') {
      fields.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  fields.push(current);
  return fields;
}

/**
 * 把整份 CSV 拆成「表头 → 值」的行。
 * @param text - 文件原文。
 * @returns 行数组;表头去空白。
 */
export function csvRowsOf(text: string): CsvRow[] {
  const lines = text.split(/\r?\n/u).filter((line) => line.trim() !== '');
  const header = lines.shift();
  if (header === undefined) return [];
  const names = splitCsvLine(header).map((one) => one.trim());
  const rows: CsvRow[] = [];
  for (const line of lines) {
    const values = splitCsvLine(line);
    const row: Record<string, string> = {};
    for (const [index, name] of names.entries()) row[name] = (values[index] ?? '').trim();
    rows.push(row);
  }
  return rows;
}

/**
 * 读一个数值(容忍千分位与空)。
 * @param value - 原始文本。
 * @returns 有限数,或 undefined。
 */
export function numberOf(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const text = value.trim();
  if (text === '' || text === '-' || text === '--') return undefined;
  const parsed = Number.parseFloat(text.replaceAll(',', ''));
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * 解析上市名录。
 * @param text - `EQUITY_L.csv` 原文。
 * @returns 每只股票一行(同一代码多系列时保留先出现的)。
 */
export function equityRowsOf(text: string): EquityRow[] {
  const seen = new Set<string>();
  const rows: EquityRow[] = [];
  for (const row of csvRowsOf(text)) {
    const symbol = (row['SYMBOL'] ?? '').toUpperCase();
    const name = row['NAME OF COMPANY'] ?? '';
    const series = row['SERIES'] ?? '';
    if (symbol === '' || name === '' || seen.has(symbol)) continue;
    seen.add(symbol);
    rows.push({ symbol, name, series });
  }
  return rows;
}

/**
 * 解析某个交易日的全市场文件。
 * @param text - `sec_bhavdata_full_*.csv` 原文。
 * @returns 代码 → 行情;同一代码多系列时优先 `EQ`。
 */
export function bhavRowsOf(text: string): Map<string, BhavRow> {
  const picked = new Map<string, BhavRow>();
  for (const row of csvRowsOf(text)) {
    const symbol = (row['SYMBOL'] ?? '').toUpperCase();
    if (symbol === '') continue;
    const series = row['SERIES'] ?? '';
    const current = picked.get(symbol);
    if (current !== undefined && current.series === 'EQ') continue;
    const open = numberOf(row['OPEN_PRICE']);
    const high = numberOf(row['HIGH_PRICE']);
    const low = numberOf(row['LOW_PRICE']);
    const close = numberOf(row['CLOSE_PRICE']);
    const prevClose = numberOf(row['PREV_CLOSE']);
    const volume = numberOf(row['TTL_TRD_QNTY']);
    const turnoverLacs = numberOf(row['TURNOVER_LACS']);
    picked.set(symbol, {
      symbol,
      series,
      ...(open === undefined ? {} : { open }),
      ...(high === undefined ? {} : { high }),
      ...(low === undefined ? {} : { low }),
      ...(close === undefined ? {} : { close }),
      ...(prevClose === undefined ? {} : { prevClose }),
      ...(volume === undefined ? {} : { volume }),
      ...(turnoverLacs === undefined ? {} : { turnoverLacs }),
    });
  }
  return picked;
}
