/**
 * `chinamoney:repo-fixing` 一个数据面：银行间回购定盘利率。
 *
 * 上游是按日更新的静态 CSV（FR 约 3 年、FDR 约 1 年），一天一行、按日期降序。
 * 这里把它翻成升序的 `{ kind, rows }`；`limit` 取最近的 N 个交易日。
 *
 * @module dsh-invest-provider-chinamoney/host/datasets
 */

import type { DatasetProvider, EgressPort } from 'dsh-invest';
import {
  CCRP_DATASET,
  CCRP_URL,
  CHINAMONEY_BASE,
  SHIBOR_DATASET,
  SHIBOR_URL,
  LIMIT_DEFAULT,
  LIMIT_MAX,
  LIMIT_MIN,
  MIN_INTERVAL_MS,
  REFERER,
  REPO_FIXING_DATASET,
  REPO_KINDS,
  REPO_KIND_FILES,
  USER_AGENT,
  type CcprPayload,
  type CcprRow,
  type RepoFixingPayload,
  type ShiborPayload,
  type ShiborRow,
  type RepoKind,
} from '../shared/datasets.ts';
import { ChinamoneyError, parseRepoFixingCsv } from './parse.ts';

/** 出站面只用到 fetchJson。 */
type Port = Pick<EgressPort, 'fetchJson'>;

/** 规范化后的参数。 */
export interface RepoFixingParams {
  /** 口径；缺省 FR。 */
  readonly kind: RepoKind;
  /** 最近几个交易日。 */
  readonly limit: number;
}

/** 口径白名单：小写也收，其余是 bad-args，不是「换个小写的文件名试试」。 */
function kindOf(value: unknown): RepoKind {
  if (value === undefined) return 'FR';
  const text = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (!(REPO_KINDS as readonly string[]).includes(text)) {
    throw new ChinamoneyError('bad-args', `kind 只能是 ${REPO_KINDS.join(' / ')}。`);
  }
  return text as RepoKind;
}

/** 行数参数。 */
function limitOf(value: unknown): number {
  if (value === undefined) return LIMIT_DEFAULT;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < LIMIT_MIN || value > LIMIT_MAX) {
    throw new ChinamoneyError('bad-args', `limit 必须是 ${LIMIT_MIN}–${LIMIT_MAX} 的整数。`);
  }
  return value;
}

/**
 * 校验回购定盘利率参数。
 * @param params - 调用方参数（已过 `canonicalParams`）。
 * @returns 规范化后的参数。
 * @throws ChinamoneyError `bad-args`。
 */
export function repoFixingParamsOf(params: Readonly<Record<string, unknown>>): RepoFixingParams {
  return { kind: kindOf(params['kind']), limit: limitOf(params['limit']) };
}

/** 某个口径的文件地址。 */
export function repoFixingUrl(kind: RepoKind): string {
  return `${CHINAMONEY_BASE}/r/cms/www/chinamoney/data/currency/${REPO_KIND_FILES[kind]}`;
}

/**
 * 读一个 CSV 文件。
 * @param port - 出站面。
 * @param url - 文件地址。
 * @returns 原始文本。
 * @throws ChinamoneyError HTTP 或响应体不是 CSV 文本。
 */
