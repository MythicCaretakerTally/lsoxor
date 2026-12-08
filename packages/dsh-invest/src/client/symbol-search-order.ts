/**
 * 标的搜索的跨交易所排序。
 *
 * 结果先按查询相关度分档（exact ticker/代码 > 前缀 > 包含 > 名称 > 场馆），
 * 同档按上游带下来的行情标量排：总市值 → 流通市值 → 成交额 → 成交量 → 最新价，
 * 某一行缺哪一档就落到下一档，全缺时按代码。A 股的特别处理/退市整理名
 * （`*ST` / `ST` / `PT` / `退`）垫到同档最后。加密仍按主流币名次。
 * 只做展示排序，不改变分组身份或候选字段。
 *
 * @module dsh-invest/client/symbol-search-order
 */

import { majorRankOfBase } from './market-majors.ts';

/** 市场 tab 的展示顺序；同时用作搜索结果的同档排序。 */
export const MARKET_ORDER = [
  'cn', 'hk', 'us', 'hkUs', 'jp', 'in', 'kr', 'tw', 'sg',
  'etf', 'index', 'futures', 'commodity', 'fx', 'crypto', 'prediction',
  'bond', 'fund', 'macro', 'equity', 'other',
] as const;

export type MarketOrderKey = (typeof MARKET_ORDER)[number];

/** 常见计价币：同一代码有多个交易对时，代表条目优先选它。 */
const QUOTE_PRIORITY: readonly string[] = ['USDT', 'USDC', 'USD', 'FDUSD', 'BUSD', 'TUSD', 'CNY', 'HKD', 'EUR', 'JPY'];

/** 搜索归一：大小写与分隔符（`BTC/USDT` 与 `BTCUSDT` 等价）。 */
export function foldSearchText(value: string): string {
  return value.trim().toUpperCase().replace(/[\s/\-_.:]+/gu, '');
}

export interface SymbolOrderEntry {
  readonly ticker: string;
  readonly base: string;
  readonly venueLabel: string;
  readonly quote?: string;
  readonly name?: string;
  readonly type?: string;
  readonly sourceAssetClass?: string;
  readonly region?: string;
  readonly sourceOrder?: number;
  readonly eventId?: string;
  /** 上游行情标量：排序降级链用。 */
  readonly marketCap?: number;
  readonly floatMarketCap?: number;
  readonly turnover?: number;
  readonly volume?: number;
  readonly price?: number;
}

/** 按代码聚合后的一行；`entries` 的顺序即代表条目顺序。 */
export interface SymbolOrderRow {
  readonly base: string;
  readonly name?: string;
  readonly eventTitle?: string;
  readonly entries: readonly SymbolOrderEntry[];
}

/** 计价币优先级；不在表里的排在已知币后面。 */
export function quoteRankOf(quote: string | undefined): number {
  const index = QUOTE_PRIORITY.indexOf((quote ?? '').trim().toUpperCase());
  return index === -1 ? QUOTE_PRIORITY.length : index;
}

function primaryOf(row: SymbolOrderRow): SymbolOrderEntry | undefined {
  return row.entries[0];
}

function isCrypto(entry: SymbolOrderEntry | undefined): boolean {
  if (entry === undefined) return false;
  const asset = (entry.sourceAssetClass ?? '').trim().toLowerCase();
  const type = (entry.type ?? '').trim().toLowerCase();
  return asset === 'crypto' || type === 'crypto';
}

function majorRankOf(row: SymbolOrderRow): number {
  return isCrypto(primaryOf(row)) ? majorRankOfBase(row.base) : Number.MAX_SAFE_INTEGER;
}

function sourceRankOf(row: SymbolOrderRow): number {
  return primaryOf(row)?.sourceOrder ?? Number.MAX_SAFE_INTEGER;
}

/** 行主文案：预测市场用事件标题，股票用名称，都没有才退回代码。 */
function displayNameOf(row: SymbolOrderRow): string {
  return row.eventTitle ?? row.name ?? row.base;
}

/** A 股的特别处理/退市整理前缀；港股与美股的同名公司前缀（如 STMicroelectronics）不在此列。 */
const SPECIAL_TREATMENT = /^(?:\*?ST|S\*?ST|PT|退市|退)/u;

