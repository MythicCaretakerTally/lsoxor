// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * DeFiLlama → 三个 dataset：链 TVL 排行、单链 TVL 历史、稳定币市值。
 *
 * 三个上游的规模差很多：`/v2/chains` 约 58 KB、单链历史约 124 KB，而
 * `/stablecoins?includePrices=true` 是 **587 KB** —— 每资产还带 `chainCirculating`
 * 的逐链拆分。dataset 载荷上限是 512 KiB，所以稳定币必须只取需要的字段再返回，
 * 不能把上游对象原样透传。
 *
 * @module dsh-invest-provider-defillama/host/datasets
 */

import type { DatasetProvider, DatasetReadContext, EgressPort } from 'dsh-invest';
import {
  CHAIN_DEFAULT,
  CHAIN_PATTERN,
  CHAINS_DATASET,
  CHAINS_LIMIT_DEFAULT,
  CHAINS_LIMIT_MAX,
  CHAINS_LIMIT_MIN,
  CHAINS_PATH,
  CHAIN_TVL_DATASET,
  CHAIN_TVL_LIMIT_DEFAULT,
  CHAIN_TVL_LIMIT_MAX,
  CHAIN_TVL_LIMIT_MIN,
  CHAIN_TVL_PATH,
  INTERVAL_MS,
  LLAMA_BASE,
  STABLECOINS_BASE,
  STABLECOINS_DATASET,
  STABLECOINS_LIMIT_DEFAULT,
  STABLECOINS_LIMIT_MAX,
  STABLECOINS_LIMIT_MIN,
  STABLECOINS_PATH,
  USER_AGENT,
  type ChainRow,
  type ChainsPayload,
  type ChainTvlPayload,
  type StablecoinRow,
  type StablecoinsPayload,
} from '../shared/datasets.ts';

/** 带数据面错误码的异常；核心按 `code` 折成客户端错误码。 */
export class DatasetError extends Error {
  readonly code: 'bad-args' | 'rate-limited' | 'not-covered' | 'upstream-error';

  constructor(
    code: 'bad-args' | 'rate-limited' | 'not-covered' | 'upstream-error',
    message: string,
  ) {
    super(message);
    this.name = 'DatasetError';
    this.code = code;
  }
}

/** 稳定币口径：三个上游字段（`circulating` / `circulatingPrevDay`）里我们只认这一个键。 */
const STABLE_PEG = 'peggedUSD';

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

/** 有限数；上游偶尔把数值写成字符串。 */
function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/** epoch 秒 → UTC 日期 `YYYY-MM-DD`。 */
function utcDayOf(seconds: number): string | undefined {
  const date = new Date(seconds * 1000);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString().slice(0, 10);
}

/** `circulating` / `circulatingPrevDay` 里的 `peggedUSD` 数值。 */
function peggedUsdOf(value: unknown): number | undefined {
  const record = recordOf(value);
  return record === undefined ? undefined : numberOf(record[STABLE_PEG]);
}

/** 通用的 `limit` 校验。 */
function limitOf(raw: unknown, min: number, max: number, fallback: number, what: string): number {
  if (raw === undefined) return fallback;
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < min || raw > max) {
    throw new DatasetError('bad-args', `limit 必须是 ${min}–${max} 的整数（${what}）。`);
  }
  return raw;
}

/** `defillama:chains` 规范化后的参数。 */
export interface ChainsParams {
  readonly limit: number;
}

/**
 * 校验 `defillama:chains` 的参数。
 * @param params - 调用方参数（已过 `canonicalParams`）。
 * @returns 规范化后的参数。
 * @throws DatasetError `bad-args`。
 */
export function chainsParamsOf(params: Readonly<Record<string, unknown>>): ChainsParams {
  return {
    limit: limitOf(params['limit'], CHAINS_LIMIT_MIN, CHAINS_LIMIT_MAX, CHAINS_LIMIT_DEFAULT, '链条数'),
  };
}

/** `defillama:chain-tvl` 规范化后的参数。 */
export interface ChainTvlParams {
  readonly chain: string;
  readonly limit: number;
}

/**
 * 校验 `defillama:chain-tvl` 的参数。
 * @param params - 调用方参数（已过 `canonicalParams`）。
 * @returns 规范化后的参数。
 * @throws DatasetError `bad-args`。
 */
