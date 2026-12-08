// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 分红的行解析（公司分红与基金分红共用）。
 *
 * 三个市场给不同字段：A 股有送转与税前总额、美股有每股股息与除息日、港股常常只有
 * 一句中文说明（`末期息HKD 5.30`）加一个可能为 0 的 `dividend`。所以这一层只做
 * 「有就带上」，不把缺的字段补成 0 —— 港股那些 0 股息的记录是真实存在的（「无股息」）。
 *
 * @module dsh-invest-provider-lixinger/host/dividend
 */

import type { DividendRow } from '../shared/dataset.ts';
import { dateOf, isRecord, numberOf, textOf } from './parse.ts';

/**
 * 一条分红记录。
 * @param value - 上游 `data[]` 的一项。
 * @returns 行；缺日期时 undefined。
 */
export function dividendRowOf(value: unknown): DividendRow | undefined {
  if (!isRecord(value)) return undefined;
  const date = dateOf(value['date']);
  if (date === undefined) return undefined;
  const fsEndDate = dateOf(value['fsEndDate']);
  const registerDate = dateOf(value['registerDate']);
  const exDate = dateOf(value['exDate']);
  const paymentDate = dateOf(value['paymentDate']);
  const currency = textOf(value['currency']);
  const content = textOf(value['content']);
  const dividendPerShare = numberOf(value['dividend']);
  const dividendAmount = numberOf(value['dividendAmount']);
  const bonusSharesFromProfit = numberOf(value['bonusSharesFromProfit']);
  const bonusSharesFromCapitalReserve = numberOf(value['bonusSharesFromCapitalReserve']);
  return {
    date,
    ...(fsEndDate === undefined ? {} : { fsEndDate }),
    ...(registerDate === undefined ? {} : { registerDate }),
    ...(exDate === undefined ? {} : { exDate }),
    ...(paymentDate === undefined ? {} : { paymentDate }),
    ...(currency === undefined ? {} : { currency }),
    ...(dividendPerShare === undefined ? {} : { dividendPerShare }),
    ...(dividendAmount === undefined ? {} : { dividendAmount }),
    ...(bonusSharesFromProfit === undefined ? {} : { bonusSharesFromProfit }),
    ...(bonusSharesFromCapitalReserve === undefined ? {} : { bonusSharesFromCapitalReserve }),
    ...(content === undefined ? {} : { content }),
  };
}

/**
 * 把上游数组映射成行并按日期从新到旧。
 * @param data - 上游 `data`。
 * @returns 行数组；非数组时空数组。
 */
export function dividendRowsOf(data: unknown): DividendRow[] {
  if (!Array.isArray(data)) return [];
  return data
    .map(dividendRowOf)
    .filter((row): row is DividendRow => row !== undefined)
    .sort((a, b) => b.date.localeCompare(a.date));
}

/** 默认回溯年数。 */
export const DEFAULT_DIVIDEND_YEARS = 5;
/** 年数上限（10 年窗口是上游的硬上限）。 */
export const MAX_DIVIDEND_YEARS = 10;

/**
 * 回溯年数：缺省 5，夹在 1–10（上游的区间上限是 10 年）。
 * @param value - `ctx.params.years`。
 * @returns 整数年。
 */
export function yearsOf(value: unknown): number {
  const parsed = numberOf(value);
  if (parsed === undefined) return DEFAULT_DIVIDEND_YEARS;
  return Math.min(MAX_DIVIDEND_YEARS, Math.max(1, Math.round(parsed)));
}
