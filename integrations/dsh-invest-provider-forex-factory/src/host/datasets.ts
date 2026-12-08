/**
 * Forex Factory 本周财经日历 → `forex-factory:calendar`。
 *
 * 上游是**单个 JSON 文件**（没有查询参数），所以包内按 15 分钟缓存整份响应：
 * 否则 `impact=high` 与 `impact=low` 是两个 topic 键，会各自打一次上游 ——
 * 而这正是上游回 429 的原因。
 *
 * @module dsh-invest-provider-forex-factory/host/datasets
 */

import type { DatasetProvider, DatasetReadContext, EgressPort } from 'dsh-invest';
import {
  CALENDAR_CACHE_MS,
  CALENDAR_COUNTRY_ALL,
  CALENDAR_DATASET,
  CALENDAR_IMPACTS,
  CALENDAR_LIMIT_DEFAULT,
  CALENDAR_LIMIT_MAX,
  CALENDAR_LIMIT_MIN,
  CALENDAR_MIN_INTERVAL_MS,
  CALENDAR_URL,
  USER_AGENT,
  type CalendarEvent,
  type CalendarImpact,
  type CalendarPayload,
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

/** 非空字符串（去掉首尾空白）。 */
function textOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

/**
 * 带时区的 ISO-8601 时刻。
 *
 * 不接受裸日期：上游给的是带偏移的时刻，缺了偏移就无法排序，也没法说「这是几点」。
 */
const ZONED_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;

/** 三位国家/货币代码。 */
const COUNTRY = /^[A-Z]{3}$/;

/** 规范化后的参数。 */
export interface CalendarParams {
  readonly impact: CalendarImpact;
  /** `all` 或三位大写代码。 */
  readonly country: string;
  readonly limit: number;
}

/**
 * 校验参数。
 * @param params - 调用方参数（已过 `canonicalParams`）。
 * @returns 规范化后的参数。
 * @throws DatasetError `bad-args`。
 */
export function paramsOf(params: Readonly<Record<string, unknown>>): CalendarParams {
  const rawImpact = params['impact'];
  let impact: CalendarImpact = 'all';
  if (rawImpact !== undefined) {
    const text = typeof rawImpact === 'string' ? rawImpact.trim().toLowerCase() : '';
    if (!CALENDAR_IMPACTS.includes(text as CalendarImpact)) {
      throw new DatasetError('bad-args', `impact 只能是 ${CALENDAR_IMPACTS.join(' / ')}。`);
    }
    impact = text as CalendarImpact;
  }

  const rawCountry = params['country'];
  let country = CALENDAR_COUNTRY_ALL;
  if (rawCountry !== undefined) {
    const text = typeof rawCountry === 'string' ? rawCountry.trim() : '';
    if (text === '') throw new DatasetError('bad-args', 'country 要么是 all，要么是三位代码（如 USD / CNY）。');
    country = text.toLowerCase() === CALENDAR_COUNTRY_ALL ? CALENDAR_COUNTRY_ALL : text.toUpperCase();
    if (country !== CALENDAR_COUNTRY_ALL && !COUNTRY.test(country)) {
      throw new DatasetError('bad-args', 'country 要么是 all，要么是三位代码（如 USD / CNY）。');
    }
  }

  const rawLimit = params['limit'];
  const limit = rawLimit === undefined
    ? CALENDAR_LIMIT_DEFAULT
    : (typeof rawLimit === 'number' && Number.isInteger(rawLimit)
      && rawLimit >= CALENDAR_LIMIT_MIN && rawLimit <= CALENDAR_LIMIT_MAX)
      ? rawLimit
      : undefined;
  if (limit === undefined) {
    throw new DatasetError('bad-args', `limit 必须是 ${CALENDAR_LIMIT_MIN}–${CALENDAR_LIMIT_MAX} 的整数。`);
  }

  return { impact, country, limit };
}

/**
 * 解析本周日历。
 *
 * `weekOf` 在**过滤前**取所有有效事件日期的最小值：它是这份导出的覆盖起点，
 * 不随 `impact` / `country` 变化 —— 只看高影响时也仍然知道自己读的是哪一周。
 *
 * @param body - 上游 JSON（数组）。
 * @param params - 规范化参数。
 * @returns 载荷；结构不符时 undefined。空数组是合法的「这一周没有事件」。
 */
export function parseCalendar(body: unknown, params: CalendarParams): CalendarPayload | undefined {
  if (!Array.isArray(body)) return undefined;

  let weekOf: string | undefined;
  const rows: Array<{ at: number; event: CalendarEvent }> = [];
  for (const item of body) {
    const record = recordOf(item);
    if (record === undefined) continue;
    const title = textOf(record['title']);
    const country = textOf(record['country']);
    const date = textOf(record['date']);
    const impact = textOf(record['impact']);
    // 上游把「没有值」写成空串：字段还在，语义是缺失，不是空字符串。
    const forecast = textOf(record['forecast']);
    const previous = textOf(record['previous']);
    if (title === undefined || country === undefined || date === undefined || impact === undefined) continue;
    if (!ZONED_ISO.test(date)) continue;
    const at = Date.parse(date);
    if (Number.isNaN(at)) continue;

    const day = date.slice(0, 10);
    if (weekOf === undefined || day < weekOf) weekOf = day;
    rows.push({
      at,
      event: {
        title,
        country,
        date,
        impact,
        ...(forecast === undefined ? {} : { forecast }),
        ...(previous === undefined ? {} : { previous }),
      },
    });
  }
  // 非空但一行都认不出 = 形状变了；不能当成「这周没有事件」。
  if (rows.length === 0) return body.length === 0 ? { events: [] } : undefined;

  const events = rows
    .filter((row) => params.impact === 'all' || row.event.impact.toLowerCase() === params.impact)
    .filter((row) => params.country === 'all' || row.event.country.toUpperCase() === params.country)
    // 按时刻排而不是按字符串排：偏移量不同时，字面顺序与时间顺序不一致。
    .sort((a, b) => a.at - b.at)
    .slice(0, params.limit)
    .map((row) => row.event);

  return { ...(weekOf === undefined ? {} : { weekOf }), events };
}

/** 造 dataset 面。 */
export function forexFactoryDatasets(
  options: {
    readonly fetch?: EgressPort['fetchJson'];
    /** 时钟（测试注入，缓存 TTL 才可断言）。 */
    readonly now?: () => number;
  } = {},
): readonly DatasetProvider[] {
  const now = options.now ?? Date.now;
  /** 上游整份响应；URL 不带参数，所以一份就够所有参数组合用。 */
  let cached: { readonly at: number; readonly body: unknown } | undefined;
  let inFlight: Promise<unknown> | undefined;

  async function load(port: EgressPort): Promise<unknown> {
    if (cached !== undefined && now() - cached.at < CALENDAR_CACHE_MS) return cached.body;
    if (inFlight !== undefined) return inFlight;
    inFlight = (async () => {
      try {
        const call: EgressPort['fetchJson'] = options.fetch
          ?? ((url, init) => port.fetchJson(url, init));
        let response: Awaited<ReturnType<EgressPort['fetchJson']>>;
        try {
          response = await call(CALENDAR_URL, { headers: { 'user-agent': USER_AGENT } });
        } catch (error) {
          throw new DatasetError(
            'upstream-error',
            `Forex Factory 日历请求失败：${error instanceof Error ? error.message : String(error)}`,
          );
        }
        if (response.status === 429) {
          throw new DatasetError('rate-limited', 'Forex Factory 限流（HTTP 429），请稍后再读。');
        }
        if (response.status < 200 || response.status >= 300) {
          throw new DatasetError('upstream-error', `Forex Factory 日历返回 HTTP ${response.status}。`);
        }
        cached = { at: now(), body: response.body };
        return response.body;
      } finally {
        inFlight = undefined;
      }
    })();
    return inFlight;
  }

  const calendar: DatasetProvider = {
    id: CALENDAR_DATASET,
    title: { zh: '财经日历', en: 'Economic calendar' },
    description: {
      zh: 'Forex Factory 本周财经日历：时间、国家、影响级别、预期与前值',
      en: 'Forex Factory weekly economic calendar: time, country, impact, forecast and previous',
    },
    minIntervalMs: CALENDAR_MIN_INTERVAL_MS,
    cacheTtlMs: CALENDAR_MIN_INTERVAL_MS,
    params: {
      impact: {
        type: 'string',
        enum: [...CALENDAR_IMPACTS],
        description: '影响级别，缺省 all；比较时忽略大小写',
      },
      country: { type: 'string', description: '三位国家/货币代码（如 USD / CNY），或 all' },
      limit: {
        type: 'integer',
        minimum: CALENDAR_LIMIT_MIN,
        maximum: CALENDAR_LIMIT_MAX,
        description: `最多几条事件，缺省 ${CALENDAR_LIMIT_DEFAULT}`,
      },
    },
    async read(ctx: DatasetReadContext) {
      const params = paramsOf(ctx.params);
      const payload = parseCalendar(await load(ctx.port), params);
      if (payload === undefined) {
        throw new DatasetError('upstream-error', 'Forex Factory 日历响应不认识，接口可能已变。');
      }
      return payload;
    },
  };
  return [calendar];
}
