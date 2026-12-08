// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 市值榜 dataset:`coingecko:top-coins`。
 *
 * 行情页「加密货币」分类要的是**前 N 个币**的横截面，不是某一只币的 K 线 ——
 * 所以走 `provideDatasets`,与 venue 平级但不共用身份。
 *
 * 三条纪律与详情 provider 一致:
 *
 *  1. 出站只走 `DatasetReadContext.port.fetchJson`(代理/并发闸/退避/计量都在宿主里);
 *  2. Key 是**可选**的,只在请求头,不进 URL、不进日志;每次读取现解析一次;
 *  3. 失败是结构化异常:429 → `rate-limited`,其余非 2xx / 网络 / 形状不符 →
 *     `upstream-error`。`bad-args` 只来自参数校验,由核心折成 `bad-request`。
 *
 * 行级容错:上游偶尔会给 `null` 价格或空 id。坏行丢弃,不整份失败 —— 前 50 名里
 * 少一行不该让整张榜变空。响应根本不是数组才是上游错误；空数组是合法的空态。
 *
 * @module dsh-invest-provider-coingecko/host/datasets
 */

import type { DatasetProvider, DatasetReadContext, EgressPort } from 'dsh-invest';
import { API_BASE, API_KEY_HEADER, REQUEST_HEADERS } from '../shared/descriptor.ts';
import {
  GLOBAL_STATS_CACHE_TTL_MS,
  GLOBAL_STATS_DATASET,
  GLOBAL_STATS_DESCRIPTION,
  GLOBAL_STATS_MAX_BYTES,
  GLOBAL_STATS_MIN_INTERVAL_MS,
  GLOBAL_STATS_TITLE,
  TOP_COIN_SORTS,
  TOP_COINS_CACHE_TTL_MS,
  TOP_COINS_DATASET,
  TOP_COINS_DEFAULT_LIMIT,
  TOP_COINS_DESCRIPTION,
  TOP_COINS_LIMIT_MAX,
  TOP_COINS_LIMIT_MIN,
  TOP_COINS_SCAN,
  TOP_COINS_MAX_BYTES,
  TOP_COINS_MIN_INTERVAL_MS,
  TOP_COINS_TITLE,
  type TopCoinRow,
  type GlobalStatsPayload,
  type TopCoinSort,
  type TopCoinsPayload,
} from '../shared/top-coins.ts';
import type { CoingeckoAuth } from './auth.ts';
import { globalStatsUrl, marketsUrl } from './url.ts';

/** 失败原因；`code` 会被核心的 `datasetErrorOf` 折成客户端错误码。 */
export class DatasetError extends Error {
  readonly code: 'bad-args' | 'not-covered' | 'rate-limited' | 'upstream-error';

  constructor(code: 'bad-args' | 'not-covered' | 'rate-limited' | 'upstream-error', message: string) {
    super(message);
    this.name = 'DatasetError';
    this.code = code;
  }
}

/** 对象但不是数组。 */
function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** 非空字符串；上游的 `null` / `''` 都按缺字段处理。 */
function textOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return text === '' ? undefined : text;
}

/** 有限数；`null`、布尔、数字字符串都不算(行情字段本来就该是数字)。 */
function numberOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** 诊断里只放一行人类可读的消息。 */
function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 市值榜的读取参数。 */
export interface TopCoinsParams {
  readonly limit: number;
  readonly sort: TopCoinSort;
}

/**
 * 校验参数。
 *
 * 只认 `{ limit }`:1–50 的整数,缺省 12。字符串 `'12'` 也拒绝 —— 参数身份是
 * 类型的一部分,`limit: 12` 与 `limit: '12'` 不该落成同一个 topic 键。
 * @param params - 调用方参数(已过 `canonicalParams`)。
 * @returns 规范化后的参数。
 * @throws DatasetError `bad-args`。
 */
export function paramsOf(params: Readonly<Record<string, unknown>>): TopCoinsParams {
  const raw = params['limit'];
  let limit = TOP_COINS_DEFAULT_LIMIT;
  if (raw !== undefined) {
    if (
      typeof raw !== 'number'
      || !Number.isInteger(raw)
      || raw < TOP_COINS_LIMIT_MIN
      || raw > TOP_COINS_LIMIT_MAX
    ) {
      throw new DatasetError(
        'bad-args',
        `limit 必须是 ${TOP_COINS_LIMIT_MIN}–${TOP_COINS_LIMIT_MAX} 的整数。`,
      );
    }
    limit = raw;
  }
  const rawSort = params['sort'];
  if (rawSort !== undefined && !TOP_COIN_SORTS.includes(rawSort as never)) {
    throw new DatasetError('bad-args', 'sort 必须是 market_cap / volume / gainers / losers。');
  }
  return { limit, sort: (rawSort ?? 'market_cap') as TopCoinSort };
}

