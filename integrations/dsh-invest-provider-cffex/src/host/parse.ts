/**
 * 中金所三个文件（日行情 CSV / 排名 CSV）的纯解析。
 *
 * 上游是 GBK 编码、无 BOM 的 CSV；数值列里空值是空串或 `--`，不是 0。
 * 这里不碰网络：字节 → 文本 → 行对象，`datasets.ts` 负责取数与错误分类。
 *
 * @module dsh-invest-provider-cffex/host/parse
 */

import type { FuturesQuote, OptionQuote, OptionRight, RankEntry, RankKind } from '../shared/datasets.ts';

/** 数据面错误码（核心按 `code` 折成客户端错误码）。 */
export class CffexError extends Error {
  readonly code: 'bad-args' | 'not-covered' | 'rate-limited' | 'upstream-error';

  constructor(code: 'bad-args' | 'not-covered' | 'rate-limited' | 'upstream-error', message: string) {
    super(message);
    this.name = 'CffexError';
    this.code = code;
  }
}

/** 日行情 CSV 的表头。换了一列就整表不可信 —— 宁可报错，不要错列。 */
export const DAILY_HEADER = [
  '合约代码', '今开盘', '最高价', '最低价', '成交量', '成交金额',
  '持仓量', '持仓变化', '今收盘', '今结算', '前结算', '涨跌1', '涨跌2', 'Delta',
] as const;

/** 期货合约：品种 + 交割年月。 */
const FUTURES_CODE = /^([A-Z]{1,3})(\d{3,4})$/;

/** 期权合约：品种 + 交割年月 + 方向 + 行权价。 */
const OPTION_CODE = /^([A-Z]{1,3})(\d{3,4})-([CP])-(\d+(?:\.\d+)?)$/;

/** 汇总行不参与解析（上游在每段末尾给一行「小计」）。 */
const SUMMARY_LABELS = new Set(['小计', '合计', '总计', '']);

/** GBK 解码。Node 的 `TextDecoder` 只有在 full-icu 构建里认 `gbk`。 */
export function decodeGbk(bytes: Uint8Array): string {
  return new TextDecoder('gbk').decode(bytes);
}

/** 非交易日 / 未发布时上游 302 到 `error_404.html`，跟随重定向后拿到的就是一页 HTML。 */
export function isHtml(text: string): boolean {
  const head = text.trimStart().slice(0, 160).toLowerCase();
  return head.startsWith('<!doctype') || head.startsWith('<html');
}

