// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 郑商所三个文件的纯解析。
 *
 * 上游是 `|` 分隔、靠空格对齐列的纯文本：每行前面有标题行、表头行、`小计` 行，
 * 排名文件还按「品种 / 合约」分段。数值带千分位逗号，空单元格是空格。
 *
 * 编码只能按字节嗅探：2026 年的文件是 UTF-8（可能带 BOM），2017 年的**同一路径是 GBK
 * 而响应头写着 `charset=utf-8`**。先按 UTF-8 严格解码，失败再退 GBK。
 *
 * @module dsh-invest-provider-czce/host/parse
 */

import type { FuturesQuote, OptionQuote, OptionRight, RankEntry, RankKind, RankLevel } from '../shared/datasets.ts';

/** 数据面错误码。 */
export class CzceError extends Error {
  readonly code: 'bad-args' | 'not-covered' | 'rate-limited' | 'upstream-error';

  constructor(code: 'bad-args' | 'not-covered' | 'rate-limited' | 'upstream-error', message: string) {
    super(message);
    this.name = 'CzceError';
    this.code = code;
  }
}

/**
 * 解码：先严格 UTF-8，失败再 GBK。
 * @param bytes - 原始字节。
 * @returns 文本（去掉 BOM 与 `\r`）。
 */
export function decodeText(bytes: Uint8Array): string {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder('gbk').decode(bytes);
  }
  return text.replace(/^\uFEFF/, '');
}

/** 一行切成单元格：`|` 分隔、每格 trim；末尾空格列去掉。 */
function cellsOf(line: string): string[] {
  const cells = line.split('|').map((cell) => cell.trim());
  while (cells.length > 0 && cells[cells.length - 1] === '') cells.pop();
  return cells;
}