/**
 * 解析一行。
 *
 * `id` / `symbol` / `name` 必须是非空字符串,`current_price` 与
 * `price_change_percentage_24h` 必须是有限数;任一不满足就丢弃整行。
 * `market_cap_rank` 缺失(上游给 `null`)时用**本次响应里的序号**,不是过滤后的
 * 行号 —— 第 3 名坏掉不该把第 4 名顶成第 3 名。
 * @param item - 上游数组里的一项。
 * @param position - 这一项在响应里的序号(从 1 开始)。
 * @returns 行；坏行返回 undefined。
 */
export function topCoinOf(item: unknown, position: number): TopCoinRow | undefined {
  const record = recordOf(item);
  if (record === undefined) return undefined;

  const id = textOf(record['id']);
  const symbol = textOf(record['symbol']);
  const name = textOf(record['name']);
  const price = numberOf(record['current_price']);
  const changePct24h = numberOf(record['price_change_percentage_24h']);
  if (id === undefined || symbol === undefined || name === undefined
    || price === undefined || changePct24h === undefined) {
    return undefined;
  }

  const marketCap = numberOf(record['market_cap']);
  const volume24h = numberOf(record['total_volume']);
  return {
    id,
    symbol: symbol.toLowerCase(),
    name,
    rank: numberOf(record['market_cap_rank']) ?? position,
    price,
    changePct24h,
    ...(marketCap === undefined ? {} : { marketCap }),
    ...(volume24h === undefined ? {} : { volume24h }),
  };
}

/**
 * 解析市值榜载荷。
 * @param body - 上游 JSON。
 * @returns 行；响应不是数组时 undefined(由 read 折成 upstream-error)。
 */
export function parseTopCoins(body: unknown): TopCoinRow[] | undefined {
  if (!Array.isArray(body)) return undefined;
  const rows: TopCoinRow[] = [];
  for (const [index, item] of body.entries()) {
    const row = topCoinOf(item, index + 1);
    if (row !== undefined) rows.push(row);
  }
  return rows;
}

/** 结构化错误 → 数据面码；`bad-args` 不交给核心(`datasetErrorOf` 折成 bad-request)。 */
function classifyDatasetError(
  error: unknown,
): 'rate-limited' | 'not-covered' | 'upstream-error' | undefined {
  if (!(error instanceof DatasetError)) return undefined;
  return error.code === 'bad-args' ? undefined : error.code;
}

/** 造 dataset 的入参。 */
export interface CoingeckoDatasetOptions {
  /** 凭据解析器；测试注入固定 Key，生产传 apply 里的真实解析器。缺省 = 公共端点。 */
  readonly auth?: CoingeckoAuth;
  /** 出站可注入(测试)；缺省用 `ctx.port.fetchJson`。 */
  readonly fetch?: EgressPort['fetchJson'];
  /** 端点 origin(测试/代理镜像可换)。 */
  readonly base?: string;
}

/**
 * 解析一次 Key；解析器按契约不抛，这里兜底成公共端点。
 * @param auth - 解析器；缺省时没有 Key。
 * @returns 非空 Key 或 undefined。
 */
async function keyOf(auth: CoingeckoAuth | undefined): Promise<string | undefined> {
  if (auth === undefined) return undefined;
  try {
    return await auth.resolve();
  } catch {
    // 一次凭据故障不该让整张榜变成不可用：退回公共端点，只是额度更低。
    return undefined;
  }
}

/**
 * 造 `coingecko:top-coins`。
 * @param options - 凭据、出站与端点覆盖(测试用；生产只传 auth)。
 * @returns 单元素 dataset 列表。
 */
