// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 申万行业分类变迁史 → dataset。
 *
 * 上游是一份**全市场全历史**的 xls：每只股票每次行业调整一行，没有按日期分文件。
 * `EgressPort.fetchJson({ binary: true })` 拿原始字节，SheetJS 只在这一层出现。
 *
 * 失败语义：
 *  - 429 → `rate-limited`
 *  - 5xx / 空字节 / 表头变了 / 行不认 → `upstream-error`（绝不截断成“部分历史”）
 *  - 空表 → 合法空表
 *
 * @module dsh-invest-provider-sws/host/datasets
 */

import type { DatasetProvider, EgressPort } from 'dsh-invest';
import {
  CACHE_TTL_MS,
  LIMIT_DEFAULT,
  LIMIT_MAX,
  LIMIT_MIN,
  MIN_INTERVAL_MS,
  SWS_BASE,
  SWS_INDUSTRY_HISTORY_DATASET,
  SWS_XLS_URL,
  USER_AGENT,
  type IndustryHistoryPayload,
  type IndustryHistoryRow,
} from '../shared/datasets.ts';
import { SwsError, parseIndustryHistory } from './parse.ts';

/** 规范化后的参数。 */
export interface HistoryParams {
  /** 只看某一只 6 位 A 股。 */
  readonly code?: string;
  /** 取该日所属行业：计入日期不晚于 asOf 的最后一条。 */
  readonly asOf?: string;
  readonly limit: number;
}

/** `classifyError` 只负责把错误码交给核心；bad-args 交给结构化分类。 */
function classify(error: unknown): 'rate-limited' | 'upstream-error' | undefined {
  if (!(error instanceof SwsError)) return undefined;
  return error.code === 'bad-args' ? undefined : error.code;
}

/** 合法且真实存在的 `YYYY-MM-DD`。 */
function isDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const at = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(at) && new Date(at).toISOString().slice(0, 10) === value;
}

/** `code` 参数：6 位 A 股代码。 */
function codeOf(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  const code = typeof value === 'string' ? value.trim() : '';
  if (!/^\d{6}$/.test(code)) {
    throw new SwsError('bad-args', 'code 必须是 6 位 A 股代码，如 600519。');
  }
  return code;
}

/** `asOf` 参数：`YYYY-MM-DD`。 */
function asOfOf(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !isDay(value)) {
    throw new SwsError('bad-args', 'asOf 必须是 YYYY-MM-DD。');
  }
  return value;
}

/** `limit` 参数。 */
function limitOf(value: unknown): number {
  if (value === undefined) return LIMIT_DEFAULT;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < LIMIT_MIN || value > LIMIT_MAX) {
    throw new SwsError('bad-args', `limit 必须是 ${LIMIT_MIN}–${LIMIT_MAX} 的整数。`);
  }
  return value;
}

/**
 * 校验参数。
 * @param params - 调用方参数（已过 `canonicalParams`）。
 * @returns 规范化后的参数。
 * @throws SwsError `bad-args`。
 */
export function historyParamsOf(params: Readonly<Record<string, unknown>>): HistoryParams {
  const code = codeOf(params['code']);
  const asOf = asOfOf(params['asOf']);
  return {
    limit: limitOf(params['limit']),
    ...(code === undefined ? {} : { code }),
    ...(asOf === undefined ? {} : { asOf }),
  };
}

/**
 * `asOf` 那一天的归属：每只股票取 `startDate <= asOf` 的最后一条。
 *
 * 同一天有多条时取文件里靠后的那条（`>=`）；文件没有说同日重复的优先级。
 * @param rows - 全表（已按 code 过滤）。
 * @param asOf - 目标日期。
 * @returns 每只股票一行；当天还没有任何归属的股票不出现。
 */
export function latestAsOf(rows: readonly IndustryHistoryRow[], asOf: string): IndustryHistoryRow[] {
  const latest = new Map<string, IndustryHistoryRow>();
  for (const row of rows) {
    if (row.startDate > asOf) continue;
    const seen = latest.get(row.code);
    if (seen === undefined || row.startDate >= seen.startDate) latest.set(row.code, row);
  }
  return [...latest.values()];
}

/**
 * 下载官方 xls，只要字节。
 *
 * 站点对没有 UA 的请求回 508（实测 curl 默认 UA 即如此），所以必须带上 UA 与来源页。
 * @param port - 出站面。
 * @returns 原始字节。
 */
async function fetchBytes(port: Pick<EgressPort, 'fetchJson'>): Promise<Uint8Array> {
  let response: Awaited<ReturnType<EgressPort['fetchJson']>>;
  try {
    response = await port.fetchJson(SWS_XLS_URL, {
      binary: true,
      headers: { 'user-agent': USER_AGENT, referer: `${SWS_BASE}/` },
    });
  } catch (error) {
    throw new SwsError(
      'upstream-error',
      `申万行业分类文件请求失败：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (response.status === 429) throw new SwsError('rate-limited', '申万行业分类文件被上游限速（HTTP 429）。');
  if (response.status < 200 || response.status >= 300) {
    throw new SwsError('upstream-error', `申万行业分类文件返回 HTTP ${response.status}。`);
  }
  if (!(response.bytes instanceof Uint8Array) || response.bytes.byteLength === 0) {
    throw new SwsError('upstream-error', '申万行业分类文件没有返回字节。');
  }
  return response.bytes;
}

/** `sws:industry-history`。 */
function industryHistory(): DatasetProvider {
  return {
    id: SWS_INDUSTRY_HISTORY_DATASET,
    title: { zh: '申万行业分类变迁史', en: 'SWS industry classification history' },
    description: {
      zh: '申万宏源研究所的 A 股行业分类变迁史：一只股票每次调整一行，可按日期取当日归属，消除「用今天的行业套历史」的前视偏差',
      en: 'SWS A-share classification history, one row per stock per reclassification, with an as-of view to avoid applying today’s industry to the past',
    },
    minIntervalMs: MIN_INTERVAL_MS,
    cacheTtlMs: CACHE_TTL_MS,
    // 全表 12942 行约 1.33 MB JSON；核心缺省 512 KiB，会挡掉 limit 较大的合法请求。
    maxBytes: 2 * 1024 * 1024,
    params: {
      code: { type: 'string', description: '只看一只 6 位 A 股，如 600519' },
      asOf: { type: 'string', description: 'YYYY-MM-DD；取该日所属行业（计入日期不晚于 asOf 的最后一条）' },
      limit: { type: 'integer', minimum: LIMIT_MIN, maximum: LIMIT_MAX, description: `最多几行，缺省 ${LIMIT_DEFAULT}` },
    },
    classifyError: classify,
    async read(ctx) {
      const params = historyParamsOf(ctx.params);
      const rows = parseIndustryHistory(await fetchBytes(ctx.port));
      const scoped = params.code === undefined ? rows : rows.filter((row) => row.code === params.code);
      const selected = params.asOf === undefined ? scoped : latestAsOf(scoped, params.asOf);
      return {
        total: selected.length,
        ...(params.asOf === undefined ? {} : { asOf: params.asOf }),
        ...(params.code === undefined ? {} : { code: params.code }),
        rows: selected.slice(0, params.limit),
      } satisfies IndustryHistoryPayload;
    },
  };
}

/**
 * 造 dataset 列表（目前只有一个面）。
 * @returns dataset 列表。
 */
export function swsDatasetProviders(): readonly DatasetProvider[] {
  return [industryHistory()];
}