/** 数值单元格：空串与 `--` 都是缺失，不是 0。 */
export function numOf(cell: string | undefined): number | undefined {
  if (cell === undefined) return undefined;
  const text = cell.trim();
  if (text === '' || text === '--' || text === '-') return undefined;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/** 按行切；去掉行尾 `\r` 与零宽 BOM。 */
function linesOf(text: string): string[] {
  return text.replace(/^\uFEFF/, '').split('\n').map((line) => line.replace(/\r$/, ''));
}

/** 一行的单元格。上游没有带引号的逗号，所以直接切；切完统一 trim。 */
function cellsOf(line: string): string[] {
  return line.split(',').map((cell) => cell.trim());
}

/**
 * 拆一份日行情 CSV。
 *
 * 期货与期权在**同一个文件**里（实测 2026-11-27：28 个期货 + 742 个期权 + 12 行小计），
 * 靠合约代码的形状分辨。两条正则都不匹配的行，只允许是汇总行 —— 别的都算格式变了。
 *
 * @param text - 已解码的 CSV。
 * @returns 期货与期权两组行（保持上游顺序）。
 * @throws CffexError `upstream-error` 当表头或行形状不认识。
 */
export function parseDailyCsv(text: string): { futures: FuturesQuote[]; options: OptionQuote[] } {
  if (isHtml(text)) throw new CffexError('not-covered', '中金所这一天没有日行情（非交易日或尚未发布）。');
  const lines = linesOf(text);
  const headerIndex = lines.findIndex((line) => line.trim() !== '');
  if (headerIndex < 0) {
    throw new CffexError('not-covered', '中金所这一天没有日行情（空文件）。');
  }
  const header = cellsOf(lines[headerIndex] ?? '');
  if (header.length !== DAILY_HEADER.length || header.some((cell, index) => cell !== DAILY_HEADER[index])) {
    throw new CffexError('upstream-error', '中金所日行情表头变了，不能按原列序解析。');
  }

  const futures: FuturesQuote[] = [];
  const options: OptionQuote[] = [];
  for (const line of lines.slice(headerIndex + 1)) {
    if (line.trim() === '') continue;
    const cells = cellsOf(line);
    const code = cells[0] ?? '';
    if (SUMMARY_LABELS.has(code)) continue;
    const asOption = OPTION_CODE.exec(code);
    if (asOption !== null) {
      options.push(optionOf(code, cells));
      continue;
    }
    if (FUTURES_CODE.test(code)) {
      futures.push(futuresOf(code, cells));
      continue;
    }
    throw new CffexError('upstream-error', `中金所日行情出现了不认识的合约代码「${code}」。`);
  }
  return { futures, options };
}

/** 价格与量的公共列（`合约代码` 之后 5–13 列）。 */
interface DailyColumns {
  readonly open?: number;
  readonly high?: number;
  readonly low?: number;
  readonly volume?: number;
  readonly turnover?: number;
  readonly openInterest?: number;
  readonly openInterestChange?: number;
  readonly close?: number;
  readonly settle?: number;
  readonly prevSettle?: number;
  readonly delta?: number;
}

/** 一次读完公共列；顺序与 {@link DAILY_HEADER} 一致。 */
function dailyColumns(cells: readonly string[]): DailyColumns {
  const turnoverWan = numOf(cells[5]);
  return {
    open: numOf(cells[1]),
    high: numOf(cells[2]),
    low: numOf(cells[3]),
    volume: numOf(cells[4]),
    turnover: turnoverWan === undefined ? undefined : turnoverWan * 10_000,
    openInterest: numOf(cells[6]),
    openInterestChange: numOf(cells[7]),
    close: numOf(cells[8]),
    settle: numOf(cells[9]),
    prevSettle: numOf(cells[10]),
    delta: numOf(cells[13]),
  };
}

/** 把 `undefined` 从对象里剔掉，载荷的键集合才稳定。 */
function compact<T extends object>(value: T): T {
  const out: Record<string, unknown> = {};
  for (const [key, one] of Object.entries(value)) {
    if (one !== undefined) out[key] = one;
  }
  return out as T;
}

/** 一行的期货。 */
function futuresOf(symbol: string, cells: readonly string[]): FuturesQuote {
  const match = FUTURES_CODE.exec(symbol);
  const columns = dailyColumns(cells);
  const { delta: _delta, ...rest } = columns;
  return {
    symbol,
    product: match?.[1] ?? '',
    deliveryMonth: match?.[2] ?? '',
    ...compact(rest),
  };
}

/** 一行的期权。 */
function optionOf(symbol: string, cells: readonly string[]): OptionQuote {
  const match = OPTION_CODE.exec(symbol);
  const columns = dailyColumns(cells);
  return {
    symbol,
    product: match?.[1] ?? '',
    underlying: `${match?.[1] ?? ''}${match?.[2] ?? ''}`,
    right: (match?.[3] === 'P' ? 'put' : 'call') satisfies OptionRight,
    strike: Number(match?.[4] ?? '0'),
    ...compact(columns),
  };
}

/**
 * 排名 CSV 的识别标记。
 *
 * 第 2 列的名字**两套**：期货文件写 `合约`，期权文件写 `合约系列`（实测 IO / MO / HO）。
 * 按一套校验会让期权排名整批变成 `upstream-error`，而那是正常数据。
 */
const RANK_SYMBOL_LEVEL: Readonly<Record<string, 'contract' | 'series'>> = {
  合约: 'contract',
  合约系列: 'series',
};
const RANK_HEADER_SECOND = ['', '', '', '会员简称', '成交量', '比上一交易日增减'];

/** 三个口径在行里的起始列（0 起）：成交量 3、持买单 6、持卖单 9。 */
const RANK_KINDS: readonly RankKind[] = ['volume', 'long', 'short'];

/** 每个口径的「会员 / 数值 / 增减」列偏移。 */
const RANK_COLUMNS: Readonly<Record<RankKind, readonly [number, number, number]>> = {
  volume: [3, 4, 5],
  long: [6, 7, 8],
  short: [9, 10, 11],
};

/**
 * 拆一份排名 CSV。
 *
 * 上游一行装三个口径（成交量 / 持买单 / 持卖单），每段各 20 名。这里**摊平**成
 * 「一行 = 一个合约（期货）或合约系列（期权）在一个口径下的一个名次」：三个口径的第 N 名不是同一个会员，
 * 挤在一行里会让读者以为是同一个人。
 *
 * @param text - 已解码的 CSV。
 * @param product - 请求的品种（写进每一行）。
 * @returns 排名行（按口径、名次的顺序）。
 * @throws CffexError `upstream-error` 当表头或行形状不认识。
 */
export function parseRankCsv(text: string, product: string): RankEntry[] {
  if (isHtml(text)) throw new CffexError('not-covered', `中金所 ${product} 这一天没有持仓排名。`);
  const lines = linesOf(text).filter((line) => line.trim() !== '');
  const first = cellsOf(lines[0] ?? '');
  const second = cellsOf(lines[1] ?? '');
  const level = RANK_SYMBOL_LEVEL[first[1] ?? ''];
  if (
    level === undefined
    || first[0] !== '交易日'
    || first[2] !== '排名'
    || !RANK_HEADER_SECOND.every((cell, index) => cell === undefined || second[index] === cell)
  ) {
    throw new CffexError('upstream-error', '中金所持仓排名表头变了，不能按原列序解析。');
  }

  const rows: RankEntry[] = [];
  for (const line of lines.slice(2)) {
    const cells = cellsOf(line);
    const symbol = cells[1] ?? '';
    const rank = numOf(cells[2]);
    if (symbol === '' || rank === undefined) continue;
    const date = cells[0] ?? '';
    if (!/^\d{8}$/.test(date)) {
      throw new CffexError('upstream-error', `中金所持仓排名出现了不认识的交易日「${date}」。`);
    }
    for (const kind of RANK_KINDS) {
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

/** 排名文件里出现过的交易日（`YYYYMMDD`）；三处不一致时用来判上游串日。 */
export function rankDayOf(text: string): string | undefined {
  for (const line of linesOf(text)) {
    const cells = cellsOf(line);
    if (/^\d{8}$/.test(cells[0] ?? '')) return cells[0];
  }
  return undefined;
}