export function chainTvlParamsOf(params: Readonly<Record<string, unknown>>): ChainTvlParams {
  const raw = params['chain'];
  if (raw !== undefined && typeof raw !== 'string') {
    throw new DatasetError('bad-args', 'chain 必须是字符串（如 Ethereum、OP Mainnet）。');
  }
  const chain = (raw ?? CHAIN_DEFAULT).trim();
  if (!CHAIN_PATTERN.test(chain)) {
    throw new DatasetError(
      'bad-args',
      'chain 只允许字母、数字、空格与 - .（1–40 字符），如 Ethereum、Base、OP Mainnet。',
    );
  }
  return {
    chain,
    limit: limitOf(params['limit'], CHAIN_TVL_LIMIT_MIN, CHAIN_TVL_LIMIT_MAX, CHAIN_TVL_LIMIT_DEFAULT, '天数'),
  };
}

/** `defillama:stablecoins` 规范化后的参数。 */
export interface StablecoinsParams {
  readonly limit: number;
}

/**
 * 校验 `defillama:stablecoins` 的参数。
 * @param params - 调用方参数（已过 `canonicalParams`）。
 * @returns 规范化后的参数。
 * @throws DatasetError `bad-args`。
 */
export function stablecoinsParamsOf(params: Readonly<Record<string, unknown>>): StablecoinsParams {
  return {
    limit: limitOf(
      params['limit'],
      STABLECOINS_LIMIT_MIN,
      STABLECOINS_LIMIT_MAX,
      STABLECOINS_LIMIT_DEFAULT,
      '稳定币条数',
    ),
  };
}

/** `/v2/chains` 的 URL。 */
export function chainsUrl(): string {
  return `${LLAMA_BASE}${CHAINS_PATH}`;
}

/**
 * 单链历史 TVL 的 URL。
 *
 * 链名已经过白名单，仍然编码一次：上游链名里有空格（`OP Mainnet`），编码后
 * 路径才是 `%20`，不会变成查询串边界。
 * @param chain - 已校验的链名。
 * @returns URL。
 */
export function chainTvlUrl(chain: string): string {
  return `${LLAMA_BASE}${CHAIN_TVL_PATH}/${encodeURIComponent(chain)}`;
}

/** 稳定币清单的 URL（`includePrices=true` 才有 `price`，本项目不读价格但保持端点稳定）。 */
export function stablecoinsUrl(): string {
  return `${STABLECOINS_BASE}${STABLECOINS_PATH}`;
}

/**
 * 解析链 TVL 排行。
 *
 * 上游返回的顺序不是按 TVL 排的（426 条里第一条可能是 0），排序必须自己做。
 * `totalTvl` 是**全部**链的合计：截断到 `limit` 之后的切片自己加一遍就有，
 * 而「DeFi 总 TVL」只有上游这一份。
 *
 * @param body - `/v2/chains` 的 JSON。
 * @param limit - 最多保留几条。
 * @returns 载荷；非数组、或非空数组里一行都认不出时 undefined。空数组是合法空。
 */