async function fetchCsv(port: Port, url: string): Promise<string> {
  let response: Awaited<ReturnType<EgressPort['fetchJson']>>;
  try {
    response = await port.fetchJson(url, {
      headers: {
        referer: REFERER,
        'user-agent': USER_AGENT,
        accept: 'text/csv,text/plain,*/*',
      },
    });
  } catch (error) {
    throw new ChinamoneyError(
      'upstream-error',
      `中国货币网请求失败：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (response.status === 429) {
    throw new ChinamoneyError('rate-limited', '中国货币网被限流（HTTP 429），请稍后再读。');
  }
  if (response.status < 200 || response.status >= 300) {
    throw new ChinamoneyError('upstream-error', `中国货币网返回 HTTP ${response.status}。`);
  }
  if (typeof response.body !== 'string') {
    throw new ChinamoneyError('upstream-error', '中国货币网没有返回 CSV 文本。');
  }
  return response.body;
}

/**
 * 造回购定盘利率的 dataset 面。
 * @param options - 出站可注入（测试）。
 * @returns dataset 列表。
 */
/** 数值字段：`---` / 空串是缺失，不是 0。 */
function latestNum(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  if (text === '' || text === '---' || text === '-') return undefined;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * 解析中间价文件。
 *
 * 上游 `price` 是字符串、`bpDouble` 是带符号的基点变动；`isShow` 为 false 或价格写成
 * `---` 的币种跳过（那是「这一期不展示」，不是 0）。
 * @param body - `ccpr.json` 解析后的对象。
 * @returns 载荷。
 * @throws ChinamoneyError `upstream-error` 当结构不符或一行都解析不出。
 */
export function parseCcpr(body: unknown): CcprPayload {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new ChinamoneyError('upstream-error', '中国货币网中间价响应不是对象。');
  }
  const data = (body as Record<string, unknown>)['data'];
  const records = (body as Record<string, unknown>)['records'];
  if (typeof data !== 'object' || data === null || !Array.isArray(records)) {
    throw new ChinamoneyError('upstream-error', '中国货币网中间价缺 data / records，结构可能已变。');
  }
  const lastDate = (data as Record<string, unknown>)['lastDate'];
  const match = typeof lastDate === 'string'
    ? /^(\d{4}-\d{2}-\d{2})\s+(\d{1,2}):(\d{2})$/u.exec(lastDate.trim())
    : null;
  if (match === null) {
    throw new ChinamoneyError('upstream-error', `中国货币网中间价的发布时间认不出：${String(lastDate)}`);
  }

  const rows: CcprRow[] = [];
  for (const raw of records) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      throw new ChinamoneyError('upstream-error', '中国货币网中间价的行不是对象。');
    }
    const record = raw as Record<string, unknown>;
    if (record['isShow'] === false) continue;
    const code = typeof record['foreignCName'] === 'string' ? record['foreignCName'].trim() : '';
    const pair = typeof record['vrtEName'] === 'string' ? record['vrtEName'].trim() : '';
    const name = typeof record['vrtName'] === 'string' ? record['vrtName'].trim() : '';
    const price = latestNum(record['price']);
    if (code === '' || pair === '' || name === '' || price === undefined || price <= 0) continue;
    const changeBp = latestNum(record['bpDouble']);
    rows.push({ code, pair, name, price, ...(changeBp === undefined ? {} : { changeBp }) });
  }
  if (rows.length === 0) {
    throw new ChinamoneyError('upstream-error', '中国货币网中间价一行都解析不出，结构可能已变。');
  }
  return { date: match[1]!, time: `${match[2]!.padStart(2, '0')}:${match[3]!}`, rows };
}

/**
 * 解析 SHIBOR 最新一期。
 *
 * 上游 `shibor` 是百分数字符串、`shibIdUpDownNum` 是带符号的基点变动；期限以 `termCode`
 * 为准（`O/N` 这类带斜杠的写法要原样保留）。
 * @param body - `shibor.json` 解析后的对象。
 * @returns 载荷。
 * @throws ChinamoneyError `upstream-error` 当结构不符或一行都解析不出。
 */
export function parseShibor(body: unknown): ShiborPayload {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new ChinamoneyError('upstream-error', '中国货币网 SHIBOR 响应不是对象。');
  }
  const data = (body as Record<string, unknown>)['data'];
  const records = (body as Record<string, unknown>)['records'];
  if (typeof data !== 'object' || data === null || !Array.isArray(records)) {
    throw new ChinamoneyError('upstream-error', '中国货币网 SHIBOR 缺 data / records，结构可能已变。');
  }
  const showDate = (data as Record<string, unknown>)['showDateCN'];
  const match = typeof showDate === 'string'
    ? /^(\d{4}-\d{2}-\d{2})\s+(\d{1,2}):(\d{2})$/u.exec(showDate.trim())
    : null;
  if (match === null) {
    throw new ChinamoneyError('upstream-error', `中国货币网 SHIBOR 的发布时刻认不出：${String(showDate)}`);
  }

  const rows: ShiborRow[] = [];
  for (const raw of records) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      throw new ChinamoneyError('upstream-error', '中国货币网 SHIBOR 的行不是对象。');
    }
    const record = raw as Record<string, unknown>;
    const term = typeof record['termCode'] === 'string' ? record['termCode'].trim() : '';
    const ratePct = latestNum(record['shibor']);
    if (term === '' || ratePct === undefined) continue;
    const changeBp = latestNum(record['shibIdUpDownNum']);
    rows.push({ term, ratePct, ...(changeBp === undefined ? {} : { changeBp }) });
  }
  if (rows.length === 0) {
    throw new ChinamoneyError('upstream-error', '中国货币网 SHIBOR 一行都解析不出，结构可能已变。');
  }
  return {
    date: match[1]!,
    time: `${match[2]!.padStart(2, '0')}:${match[3]!}`,
    rows,
  };
}

export function chinamoneyDatasets(
  options: { readonly fetch?: EgressPort['fetchJson'] } = {},
): readonly DatasetProvider[] {
  const portOf = (port: Port): Port => (options.fetch === undefined ? port : { fetchJson: options.fetch });

  const repoFixing: DatasetProvider = {
    id: REPO_FIXING_DATASET,
    title: { zh: '银行间回购定盘利率', en: 'Interbank repo fixing rates' },
    description: {
      zh: '中国外汇交易中心的 FR（全市场）/ FDR（银银间）回购定盘利率，一天一行、1 / 7 / 14 天三个期限，单位 %',
      en: 'CFETS interbank repo fixing rates (FR market-wide / FDR interbank): one row per trading day with 1 / 7 / 14-day tenors, in %',
    },
    minIntervalMs: MIN_INTERVAL_MS,
    cacheTtlMs: MIN_INTERVAL_MS,
    params: {
      kind: { type: 'string', enum: [...REPO_KINDS], description: 'FR 全市场 / FDR 银银间，缺省 FR' },
      limit: {
        type: 'integer',
        minimum: LIMIT_MIN,
        maximum: LIMIT_MAX,
        description: `最近几个交易日，缺省 ${LIMIT_DEFAULT}`,
      },
    },
    async read(ctx) {
      const params = repoFixingParamsOf(ctx.params);
      const port = portOf(ctx.port);
      const rows = parseRepoFixingCsv(await fetchCsv(port, repoFixingUrl(params.kind)), params.kind);
      if (rows.length === 0) {
        throw new ChinamoneyError('upstream-error', '中国货币网的回购定盘利率文件里没有数据行。');
      }
      // 升序取尾部 = 最近的 N 个交易日。
      return { kind: params.kind, rows: rows.slice(-params.limit) } satisfies RepoFixingPayload;
    },
  };

  const ccpr: DatasetProvider = {
    id: CCRP_DATASET,
    title: { zh: '人民币汇率中间价', en: 'CNY central parity' },
    description: {
      zh: '中国货币网最新一期人民币汇率中间价（25 个币种，1 外币兑人民币；无参数，只读最新一期）',
      en: "The latest CNY central parity fixing from CFETS (25 currencies, CNY per unit of foreign currency)",
    },
    minIntervalMs: MIN_INTERVAL_MS,
    cacheTtlMs: MIN_INTERVAL_MS,
    async read(ctx) {
      const port = portOf(ctx.port);
      let response: Awaited<ReturnType<EgressPort['fetchJson']>>;
      try {
        response = await port.fetchJson(CCRP_URL, {
          headers: { 'user-agent': USER_AGENT, referer: REFERER },
        });
      } catch (error) {
        throw new ChinamoneyError(
          'upstream-error',
          `中国货币网中间价请求失败：${error instanceof Error ? error.message : String(error)}`,
        );
      }
      if (response.status === 429) {
        throw new ChinamoneyError('rate-limited', '中国货币网中间价被限流（HTTP 429）。');
      }
      if (response.status < 200 || response.status >= 300) {
        throw new ChinamoneyError('upstream-error', `中国货币网中间价返回 HTTP ${response.status}。`);
      }
      return parseCcpr(response.body) satisfies CcprPayload;
    },
  };

  const shibor: DatasetProvider = {
    id: SHIBOR_DATASET,
    title: { zh: '上海银行间同业拆放利率', en: 'SHIBOR' },
    description: {
      zh: '中国货币网最新一期 SHIBOR（8 个期限，另带较上一交易日的基点变动；无参数，只读最新一期）',
      en: 'The latest SHIBOR fixing from CFETS across 8 tenors, with the daily basis-point change',
    },
    minIntervalMs: MIN_INTERVAL_MS,
    cacheTtlMs: MIN_INTERVAL_MS,
    async read(ctx) {
      const port = portOf(ctx.port);
      let response: Awaited<ReturnType<EgressPort['fetchJson']>>;
      try {
        response = await port.fetchJson(SHIBOR_URL, {
          headers: { 'user-agent': USER_AGENT, referer: REFERER },
        });
      } catch (error) {
        throw new ChinamoneyError(
          'upstream-error',
          `中国货币网 SHIBOR 请求失败：${error instanceof Error ? error.message : String(error)}`,
        );
      }
      if (response.status === 429) {
        throw new ChinamoneyError('rate-limited', '中国货币网 SHIBOR 被限流（HTTP 429）。');
      }
      if (response.status < 200 || response.status >= 300) {
        throw new ChinamoneyError('upstream-error', `中国货币网 SHIBOR 返回 HTTP ${response.status}。`);
      }
      return parseShibor(response.body) satisfies ShiborPayload;
    },
  };

  return [repoFixing, ccpr, shibor];
}
