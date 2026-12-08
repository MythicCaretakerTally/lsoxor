// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 港交所 `data_tab_daily_YYYYMMDDc.js` 的纯解析。
 *
 * 上游不是 JSON：文件是 `tabData = [ ... ]`（JS 字面量，偶尔带 BOM、末尾没有分号），
 * 所以先剥壳再按 JSON 解析。这里不碰网络：文本 → 北向载荷，`northbound.ts` 负责取数。
 *
 * @module dsh-invest-provider-hkex/host/parse
 */

import {
  QUOTA_BALANCE_PLACEHOLDER,
  type NorthboundActiveStock,
  type NorthboundMarket,
  type NorthboundPayload,
} from '../shared/northbound.ts';
import type {
  SouthboundActiveStock,
  SouthboundMarket,
  SouthboundPayload,
} from '../shared/southbound.ts';

/** 数据面错误码（核心按 `code` 折成客户端错误码）。 */
export class HkexError extends Error {
  readonly code: 'bad-args' | 'not-covered' | 'rate-limited' | 'upstream-error';

  constructor(code: 'bad-args' | 'not-covered' | 'rate-limited' | 'upstream-error', message: string) {
    super(message);
    this.name = 'HkexError';
    this.code = code;
  }
}

/** 汇总表的表头。上游换列就整表不可信 —— 宁可报错，不要错列。 */
export const TURNOVER_HEADER = ['Total Turnover', 'Total Trade Count', 'DQB', 'ETF Turnover'] as const;

/** 十大成交活跃股的表头。 */
export const TOP_ACTIVE_HEADER = ['Rank', 'Stock Code', 'Stock Name', 'Total Turnover'] as const;

/** 南向汇总表的表头：比北向多买/卖两列与它们的笔数，没有额度余额。 */
export const SOUTHBOUND_SUMMARY_HEADER = [
  'Total Turnover', 'Buy Turnover', 'Sell Turnover',
  'Total Trade Count', 'Buy Trade Count', 'Sell Trade Count', 'ETF Turnover',
] as const;

/** 南向活跃股的表头：比北向多买/卖两列。 */
export const SOUTHBOUND_ACTIVE_HEADER = [
  'Rank', 'Stock Code', 'Stock Name', 'Buy Turnover', 'Sell Turnover', 'Total Turnover',
] as const;

/** `YYYY-MM-DD`。 */
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** 普通对象（上游 JSON 里的 `{...}`）。 */
type Fields = Readonly<Record<string, unknown>>;