export function parseChains(body: unknown, limit: number): ChainsPayload | undefined {
  if (!Array.isArray(body)) return undefined;
  let totalTvl = 0;
  const rows: ChainRow[] = [];
  for (const item of body) {
    const record = recordOf(item);
    if (record === undefined) continue;
    const name = textOf(record['name']);
    const tvl = numberOf(record['tvl']);
    if (name === undefined || tvl === undefined) continue;
    totalTvl += tvl;
    const tokenSymbol = textOf(record['tokenSymbol']);
    const chainId = numberOf(record['chainId']);
    rows.push({
      name,
      tvl,
      ...(tokenSymbol === undefined ? {} : { tokenSymbol }),
      ...(chainId === undefined ? {} : { chainId }),
    });
  }
  if (body.length > 0 && rows.length === 0) return undefined;
  rows.sort((left, right) => (right.tvl - left.tvl) || (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
  return { chains: rows.slice(0, limit), totalTvl };
}

/**
 * 解析单链历史 TVL。
 *
 * 上游给的是 epoch **秒**（不是毫秒），日期按 UTC 折算；同一日重复时留后一行。
 * 输出升序，`limit` 截的是**尾部最近 N 天**。
 *
 * @param body - `/v2/historicalChainTvl/{chain}` 的 JSON。
 * @param chain - 请求的链名，原样回显。
 * @param limit - 最多保留几个点。
 * @returns 载荷；非数组、或非空数组里一行都认不出时 undefined。空数组是合法空。
 */
export function parseChainTvl(body: unknown, chain: string, limit: number): ChainTvlPayload | undefined {
  if (!Array.isArray(body)) return undefined;
  const byDay = new Map<string, number>();
  for (const item of body) {
    const record = recordOf(item);
    if (record === undefined) continue;
    const seconds = numberOf(record['date']);
    const tvl = numberOf(record['tvl']);
    if (seconds === undefined || tvl === undefined) continue;
    const day = utcDayOf(seconds);
    if (day === undefined) continue;
    byDay.set(day, tvl);
  }
  if (body.length > 0 && byDay.size === 0) return undefined;
  const points = [...byDay.entries()]
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([date, tvl]) => ({ date, tvl }));
  return { chain, points: points.slice(-limit) };
}

/**
 * 解析稳定币清单。
 *
 * 只收 `peggedUSD` 口径：上游另有 EUR / JPY / VAR 等口径，它们的 `circulating`
 * 是各自币种，混进同一个 `totalCirculating` 就是不同币种相加。非 USD 资产跳过。
 *
 * 载荷只保留五个字段 —— 上游每条资产还带 `chainCirculating` 的逐链拆分，
 * 那是 587 KB 里的绝大部分，而 dataset 载荷上限是 512 KiB。
 *
 * @param body - `/stablecoins` 的 JSON。
 * @param limit - 最多保留几条。
 * @returns 载荷；缺 `peggedAssets`、有资产却一条都认不出、或全是 USD 资产却没有
 *   一个 `peggedUSD` 数（键名变了）时 undefined。空数组是合法空。
 */
export function parseStablecoins(body: unknown, limit: number): StablecoinsPayload | undefined {
  const root = recordOf(body);
  if (root === undefined) return undefined;
  const assets = root['peggedAssets'];
  if (!Array.isArray(assets)) return undefined;

  let recognized = 0;
  let usdAssets = 0;
  let totalCirculating = 0;
  const rows: StablecoinRow[] = [];
  for (const item of assets) {
    const asset = recordOf(item);
    if (asset === undefined) continue;
    const name = textOf(asset['name']);
    const symbol = textOf(asset['symbol']);
    const pegType = textOf(asset['pegType']);
    if (name === undefined || symbol === undefined || pegType === undefined) continue;
    recognized += 1;
    if (pegType !== STABLE_PEG) continue;
    usdAssets += 1;
    const circulating = peggedUsdOf(asset['circulating']);
    if (circulating === undefined) continue;
    totalCirculating += circulating;
    const prevDay = peggedUsdOf(asset['circulatingPrevDay']);
    rows.push({
      name,
      symbol,
      pegType,
      circulating,
      ...(prevDay === undefined ? {} : { circulatingPrevDay: prevDay }),
    });
  }
  if (assets.length > 0 && recognized === 0) return undefined;
  if (usdAssets > 0 && rows.length === 0) return undefined;
  rows.sort((left, right) => (right.circulating - left.circulating)
    || (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
  return { stablecoins: rows.slice(0, limit), totalCirculating };
}

/** 一次上游读取；`fetch` 可注入（测试）。 */
type ReadJson = EgressPort['fetchJson'];

/** 出站响应。 */
interface UpstreamResponse {
  readonly status: number;
  readonly body: unknown;
}

/** 请求上游；网络异常折 `upstream-error`。 */
async function request(
  label: string,
  url: string,
  ctx: DatasetReadContext,
  fetch: ReadJson | undefined,
): Promise<UpstreamResponse> {
  try {
    return fetch === undefined
      ? await ctx.port.fetchJson(url, { headers: { 'user-agent': USER_AGENT } })
      : await fetch(url, { headers: { 'user-agent': USER_AGENT } });
  } catch (error) {
    throw new DatasetError(
      'upstream-error',
      `${label} 请求失败：${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/**
 * 把 HTTP 状态折成数据面错误码。
 * @param response - 上游响应。
 * @param label - 消息里的源名。
 * @param notCovered - 404 的消息（链不存在 vs 端点不存在是两件事）。
 * @throws DatasetError 非 2xx 时。
 */
function assertStatus(response: UpstreamResponse, label: string, notCovered: string): void {
  if (response.status === 404) throw new DatasetError('not-covered', notCovered);
  if (response.status === 429) {
    throw new DatasetError('rate-limited', `${label} 限流（HTTP 429），请稍后再读。`);
  }
  if (response.status < 200 || response.status >= 300) {
    throw new DatasetError('upstream-error', `${label} 返回 HTTP ${response.status}。`);
  }
}

/**
 * 造 dataset 面。
 * @param options - 出站可注入（测试）。
 * @returns 三个 dataset。
 */
export function defillamaDatasets(
  options: { readonly fetch?: ReadJson } = {},
): readonly DatasetProvider[] {
  const chains: DatasetProvider = {
    id: CHAINS_DATASET,
    title: { zh: 'DeFiLlama 链 TVL', en: 'DeFiLlama chain TVL' },
    description: {
      zh: '各链锁仓总额（按 TVL 降序取前 N 条）与全部链合计',
      en: 'Total value locked per chain, ranked by TVL, plus the all-chain total',
    },
    minIntervalMs: INTERVAL_MS,
    cacheTtlMs: INTERVAL_MS,
    params: {
      limit: {
        type: 'integer',
        minimum: CHAINS_LIMIT_MIN,
        maximum: CHAINS_LIMIT_MAX,
        description: `最多几条链，缺省 ${CHAINS_LIMIT_DEFAULT}`,
      },
    },
    async read(ctx) {
      const params = chainsParamsOf(ctx.params);
      const label = 'DeFiLlama 链清单';
      const response = await request(label, chainsUrl(), ctx, options.fetch);
      assertStatus(response, label, `${label}端点不存在（HTTP 404）。`);
      const payload = parseChains(response.body, params.limit);
      if (payload === undefined) {
        throw new DatasetError('upstream-error', `${label}响应形状不认识，接口可能已变。`);
      }
      return payload;
    },
  };

  const chainTvl: DatasetProvider = {
    id: CHAIN_TVL_DATASET,
    title: { zh: '链 TVL 历史', en: 'Chain TVL history' },
    description: {
      zh: '单条链的逐日 TVL（epoch 秒折 UTC 日期，取最近 N 天）',
      en: 'Daily TVL for one chain (UTC dates), the latest N days',
    },
    minIntervalMs: INTERVAL_MS,
    cacheTtlMs: INTERVAL_MS,
    params: {
      chain: {
        type: 'string',
        description: `链名，如 Ethereum / Base / OP Mainnet，缺省 ${CHAIN_DEFAULT}`,
      },
      limit: {
        type: 'integer',
        minimum: CHAIN_TVL_LIMIT_MIN,
        maximum: CHAIN_TVL_LIMIT_MAX,
        description: `最多几个点（取尾部最近 N 天），缺省 ${CHAIN_TVL_LIMIT_DEFAULT}`,
      },
    },
    async read(ctx) {
      const params = chainTvlParamsOf(ctx.params);
      const label = `DeFiLlama 链「${params.chain}」的 TVL 历史`;
      const response = await request(label, chainTvlUrl(params.chain), ctx, options.fetch);
      assertStatus(response, label, `DeFiLlama 没有链「${params.chain}」（HTTP 404）。`);
      const payload = parseChainTvl(response.body, params.chain, params.limit);
      if (payload === undefined) {
        throw new DatasetError('upstream-error', `${label}响应形状不认识，接口可能已变。`);
      }
      return payload;
    },
  };

  const stablecoins: DatasetProvider = {
    id: STABLECOINS_DATASET,
    title: { zh: 'DeFiLlama 稳定币', en: 'DeFiLlama stablecoins' },
    description: {
      zh: '按流通量降序的美元稳定币（前 N 条）与全部合计',
      en: 'USD-pegged stablecoins ranked by circulating supply, plus the total',
    },
    minIntervalMs: INTERVAL_MS,
    cacheTtlMs: INTERVAL_MS,
    params: {
      limit: {
        type: 'integer',
        minimum: STABLECOINS_LIMIT_MIN,
        maximum: STABLECOINS_LIMIT_MAX,
        description: `最多几种稳定币，缺省 ${STABLECOINS_LIMIT_DEFAULT}`,
      },
    },
    async read(ctx) {
      const params = stablecoinsParamsOf(ctx.params);
      const label = 'DeFiLlama 稳定币清单';
      const response = await request(label, stablecoinsUrl(), ctx, options.fetch);
      assertStatus(response, label, `${label}端点不存在（HTTP 404）。`);
      const payload = parseStablecoins(response.body, params.limit);
      if (payload === undefined) {
        throw new DatasetError('upstream-error', `${label}响应形状不认识，接口可能已变。`);
      }
      return payload;
    },
  };

  return [chains, chainTvl, stablecoins];
}
