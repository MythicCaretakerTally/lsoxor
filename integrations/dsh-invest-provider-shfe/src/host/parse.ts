/**
 * 上期所三个文件（日行情 / 期权 / 持仓排名的 JSON）的纯解析。
 *
 * 三个文件都混着**上期能源**的品种；`keep` 决定这个包保留哪一半（shfe 剔除、ine 保留）。
 * 文件里的汇总行（`PRODUCTID: "总计"`、`PRODUCTCLASS: "6"` 的 TAS、`RANK <= 0` 与
 * `RANK = 999`）都不是合约，解析时丢掉。
 *
 * @module dsh-invest-provider-shfe/host/parse
 */

import type { OptionQuote, OptionRight, RankEntry, RankKind, FuturesQuote } from '../shared/datasets.ts';
import { INE_PRODUCTS } from '../shared/datasets.ts';

/** 数据面错误码。 */
export class ShfeError extends Error {
  readonly code: 'bad-args' | 'not-covered' | 'rate-limited' | 'upstream-error';

  constructor(code: 'bad-args' | 'not-covered' | 'rate-limited' | 'upstream-error', message: string) {
    super(message);
    this.name = 'ShfeError';
    this.code = code;
  }
}

/** 这个包保留哪一半。 */
export type Side = 'shfe' | 'ine';

/** 对象但不是数组。 */
function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** 数值：空串 / 缺失都是 undefined，不是 0。 */
export function numOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/** 非空字符串。 */
export function textOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

/** 取 `o_curinstrument` / `o_cursor` 这类数组；缺了就是上游形状变了。 */
function rowsOf(body: unknown, key: string): readonly Record<string, unknown>[] {
  const root = recordOf(body);
  const rows = root?.[key];
  if (!Array.isArray(rows)) {
    throw new ShfeError('upstream-error', `上期所响应里没有 ${key} 数组，接口可能已变。`);
  }
  return rows.map((row) => recordOf(row) ?? {});
}

/** 上游的 `report_date`（`YYYYMMDD`）。 */
export function reportDayOf(body: unknown): string | undefined {
  const root = recordOf(body);
  const value = root?.['report_date'];
  return typeof value === 'string' && /^\d{8}$/.test(value) ? value : undefined;
}

/** 这一行归哪一边。 */
function sideOf(product: string): Side {
  return (INE_PRODUCTS as readonly string[]).includes(product) ? 'ine' : 'shfe';
}

/** 全字段的 `undefined` 剔除，载荷键集合才稳定。 */
function compact<T extends object>(value: T): T {
  const out: Record<string, unknown> = {};
  for (const [key, one] of Object.entries(value)) {
    if (one !== undefined) out[key] = one;
  }
  return out as T;
}

/** 期货 / 期权行共有的数量列。 */
function quoteColumns(row: Record<string, unknown>): {
  open?: number; high?: number; low?: number; close?: number; settle?: number; prevSettle?: number;
  volume?: number; openInterest?: number; openInterestChange?: number; turnover?: number;
} {
  const turnoverWan = numOf(row['TURNOVER']);
  return {
    open: numOf(row['OPENPRICE']),
    high: numOf(row['HIGHESTPRICE']),
    low: numOf(row['LOWESTPRICE']),
    close: numOf(row['CLOSEPRICE']),
    settle: numOf(row['SETTLEMENTPRICE']),
    prevSettle: numOf(row['PRESETTLEMENTPRICE']),
    volume: numOf(row['VOLUME']),
    openInterest: numOf(row['OPENINTEREST']),
    openInterestChange: numOf(row['OPENINTERESTCHG']),
    turnover: turnoverWan === undefined ? undefined : turnoverWan * 10_000,
  };
}

/**
 * 拆期货日行情。
 * @param body - `future/dailydata/kx{ymd}.dat` 的 JSON。
 * @param side - 保留哪一半。
 * @returns 期货行；这一天还没发布时是空数组。
 * @throws ShfeError `upstream-error` 当形状不认识。
 */
