// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * Alternative.me 恐慌贪婪指数 → `alternative-me:fear-greed`。
 *
 * 上游 `GET https://api.alternative.me/fng/?limit=N` 回 `{ name, data, metadata }`：
 * `data` 按时间**倒序**、`value` 与 `timestamp` 都是字符串，`timestamp` 是**秒**。
 * 载荷统一折成升序的点，并把最新一条单独提出来给卡片用。
 *
 * @module dsh-invest-provider-alternative-me/host/datasets
 */

import type { DatasetProvider, EgressPort } from 'dsh-invest';
import {
  FEAR_GREED_DATASET,
  FNG_BASE,
  FNG_LIMIT_DEFAULT,
  FNG_LIMIT_MAX,
  FNG_LIMIT_MIN,
  FNG_MIN_INTERVAL_MS,
  FNG_PATH,
  USER_AGENT,
  type FearGreedPayload,
  type FearGreedPoint,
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

/** 有限数；上游把数值给成字符串。 */
function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/** 9999-12-31T23:59:59Z；再往后的秒数会让 `toISOString` 抛。 */
const MAX_TIMESTAMP_SECONDS = 253402300799;

/**
 * 秒级时间戳 → UTC 日期。
 *
 * 必须按 UTC 取日：本机在 +08 时区，`new Date(ts * 1000).toLocaleDateString()` 会把
 * 上游 UTC 午夜的点算到第二天，整条序列就错一天。
 */
function dayOf(value: unknown): string | undefined {
  const seconds = typeof value === 'number'
    ? value
    : typeof value === 'string' && /^\d+$/.test(value.trim())
      ? Number(value)
      : undefined;
  if (seconds === undefined || !Number.isInteger(seconds)
    || seconds < 0 || seconds > MAX_TIMESTAMP_SECONDS) {
    return undefined;
  }
  return new Date(seconds * 1000).toISOString().slice(0, 10);
}

/** 0–100 的指数值；越界说明上游换了口径，按坏行跳过。 */
function valueOf(value: unknown): number | undefined {
  const parsed = numberOf(value);
  return parsed === undefined || parsed < 0 || parsed > 100 ? undefined : parsed;
}

/** 规范化后的参数。 */
export interface FngParams {
  readonly limit: number;
}

/**
 * 校验参数。
 * @param params - 调用方参数（已过 `canonicalParams`）。
 * @returns 规范化后的参数。
 * @throws DatasetError `bad-args`。
 */
export function paramsOf(params: Readonly<Record<string, unknown>>): FngParams {
  const rawLimit = params['limit'];
  if (rawLimit === undefined) return { limit: FNG_LIMIT_DEFAULT };
  if (typeof rawLimit !== 'number' || !Number.isInteger(rawLimit)
    || rawLimit < FNG_LIMIT_MIN || rawLimit > FNG_LIMIT_MAX) {
    throw new DatasetError('bad-args', `limit 必须是 ${FNG_LIMIT_MIN}–${FNG_LIMIT_MAX} 的整数。`);
  }
  return { limit: rawLimit };
}

/**
 * 造请求 URL。
 * @param params - 规范化参数。
 * @returns 带 `limit` 的端点。
 */
export function fngUrl(params: FngParams): string {
  const url = new URL(FNG_PATH, FNG_BASE);
  url.searchParams.set('limit', String(params.limit));
  return url.toString();
}

/**
 * 解析上游响应。
 *
 * `data: []` 是合法的「上游确实没有点」，返回只有 `points` 的载荷；非空数组里一行都
 * 认不出、或 `metadata.error` 非空，才是形状/上游错误。`time_until_update` 只有最新
 * 一行有，这里刻意不读：它是刷新倒计时，不属于历史事实。
 *
 * @param body - 上游 JSON。
 * @param limit - 最多回几个点（按最新的往前取）。
 * @returns 载荷；结构不符时 undefined。
 */
export function parseFng(body: unknown, limit: number): FearGreedPayload | undefined {
  const envelope = recordOf(body);
  if (envelope === undefined) return undefined;
  const metadata = recordOf(envelope['metadata']);
  if (metadata !== undefined && textOf(metadata['error']) !== undefined) return undefined;

  const data = envelope['data'];
  if (!Array.isArray(data)) return undefined;

  const byDate = new Map<string, FearGreedPoint>();
  let recognised = 0;
  for (const item of data) {
    const record = recordOf(item);
    if (record === undefined) continue;
    const date = dayOf(record['timestamp']);
    const value = valueOf(record['value']);
    const classification = textOf(record['value_classification']);
    if (date === undefined || value === undefined || classification === undefined) continue;
    recognised += 1;
    byDate.set(date, { date, value, classification });
  }
  // 非空但一行都认不出 = 形状变了；不能当成「没有数据」。
  if (data.length > 0 && recognised === 0) return undefined;

  const points = [...byDate.values()]
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    .slice(-limit);
  const latest = points.at(-1);
  return latest === undefined ? { points } : { latest, points };
}

/**
 * 造 dataset 面。
 * @param options - 出站可注入（测试）。
 * @returns dataset 列表。
 */
export function alternativeMeDatasets(
  options: { readonly fetch?: EgressPort['fetchJson'] } = {},
): readonly DatasetProvider[] {
  const fearGreed: DatasetProvider = {
    id: FEAR_GREED_DATASET,
    title: { zh: '加密恐慌贪婪指数', en: 'Crypto Fear & Greed' },
    description: {
      zh: 'Alternative.me 的 0–100 加密市场情绪指数：最新值与分类、历史日点（升序）',
      en: 'Alternative.me 0–100 crypto sentiment index: latest reading and classification plus history (ascending)',
    },
    minIntervalMs: FNG_MIN_INTERVAL_MS,
    cacheTtlMs: FNG_MIN_INTERVAL_MS,
    params: {
      limit: {
        type: 'integer',
        minimum: FNG_LIMIT_MIN,
        maximum: FNG_LIMIT_MAX,
        description: `最多回几个日点（从最新往前取），缺省 ${FNG_LIMIT_DEFAULT}`,
      },
    },
    async read(ctx) {
      const params = paramsOf(ctx.params);
      const url = fngUrl(params);
      let response: { readonly status: number; readonly body: unknown };
      try {
        response = options.fetch === undefined
          ? await ctx.port.fetchJson(url, { headers: { 'user-agent': USER_AGENT } })
          : await options.fetch(url, { headers: { 'user-agent': USER_AGENT } });
      } catch (error) {
        throw new DatasetError(
          'upstream-error',
          `Alternative.me 请求失败：${error instanceof Error ? error.message : String(error)}`,
        );
      }
      if (response.status === 429) {
        throw new DatasetError('rate-limited', 'Alternative.me 限流（HTTP 429），请稍后再读。');
      }
      if (response.status < 200 || response.status >= 300) {
        throw new DatasetError('upstream-error', `Alternative.me 返回 HTTP ${response.status}。`);
      }
      const payload = parseFng(response.body, params.limit);
      if (payload === undefined) {
        throw new DatasetError('upstream-error', 'Alternative.me 响应不认识，接口可能已变。');
      }
      return payload;
    },
  };
  return [fearGreed];
}
