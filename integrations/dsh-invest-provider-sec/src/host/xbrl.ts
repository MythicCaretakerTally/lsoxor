// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * `sec:xbrl`：按公司 + 概念读 XBRL 原始数值。
 *
 * **绝不用 `companyfacts` 全量**：AAPL 实测 3.86 MB，而 `fetchJson` 把整个响应
 * 读进内存、dataset 载荷上限 512 KiB。`companyconcept` 只给一个 tag
 * （`NetIncomeLoss` 51 KB / `Revenues` 2.2 KB）。
 *
 * 数据是季报/年报混合（`fp` 不同、`start` 跨度不同），**原样给、不重采样**：
 * 把 10-K 的全年值与 10-Q 的单季值拼成一条曲线是另一种数据，不该由取数层决定。
 *
 * @module dsh-invest-provider-sec/host/xbrl
 */

import type { DatasetProvider, DatasetReadContext, DetailFetchJson, EgressPort } from 'dsh-invest';
import { REQUEST_HEADERS, XBRL_BASE } from '../shared/descriptor.ts';
import {
  XBRL_CACHE_TTL_MS,
  XBRL_DATASET,
  XBRL_DEFAULT_TAXONOMY,
  XBRL_DESCRIPTION,
  XBRL_LIMIT_DEFAULT,
  XBRL_LIMIT_MAX,
  XBRL_LIMIT_MIN,
  XBRL_MIN_INTERVAL_MS,
  XBRL_TITLE,
  type XbrlPayload,
  type XbrlPoint,
} from '../shared/xbrl.ts';
import { arrayOf, dayOf, numberOf, recordOf, textOf } from './parse.ts';
import { resolveCik, tickerOf } from './tickers.ts';

/** 带数据面错误码的异常；核心按 `code` 折成客户端错误码。 */
export class DatasetError extends Error {
  readonly code: 'bad-args' | 'not-covered' | 'rate-limited' | 'upstream-error';

  constructor(code: 'bad-args' | 'not-covered' | 'rate-limited' | 'upstream-error', message: string) {
    super(message);
    this.name = 'DatasetError';
    this.code = code;
  }
}

/**
 * 候选单位，按优先级。
 *
 * 同一个 concept 的 `units` 可能有多个键（`USD` / `shares` / `USD-per-shares` …）。
 * 固定顺序让「同一份数据两次读」给出同一个单位，而不是依赖 JSON 键序。
 */
const PREFERRED_UNITS = ['USD', 'shares', 'USD-per-shares'] as const;

/** taxonomy 名：`us-gaap` / `ifrs-full` / `dei`。 */
const TAXONOMY_PATTERN = /^[a-z][a-z0-9-]*$/;

/** concept 名：`NetIncomeLoss` / `Revenues`，允许自定义 taxonomy 里的 `_`、`-`、`.`。 */
const CONCEPT_PATTERN = /^[A-Za-z][A-Za-z0-9._-]*$/;

/** 规范化后的参数。 */
export interface XbrlParams {
  readonly symbol: string;
  readonly concept: string;
  readonly taxonomy: string;
  readonly limit: number;
}

/**
 * 校验参数。
 *
 * 只认 `symbol` / `concept` / `taxonomy` / `limit`：`limit` 必须是整数，
 * 因为参数身份会进 topic 键，`40` 与 `'40'` 不该落成同一份数据。
 * @param params - 调用方参数（已过 `canonicalParams`）。
 * @returns 规范化后的参数。
 * @throws DatasetError `bad-args`。
 */
