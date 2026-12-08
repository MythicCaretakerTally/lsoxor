// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 标的目录:两级读取。
 *
 * FMP 的全量名录(`stock-list` / `etf-list`)只对付费订阅开放,免费 Key 一律回
 * 402;而三个「活跃榜」(`most-actives` / `biggest-gainers` / `biggest-losers`,
 * 各 50 条)免费也能读。所以目录按**能力**降级,而不是在代码里写死一个
 * 「免费/付费」开关:
 *
 *  1. 先并发试全量名录 —— 任一条 200 就用它(合并、去重);
 *  2. 两条都 402 才退到活跃榜(三条合并、去重);
 *  3. 活跃榜也失败时把最先遇到的失败抛出去 —— 让图表的状态行有一句可读理由。
 *
 * 单行形状坏掉只丢那一行:一只新代码的字段缺失不该让整个市场都搜不到。
 *
 * @module dsh-invest-provider-fmp/host/catalog
 */

import type { FetchJson, VenueSymbol } from 'dsh-invest';
import {
  ACTIVE_LIST_PATHS,
  API_BASE,
  ETF_LIST_PATH,
  STOCK_LIST_PATH,
} from '../shared/descriptor.ts';
import { httpStatusError, statusOf } from './errors.ts';
import { fmpSymbolOf } from './symbol.ts';
import { listUrl } from './url.ts';

/** 目录里的一行。 */
export interface CatalogEntry {
  /** 已归一化的 FMP symbol。 */
  readonly ticker: string;
  /** 公司/基金名;上游没给就是 undefined。 */
  readonly name?: string;
  /** `stock` 或 `etf`(按来源端点定,不猜)。 */
  readonly type: 'stock' | 'etf';
  /** 活跃榜带最新价；全量名录没有。 */
  readonly price?: number;
  /** 活跃榜带涨跌幅（百分数）；全量名录没有。 */
  readonly changePct?: number;
  /** 少量端点带市值；没有就留给下一档排序。 */
  readonly marketCap?: number;
}

/** 读取目录的入参。 */
export interface CatalogOptions {
  readonly http: FetchJson;
  /** 已解析的 API Key(只放在请求头里)。 */
  readonly apiKey: string;
  /** 端点 origin(测试可换)。 */
  readonly base?: string;
}

/** 对象但不是数组。 */
function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** 上游可能把数值给成字符串；非有限数按缺省处理。 */
function numberOf(value: unknown): number | undefined {
  const number = typeof value === 'number' ? value : typeof value === 'string' ? Number.parseFloat(value) : NaN;
  return Number.isFinite(number) ? number : undefined;
}

/** 读一个可选的名字字段。 */
function nameOf(row: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = row[key];
    if (typeof value === 'string' && value.trim() !== '') return value.trim();
  }
  return undefined;
}

/**
 * 解析一份名录(全量名单与活跃榜共用:两者的行都至少有 `symbol`)。
 *
 * 两种端点给的名字字段不同(`companyName` / `name`);这里都认。
 * @param payload - 上游响应。
 * @param type - 这份名单的类别。
 * @returns 有效行(顺序与上游一致)。
 */
export function parseCatalog(payload: unknown, type: 'stock' | 'etf'): CatalogEntry[] {
  if (!Array.isArray(payload)) throw new Error('FMP 目录响应不是数组。');
  const out: CatalogEntry[] = [];
  for (const raw of payload) {
    const row = recordOf(raw);
    if (row === undefined) continue;
    const symbol = typeof row['symbol'] === 'string' ? fmpSymbolOf(row['symbol']) : undefined;
    if (symbol === undefined) continue;
    const name = nameOf(row, ['companyName', 'name']);
    const price = numberOf(row['price']);
    const changePct = numberOf(row['changesPercentage']);
    const marketCap = numberOf(row['marketCap']) ?? numberOf(row['mktCap']);
    out.push({
      ticker: symbol,
      type,
      ...(name === undefined ? {} : { name }),
      ...(price === undefined ? {} : { price }),
      ...(changePct === undefined ? {} : { changePct }),
      ...(marketCap === undefined ? {} : { marketCap }),
    });
  }
  return out;
}

/** 一次列表读取的结果:拿到、被订阅挡下、或者失败。 */
type ListRead =
  | { readonly kind: 'ok'; readonly entries: readonly CatalogEntry[] }
  | { readonly kind: 'restricted' }
  | { readonly kind: 'failed'; readonly error: unknown };

/**
 * 读一份名单。
 *
 * 402 与 401 必须分开:402 是**这份名单**要付费(可以降级),401 是 Key 本身
 * 无效(降级只会把同一个错误重复三次)。
 * @param http - 核心出站面。
 * @param url - 完整 URL。
 * @param apiKey - API Key(放进头里)。
 * @param type - 名单类别。
 * @param what - 诊断用短名。
 * @returns 读取结果。
 */
