/**
 * Blockchain.com 链上数据 → `blockchain-com:stats` / `blockchain-com:chart`。
 *
 * 两条上游都不需要 Key，形状也都很稳：`/stats` 一个大对象，`/charts/{chart}` 一个
 * `{status, name, unit, period, description, values:[{x,y}]}`。实际的坑在**单位**与
 * **`timespan` 的拼写**上（`1month` 回 404，`1months` 才是 200），见 shared 侧注释。
 *
 * @module dsh-invest-provider-blockchain-com/host/datasets
 */

import type { DatasetProvider, DatasetReadContext, EgressPort } from 'dsh-invest';
import {
  CHAIN_BASE,
  CHART_DATASET,
  CHART_DEFAULT,
  CHART_IDS,
  CHART_INTERVAL_MS,
  CHART_LIMIT_DEFAULT,
  CHART_LIMIT_MAX,
  CHART_LIMIT_MIN,
  CHART_TIMESPANS,
  CHART_TIMESPAN_DEFAULT,
  CHART_TIMESPAN_UPSTREAM,
  CHART_UNIT,
  MEMPOOL_CHART,
  MEMPOOL_TIMESPAN,
  STATS_DATASET,
  STATS_INTERVAL_MS,
  USER_AGENT,
  type ChartId,
  type ChartPayload,
  type ChartPoint,
  type ChartTimespan,
  type StatsPayload,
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

/** 有限数；上游也偶发把数值给成字符串。 */
function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/** epoch 毫秒 → UTC 日 `YYYY-MM-DD`。 */
function dayOfEpochMs(ms: number): string | undefined {
  if (!Number.isFinite(ms) || ms <= 0) return undefined;
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return undefined;
  return date.toISOString().slice(0, 10);
}

/** epoch 秒 → UTC 日 `YYYY-MM-DD`。 */
function dayOfEpochSeconds(seconds: number): string | undefined {
  return dayOfEpochMs(seconds * 1000);
}

/** `/stats` 的 URL。 */
export function statsUrl(): string {
  return `${CHAIN_BASE}/stats`;
}

/**
 * 按**上游写法**拼图表 URL。
 *
 * 只有 `chart` 与 `timespan` 进查询串；`limit` 是我们自己取末尾，不发给上游 ——
 * 上游没有「只回 N 点」的参数，传了也不认。
 * @param chart - 图表 id。
 * @param upstreamTimespan - 上游认的窗口写法（`1months` / `3days` 这类）。
 * @returns 图表端点 URL。
 */
function upstreamChartUrl(chart: ChartId, upstreamTimespan: string): string {
  return `${CHAIN_BASE}/charts/${chart}?timespan=${upstreamTimespan}&format=json`;
}

/**
 * `/charts/{chart}` 的 URL。
 * @param chart - 图表 id。
 * @param timespan - 对外窗口（请求时换成上游认的写法）。
 * @returns 图表端点 URL。
 */
export function chartUrl(chart: ChartId, timespan: ChartTimespan): string {
  return upstreamChartUrl(chart, CHART_TIMESPAN_UPSTREAM[timespan]);
}

/**
 * 取「内存池大小最后一点」的 URL。
 *
 * 窗口取 3 天：这条序列在上游本来就滞后（2026-11-28 实测落后约 27 小时），3 天既装得下
 * 当前值，也在上游停更时自然回空 —— 那样 `mempoolSize` 被省略，而不是报一个月前的数。
 * @returns mempool-size 端点 URL。
 */
export function mempoolUrl(): string {
  return upstreamChartUrl(MEMPOOL_CHART, MEMPOOL_TIMESPAN);
}

/**
 * 解析统计快照。
 *
 * `timestamp` 是必填：它是 `asOf` 的唯一来源，缺了就分不清这份数是什么时候的，
 * 按形状变化处理。其余字段缺一个就少一个键。
 * @param body - 上游 JSON。
 * @returns 载荷；`timestamp` 不认识时 undefined。
 */
export function parseStats(body: unknown): StatsPayload | undefined {
  const record = recordOf(body);
  if (record === undefined) return undefined;
  const asOf = dayOfEpochMs(numberOf(record['timestamp']) ?? Number.NaN);
  if (asOf === undefined) return undefined;

  const field = (key: string): number | undefined => numberOf(record[key]);
  const marketPriceUsd = field('market_price_usd');
  const hashRate = field('hash_rate');
  const nTx = field('n_tx');
  const totalBtc = field('totalbc');
  const difficulty = field('difficulty');
  return {
    asOf,
    ...(marketPriceUsd === undefined ? {} : { marketPriceUsd }),
    ...(hashRate === undefined ? {} : { hashRate }),
    ...(nTx === undefined ? {} : { nTx }),
    ...(totalBtc === undefined ? {} : { totalBtc }),
    ...(difficulty === undefined ? {} : { difficulty }),
  };
}

/**
 * 解析图表序列。
 *
 * 上游 `values` 是升序的 `{x: epoch 秒, y: number}`；这里排序后取**末尾** `limit` 个
 * （最近的那一段）。空 `values` 是合法的空序列 —— 上游确实没有这个窗口的观测时它就这么回。
 *
 * `status` 不是 `ok` 时按形状不认识处理：HTTP 200 带 `{"status":"not-found"}` 的情形
 * 真实存在（就是 `timespan` 拼错时），不能当成「这个窗口没有数据」。
 *
 * @param body - 上游 JSON。
 * @param chart - 图表 id。
 * @param limit - 最多保留几个点。
 * @returns 载荷；形状不认识时 undefined。
 */
export function parseChart(body: unknown, chart: ChartId, limit: number): ChartPayload | undefined {
  const record = recordOf(body);
  if (record === undefined) return undefined;
  const status = textOf(record['status']);
  if (status !== undefined && status !== 'ok') return undefined;
  const values = record['values'];
  if (!Array.isArray(values)) return undefined;

  const unit = textOf(record['unit']) ?? CHART_UNIT[chart];
  const points: ChartPoint[] = [];
  for (const item of values) {
    const row = recordOf(item);
    if (row === undefined) continue;
    const seconds = numberOf(row['x']);
    const value = numberOf(row['y']);
    if (seconds === undefined || value === undefined) continue;
    const date = dayOfEpochSeconds(seconds);
    if (date === undefined) continue;
    points.push({ date, value });
  }
  // 非空但一行都认不出 = 形状变了；空数组才是「这个窗口没有观测」。
  if (points.length === 0 && values.length > 0) return undefined;

  points.sort((left, right) => (left.date < right.date ? -1 : left.date > right.date ? 1 : 0));
  return { chart, unit, points: points.slice(-limit) };
}

/** 规范化后的图表参数。 */
export interface ChartParams {
  readonly chart: ChartId;
  readonly timespan: ChartTimespan;
  readonly limit: number;
}

/**
 * 校验 `blockchain-com:chart` 的参数。
 * @param params - 调用方参数（已过 `canonicalParams`）。
 * @returns 规范化后的参数。
 * @throws DatasetError `bad-args`。
 */
export function chartParamsOf(params: Readonly<Record<string, unknown>>): ChartParams {
  const rawChart = params['chart'];
  if (rawChart !== undefined && !CHART_IDS.includes(rawChart as ChartId)) {
    throw new DatasetError('bad-args', `chart 只能是 ${CHART_IDS.join(' / ')}。`);
  }
  const rawTimespan = params['timespan'];
  if (rawTimespan !== undefined && !CHART_TIMESPANS.includes(rawTimespan as ChartTimespan)) {
    throw new DatasetError('bad-args', `timespan 只能是 ${CHART_TIMESPANS.join(' / ')}。`);
  }
  const rawLimit = params['limit'];
  const limit = rawLimit === undefined
    ? CHART_LIMIT_DEFAULT
    : (typeof rawLimit === 'number' && Number.isInteger(rawLimit)
      && rawLimit >= CHART_LIMIT_MIN && rawLimit <= CHART_LIMIT_MAX)
      ? rawLimit
      : undefined;
  if (limit === undefined) {
    throw new DatasetError('bad-args', `limit 必须是 ${CHART_LIMIT_MIN}–${CHART_LIMIT_MAX} 的整数。`);
  }
  return {
    chart: (rawChart ?? CHART_DEFAULT) as ChartId,
    timespan: (rawTimespan ?? CHART_TIMESPAN_DEFAULT) as ChartTimespan,
    limit,
  };
}

/**
 * 打一次上游。
 * @param url - 请求 URL。
 * @param ctx - 读取上下文（拿 `ctx.port`）。
 * @param fetch - 出站面（测试可注入）。
 * @param what - 错误消息里的上游名。
 * @returns 状态码与 body。
 * @throws DatasetError 出站抛错时折 `upstream-error`。
 */
async function request(
  url: string,
  ctx: DatasetReadContext,
  fetch: EgressPort['fetchJson'],
  what: string,
): Promise<{ readonly status: number; readonly body: unknown }> {
  try {
    return await fetch(url, { headers: { 'user-agent': USER_AGENT } });
  } catch (error) {
    throw new DatasetError(
      'upstream-error',
      `${what}请求失败：${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/**
 * 取内存池大小的最后一点。
 *
 * 这是 `stats` 的**可选**补丁，所以任何失败（限流、5xx、形状变化、出站抛错）都折成
 * `undefined`：它不该让一整份统计快照读不出来。
 * @param ctx - 读取上下文。
 * @param fetch - 出站面。
 * @returns 字节数；取不到时 undefined。
 */
async function latestMempool(
  ctx: DatasetReadContext,
  fetch: EgressPort['fetchJson'],
): Promise<number | undefined> {
  try {
    const response = await request(mempoolUrl(), ctx, fetch, 'Blockchain.com 内存池 ');
    if (response.status < 200 || response.status >= 300) return undefined;
    const points = parseChart(response.body, MEMPOOL_CHART, 1)?.points ?? [];
    const last: ChartPoint | undefined = points[points.length - 1];
    return last?.value;
  } catch {
    return undefined;
  }
}

/**
 * 造 dataset 面。
 * @param options - 出站可注入（测试）。
 * @returns 两个 dataset。
 */
export function chainDatasets(
  options: { readonly fetch?: EgressPort['fetchJson'] } = {},
): readonly DatasetProvider[] {
  const fetchOf = (ctx: DatasetReadContext): EgressPort['fetchJson'] => options.fetch ?? ctx.port.fetchJson;

  const stats: DatasetProvider = {
    id: STATS_DATASET,
    title: { zh: '比特币链上统计快照', en: 'Bitcoin On-chain Stats' },
    description: {
      zh: '比特币价格、哈希率、每日交易笔数、总供应、难度与内存池大小（上游原值，不换算）',
      en: 'Bitcoin price, hash rate, daily transactions, total supply, difficulty and mempool size (raw upstream values)',
    },
    minIntervalMs: STATS_INTERVAL_MS,
    cacheTtlMs: STATS_INTERVAL_MS,
    async read(ctx) {
      const egress = fetchOf(ctx);
      // 两条请求并发：内存池那一条永远不会 reject，所以统计失败时它的结果只是被丢掉。
      const [response, mempoolSize] = await Promise.all([
        request(statsUrl(), ctx, egress, 'Blockchain.com 统计 '),
        latestMempool(ctx, egress),
      ]);
      if (response.status === 429) {
        throw new DatasetError('rate-limited', 'Blockchain.com 限流（HTTP 429），请稍后再读。');
      }
      if (response.status === 404) {
        // 固定端点回 404 意味着它被下线了：重试一万次也一样，别让界面一直转圈。
        throw new DatasetError('not-covered', 'Blockchain.com 不再提供 /stats（HTTP 404）。');
      }
      if (response.status < 200 || response.status >= 300) {
        throw new DatasetError('upstream-error', `Blockchain.com 统计返回 HTTP ${response.status}。`);
      }
      const payload = parseStats(response.body);
      if (payload === undefined) {
        throw new DatasetError('upstream-error', 'Blockchain.com 统计的响应不认识（缺 timestamp），接口可能已变。');
      }
      return mempoolSize === undefined ? payload : { ...payload, mempoolSize };
    },
  };

  const chart: DatasetProvider = {
    id: CHART_DATASET,
    title: { zh: '比特币链上图表序列', en: 'Bitcoin On-chain Chart Series' },
    description: {
      zh: 'market-price / hash-rate / n-transactions / difficulty / mempool-size 的按日序列（含上游单位原文）',
      en: 'Daily series for market-price, hash-rate, n-transactions, difficulty or mempool-size, with the upstream unit verbatim',
    },
    minIntervalMs: CHART_INTERVAL_MS,
    cacheTtlMs: CHART_INTERVAL_MS,
    params: {
      chart: {
        type: 'string',
        enum: [...CHART_IDS],
        description: `图表，缺省 ${CHART_DEFAULT}`,
      },
      timespan: {
        type: 'string',
        enum: [...CHART_TIMESPANS],
        description: `窗口，缺省 ${CHART_TIMESPAN_DEFAULT}`,
      },
      limit: {
        type: 'integer',
        minimum: CHART_LIMIT_MIN,
        maximum: CHART_LIMIT_MAX,
        description: `最多几个点（取末尾），缺省 ${CHART_LIMIT_DEFAULT}`,
      },
    },
    async read(ctx) {
      const params = chartParamsOf(ctx.params);
      const response = await request(chartUrl(params.chart, params.timespan), ctx, fetchOf(ctx), 'Blockchain.com 图表 ');
      if (response.status === 404) {
        throw new DatasetError(
          'not-covered',
          `Blockchain.com 没有 ${params.chart} 的 ${params.timespan} 序列（HTTP 404）。`,
        );
      }
      if (response.status === 429) {
        throw new DatasetError('rate-limited', 'Blockchain.com 限流（HTTP 429），请稍后再读。');
      }
      if (response.status < 200 || response.status >= 300) {
        throw new DatasetError('upstream-error', `Blockchain.com 图表返回 HTTP ${response.status}。`);
      }
      const payload = parseChart(response.body, params.chart, params.limit);
      if (payload === undefined) {
        /*
         * 形状不认识也折 `not-covered`：`chart` 与 `timespan` 都是枚举，走到这里说明
         * 上游不再按这个形状服务这条序列 —— 与 404 是同一件事，重试没有用。
         * 代价是上游偶发的坏响应会被当成「不支持」，好在它不会让界面无限重试。
         */
        throw new DatasetError('not-covered', `Blockchain.com ${params.chart} 的响应形状不认识，接口可能已变。`);
      }
      return payload;
    },
  };

  return [stats, chart];
}