export function paramsOf(params: Readonly<Record<string, unknown>>): XbrlParams {
  const rawSymbol = params['symbol'];
  if (typeof rawSymbol !== 'string') {
    throw new DatasetError('bad-args', 'symbol 必填：美股 ticker，如 AAPL。');
  }
  const symbol = tickerOf(rawSymbol);
  if (symbol === undefined) {
    throw new DatasetError('bad-args', 'symbol 必须是 1–10 位大写字母/数字（可含 . 或 -），如 AAPL、BRK.B。');
  }

  const rawConcept = params['concept'];
  if (typeof rawConcept !== 'string') {
    throw new DatasetError('bad-args', 'concept 必填：XBRL 概念名，如 NetIncomeLoss。');
  }
  const concept = rawConcept.trim();
  if (!CONCEPT_PATTERN.test(concept) || concept.length > 128) {
    throw new DatasetError('bad-args', 'concept 只允许字母开头的字母/数字/_/-/.（最长 128）。');
  }

  const rawTaxonomy = params['taxonomy'];
  const taxonomy = rawTaxonomy === undefined ? XBRL_DEFAULT_TAXONOMY : rawTaxonomy;
  if (typeof taxonomy !== 'string' || !TAXONOMY_PATTERN.test(taxonomy)) {
    throw new DatasetError('bad-args', 'taxonomy 只能是小写字母/数字/-，缺省 us-gaap。');
  }

  const rawLimit = params['limit'];
  if (rawLimit !== undefined) {
    if (
      typeof rawLimit !== 'number'
      || !Number.isInteger(rawLimit)
      || rawLimit < XBRL_LIMIT_MIN
      || rawLimit > XBRL_LIMIT_MAX
    ) {
      throw new DatasetError('bad-args', `limit 必须是 ${XBRL_LIMIT_MIN}–${XBRL_LIMIT_MAX} 的整数。`);
    }
  }

  return {
    symbol,
    concept,
    taxonomy,
    limit: rawLimit === undefined ? XBRL_LIMIT_DEFAULT : rawLimit,
  };
}

/**
 * companyconcept 地址。
 * @param cik - 10 位 CIK。
 * @param taxonomy - taxonomy 名。
 * @param concept - 概念名。
 * @param base - 端点覆盖（测试/镜像）。
 * @returns 完整 URL。
 */
export function conceptUrl(
  cik: string,
  taxonomy: string,
  concept: string,
  base: string = XBRL_BASE,
): string {
  return `${base.replace(/\/+$/, '')}/CIK${cik}/${taxonomy}/${encodeURIComponent(concept)}.json`;
}

/**
 * 选单位。
 * @param units - 上游 `units` 对象。
 * @returns 选中的单位名与条目；没有可用单位时 undefined。
 */
function unitOf(
  units: Readonly<Record<string, unknown>>,
): { readonly unit: string; readonly entries: readonly unknown[] } | undefined {
  for (const preferred of PREFERRED_UNITS) {
    const entries = arrayOf(units[preferred]);
    if (entries !== undefined) return { unit: preferred, entries };
  }
  for (const [unit, value] of Object.entries(units)) {
    const entries = arrayOf(value);
    if (entries !== undefined) return { unit, entries };
  }
  return undefined;
}

/**
 * 解析一份 companyconcept。
 *
 * `date = end`；按日期升序，同一 `end` 只留上游顺序里最后出现的那条（后续申报
 * 覆盖早期口径），最后取**尾部** `limit` 条。
 * @param body - 上游 JSON。
 * @param symbol - 规范化 ticker。
 * @param cik - 10 位 CIK。
 * @param concept - 请求的概念名（上游缺 `tag` 时兜底）。
 * @param limit - 保留几个点。
 * @returns 载荷；结构不符时 undefined（调用方折成 upstream-error）。
 */
export function parseConcept(
  body: unknown,
  symbol: string,
  cik: string,
  concept: string,
  limit: number,
): XbrlPayload | undefined {
  const root = recordOf(body);
  if (root === undefined) return undefined;
  const units = recordOf(root['units']);
  if (units === undefined) return undefined;
  const chosen = unitOf(units);
  if (chosen === undefined) return undefined;

  const byEnd = new Map<string, number>();
  for (const item of chosen.entries) {
    const row = recordOf(item);
    if (row === undefined) continue;
    const date = dayOf(row['end']);
    const value = numberOf(row['val']);
    if (date === undefined || value === undefined) continue;
    // Map 的 set 顺序保序：同一 end 后出现的覆盖先出现的。
    byEnd.set(date, value);
  }

  const points: XbrlPoint[] = [...byEnd.entries()]
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([date, value]) => ({ date, value }))
    .slice(-limit);

  return {
    symbol,
    cik,
    tag: textOf(root['tag']) ?? concept,
    label: textOf(root['label']) ?? concept,
    unit: chosen.unit,
    points,
  };
}