/** 结构判断。 */
function isFields(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 数值单元格：千分位逗号要剥；空串与 `-` 是缺失，不是 0。 */
export function numOf(cell: string | undefined): number | undefined {
  if (cell === undefined) return undefined;
  const text = cell.replaceAll(',', '').trim();
  if (text === '' || text === '-') return undefined;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/** 名称单元格：上游用全角空格补齐，`-` 表示没有。 */
function nameOf(cell: string | undefined): string | undefined {
  const text = (cell ?? '').trim();
  return text === '' || text === '-' ? undefined : text;
}

/** 表头（`schema` 只有一行）；不是「一行字符串」就返回 undefined。 */
function headersOf(table: Fields): string[] | undefined {
  const schema = table['schema'];
  if (!Array.isArray(schema)) return undefined;
  const first: unknown = schema[0];
  if (!Array.isArray(first)) return undefined;
  const headers: string[] = [];
  for (const cell of first) {
    if (typeof cell !== 'string') return undefined;
    headers.push(cell);
  }
  return headers;
}

/** 表格的行：每个 `tr` 的 `td` 摊平成一格列表。 */
function rowsOf(table: Fields): string[][] | undefined {
  const tr = table['tr'];
  if (!Array.isArray(tr)) return undefined;
  const rows: string[][] = [];
  for (const row of tr) {
    if (!isFields(row)) return undefined;
    const td = row['td'];
    if (!Array.isArray(td)) return undefined;
    const cells: string[] = [];
    for (const cell of td) {
      if (!Array.isArray(cell)) return undefined;
      for (const value of cell) {
        if (typeof value !== 'string') return undefined;
        cells.push(value);
      }
    }
    rows.push(cells);
  }
  return rows;
}

/** 表头是否与预期逐字相同。 */
function sameHeaders(headers: readonly string[], expected: readonly string[]): boolean {
  return headers.length === expected.length && headers.every((one, at) => one === expected[at]);
}

/**
 * 汇总表的值：**一行一格**，第 i 行是表头第 i 列（上游把这条表竖着存）。
 * @param table - 上游的表。
 * @param headers - 已校验的表头。
 * @returns 列名 → 原始单元格；行数或行长不对时 undefined。
 */
function columnValuesOf(table: Fields, headers: readonly string[]): Record<string, string> | undefined {
  const rows = rowsOf(table);
  if (rows === undefined || rows.length !== headers.length) return undefined;
  const values: Record<string, string> = {};
  for (const [at, header] of headers.entries()) {
    const row = rows[at];
    if (row === undefined || row.length !== 1) return undefined;
    values[header] = row[0] ?? '';
  }
  return values;
}

/**
 * 十大成交活跃股：一行四格，按表头取列。
 * @param table - 上游的表。
 * @param market - 所属通道，写进每一行。
 * @returns 有数据的行；行形状不认识时 undefined。
 */
function activeRowsOf(table: Fields, market: string): NorthboundActiveStock[] | undefined {
  const rows = rowsOf(table);
  if (rows === undefined) return undefined;
  const out: NorthboundActiveStock[] = [];
  for (const cells of rows) {
    if (cells.length !== TOP_ACTIVE_HEADER.length) return undefined;
    const rank = numOf(cells[0]);
    const code = (cells[1] ?? '').trim();
    const name = nameOf(cells[2]);
    const turnover = numOf(cells[3]);
    if (rank === undefined || code === '' || code === '-' || name === undefined || turnover === undefined) continue;
    out.push({ market, rank, code, name, turnover });
  }
  return out;
}

/**
 * 剥掉 `tabData = ` 外壳。
 *
 * 上游文件形如 `tabData = [ ... ]`：前面偶有 BOM，后面没有分号。剥完仍是 JS
 * 字面量里最接近 JSON 的那部分，所以直接交给 `JSON.parse`；解析不了就是结构变了，
 * 不猜。
 * @param text - 上游原始文本。
 * @returns 行数组。
 * @throws HkexError `upstream-error` 当外壳或 JSON 不认识。
 */
export function parseTabData(text: string): unknown[] {
  const body = text.trim();
  const match = /^tabData\s*=\s*/.exec(body);
  if (match === null) {
    throw new HkexError('upstream-error', '港交所文件不再以 `tabData = ` 开头，结构变了。');
  }
  // 分号可有可无；去掉它不影响其余字节。
  const json = body.slice(match[0].length).replace(/;\s*$/, '');
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new HkexError('upstream-error', '港交所的 tabData 不是可解析的 JSON 字面量，结构变了。');
  }
  if (!Array.isArray(parsed)) {
    throw new HkexError('upstream-error', '港交所的 tabData 不是数组，结构变了。');
  }
  return parsed;
}

/**
 * 解析一天的北向表。
 *
 * 上游一天有四个市场块（沪股通 / 深股通 / 港股通沪 / 港股通深）；本包只要
 * `* Northbound`。周末没有文件；另一些假日文件存在，但每个块的 `tradingDay` 是 0、
 * 整表写 `-`，这种日子返回 undefined，让调用方继续往回找。
 *
 * @param text - 上游原始文本。
 * @returns 北向载荷；这一天不是交易日 / 没有北向块时 undefined。
 * @throws HkexError `upstream-error` 当结构或表头不认识。
 */
export function parseNorthbound(text: string): NorthboundPayload | undefined {
  const entries = parseTabData(text);
  const markets: NorthboundMarket[] = [];
  const topActive: NorthboundActiveStock[] = [];
  let date: string | undefined;

  for (const entry of entries) {
    if (!isFields(entry)) {
      throw new HkexError('upstream-error', '港交所 tabData 里出现了不是对象的一行。');
    }
    const market: unknown = entry['market'];
    if (typeof market !== 'string' || !market.endsWith('Northbound')) continue;
    const tradingDay: unknown = entry['tradingDay'];
    if (tradingDay === 0) continue; // 假日文件：整表写 `-`
    if (tradingDay !== 1) {
      throw new HkexError('upstream-error', `港交所 ${market} 的 tradingDay 不是 0/1（${String(tradingDay)}）。`);
    }
    const day: unknown = entry['date'];
    if (typeof day !== 'string' || !ISO_DAY.test(day)) {
      throw new HkexError('upstream-error', `港交所 ${market} 的交易日不是 YYYY-MM-DD（${String(day)}）。`);
    }
    if (date !== undefined && date !== day) {
      throw new HkexError('upstream-error', `港交所同一天里出现了两个交易日：${date} 与 ${day}。`);
    }
    date = day;

    const content: unknown = entry['content'];
    if (!Array.isArray(content)) {
      throw new HkexError('upstream-error', `港交所 ${market} 的 content 不是数组。`);
    }
    let summary: Record<string, string> | undefined;
    let active: NorthboundActiveStock[] | undefined;
    for (const item of content) {
      if (!isFields(item)) {
        throw new HkexError('upstream-error', `港交所 ${market} 的内容块不是对象。`);
      }
      const table: unknown = item['table'];
      if (!isFields(table)) {
        throw new HkexError('upstream-error', `港交所 ${market} 的内容块没有 table。`);
      }
      const headers = headersOf(table);
      if (headers === undefined) {
        throw new HkexError('upstream-error', `港交所 ${market} 的表没有表头。`);
      }
      if (sameHeaders(headers, TURNOVER_HEADER)) {
        summary = columnValuesOf(table, TURNOVER_HEADER);
        if (summary === undefined) {
          throw new HkexError('upstream-error', `港交所 ${market} 的成交额表行数不对，结构变了。`);
        }
      } else if (sameHeaders(headers, TOP_ACTIVE_HEADER)) {
        active = activeRowsOf(table, market);
        if (active === undefined) {
          throw new HkexError('upstream-error', `港交所 ${market} 的活跃股表行形状不对，结构变了。`);
        }
      }
    }
    if (summary === undefined) {
      throw new HkexError('upstream-error', `港交所 ${market} 的交易日缺成交额表，结构变了。`);
    }

    const turnoverMn = numOf(summary['Total Turnover']);
    if (turnoverMn === undefined) {
      throw new HkexError('upstream-error', `港交所 ${market} 的 Total Turnover 不是数字。`);
    }
    const tradeCount = numOf(summary['Total Trade Count']);
    const quotaMn = numOf(summary['DQB']);
    const etfMn = numOf(summary['ETF Turnover']);
    markets.push({
      market,
      turnover: Math.round(turnoverMn * 1e6),
      ...(tradeCount === undefined ? {} : { tradeCount }),
      ...(quotaMn === undefined || quotaMn === QUOTA_BALANCE_PLACEHOLDER
        ? {}
        : { quotaBalance: Math.round(quotaMn * 1e6) }),
      ...(etfMn === undefined ? {} : { etfTurnover: Math.round(etfMn * 1e6) }),
    });
    if (active === undefined) {
      throw new HkexError('upstream-error', `港交所 ${market} 的交易日缺十大活跃股表，结构变了。`);
    }
    topActive.push(...active);
  }

  if (date === undefined) return undefined;
  return { date, markets, topActive };
}

/**
 * 南向活跃股：一行六格（名次 / 代码 / 名称 / 买 / 卖 / 合计）。
 * @param table - 上游的表。
 * @param market - 所属通道。
 * @returns 行；形状不认识时 undefined。
 */
function southboundActiveRowsOf(table: Fields, market: string): SouthboundActiveStock[] | undefined {
  const rows = rowsOf(table);
  if (rows === undefined) return undefined;
  const out: SouthboundActiveStock[] = [];
  for (const cells of rows) {
    if (cells.length !== SOUTHBOUND_ACTIVE_HEADER.length) return undefined;
    const rank = numOf(cells[0]);
    const code = (cells[1] ?? '').trim();
    const name = nameOf(cells[2]);
    const buy = numOf(cells[3]);
    const sell = numOf(cells[4]);
    const total = numOf(cells[5]);
    if (rank === undefined || code === '' || code === '-' || name === undefined || total === undefined) continue;
    // 活跃股表是**绝对金额**（与北向同一口径）；只有汇总表才是「百万元」。
    out.push({
      market,
      rank,
      code,
      name,
      ...(buy === undefined ? {} : { buyTurnover: buy }),
      ...(sell === undefined ? {} : { sellTurnover: sell }),
      turnover: total,
    });
  }
  return out;
}

/**
 * 解析一天的南向表。
 *
 * 与 {@link parseNorthbound} 读同一个文件、只取 `* Southbound` 两块。单位是**港元**
 * （上游百万元），不能与北向的人民币直接相加。假日文件 `tradingDay = 0`，返回
 * undefined 让调用方继续往回找。
 * @param text - 上游原始文本。
 * @returns 南向载荷；这一天不是交易日 / 没有南向块时 undefined。
 * @throws HkexError `upstream-error` 当结构或表头不认识。
 */
export function parseSouthbound(text: string): SouthboundPayload | undefined {
  const entries = parseTabData(text);
  const markets: SouthboundMarket[] = [];
  const topActive: SouthboundActiveStock[] = [];
  let date: string | undefined;

  for (const entry of entries) {
    if (!isFields(entry)) {
      throw new HkexError('upstream-error', '港交所 tabData 里出现了不是对象的一行。');
    }
    const market: unknown = entry['market'];
    if (typeof market !== 'string' || !market.endsWith('Southbound')) continue;
    const tradingDay: unknown = entry['tradingDay'];
    if (tradingDay === 0) continue;
    if (tradingDay !== 1) {
      throw new HkexError('upstream-error', `港交所 ${market} 的 tradingDay 不是 0/1（${String(tradingDay)}）。`);
    }
    const day: unknown = entry['date'];
    if (typeof day !== 'string' || !ISO_DAY.test(day)) {
      throw new HkexError('upstream-error', `港交所 ${market} 的交易日不是 YYYY-MM-DD（${String(day)}）。`);
    }
    if (date !== undefined && date !== day) {
      throw new HkexError('upstream-error', `港交所同一天里出现了两个交易日：${date} 与 ${day}。`);
    }
    date = day;

    const content: unknown = entry['content'];
    if (!Array.isArray(content)) {
      throw new HkexError('upstream-error', `港交所 ${market} 的 content 不是数组。`);
    }
    let summary: Record<string, string> | undefined;
    let active: SouthboundActiveStock[] | undefined;
    for (const item of content) {
      if (!isFields(item)) {
        throw new HkexError('upstream-error', `港交所 ${market} 的内容块不是对象。`);
      }
      const table: unknown = item['table'];
      if (!isFields(table)) {
        throw new HkexError('upstream-error', `港交所 ${market} 的内容块没有 table。`);
      }
      const headers = headersOf(table);
      if (headers === undefined) {
        throw new HkexError('upstream-error', `港交所 ${market} 的表没有表头。`);
      }
      if (sameHeaders(headers, SOUTHBOUND_SUMMARY_HEADER)) {
        summary = columnValuesOf(table, SOUTHBOUND_SUMMARY_HEADER);
        if (summary === undefined) {
          throw new HkexError('upstream-error', `港交所 ${market} 的成交额表行数不对，结构变了。`);
        }
      } else if (sameHeaders(headers, SOUTHBOUND_ACTIVE_HEADER)) {
        active = southboundActiveRowsOf(table, market);
        if (active === undefined) {
          throw new HkexError('upstream-error', `港交所 ${market} 的活跃股表行形状不对，结构变了。`);
        }
      }
    }
    if (summary === undefined) {
      throw new HkexError('upstream-error', `港交所 ${market} 的交易日缺成交额表，结构变了。`);
    }

    const million = (cell: string | undefined, what: string): number | undefined => {
      const value = numOf(cell);
      if (value === undefined && cell !== undefined && cell.trim() !== '' && cell.trim() !== '-') {
        throw new HkexError('upstream-error', `港交所 ${market} 的 ${what} 不是数字。`);
      }
      return value === undefined ? undefined : Math.round(value * 1e6);
    };
    const turnover = million(summary['Total Turnover'], 'Total Turnover');
    if (turnover === undefined) {
      throw new HkexError('upstream-error', `港交所 ${market} 的 Total Turnover 不是数字。`);
    }
    const buy = million(summary['Buy Turnover'], 'Buy Turnover');
    const sell = million(summary['Sell Turnover'], 'Sell Turnover');
    const tradeCount = numOf(summary['Total Trade Count']);
    const buyCount = numOf(summary['Buy Trade Count']);
    const sellCount = numOf(summary['Sell Trade Count']);
    const etf = million(summary['ETF Turnover'], 'ETF Turnover');
    markets.push({
      market,
      turnover,
      ...(buy === undefined ? {} : { buyTurnover: buy }),
      ...(sell === undefined ? {} : { sellTurnover: sell }),
      ...(tradeCount === undefined ? {} : { tradeCount }),
      ...(buyCount === undefined ? {} : { buyTradeCount: buyCount }),
      ...(sellCount === undefined ? {} : { sellTradeCount: sellCount }),
      ...(etf === undefined ? {} : { etfTurnover: etf }),
    });
    if (active === undefined) {
      throw new HkexError('upstream-error', `港交所 ${market} 的交易日缺十大活跃股表，结构变了。`);
    }
    topActive.push(...active);
  }

  if (date === undefined) return undefined;
  return { date, markets, topActive };
}