/** 数值：去千分位逗号；空串 / 缺失是 undefined，不是 0。 */
export function numOf(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const text = value.replaceAll(',', '').trim();
  if (text === '' || text === '-' || text === '--') return undefined;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/** 文件标题里的日期（`…(2026-11-27)`）。 */
export function titleDateOf(text: string): string | undefined {
  const match = /\((\d{4}-\d{2}-\d{2})\)/.exec(text);
  return match?.[1];
}

/** 期货合约：品种 + 三位或四位年月。 */
const FUTURES_CODE = /^([A-Z]{1,3})(\d{3,4})$/;

/** 期权合约：品种 + 年月 + 方向 + 行权价。 */
const OPTION_CODE = /^([A-Z]{1,3})(\d{3,4})([CP])(\d+(?:\.\d+)?)$/;

/** 不是数据的行（标题、表头、小计）。 */
function isDecoration(cells: readonly string[]): boolean {
  const first = cells[0] ?? '';
  return first === ''
    || first.startsWith('合约代码')
    || first.startsWith('小计')
    || first.startsWith('合计')
    || first.startsWith('名次');
}

/** 公共的价格 / 量列。 */
function columnsOf(cells: readonly string[]): {
  prevSettle?: number; open?: number; high?: number; low?: number; close?: number; settle?: number;
  volume?: number; openInterest?: number; openInterestChange?: number; turnover?: number;
} {
  const turnoverWan = numOf(cells[12]);
  return {
    prevSettle: numOf(cells[1]),
    open: numOf(cells[2]),
    high: numOf(cells[3]),
    low: numOf(cells[4]),
    close: numOf(cells[5]),
    settle: numOf(cells[6]),
    volume: numOf(cells[9]),
    openInterest: numOf(cells[10]),
    openInterestChange: numOf(cells[11]),
    turnover: turnoverWan === undefined ? undefined : turnoverWan * 10_000,
  };
}

/** 剔掉 `undefined` 的键，载荷键集合才稳定。 */
function compact<T extends object>(value: T): T {
  const out: Record<string, unknown> = {};
  for (const [key, one] of Object.entries(value)) {
    if (one !== undefined) out[key] = one;
  }
  return out as T;
}

/**
 * 拆期货日行情。
 * @param text - 已解码的全文。
 * @returns 期货行。
 * @throws CzceError `upstream-error` 当表头或行形状不认识。
 */
export function parseFuturesDaily(text: string): FuturesQuote[] {
  const lines = text.split('\n');
  const header = lines.map((line) => cellsOf(line)).find((cells) => (cells[0] ?? '').startsWith('合约代码'));
  if (header === undefined) {
    throw new CzceError('upstream-error', '郑商所期货日行情没有表头，不能按原列序解析。');
  }
  if (header.length < 13 || !(header[9] ?? '').startsWith('成交量') || !(header[12] ?? '').startsWith('成交额')) {
    throw new CzceError('upstream-error', '郑商所期货日行情表头变了，不能按原列序解析。');
  }

  const rows: FuturesQuote[] = [];
  for (const line of lines) {
    const cells = cellsOf(line);
    if (isDecoration(cells)) continue;
    const code = cells[0] ?? '';
    const match = FUTURES_CODE.exec(code);
    if (match === null) continue;
    rows.push({
      symbol: code,
      product: match[1] ?? '',
      deliveryMonth: match[2] ?? '',
      ...compact(columnsOf(cells)),
    });
  }
  return rows;
}

/**
 * 拆期权日行情。
 * @param text - 已解码的全文。
 * @returns 期权行。
 * @throws CzceError `upstream-error` 当表头变了。
 */
export function parseOptionDaily(text: string): OptionQuote[] {
  const lines = text.split('\n');
  const header = lines.map((line) => cellsOf(line)).find((cells) => (cells[0] ?? '').startsWith('合约代码'));
  if (header === undefined) {
    throw new CzceError('upstream-error', '郑商所期权日行情没有表头，不能按原列序解析。');
  }
  // 期权表比期货多三列：DELTA / 隐含波动率 / 行权量。
  if ((header[13] ?? '') !== 'DELTA' || !(header[14] ?? '').includes('隐含波动率')) {
    throw new CzceError('upstream-error', '郑商所期权日行情表头变了，不能按原列序解析。');
  }

  const rows: OptionQuote[] = [];
  for (const line of lines) {
    const cells = cellsOf(line);
    if (isDecoration(cells)) continue;
    const code = cells[0] ?? '';
    const match = OPTION_CODE.exec(code);
    if (match === null) continue;
    const product = match[1] ?? '';
    const right: OptionRight = match[3] === 'P' ? 'put' : 'call';
    rows.push({
      symbol: code,
      product,
      underlying: `${product}${match[2] ?? ''}`,
      right,
      strike: Number(match[4] ?? '0'),
      ...compact({
        ...columnsOf(cells),
        delta: numOf(cells[13]),
        impliedVolatility: numOf(cells[14]),
      }),
    });
  }
  return rows;
}

/** 品种分段行：`品种：苹果AP              日期：2026-11-27`。 */
const PRODUCT_LINE = /^品种：\s*(.*?)\s*日期：/;

/** 合约分段行：`合约：AP612              日期：2026-11-27`。 */
const CONTRACT_LINE = /^合约：\s*([A-Z]{1,3}\d{3,4})/;

/** 排名行的三个口径（列偏移：会员 / 值 / 增减）。 */
const RANK_COLUMNS: Readonly<Record<RankKind, readonly [number, number, number]>> = {
  volume: [1, 2, 3],
  long: [4, 5, 6],
  short: [7, 8, 9],
};

/**
 * 拆持仓排名。
 *
 * 文件按分段组织：`品种：苹果AP` 之下先给一段品种合计排名，再给若干 `合约：AP612` 的
 * 合约排名，每段 20 名 + 一行合计。分段之间的行顺序就是粒度来源，不能只看行本身。
 *
 * @param text - 已解码的全文。
 * @returns 排名行（按文件顺序）。
 * @throws CzceError `upstream-error` 当分段或行形状不认识。
 */
export function parseRank(text: string): RankEntry[] {
  const rows: RankEntry[] = [];
  let level: RankLevel | undefined;
  let symbol = '';
  let product = '';
  for (const line of text.split('\n')) {
    const productMatch = PRODUCT_LINE.exec(line.trim());
    if (productMatch !== null) {
      level = 'product';
      const label = productMatch[1] ?? '';
      product = /[A-Z]+$/.exec(label)?.[0] ?? '';
      symbol = product;
      if (product === '') {
        throw new CzceError('upstream-error', `郑商所排名里的品种行认不出代码：${line.slice(0, 40)}`);
      }
      continue;
    }
    const contractMatch = CONTRACT_LINE.exec(line.trim());
    if (contractMatch !== null) {
      level = 'contract';
      symbol = contractMatch[1] ?? '';
      product = /^[A-Z]+/.exec(symbol)?.[0] ?? '';
      continue;
    }
    const cells = cellsOf(line);
    if (isDecoration(cells)) continue;
    const rank = numOf(cells[0]);
    if (rank === undefined || !Number.isInteger(rank) || rank < 1) continue;
    if (level === undefined) {
      throw new CzceError('upstream-error', '郑商所排名在分段标记之前就出现了数据行。');
    }
    for (const kind of ['volume', 'long', 'short'] as const) {
      const [memberAt, valueAt, changeAt] = RANK_COLUMNS[kind];
      const member = (cells[memberAt] ?? '').trim();
      const value = numOf(cells[valueAt]);
      const change = numOf(cells[changeAt]);
      if (member === '' || value === undefined) continue;
      rows.push({
        symbol,
        product,
        level,
        kind,
        rank,
        member,
        value,
        ...(change === undefined ? {} : { change }),
      });
    }
  }
  return rows;
}
