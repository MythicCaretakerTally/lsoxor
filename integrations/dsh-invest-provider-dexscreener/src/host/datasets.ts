// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * DexScreener 关键词搜索 → `dexscreener:pairs`。
 *
 * 上游是社区维护的非官方接口：没有文档、没有 SLA，一次搜索最多回 30 对、
 * 约 30 KB（2026-11-28 实测）。所以 `limit` 只在本地截断，不拼进 URL；
 * 排序也在这里做（上游的返回顺序按相关度，不按流动性）。
 *
 * @module dsh-invest-provider-dexscreener/host/datasets
 */

import type { DatasetProvider, EgressPort } from 'dsh-invest';
import {
  DEXSCREENER_BASE,
  PAIRS_DATASET,
  PAIRS_LIMIT_DEFAULT,
  PAIRS_LIMIT_MAX,
  PAIRS_LIMIT_MIN,
  PAIRS_MIN_INTERVAL_MS,
  QUERY_MAX,
  QUERY_MIN,
  SEARCH_PATH,
  USER_AGENT,
  type DexPair,
  type PairsPayload,
} from '../shared/datasets.ts';

/** 带数据面错误码的异常；核心按 `code` 折成客户端错误码。 */
export class DatasetError extends Error {
  readonly code: 'bad-args' | 'rate-limited' | 'upstream-error';

  constructor(code: 'bad-args' | 'rate-limited' | 'upstream-error', message: string) {
    super(message);
    this.name = 'DatasetError';
    this.code = code;
  }
}

/**
 * 关键词白名单。
 *
 * 上游把它当自由文本搜，但调用方是 agent：拼进来的 `&`、`#` 或引号只会在上游那边
 * 变成另一个查询（甚至坏请求），所以只放行交易对名真会用到的字符。
 */
const QUERY_PATTERN = /^[A-Za-z0-9 ._-]+$/;

/** 对象但不是数组。 */
function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** 非空字符串。 */
function textOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

/** 有限数；上游把价格给成字符串，成交额与流动性给成 number，两种都收。 */
function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/** 嵌套对象里的数值：`liquidity.usd` 这类；容器缺失时一样返回 undefined。 */
function nestedNumberOf(holder: Record<string, unknown> | undefined, key: string): number | undefined {
  return holder === undefined ? undefined : numberOf(holder[key]);
}

/** 规范化后的参数。 */
export interface PairsParams {
  readonly q: string;
  readonly limit: number;
}

/**
 * 校验参数。
 * @param params - 调用方参数（已过 `canonicalParams`）。
 * @returns 规范化后的参数。
 * @throws DatasetError `bad-args`。
 */
export function paramsOf(params: Readonly<Record<string, unknown>>): PairsParams {
  const rawQuery = params['q'];
  if (typeof rawQuery !== 'string') {
    throw new DatasetError('bad-args', 'q 必填：交易对或项目的关键词（如 pepe、bonk）。');
  }
  const q = rawQuery.trim();
  if (q.length < QUERY_MIN || q.length > QUERY_MAX || !QUERY_PATTERN.test(q)) {
    throw new DatasetError('bad-args', `q 只允许字母、数字、空格与 . - _（${QUERY_MIN}–${QUERY_MAX} 字符）。`);
  }

  const rawLimit = params['limit'];
  const limit = rawLimit === undefined
    ? PAIRS_LIMIT_DEFAULT
    : (typeof rawLimit === 'number' && Number.isInteger(rawLimit)
      && rawLimit >= PAIRS_LIMIT_MIN && rawLimit <= PAIRS_LIMIT_MAX)
      ? rawLimit
      : undefined;
  if (limit === undefined) {
    throw new DatasetError('bad-args', `limit 必须是 ${PAIRS_LIMIT_MIN}–${PAIRS_LIMIT_MAX} 的整数。`);
  }

  return { q, limit };
}

/**
 * 造搜索 URL。
 *
 * `URLSearchParams` 负责转义：空格落成 `+`（上游 `%20` 与 `+` 都认，实测），
 * 所以 `.` `-` `_` 之外的字符不会被拼成另一个查询。
 * @param params - 规范化参数。
 * @returns 带 `q` 的 URL。
 */
export function searchUrl(params: PairsParams): string {
  const url = new URL(`${DEXSCREENER_BASE}${SEARCH_PATH}`);
  url.searchParams.set('q', params.q);
  return url.toString();
}

/**
 * 把上游的一个交易对折成载荷里的那一项。
 *
 * base/quote 的 token 地址、`priceNative`、`marketCap`、`txns` 都不留：前三者与
 * `priceUsd`/`fdv` 重复，交易笔数没有消费者。
 * @param value - 上游 `pairs[i]`。
 * @returns 交易对；缺必填字段或价格不是数时 undefined（该对跳过）。
 */
