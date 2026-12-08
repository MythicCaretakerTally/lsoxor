/**
 * 首页 A 股涨幅榜的载荷映射：新浪列表给 `code`/`amount`，首页条目读 `ticker`/`turnover`。
 *
 * @module dsh-invest-provider-sina/host/rankings
 */

import { SINA_STOCK_VENUE } from '../shared/stock.ts';
import { sinaAdjustCodeOf } from './datasets.ts';

/**
 * `sina:a-share-movers` → 首页涨幅榜的行。
 * @param data - dataset 载荷。
 * @returns 没有 `code` 的行已丢弃。
 */
export function aShareGainersOf(data: unknown): { rows: readonly Record<string, unknown>[] } {
  const rows = (data as { rows?: unknown } | null | undefined)?.rows;
  if (!Array.isArray(rows)) return { rows: [] };
  const out: Array<Record<string, unknown>> = [];
  for (const row of rows) {
    if (typeof row !== 'object' || row === null || Array.isArray(row)) continue;
    const record = row as Record<string, unknown>;
    const code = typeof record['code'] === 'string' ? record['code'].trim() : '';
    if (code === '') continue;
    const prefixed = sinaAdjustCodeOf(code);
    out.push({
      ...record,
      ticker: code,
      turnover: record['amount'],
      ...(prefixed === undefined ? {} : { target: { venue: SINA_STOCK_VENUE, ticker: prefixed } }),
    });
  }
  return { rows: out };
}

/**
 * `sina:a-share-movers` → `market:a-share-movers`。
 *
 * 新浪只有涨幅榜；另外三榜在载荷里标 `unavailable`，界面画重试入口而不是空表。
 * @param data - dataset 载荷。
 * @returns 场景载荷。
 */
export function aShareMoversSceneOf(data: unknown): {
  gainers: Array<Record<string, unknown>>;
  losers: Array<Record<string, unknown>>;
  netInflow: Array<Record<string, unknown>>;
  netOutflow: Array<Record<string, unknown>>;
  unavailable: readonly string[];
} {
  const rows = (data as { rows?: unknown } | null | undefined)?.rows;
  const gainers: Array<Record<string, unknown>> = [];
  if (Array.isArray(rows)) {
    for (const row of rows) {
      if (typeof row !== 'object' || row === null || Array.isArray(row)) continue;
      const record = row as Record<string, unknown>;
      const code = typeof record['code'] === 'string' ? record['code'].trim() : '';
      const name = typeof record['name'] === 'string' ? record['name'].trim() : '';
      const price = record['price'];
      const changePct = record['changePct'];
      if (code === '' || name === ''
        || typeof price !== 'number' || !Number.isFinite(price)
        || typeof changePct !== 'number' || !Number.isFinite(changePct)) continue;
      gainers.push({ ticker: code, name, price, changePct });
    }
  }
  return {
    gainers,
    losers: [],
    netInflow: [],
    netOutflow: [],
    unavailable: ['losers', 'netInflow', 'netOutflow'],
  };
}

/** 通用：把 `{rows}` 换成一个具名数组键。 */
function sectionOf(data: unknown, key: string): Record<string, readonly Record<string, unknown>[]> {
  const rows = (data as { rows?: unknown } | null | undefined)?.rows;
  return { [key]: Array.isArray(rows) ? rows as Array<Record<string, unknown>> : [] };
}

/** 资金流行 → 首页跌幅榜的 `{losers}`。 */
export function losersOf(data: unknown) { return sectionOf(data, 'losers'); }

/** 资金流行 → 首页净流出榜的 `{netOutflow}`。 */
export function netOutflowOf(data: unknown) { return sectionOf(data, 'netOutflow'); }

/** 行业板块行 → 首页「行业热点」榜的 `{industry}`。 */
export function sectorIndustryOf(data: unknown): { industry: readonly Record<string, unknown>[]; unavailable: readonly string[] } {
  return { industry: sectionOf(data, 'industry')['industry']!, unavailable: [] };
}

/** 概念板块行 → 首页「概念热点」榜的 `{concept}`。 */
export function sectorConceptOf(data: unknown): { concept: readonly Record<string, unknown>[]; unavailable: readonly string[] } {
  return { concept: sectionOf(data, 'concept')['concept']!, unavailable: [] };
}

/** 港股涨跌榜行 → 首页 `{gainers}` / `{losers}`。 */
export function hkGainersOf(data: unknown) { return sectionOf(data, 'gainers'); }

/** 港股跌幅榜行 → 首页 `{losers}`。 */
export function hkLosersOf(data: unknown) { return sectionOf(data, 'losers'); }

/** 四家交易所的主力连续合约 id。 */
const FUTURES_IDS = {
  cffex: new Set(['if', 'ic', 'ih', 'im', 't', 'tf', 'ts', 'tl']),
  shfe: new Set(['au', 'ag', 'cu', 'rb']),
  czce: new Set(['ta', 'ma', 'sr', 'cf', 'fg', 'rm', 'oi', 'sa']),
  ine: new Set(['sc', 'ru']),
} as const;

/**
 * 期货快照 → 某家交易所榜的 `{rows}`。
 * @param data - `sina:futures-movers` 的载荷。
 * @param ids - 这家交易所的合约 id。
 * @returns 榜单行；只保留有价的合约。
 */
function futuresRowsOf(
  data: unknown,
  ids: ReadonlySet<string>,
): { rows: readonly Record<string, unknown>[] } {
  const quotes = (data as { quotes?: unknown } | null | undefined)?.quotes;
  if (!Array.isArray(quotes)) return { rows: [] };
  const rows: Array<Record<string, unknown>> = [];
  for (const raw of quotes) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue;
    const quote = raw as Record<string, unknown>;
    const id = typeof quote['id'] === 'string' ? quote['id'].toLowerCase() : '';
    if (!ids.has(id)) continue;
    const price = typeof quote['price'] === 'number' && Number.isFinite(quote['price']) ? quote['price'] : undefined;
    if (price === undefined || price <= 0) continue;
    const previous = typeof quote['previousClose'] === 'number' && Number.isFinite(quote['previousClose'])
      ? quote['previousClose']
      : undefined;
    const changePct = typeof quote['changePct'] === 'number' && Number.isFinite(quote['changePct'])
      ? quote['changePct']
      : undefined;
    const symbol = id.toUpperCase();
    rows.push({
      symbol,
      product: symbol,
      close: price,
      ...(previous === undefined ? {} : { prevSettle: previous }),
      ...(changePct === undefined ? {} : { changePct }),
    });
  }
  return { rows };
}

/** 中金所榜。 */
export function futuresCffexOf(data: unknown) { return futuresRowsOf(data, FUTURES_IDS.cffex); }
/** 上期所榜。 */
export function futuresShfeOf(data: unknown) { return futuresRowsOf(data, FUTURES_IDS.shfe); }
/** 郑商所榜。 */
export function futuresCzceOf(data: unknown) { return futuresRowsOf(data, FUTURES_IDS.czce); }
/** 上期能源榜。 */
export function futuresIneOf(data: unknown) { return futuresRowsOf(data, FUTURES_IDS.ine); }
