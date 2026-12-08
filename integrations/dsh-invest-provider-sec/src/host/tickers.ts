// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * ticker → CIK 的解析与进程内缓存。
 *
 * SEC 的所有 read 端点都按 CIK 而不是 ticker 寻址，而映射只在
 * `www.sec.gov/files/company_tickers.json`（实测 796 KB）这一张大表里。
 * 它是静态清单，所以**模块级缓存 24h、不落盘**：一次进程命内反复读详情/财报
 * 不应该重复下载近 800 KB。
 *
 * 缓存失败不写缓存：上游一次 5xx 不该让这只票在 24h 内都读不到。
 *
 * @module dsh-invest-provider-sec/host/tickers
 */

import type { DetailFetchJson } from 'dsh-invest';
import {
  CIK_MAP_TTL_MS,
  CIK_MAP_URL,
  REQUEST_HEADERS,
  TICKER_PATTERN,
} from '../shared/descriptor.ts';
import { numberOf, recordOf, textOf } from './parse.ts';

/** 缓存条目。 */
interface TickerCache {
  readonly at: number;
  readonly map: ReadonlyMap<string, string>;
}

/** 模块级缓存：整个进程共用一份（详情与 dataset 都走它）。 */
let cached: TickerCache | undefined;
/** 并发读共用一次请求。 */
let flight: Promise<ReadonlyMap<string, string> | undefined> | undefined;

/**
 * 丢掉进程内缓存。
 *
 * 生产路径不需要；测试与本地核对用它隔开用例，避免 24h 缓存跨用例泄漏。
 */
export function clearTickerCache(): void {
  cached = undefined;
  flight = undefined;
}

/**
 * 规范化 ticker：trim + 转大写，再验形状。
 * @param raw - 标的原文（图表侧可能是 `aapl`）。
 * @returns 大写 ticker；形状不对时 undefined。
 */
export function tickerOf(raw: string): string | undefined {
  const text = raw.trim().toUpperCase();
  return TICKER_PATTERN.test(text) ? text : undefined;
}

/**
 * CIK 补成 10 位。
 * @param value - `cik_str`（数字或数字字符串）。
 * @returns `0000320193`；非法时 undefined。
 */
export function cik10Of(value: unknown): string | undefined {
  const parsed = numberOf(value);
  if (parsed === undefined || !Number.isInteger(parsed) || parsed <= 0) return undefined;
  return String(parsed).padStart(10, '0');
}

/**
 * 解析 `company_tickers.json`。
 *
 * 形状是 `{"0":{cik_str,ticker,title},…}` —— 键是序号，只认行内容。
 * @param body - 上游 JSON。
 * @returns ticker（大写）→ 10 位 CIK；结构不符或空表时 undefined。
 */
export function parseTickerMap(body: unknown): ReadonlyMap<string, string> | undefined {
  const root = recordOf(body);
  if (root === undefined) return undefined;
  const map = new Map<string, string>();
  for (const value of Object.values(root)) {
    const row = recordOf(value);
    if (row === undefined) continue;
    const ticker = textOf(row['ticker']);
    const cik = cik10Of(row['cik_str']);
    if (ticker === undefined || cik === undefined) continue;
    const symbol = ticker.toUpperCase();
    if (!TICKER_PATTERN.test(symbol)) continue;
    map.set(symbol, cik);
  }
  return map.size === 0 ? undefined : map;
}

/**
 * 取映射表；命中 24h 缓存就不再请求。
 * @param fetchJson - 宿主出站面。
 * @param url - 映射表地址（测试/镜像可换）。
 * @returns 映射表；拉取失败且无缓存时 undefined。
 */
export async function tickerMap(
  fetchJson: DetailFetchJson,
  url: string = CIK_MAP_URL,
): Promise<ReadonlyMap<string, string> | undefined> {
  if (cached !== undefined && Date.now() - cached.at < CIK_MAP_TTL_MS) return cached.map;
  if (flight !== undefined) return flight;
  flight = (async () => {
    try {
      const response = await fetchJson(url, { headers: { ...REQUEST_HEADERS } });
      if (response.status < 200 || response.status >= 300) return undefined;
      const map = parseTickerMap(response.body);
      if (map !== undefined) cached = { at: Date.now(), map };
      return map;
    } catch {
      return undefined;
    }
  })();
  try {
    const fetched = await flight;
    // 过期缓存比一次失败更有用：映射表是静态的，晚 24h 的副本也比没有强。
    return fetched ?? cached?.map;
  } finally {
    flight = undefined;
  }
}

/** 一次 CIK 解析的结果。 */
export type CikLookup =
  | { readonly kind: 'found'; readonly cik: string }
  | { readonly kind: 'missing' }
  /** 映射表本身没读到，与「这家公司不存在」不同。 */
  | { readonly kind: 'failed' };

/**
 * 在映射表里查一只票。
 *
 * SEC 的共享类代码用连字符（`BRK-B`），而图表/用户习惯写点（`BRK.B`），
 * 所以两种写法互查一次。纯类名后缀（`AAPL.US`）不在这里处理 —— 那不是 ticker。
 * @param map - ticker → CIK 映射表。
 * @param ticker - 已规范化的大写 ticker。
 * @returns 10 位 CIK；两边都没有时 undefined。
 */
export function lookupCik(
  map: ReadonlyMap<string, string>,
  ticker: string,
): string | undefined {
  return map.get(ticker)
    ?? map.get(ticker.replace(/\./g, '-'))
    ?? map.get(ticker.replace(/-/g, '.'));
}

/**
 * ticker → CIK。
 * @param ticker - 已规范化的大写 ticker。
 * @param fetchJson - 宿主出站面。
 * @param url - 映射表地址（测试/镜像可换）。
 * @returns 三态结果；`missing` 才是「上游没有这家公司」。
 */
export async function resolveCik(
  ticker: string,
  fetchJson: DetailFetchJson,
  url?: string,
): Promise<CikLookup> {
  const map = await tickerMap(fetchJson, url);
  if (map === undefined) return { kind: 'failed' };
  const cik = lookupCik(map, ticker);
  return cik === undefined ? { kind: 'missing' } : { kind: 'found', cik };
}