export function coingeckoDatasets(
  options: CoingeckoDatasetOptions = {},
): readonly DatasetProvider[] {
  const base = options.base ?? API_BASE;

  const dataset: DatasetProvider = {
    id: TOP_COINS_DATASET,
    title: TOP_COINS_TITLE,
    description: TOP_COINS_DESCRIPTION,
    minIntervalMs: TOP_COINS_MIN_INTERVAL_MS,
    cacheTtlMs: TOP_COINS_CACHE_TTL_MS,
    maxBytes: TOP_COINS_MAX_BYTES,
    params: {
      limit: {
        type: 'number',
        description: `${TOP_COINS_LIMIT_MIN}–${TOP_COINS_LIMIT_MAX} 的整数，缺省 ${TOP_COINS_DEFAULT_LIMIT}`,
      },
      sort: { type: 'string', description: 'market_cap / gainers / losers，缺省 market_cap' },
    },
    classifyError: classifyDatasetError,

    async read(ctx: DatasetReadContext): Promise<TopCoinsPayload> {
      const { limit, sort } = paramsOf(ctx.params);
      // 涨跌榜要先看一大页再本地排序：markets 端点不按涨跌幅排序。
      const scan = sort === 'gainers' || sort === 'losers' ? TOP_COINS_SCAN : limit;
      const key = await keyOf(options.auth);
      const url = marketsUrl(scan, base, sort === 'volume' ? 'volume_desc' : 'market_cap_desc');
      const init = {
        headers: { ...REQUEST_HEADERS, ...(key === undefined ? {} : { [API_KEY_HEADER]: key }) },
      };

      let response: { readonly status: number; readonly body: unknown };
      try {
        response = options.fetch === undefined
          ? await ctx.port.fetchJson(url, init)
          : await options.fetch(url, init);
      } catch (error) {
        throw new DatasetError(
          'upstream-error',
          `CoinGecko 市值榜请求失败:${describeError(error)}`,
        );
      }

      if (response.status === 429) {
        throw new DatasetError('rate-limited', 'CoinGecko 限速(HTTP 429),请稍后再试。');
      }
      if (response.status < 200 || response.status >= 300) {
        throw new DatasetError(
          'upstream-error',
          `CoinGecko 市值榜返回 HTTP ${response.status}。`,
        );
      }

      const rows = parseTopCoins(response.body);
      if (rows === undefined) {
        throw new DatasetError('upstream-error', 'CoinGecko 市值榜响应不是数组。');
      }
      if (sort === 'market_cap' || sort === 'volume') return { rows };
      const sorted = [...rows].sort((a, b) => (sort === 'gainers'
        ? b.changePct24h - a.changePct24h
        : a.changePct24h - b.changePct24h));
      return { rows: sorted.slice(0, limit) };
    },
  };

  return [dataset, globalStats(options)];
}

/** 数字字段：上游给 number 或数字字符串。 */
function numberField(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string') {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/**
 * 解析全球总览。
 * @param body - 上游 JSON。
 * @returns 总览；字段缺失/非数时 undefined（调用方折成 upstream-error）。
 */
export function parseGlobalStats(body: unknown): GlobalStatsPayload | undefined {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return undefined;
  const data = (body as { data?: unknown }).data;
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return undefined;
  const record = data as Record<string, unknown>;
  const cap = record['total_market_cap'] as Record<string, unknown> | undefined;
  const volume = record['total_volume'] as Record<string, unknown> | undefined;
  const dominance = record['market_cap_percentage'] as Record<string, unknown> | undefined;
  const totalMarketCapUsd = numberField(cap?.['usd']);
  const totalVolumeUsd = numberField(volume?.['usd']);
  const btcDominancePct = numberField(dominance?.['btc']);
  const marketCapChangePct24h = numberField(record['market_cap_change_percentage_24h_usd']);
  const activeCoins = numberField(record['active_cryptocurrencies']);
  if (totalMarketCapUsd === undefined || totalVolumeUsd === undefined
    || btcDominancePct === undefined || marketCapChangePct24h === undefined
    || activeCoins === undefined) {
    return undefined;
  }
  return { totalMarketCapUsd, totalVolumeUsd, btcDominancePct, marketCapChangePct24h, activeCoins };
}

/** 造 `coingecko:global-stats`。 */
function globalStats(options: CoingeckoDatasetOptions): DatasetProvider {
  const base = options.base ?? API_BASE;
  return {
    id: GLOBAL_STATS_DATASET,
    title: GLOBAL_STATS_TITLE,
    description: GLOBAL_STATS_DESCRIPTION,
    minIntervalMs: GLOBAL_STATS_MIN_INTERVAL_MS,
    cacheTtlMs: GLOBAL_STATS_CACHE_TTL_MS,
    maxBytes: GLOBAL_STATS_MAX_BYTES,
    classifyError: classifyDatasetError,
    async read(ctx): Promise<GlobalStatsPayload> {
      const key = await keyOf(options.auth);
      const init = {
        headers: { ...REQUEST_HEADERS, ...(key === undefined ? {} : { [API_KEY_HEADER]: key }) },
      };
      let response: { readonly status: number; readonly body: unknown };
      try {
        response = options.fetch === undefined
          ? await ctx.port.fetchJson(globalStatsUrl(base), init)
          : await options.fetch(globalStatsUrl(base), init);
      } catch (error) {
        throw new DatasetError('upstream-error', `CoinGecko 市场总览请求失败:${describeError(error)}`);
      }
      if (response.status === 429) {
        throw new DatasetError('rate-limited', 'CoinGecko 限速(HTTP 429),请稍后再试。');
      }
      if (response.status < 200 || response.status >= 300) {
        throw new DatasetError('upstream-error', `CoinGecko 市场总览返回 HTTP ${response.status}。`);
      }
      const stats = parseGlobalStats(response.body);
      if (stats === undefined) {
        throw new DatasetError('upstream-error', 'CoinGecko 市场总览响应缺少字段。');
      }
      return stats;
    },
  };
}
