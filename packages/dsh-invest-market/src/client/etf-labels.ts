// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * ETF 资料的展示文案：上游代码 → 本地化标签。
 *
 * 上游 `fundSecondLevel` 给的是 `company` / `hybrid` / `bond` / `QDII` / `reit` /
 * `fof` / `commodity`，直接画在界面上是代码而不是人话。交易所代码同样。
 * 不认识的代码原样返回 —— 宁可露出一个英文代码，也不要吞掉一条资料。
 *
 * @module dsh-invest-market/client/etf-labels
 */

import type { DictKey, Translate } from './i18n.ts';

/** 基金二级分类 → 字典 key。 */
const FUND_TYPE_KEYS: Readonly<Record<string, DictKey>> = {
  company: 'etf.profile.type.company',
  hybrid: 'etf.profile.type.hybrid',
  bond: 'etf.profile.type.bond',
  commodity: 'etf.profile.type.commodity',
  reit: 'etf.profile.type.reit',
  fof: 'etf.profile.type.fof',
};

/** 交易所代码 → 字典 key。 */
const EXCHANGE_KEYS: Readonly<Record<string, DictKey>> = {
  sh: 'etf.profile.exchange.sh',
  sz: 'etf.profile.exchange.sz',
  jj: 'etf.profile.exchange.otc',
};

/**
 * 基金类型。
 * @param t - 翻译函数。
 * @param fundType - 上游代码。
 * @returns 本地化标签；未知代码原样返回。
 */
export function fundTypeLabel(t: Translate, fundType: string | undefined): string | undefined {
  if (fundType === undefined || fundType === '') return undefined;
  const key = FUND_TYPE_KEYS[fundType.toLowerCase()];
  return key === undefined ? fundType : t(key);
}

/**
 * 交易所。
 * @param t - 翻译函数。
 * @param exchange - 上游代码（`sh` / `sz` / `jj`）。
 * @returns 本地化标签；未知代码转大写返回。
 */
export function exchangeLabel(t: Translate, exchange: string | undefined): string | undefined {
  if (exchange === undefined || exchange === '') return undefined;
  const key = EXCHANGE_KEYS[exchange.toLowerCase()];
  return key === undefined ? exchange.toUpperCase() : t(key);
}