/** 结构化错误 → 数据面码；`bad-args` 交给核心的 `datasetErrorOf`（折成 bad-request）。 */
function classifyDatasetError(
  error: unknown,
): 'rate-limited' | 'not-covered' | 'upstream-error' | undefined {
  if (!(error instanceof DatasetError)) return undefined;
  return error.code === 'bad-args' ? undefined : error.code;
}

/** 造 dataset 的入参。 */
export interface SecDatasetOptions {
  /** 出站可注入（测试）；缺省用 `ctx.port.fetchJson`。 */
  readonly fetch?: EgressPort['fetchJson'];
  /** companyconcept 端点根（测试/镜像）。 */
  readonly base?: string;
  /** ticker → CIK 映射表（测试/镜像）。 */
  readonly tickersUrl?: string;
}

/**
 * 造 `sec:xbrl`。
 * @param options - 出站与端点覆盖（测试）。
 * @returns 单元素 dataset 列表。
 */
export function secDatasets(options: SecDatasetOptions = {}): readonly DatasetProvider[] {
  const base = options.base ?? XBRL_BASE;

  const dataset: DatasetProvider = {
    id: XBRL_DATASET,
    title: XBRL_TITLE,
    description: XBRL_DESCRIPTION,
    minIntervalMs: XBRL_MIN_INTERVAL_MS,
    cacheTtlMs: XBRL_CACHE_TTL_MS,
    params: {
      symbol: { type: 'string', description: '美股 ticker，如 AAPL / BRK.B（必填）' },
      concept: { type: 'string', description: 'XBRL 概念，如 NetIncomeLoss / Revenues（必填）' },
      taxonomy: { type: 'string', description: `taxonomy，缺省 ${XBRL_DEFAULT_TAXONOMY}` },
      limit: {
        type: 'integer',
        minimum: XBRL_LIMIT_MIN,
        maximum: XBRL_LIMIT_MAX,
        description: `保留尾部最新几个点，缺省 ${XBRL_LIMIT_DEFAULT}`,
      },
    },
    classifyError: classifyDatasetError,

    async read(ctx: DatasetReadContext): Promise<XbrlPayload> {
      const params = paramsOf(ctx.params);
      const outbound: DetailFetchJson = options.fetch ?? ctx.port.fetchJson;

      const lookup = await resolveCik(params.symbol, outbound, options.tickersUrl);
      if (lookup.kind === 'failed') {
        throw new DatasetError('upstream-error', 'SEC 代码表读取失败，请重试。');
      }
      if (lookup.kind === 'missing') {
        throw new DatasetError('not-covered', `SEC 索引里没有 ${params.symbol}。`);
      }

      const url = conceptUrl(lookup.cik, params.taxonomy, params.concept, base);
      let response: { readonly status: number; readonly body: unknown };
      try {
        response = await outbound(url, { headers: { ...REQUEST_HEADERS } });
      } catch (error) {
        throw new DatasetError(
          'upstream-error',
          `SEC XBRL 请求失败：${error instanceof Error ? error.message : String(error)}`,
        );
      }

      if (response.status === 404 || response.status === 410) {
        throw new DatasetError(
          'not-covered',
          `SEC 没有 ${params.symbol} 的 ${params.taxonomy}/${params.concept}（公司或概念不存在）。`,
        );
      }
      if (response.status === 429) {
        throw new DatasetError('rate-limited', 'SEC 限速（HTTP 429），请稍后再读。');
      }
      if (response.status < 200 || response.status >= 300) {
        throw new DatasetError('upstream-error', `SEC XBRL 返回 HTTP ${response.status}。`);
      }

      const payload = parseConcept(response.body, params.symbol, lookup.cik, params.concept, params.limit);
      if (payload === undefined) {
        throw new DatasetError('upstream-error', 'SEC XBRL 响应不认识，接口可能已变。');
      }
      return payload;
    },
  };

  return [dataset];
}