export function parseDaily(body: unknown, side: Side): FuturesQuote[] {
  const out: FuturesQuote[] = [];
  for (const row of rowsOf(body, 'o_curinstrument')) {
    const product = textOf(row['PRODUCTGROUPID']);
    const month = textOf(row['DELIVERYMONTH']);
    // 汇总行：`总计` 没有品种，TAS（PRODUCTCLASS 6）不是可交割合约。
    if (product === undefined || month === undefined) continue;
    if (textOf(row['PRODUCTID']) === '总计') continue;
    if (textOf(row['PRODUCTCLASS']) === '6') continue;
    if (sideOf(product) !== side) continue;
    out.push({
      symbol: `${product}${month}`,
      product,
      deliveryMonth: month,
      ...compact(quoteColumns(row)),
    });
  }
  return out;
}

/** 期权合约代码：品种 + 交割年月 + 方向 + 行权价。 */
const OPTION_CODE = /^([a-z]+)(\d{4})([CP])(\d+(?:\.\d+)?)$/;

/**
 * 拆期权日行情。
 * @param body - `option/dailydata/kx{ymd}.dat` 的 JSON。
 * @param side - 保留哪一半。
 * @returns 期权行。
 * @throws ShfeError `upstream-error` 当形状不认识（含认不出的合约代码）。
 */
export function parseOptions(body: unknown, side: Side): OptionQuote[] {
  const out: OptionQuote[] = [];
  for (const row of rowsOf(body, 'o_curinstrument')) {
    const symbol = textOf(row['INSTRUMENTID']);
    if (symbol === undefined) continue;
    const match = OPTION_CODE.exec(symbol);
    if (match === null) continue;
    const product = match[1] ?? '';
    if (sideOf(product) !== side) continue;
    const right: OptionRight = match[3] === 'P' ? 'put' : 'call';
    out.push({
      symbol,
      product,
      underlying: textOf(row['UNDERLYINGINSTRID']) ?? `${product}${match[2] ?? ''}`,
      right,
      strike: Number(match[4] ?? '0'),
      ...compact({
        ...quoteColumns(row),
        delta: numOf(row['DELTA']),
      }),
    });
  }
  return out;
}

/** 三个口径在 `PARTICIPANTABBR*` / `CJ*` 上的列名。 */
const RANK_COLUMNS: Readonly<Record<RankKind, { readonly member: string; readonly value: string; readonly change: string }>> = {
  volume: { member: 'PARTICIPANTABBR1', value: 'CJ1', change: 'CJ1_CHG' },
  long: { member: 'PARTICIPANTABBR2', value: 'CJ2', change: 'CJ2_CHG' },
  short: { member: 'PARTICIPANTABBR3', value: 'CJ3', change: 'CJ3_CHG' },
};

/**
 * 拆持仓排名。
 *
 * 只保留名次 1–20：`RANK = -1` 是总计、`0` 是非期货公司会员、`999` 是合计行，
 * 三者的会员名都是空串或机构类别，混进排名会让「第一名」出现好几个。
 *
 * @param body - `future/dailydata/pm{ymd}.dat` 的 JSON。
 * @param side - 保留哪一半。
 * @returns 排名行。
 * @throws ShfeError `upstream-error` 当合约代码认不出。
 */
export function parseRank(body: unknown, side: Side): RankEntry[] {
  const out: RankEntry[] = [];
  for (const row of rowsOf(body, 'o_cursor')) {
    const rank = numOf(row['RANK']);
    if (rank === undefined || !Number.isInteger(rank) || rank < 1 || rank > 20) continue;
    const instrument = textOf(row['INSTRUMENTID']);
    if (instrument === undefined) continue;
    const aggregate = instrument.endsWith('all');
    const product = aggregate ? instrument.slice(0, -3) : instrument.replace(/\d+$/, '');
    if (product === '' || sideOf(product) !== side) continue;
    const level = aggregate ? 'product' : 'contract';
    const symbol = aggregate ? product : instrument;
    for (const kind of ['volume', 'long', 'short'] as const) {
      const columns = RANK_COLUMNS[kind];
      const member = textOf(row[columns.member]);
      const value = numOf(row[columns.value]);
      const change = numOf(row[columns.change]);
      if (member === undefined || value === undefined) continue;
      out.push({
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
  return out;
}
