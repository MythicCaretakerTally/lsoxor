/**
 * OpenFIGI 标识映射 → `openfigi:map`。
 *
 * 上游是 POST：一个请求装一个查询对象，回一个与查询等长的结果数组。免 Key 的
 * 配额按 IP 计（25 次/分），一次查询最多回几十到两百多条候选（ISIN 会跨全部
 * 上市地），所以 `limit` 只在本地截断，不拼进请求体 —— 上游根本没有这个键
 * （2026-11-28 实测：带 `limit` 会回 `Invalid key 'limit'.`）。
 *
 * @module dsh-invest-provider-openfigi/host/datasets
 */

import type { DatasetProvider, EgressPort } from 'dsh-invest';
import {
  DROPPED_KEYS,
  MAP_DATASET,
  MAP_EXCH_MAX,
  MAP_EXCH_MIN,
  MAP_ID_TYPES,
  MAP_ID_VALUE_MAX,
  MAP_ID_VALUE_MIN,
  MAP_LIMIT_DEFAULT,
  MAP_LIMIT_MAX,
  MAP_LIMIT_MIN,
  MAP_MIN_INTERVAL_MS,
  MAPPING_URL,
  OPENFIGI_ID_TYPE,
  USER_AGENT,
  type FigiMatch,
  type MapIdType,
  type MapPayload,
  type MapQuery,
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
 * 标识白名单。
 *
 * 允许点、连字符与下划线（多数代码源用它们做分隔），但不放行上游的分隔符
 * `/`：`BRK/B` 这类 ticker 走不了本包，见 README 的「已知坑」。
 */
const ID_VALUE_PATTERN = /^[A-Za-z0-9._-]+$/;

/** 交易所代码只允许大写字母数字（大小写不敏感，进来先转大写）。 */
const EXCH_CODE_PATTERN = /^[A-Z0-9]+$/;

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

/** 上游「查不到」的提示。实测现在回 `warning`，早期/文档里写作 `error`，两种都认。 */
const NOT_FOUND = /no identifier found/i;

/** 规范化后的参数。 */
export interface MapParams extends MapQuery {
  readonly limit: number;
}

/**
 * 校验参数。
 *
 * `idValue` 统一转大写：上游区分大小写，小写 `aapl` 会回 `No identifier found.`
 * （2026-11-28 实测），静默的空结果比一句参数错误更难查。
 *
 * @param params - 调用方参数（已过 `canonicalParams`）。
 * @returns 规范化后的参数。
 * @throws DatasetError `bad-args`。
 */
export function paramsOf(params: Readonly<Record<string, unknown>>): MapParams {
  const rawType = params['idType'];
  const idType = (rawType ?? 'TICKER') as MapIdType;
  if (!MAP_ID_TYPES.includes(idType)) {
    throw new DatasetError('bad-args', `idType 只能是 ${MAP_ID_TYPES.join(' / ')}。`);
  }

  const rawValue = params['idValue'];
  if (typeof rawValue !== 'string') {
    throw new DatasetError('bad-args', 'idValue 必填：要映射的标识（如 AAPL、US0378331005）。');
  }
  const idValue = rawValue.trim().toUpperCase();
  if (idValue.length < MAP_ID_VALUE_MIN || idValue.length > MAP_ID_VALUE_MAX || !ID_VALUE_PATTERN.test(idValue)) {
    throw new DatasetError(
      'bad-args',
      `idValue 只允许字母、数字与 . - _（${MAP_ID_VALUE_MIN}–${MAP_ID_VALUE_MAX} 字符）。`,
    );
  }

  const rawExch = params['exchCode'];
  let exchCode: string | undefined;
  if (rawExch !== undefined) {
    if (typeof rawExch !== 'string') {
      throw new DatasetError('bad-args', 'exchCode 必须是字符串（如 US、UN）。');
    }
    const normalized = rawExch.trim().toUpperCase();
    if (normalized.length < MAP_EXCH_MIN || normalized.length > MAP_EXCH_MAX || !EXCH_CODE_PATTERN.test(normalized)) {
      throw new DatasetError(
        'bad-args',
        `exchCode 只允许字母与数字（${MAP_EXCH_MIN}–${MAP_EXCH_MAX} 字符），如 US、UN。`,
      );
    }
    exchCode = normalized;
  }

  const rawLimit = params['limit'];
  const limit = rawLimit === undefined
    ? MAP_LIMIT_DEFAULT
    : (typeof rawLimit === 'number' && Number.isInteger(rawLimit)
      && rawLimit >= MAP_LIMIT_MIN && rawLimit <= MAP_LIMIT_MAX)
      ? rawLimit
      : undefined;
  if (limit === undefined) {
    throw new DatasetError('bad-args', `limit 必须是 ${MAP_LIMIT_MIN}–${MAP_LIMIT_MAX} 的整数。`);
  }

  return {
    idType,
    idValue,
    ...(exchCode === undefined ? {} : { exchCode }),
    limit,
  };
}

/**
 * 造 POST 请求体。
 *
 * 上游要一个**数组**，多项时一次批量映射；本包一次只查一个标识（一个 dataset
 * 读取对应一个查询），所以数组长度恒为 1。
 * @param query - 规范化后的查询。
 * @returns 请求体数组。
 */
export function mappingBody(query: MapQuery): readonly Record<string, unknown>[] {
  return [{
    idType: OPENFIGI_ID_TYPE[query.idType],
    idValue: query.idValue,
    ...(query.exchCode === undefined ? {} : { exchCode: query.exchCode }),
  }];
}

/** 被跳过的键仍然只能是 string 或 null；换成对象/数字就是整行形状变了。 */
function droppedKeysSane(record: Record<string, unknown>): boolean {
  for (const key of DROPPED_KEYS) {
    const value = record[key];
    if (value !== undefined && value !== null && typeof value !== 'string') return false;
  }
  return true;
}

/** 把上游一行 data 折成载荷的一条；缺 FIGI 或名称的行跳过。 */
function matchOf(record: Record<string, unknown>): FigiMatch | undefined {
  const figi = textOf(record['figi']);
  const name = textOf(record['name']);
  const ticker = textOf(record['ticker']);
  const exchCode = textOf(record['exchCode']);
  const securityType = textOf(record['securityType']);
  const marketSector = textOf(record['marketSector']);
  if (figi === undefined || name === undefined || ticker === undefined
    || exchCode === undefined || securityType === undefined || marketSector === undefined) {
    return undefined;
  }
  if (!droppedKeysSane(record)) return undefined;
  const securityDescription = textOf(record['securityDescription']);
  return {
    figi,
    name,
    ticker,
    exchCode,
    securityType,
    marketSector,
    ...(securityDescription === undefined ? {} : { securityDescription }),
  };
}

/** 这一行是不是「查不到」。 */
function isNotFound(record: Record<string, unknown>): boolean {
  for (const key of ['error', 'warning']) {
    const message = record[key];
    if (typeof message === 'string' && NOT_FOUND.test(message)) return true;
  }
  return false;
}

/**
 * 解析一次映射。
 *
 * 三种「没有结果」都不是错误：`[]`（空批）、`[{data: []}]`、以及
 * `[{warning: "No identifier found."}]`。只有**认不出的形状**才返回 undefined
 * （由调用方折成 `upstream-error`）—— 把改版当成「查无此标的」会让映射失败
 * 看起来像成功的空结果。
 *
 * @param body - 上游 JSON。
 * @param query - 实际发出的查询（载荷原样回显）。
 * @param limit - 最多保留几条。
 * @returns 载荷；结构不符时 undefined。
 */
export function parseMapping(body: unknown, query: MapQuery, limit: number): MapPayload | undefined {
  if (!Array.isArray(body)) return undefined;
  if (body.length === 0) return { query, matches: [] };

  const item = recordOf(body[0]);
  if (item === undefined) return undefined;

  if (isNotFound(item)) return { query, matches: [] };
  // 上游逐项报错（缺 idType、值格式不对、idType 不认识 …）：这是它拒绝了这个查询，
  // 不是改版，也不是「没有数据」。
  const failure = textOf(item['error']) ?? textOf(item['warning']);
  if (failure !== undefined) {
    return undefined;
  }

  const data = item['data'];
  if (!Array.isArray(data)) return undefined;
  if (data.length === 0) return { query, matches: [] };

  const matches: FigiMatch[] = [];
  for (const row of data) {
    const record = recordOf(row);
    if (record === undefined) continue;
    const match = matchOf(record);
    if (match === undefined) continue;
    matches.push(match);
    if (matches.length >= limit) break;
  }
  // 非空 data 里一条都认不出 = 上游字段改了；不能当成「查无此标的」。
  if (matches.length === 0) return undefined;
  return { query, matches };
}

/** 上游拒绝时把正文（纯文本）附进消息，便于诊断；不带进日志之外的任何地方。 */
function rejectionDetail(body: unknown): string {
  if (typeof body !== 'string') return '';
  const text = body.trim();
  return text === '' ? '' : `：${text.slice(0, 200)}`;
}

/**
 * 造 dataset 面。
 * @param options - 出站可注入（测试）。
 * @returns dataset 列表。
 */
export function openfigiDatasets(options: { readonly fetch?: EgressPort['fetchJson'] } = {}): readonly DatasetProvider[] {
  const map: DatasetProvider = {
    id: MAP_DATASET,
    title: { zh: 'OpenFIGI 标识映射', en: 'OpenFIGI identifier mapping' },
    description: {
      zh: '把 TICKER / ISIN / CUSIP / SEDOL / FIGI 映射成 FIGI 与交易所代码（免 Key）',
      en: 'Maps a TICKER, ISIN, CUSIP, SEDOL or FIGI to FIGI and exchange codes (no key needed)',
    },
    minIntervalMs: MAP_MIN_INTERVAL_MS,
    cacheTtlMs: MAP_MIN_INTERVAL_MS,
    params: {
      idType: { type: 'string', enum: [...MAP_ID_TYPES], description: '标识类型，缺省 TICKER' },
      idValue: {
        type: 'string',
        description: `要映射的标识（必填，${MAP_ID_VALUE_MIN}–${MAP_ID_VALUE_MAX} 字符；统一转大写）`,
      },
      exchCode: {
        type: 'string',
        description: `交易所代码（可选，${MAP_EXCH_MIN}–${MAP_EXCH_MAX} 字符，如 US / UN）`,
      },
      limit: {
        type: 'integer',
        minimum: MAP_LIMIT_MIN,
        maximum: MAP_LIMIT_MAX,
        description: `最多几条匹配，缺省 ${MAP_LIMIT_DEFAULT}`,
      },
    },
    async read(ctx) {
      const params = paramsOf(ctx.params);
      const query: MapQuery = {
        idType: params.idType,
        idValue: params.idValue,
        ...(params.exchCode === undefined ? {} : { exchCode: params.exchCode }),
      };
      const init = {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'user-agent': USER_AGENT },
        body: JSON.stringify(mappingBody(query)),
      };
      let response: { readonly status: number; readonly body: unknown };
      try {
        response = options.fetch === undefined
          ? await ctx.port.fetchJson(MAPPING_URL, init)
          : await options.fetch(MAPPING_URL, init);
      } catch (error) {
        throw new DatasetError(
          'upstream-error',
          `OpenFIGI 映射请求失败：${error instanceof Error ? error.message : String(error)}`,
        );
      }
      if (response.status === 429) {
        throw new DatasetError('rate-limited', 'OpenFIGI 限流（HTTP 429）：免 Key 配额 25 次/分，请稍后再读。');
      }
      // 上游对「请求体不是 JSON 数组」回 400。本包不会发出这种请求，真遇到就是参数
      // 面与上游对不上 —— 按调用方的错报，而不是让界面一直重试。
      if (response.status === 400) {
        throw new DatasetError('bad-args', `OpenFIGI 拒绝了这组参数（HTTP 400）${rejectionDetail(response.body)}`);
      }
      if (response.status < 200 || response.status >= 300) {
        throw new DatasetError('upstream-error', `OpenFIGI 映射返回 HTTP ${response.status}。`);
      }
      const payload = parseMapping(response.body, query, params.limit);
      if (payload === undefined) {
        throw new DatasetError('upstream-error', 'OpenFIGI 映射响应不认识（或上游逐项报了错），接口可能已变。');
      }
      return payload;
    },
  };
  return [map];
}