/** 特别处理名次：只对 A 股生效，0 在前、1 垫底。 */
function specialTreatmentRankOf(row: SymbolOrderRow): number {
  if ((primaryOf(row)?.region ?? '').trim() !== 'cn') return 0;
  return SPECIAL_TREATMENT.test((row.name ?? '').trim()) ? 1 : 0;
}

/** 浏览排序的降级链：前一项为空（或不是有限数）就看下一项。 */
const BROWSE_FIELDS = ['marketCap', 'floatMarketCap', 'turnover', 'volume', 'price'] as const;

type BrowseField = (typeof BROWSE_FIELDS)[number];

/** 同一代码在多个源里出现时，取最有利的那个值；缺失=undefined。 */
function bestOf(row: SymbolOrderRow, field: BrowseField): number | undefined {
  let best: number | undefined;
  for (const entry of row.entries) {
    const value = entry[field];
    if (typeof value !== 'number' || !Number.isFinite(value)) continue;
    if (best === undefined || value > best) best = value;
  }
  return best;
}

/** 缺值排在有值之后；其余按数值倒序。 */
function compareDesc(left: number | undefined, right: number | undefined): number {
  if (left === undefined || right === undefined) {
    return left === right ? 0 : left === undefined ? 1 : -1;
  }
  return right - left;
}

/**
 * 查询相关度档位。
 *
 * 与过滤用同一套归一（分隔符折叠），保证「命中」的行不会因为写法差异掉到低档。
 * @param query - 用户输入。
 * @param row - 一行候选。
 * @returns 0 exact / 1 prefix / 2 contains / 3 name / 4 venue / 5 无命中。
 */
export function matchTierOf(query: string, row: SymbolOrderRow): number {
  const needle = foldSearchText(query);
  if (needle === '') return 0;
  const base = foldSearchText(row.base);
  const primary = primaryOf(row);
  const ticker = primary === undefined ? '' : foldSearchText(primary.ticker);
  if (ticker === needle || base === needle) return 0;
  if (ticker.startsWith(needle) || base.startsWith(needle)) return 1;
  if (ticker.includes(needle) || base.includes(needle)) return 2;
  if (foldSearchText(primary?.name ?? row.name ?? '').includes(needle)) return 3;
  if (foldSearchText(row.eventTitle ?? '').includes(needle)) return 3;
  if (row.entries.some((entry) => foldSearchText(entry.venueLabel).includes(needle))) return 4;
  return 5;
}

/**
 * 两行候选的展示顺序。
 * @param query - 用户输入；空串时按浏览顺序。
 * @param left - 候选行。
 * @param right - 候选行。
 * @returns 排序比较值。
 */
export function compareSymbolSearchRows(query: string, left: SymbolOrderRow, right: SymbolOrderRow): number {
  const tier = matchTierOf(query, left) - matchTierOf(query, right);
  if (tier !== 0) return tier;
  const special = specialTreatmentRankOf(left) - specialTreatmentRankOf(right);
  if (special !== 0) return special;
  // 股票/ETF/指数用市值降级链；加密没有市值口径，继续按主流币名次。
  const leftCrypto = isCrypto(primaryOf(left));
  const rightCrypto = isCrypto(primaryOf(right));
  if (leftCrypto !== rightCrypto) return leftCrypto ? 1 : -1;
  if (leftCrypto) {
    const major = majorRankOf(left) - majorRankOf(right);
    if (major !== 0) return major;
    return compareByNameThenSource(left, right);
  }
  for (const field of BROWSE_FIELDS) {
    const order = compareDesc(bestOf(left, field), bestOf(right, field));
    if (order !== 0) return order;
  }
  // 股票/ETF/指数与后端一致：先按代码，再按名称，最后才是源顺序。
  const byCode = left.base.localeCompare(right.base, undefined, { numeric: true, sensitivity: 'base' });
  if (byCode !== 0) return byCode;
  return compareByNameThenSource(left, right);
}

/** 名称 → 源顺序；同名同代码的稳定兜底。 */
function compareByNameThenSource(left: SymbolOrderRow, right: SymbolOrderRow): number {
  const byName = displayNameOf(left).localeCompare(displayNameOf(right), undefined, { numeric: true });
  if (byName !== 0) return byName;
  return sourceRankOf(left) - sourceRankOf(right);
}