async function readList(
  http: FetchJson,
  url: string,
  apiKey: string,
  type: 'stock' | 'etf',
  what: string,
): Promise<ListRead> {
  try {
    const response = await http(url, { headers: { apikey: apiKey } });
    if (response.status === 402) return { kind: 'restricted' };
    if (response.status < 200 || response.status >= 300) {
      return { kind: 'failed', error: httpStatusError(response.status, what) };
    }
    return { kind: 'ok', entries: parseCatalog(response.body, type) };
  } catch (error) {
    return { kind: 'failed', error };
  }
}

/** 按 ticker 去重,先到先得。 */
function dedupe(lists: readonly (readonly CatalogEntry[])[]): CatalogEntry[] {
  const seen = new Set<string>();
  const out: CatalogEntry[] = [];
  for (const list of lists) {
    for (const entry of list) {
      if (seen.has(entry.ticker)) continue;
      seen.add(entry.ticker);
      out.push(entry);
    }
  }
  return out;
}

/**
 * 读全量名录。两条都 402 时返回 undefined(交给活跃榜兜底)。
 * @param options - 出站面、Key 与 origin。
 * @returns 目录,或 undefined(订阅不含全量名录)。
 */
async function readFullCatalog(options: CatalogOptions): Promise<CatalogEntry[] | undefined> {
  const base = options.base ?? API_BASE;
  const [stocks, etfs] = await Promise.all([
    readList(options.http, listUrl(STOCK_LIST_PATH, base), options.apiKey, 'stock', 'FMP 股票名录'),
    readList(options.http, listUrl(ETF_LIST_PATH, base), options.apiKey, 'etf', 'FMP ETF 名录'),
  ]);

  /*
   * 401/429 优先级最高:它跟「哪份名单」无关,降级到活跃榜只会把同一个失败
   * 再演三遍。其余失败(5xx、超时)只丢掉那一份名单 —— 另一半能用就先给用户。
   */
  for (const read of [stocks, etfs]) {
    if (read.kind === 'failed') {
      const status = statusOf(read.error);
      if (status === 401 || status === 429) throw read.error;
    }
  }

  const usable = [stocks, etfs].flatMap((read) => (read.kind === 'ok' ? [read.entries] : []));
  if (usable.length === 0) return undefined;
  return dedupe(usable);
}

/**
 * 读活跃榜兜底。三条里任一条成功就用它的结果;全失败时抛最先遇到的失败。
 * @param options - 出站面、Key 与 origin。
 * @returns 目录(可能为空数组:上游真的没有任何活跃标的)。
 */
async function readActiveCatalog(options: CatalogOptions): Promise<CatalogEntry[]> {
  const base = options.base ?? API_BASE;
  const reads = await Promise.all(ACTIVE_LIST_PATHS.map((path) =>
    readList(options.http, listUrl(path, base), options.apiKey, 'stock', 'FMP 活跃榜')));

  const usable = reads.flatMap((read) => (read.kind === 'ok' ? [read.entries] : []));
  if (usable.length > 0) return dedupe(usable);

  /*
   * 全失败。402 也是失败(免费订阅连活跃榜都读不到),但它是 `restricted` 而不是
   * `failed` —— 不折一下就会退成一句没有信息量的「读不到任何标的」。
   */
  if (reads.some((read) => read.kind === 'restricted')) {
    throw httpStatusError(402, 'FMP 活跃榜');
  }
  const failures = reads.flatMap((read) => (read.kind === 'failed' ? [read.error] : []));
  const real = failures.find((error) => statusOf(error) !== undefined) ?? failures[0];
  throw real ?? new Error('FMP 活跃榜读不到任何标的。');
}

/**
 * 读标的目录:全量名录优先,免费订阅降级到活跃榜。
 * @param options - 出站面、Key 与 origin。
 * @returns 去重后的目录(顺序:股票名录 → ETF 名录,或三个活跃榜的顺序)。
 */
export async function loadCatalog(options: CatalogOptions): Promise<CatalogEntry[]> {
  const full = await readFullCatalog(options);
  if (full !== undefined) return full;
  return readActiveCatalog(options);
}

/**
 * 目录行 → 核心的标的描述。
 *
 * `mintick` 统一给 0.01:美股/ETF 的最小价格变动是 1 分;上游的目录里没有这个
 * 字段,而猜更细的精度会让价格轴多出假小数位。
 * @param entry - 目录行。
 * @returns `VenueSymbol`。
 */
export function venueSymbolOf(entry: CatalogEntry): VenueSymbol {
  return {
    ticker: entry.ticker,
    ...(entry.name === undefined ? {} : { description: entry.name }),
    type: entry.type,
    mintick: 0.01,
    ...(entry.price === undefined ? {} : { price: entry.price }),
    ...(entry.changePct === undefined ? {} : { changePct: entry.changePct }),
    ...(entry.marketCap === undefined ? {} : { marketCap: entry.marketCap }),
  };
}