function pairOf(value: unknown): DexPair | undefined {
  const record = recordOf(value);
  if (record === undefined) return undefined;
  const base = recordOf(record['baseToken']);
  const quote = recordOf(record['quoteToken']);
  const chainId = textOf(record['chainId']);
  const dexId = textOf(record['dexId']);
  const pairAddress = textOf(record['pairAddress']);
  const baseSymbol = base === undefined ? undefined : textOf(base['symbol']);
  const quoteSymbol = quote === undefined ? undefined : textOf(quote['symbol']);
  const priceUsd = numberOf(record['priceUsd']);
  if (chainId === undefined || dexId === undefined || pairAddress === undefined
    || baseSymbol === undefined || quoteSymbol === undefined || priceUsd === undefined) {
    return undefined;
  }

  const priceChangeH24 = nestedNumberOf(recordOf(record['priceChange']), 'h24');
  const volumeH24 = nestedNumberOf(recordOf(record['volume']), 'h24');
  const liquidityUsd = nestedNumberOf(recordOf(record['liquidity']), 'usd');
  const fdv = numberOf(record['fdv']);
  const url = textOf(record['url']);
  return {
    chainId,
    dexId,
    pairAddress,
    baseSymbol,
    quoteSymbol,
    priceUsd,
    ...(priceChangeH24 === undefined ? {} : { priceChangeH24 }),
    ...(volumeH24 === undefined ? {} : { volumeH24 }),
    ...(liquidityUsd === undefined ? {} : { liquidityUsd }),
    ...(fdv === undefined ? {} : { fdv }),
    ...(url === undefined ? {} : { url }),
  };
}

/** 流动性降序；没有流动性的排最后（`-Infinity` 也避免 NaN 比较）。 */
function byLiquidity(a: DexPair, b: DexPair): number {
  const left = a.liquidityUsd ?? Number.NEGATIVE_INFINITY;
  const right = b.liquidityUsd ?? Number.NEGATIVE_INFINITY;
  if (left === right) return 0;
  return right > left ? 1 : -1;
}

/**
 * 解析一次搜索。
 *
 * 空 `pairs` 是合法的「这个词没有交易对」；非空但一对都认不出是形状变化 ——
 * 两种都折成空载荷会让「上游改版」看起来像「查无此币」。
 *
 * @param body - 上游 JSON（`{schemaVersion, pairs}`）。
 * @param query - 实际发出去的关键词。
 * @param limit - 排序后最多留几对。
 * @returns 载荷；结构不符时 undefined。
 */
export function parsePairs(body: unknown, query: string, limit: number): PairsPayload | undefined {
  const record = recordOf(body);
  if (record === undefined) return undefined;
  const rows = record['pairs'];
  if (!Array.isArray(rows)) return undefined;

  const pairs: DexPair[] = [];
  for (const item of rows) {
    const pair = pairOf(item);
    if (pair !== undefined) pairs.push(pair);
  }
  if (pairs.length === 0 && rows.length > 0) return undefined;
  pairs.sort(byLiquidity);
  return { query, pairs: pairs.slice(0, limit) };
}

/**
 * 造 dataset 面。
 * @param options - 出站可注入（测试）。
 * @returns dataset 列表。
 */
export function dexscreenerDatasets(
  options: { readonly fetch?: EgressPort['fetchJson'] } = {},
): readonly DatasetProvider[] {
  const pairs: DatasetProvider = {
    id: PAIRS_DATASET,
    title: { zh: 'DEX 交易对搜索', en: 'DEX pair search' },
    description: {
      zh: '按关键词搜跨链 DEX 交易对：价格、24h 涨跌、成交额与流动性（免 Key）',
      en: 'Search cross-chain DEX pairs by keyword: price, 24h change, volume and liquidity; no key needed',
    },
    minIntervalMs: PAIRS_MIN_INTERVAL_MS,
    cacheTtlMs: PAIRS_MIN_INTERVAL_MS,
    params: {
      q: { type: 'string', description: '关键词：交易对或项目名，如 pepe（必填，1–64 字符）' },
      limit: {
        type: 'integer',
        minimum: PAIRS_LIMIT_MIN,
        maximum: PAIRS_LIMIT_MAX,
        description: `按流动性排序后最多返回几对，缺省 ${PAIRS_LIMIT_DEFAULT}`,
      },
    },
    async read(ctx) {
      const params = paramsOf(ctx.params);
      const url = searchUrl(params);
      let response: { readonly status: number; readonly body: unknown };
      try {
        response = options.fetch === undefined
          ? await ctx.port.fetchJson(url, { headers: { 'user-agent': USER_AGENT } })
          : await options.fetch(url, { headers: { 'user-agent': USER_AGENT } });
      } catch (error) {
        throw new DatasetError(
          'upstream-error',
          `DexScreener 请求失败：${error instanceof Error ? error.message : String(error)}`,
        );
      }
      if (response.status === 429) {
        throw new DatasetError('rate-limited', 'DexScreener 限流（HTTP 429），请稍后再读。');
      }
      if (response.status < 200 || response.status >= 300) {
        throw new DatasetError('upstream-error', `DexScreener 返回 HTTP ${response.status}。`);
      }
      const payload = parsePairs(response.body, params.q, params.limit);
      if (payload === undefined) {
        throw new DatasetError('upstream-error', 'DexScreener 响应不认识，接口可能已变。');
      }
      return payload;
    },
  };
  return [pairs];
}
