/**
 * 长桥详情 provider:港股/美股/新加坡的 `资讯` / `简况`。
 *
 * 盘口不在这里 —— 详情不再有 depth section,盘口走 market 的 `orderbook` 通道
 * (`host/stream.ts` 的 SDK 推送)。
 *
 * 端点是核实过的官方 OpenAPI(不是猜的):
 *
 * - 资讯: `GET /v1/content/{symbol}/news`(`rust/src/content/context.rs`)。
 * - 简况: `GET /v1/quote/comp-overview?symbol=`(`rust/src/fundamental/context.rs`)。
 * 
 * 市场时钟:`700.HK` 用 `Asia/Hong_Kong`、`AAPL.US` 用 `America/New_York`;
 * 时区来自标的后缀(与 K 线 venue 同一份),不从响应里猜。
 *
 * 凭据优先用宿主按工作区注入的 `ports.credentials`，缺省回退环境变量(`rest.ts` 的 `resolveCredentials`)，值不进
 * 代码、URL 或日志;缺失时返回 `unavailable` 并指路变量名,不抛。
 *
 * @module dsh-invest-provider-longbridge/host/detail
 */

import type {
  DetailPorts,
  DetailProvider,
  DetailQuery,
  DetailResult,
  NewsFeed,
  NewsItem,
  ProfileDocument,
  ProfileFact,
  ProfileSection,
} from 'dsh-invest';
import { DETAIL_ID, DETAIL_SOURCE, SOURCE_LABEL } from '../shared/descriptor.ts';
import {
  asRecord,
  baseUrlOf,
  buildSignedRequest,
  credentialsFromSeam,
  resolveCredentials,
  isRateLimited,
  isUnauthorized,
  LongbridgeApiError,
  MISSING_CREDENTIALS_MESSAGE,
  numberOf,
  textOf,
  unwrapEnvelope,
  type EnvLike,
} from './rest.ts';
import { LongbridgeSymbolError, marketOfSymbol, normalizeLongbridgeSymbol } from './symbol.ts';

/** 每个市场一个计价货币(快照里没有货币字段)。 */
const CURRENCIES: Readonly<Record<string, string>> = {
  HK: 'HKD',
  US: 'USD',
  SG: 'SGD',
};

/** 一页资讯的默认条数。 */
const DEFAULT_LIMIT = 20;

/** 构造面:环境变量面、网关与时钟都可注入(测试不碰网络)。 */
export interface LongbridgeDetailOptions {
  /** 环境变量面;缺省 `process.env`。传函数则每次请求重新读。 */
  readonly env?: EnvLike | (() => EnvLike);
  /** 网关 origin 覆盖(测试/自建网关)。 */
  readonly baseUrl?: string;
  readonly now?: () => number;
  /** 宿主凭据接缝；详情没有账户上下文，只能读全局引用。 */
  readonly credentials?: () => import('dsh-invest').CredentialSeam | undefined;
}

/** 一次请求的描述。 */
interface RequestSpec {
  readonly method: 'GET' | 'POST';
  readonly path: string;
  readonly query?: Readonly<Record<string, string | number | undefined>>;
  readonly body?: unknown;
}

/**
 * 上游状态/网关错误 → 契约里的错误码。
 *
 * `401/403` 折成 `unavailable` 而不是 `upstream-error`:用户能做的是去补凭据,
 * 重试同一个请求不会有任何变化(所以 `retryable: false`)。
 * @param status - HTTP 状态。
 * @param detail - 上游给的说明(可缺)。
 * @returns 失败结果,或 undefined(2xx)。
 */
function failureOfStatus(status: number, detail?: string): DetailResult<never> | undefined {
  const suffix = detail === undefined || detail === '' ? '' : `:${detail}`;
  if (status === 401 || status === 403) {
    return {
      ok: false,
      code: 'unavailable',
      message: `长桥鉴权失败(HTTP ${String(status)})${suffix}。${MISSING_CREDENTIALS_MESSAGE}`,
    };
  }
  if (status === 404) return { ok: false, code: 'not-covered', message: '长桥没有这只标的。' };
  if (status === 429) return { ok: false, code: 'rate-limited', message: '长桥限速,请稍后重试。', retryable: true };
  if (status < 200 || status >= 300) {
    return { ok: false, code: 'upstream-error', message: `长桥返回 HTTP ${String(status)}${suffix}。`, retryable: true };
  }
  return undefined;
}

/** 网关业务码 → 错误码。标的/权限不存在是正常分支,不该报成上游坏了。 */
function failureOfApiError(error: LongbridgeApiError): DetailResult<never> {
  if (isRateLimited(error)) return { ok: false, code: 'rate-limited', message: '长桥限速,请稍后重试。', retryable: true };
  if (isUnauthorized(error)) {
    return { ok: false, code: 'unavailable', message: `${error.message}。${MISSING_CREDENTIALS_MESSAGE}` };
  }
  // 301600 = 标的不存在/不在权限内(与 K 线 venue 的 notCovered 判据同档)。
  if (error.code === 301600) return { ok: false, code: 'not-covered', message: '长桥没有这只标的。' };
  return { ok: false, code: 'upstream-error', message: `长桥接口错误 ${String(error.code)}:${error.message}`, retryable: true };
}

/** 任意抛错 → 契约里的错误码。 */
function failureOfError(error: unknown): DetailResult<never> {
  if (error instanceof LongbridgeSymbolError) {
    // 标的写法不在长桥覆盖范围内:是「不认」,不是上游坏了。
    return { ok: false, code: 'not-covered', message: error.message };
  }
  if (error instanceof LongbridgeApiError) return failureOfApiError(error);
  if (isRateLimited(error)) return { ok: false, code: 'rate-limited', message: '长桥限速,请稍后重试。', retryable: true };
  if (isUnauthorized(error)) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, code: 'unavailable', message: `${message}。${MISSING_CREDENTIALS_MESSAGE}` };
  }
  return {
    ok: false,
    code: 'upstream-error',
    message: error instanceof Error ? error.message : String(error),
    retryable: true,
  };
}

/** 时间戳:上游给 Unix 秒(字符串或数字),`>= 1e12` 视为毫秒。 */
function epochOf(value: unknown): number | undefined {
  const raw = numberOf(value);
  if (raw === undefined || raw <= 0) return undefined;
  return raw < 1e12 ? raw * 1000 : raw;
}

/** 只留 http(s) 外链;别的(含 `javascript:`)直接丢掉。 */
function httpUrlOf(value: unknown): string | undefined {
  const text = textOf(value);
  if (text === undefined) return undefined;
  try {
    const url = new URL(text);
    return url.protocol === 'http:' || url.protocol === 'https:' ? text : undefined;
  } catch {
    return undefined;
  }
}

/** facts 只放有值的行;空字符串是「上游没给」,不是「空」。 */
function factOf(label: string, value: unknown): ProfileFact | undefined {
  const text = textOf(value);
  return text === undefined ? undefined : { label, value: text };
}

/** 去掉 undefined,保留声明顺序(面板就按这个顺序画)。 */
function factsOf(entries: readonly (ProfileFact | undefined)[]): ProfileFact[] {
  return entries.filter((entry): entry is ProfileFact => entry !== undefined);
}

/** 简况的两段;没有值的段整体省略。 */
function profileSectionsOf(overview: Record<string, unknown>): ProfileSection[] {
  const sections: ProfileSection[] = [];
  const company = factsOf([
    factOf('公司全称', overview['company_name']),
    factOf('上市市场', overview['market']),
    factOf('公司分类', overview['category']),
    factOf('注册地址', overview['address']),
    factOf('办公地址', overview['office_address']),
    factOf('公司网址', overview['website']),
    factOf('电子邮箱', overview['email']),
    // 上游字段名就是大写开头的 `Phone`。
    factOf('联系电话', overview['Phone']),
    factOf('员工人数', overview['employees']),
    factOf('董事长', overview['chairman']),
    factOf('总经理', overview['manager']),
    factOf('法人代表', overview['legal_repr']),
    factOf('公司秘书', overview['secretary']),
    factOf('邮政编码', overview['zip_code']),
  ]);
  if (company.length > 0) {
    sections.push({ id: 'company', title: '公司概况', kind: 'facts', facts: company });
  }
  const listing = factsOf([
    factOf('成立日期', overview['founded']),
    factOf('上市日期', overview['listing_date']),
    factOf('发行价', overview['issue_price']),
    factOf('发行数量', overview['shares_offered']),
    factOf('审计机构', overview['audit_inst']),
    factOf('财政年度结算日', overview['year_end']),
  ]);
  if (listing.length > 0) {
    sections.push({ id: 'listing', title: '发行上市', kind: 'facts', facts: listing });
  }
  return sections;
}

/**
 * 造一个长桥详情 provider。
 *
 * 三个 section 各自独立失败:一个挂了不影响另外两个(核心也是按 section 取的)。
 * @param options - 环境变量、网关与时钟。
 * @returns provider。
 */
export function longbridgeDetailProvider(options: LongbridgeDetailOptions = {}): DetailProvider {
  const envOf = (): EnvLike => {
    const source = options.env ?? process.env;
    return typeof source === 'function' ? source() : source;
  };

  /** 一次已签名请求;所有失败都折成结果对象。 */
  async function request<T>(
    ports: DetailPorts,
    spec: RequestSpec,
    parse: (data: unknown) => T | undefined,
  ): Promise<DetailResult<T>> {
    const env = envOf();
    const credentials = ports.credentials !== undefined
      && Object.values(ports.credentials).some((value) => value.trim() !== '')
      ? resolveCredentials(ports.credentials, env)
      : (await credentialsFromSeam(options.credentials?.(), env)) ?? resolveCredentials(ports.credentials, env);
    if (credentials === undefined) {
      return { ok: false, code: 'unavailable', message: MISSING_CREDENTIALS_MESSAGE };
    }
    const now = options.now ?? ports.now;
    const signed = buildSignedRequest({
      baseUrl: options.baseUrl ?? baseUrlOf(env),
      credentials,
      method: spec.method,
      path: spec.path,
      ...(spec.query === undefined ? {} : { query: spec.query }),
      ...(spec.body === undefined ? {} : { body: spec.body }),
      timestamp: Math.floor(now() / 1000),
    });
    let response: { readonly status: number; readonly body: unknown };
    try {
      response = await ports.fetchJson(signed.url, signed.init);
    } catch (error) {
      return failureOfError(error);
    }
    const detail = textOf(asRecord(response.body)?.['message']);
    const failed = failureOfStatus(response.status, detail);
    if (failed !== undefined) return failed;
    let data: unknown;
    try {
      data = unwrapEnvelope(response.body);
    } catch (error) {
      return failureOfError(error);
    }
    const parsed = parse(data);
    if (parsed === undefined) {
      return { ok: false, code: 'upstream-error', message: '长桥响应格式不认识。', retryable: true };
    }
    return { ok: true, data: parsed, asOf: now() };
  }

  /** 盘口两档 / 快照。 */
  async function newsOf(query: DetailQuery, ports: DetailPorts): Promise<DetailResult<NewsFeed>> {
    const symbol = normalizeLongbridgeSymbol(query.ticker);
    const source = query.locale === 'en' ? DETAIL_SOURCE.en : DETAIL_SOURCE.zh;
    const limit = Math.max(1, Math.floor(query.limit ?? DEFAULT_LIMIT));
    const result = await request(
      ports,
      { method: 'GET', path: `/v1/content/${symbol}/news` },
      (data) => {
        const rows = asRecord(data)?.['items'];
        if (!Array.isArray(rows)) return undefined;
        const items: NewsItem[] = [];
        for (const row of rows) {
          const record = asRecord(row);
          if (record === undefined) continue;
          const title = textOf(record['title']);
          if (title === undefined) continue;
          const url = httpUrlOf(record['url']);
          const publishedAt = epochOf(record['published_at']);
          const summary = textOf(record['description']);
          const id = textOf(record['id']) ?? url ?? `${String(publishedAt ?? 0)}:${title}`;
          items.push({
            id,
            title,
            ...(summary === undefined ? {} : { summary }),
            source,
            publishedAt: publishedAt ?? 0,
            ...(url === undefined ? {} : { url }),
            kind: 'news',
          });
        }
        items.sort((left, right) => right.publishedAt - left.publishedAt);
        const page = items.slice(0, limit);
        return { items: page, newest: page[0]?.publishedAt };
      },
    );
    if (!result.ok) return result;
    const { items, newest } = result.data;
    return {
      ok: true,
      data: { items },
      // 数据点时间 = 最新一条新闻的时间;没有新闻时退回取数时刻。
      asOf: newest === undefined || newest === 0 ? result.asOf : newest,
    };
  }

  /** 一份公司简况。 */
  async function profileOf(query: DetailQuery, ports: DetailPorts): Promise<DetailResult<ProfileDocument>> {
    const symbol = normalizeLongbridgeSymbol(query.ticker);
    return request(
      ports,
      { method: 'GET', path: '/v1/quote/comp-overview', query: { symbol } },
      (data) => {
        const record = asRecord(data);
        if (record === undefined) return undefined;
        const title = textOf(record['name']) ?? textOf(record['company_name']);
        if (title === undefined) return undefined;
        const market = textOf(record['market']) ?? textOf(record['region']);
        const subtitle = market === undefined ? symbol : `${symbol} · ${market}`;
        return { title, subtitle, sections: profileSectionsOf(record) };
      },
    );
  }

  return {
    id: DETAIL_ID,
    label: SOURCE_LABEL,
    priority: 100,
    accepts({ venue, ticker }) {
      if (venue.toLowerCase() !== 'longbridge') return false;
      try {
        normalizeLongbridgeSymbol(ticker);
        return true;
      } catch (error) {
        // 形状不对就是「不认」,不是异常。
        return !(error instanceof LongbridgeSymbolError);
      }
    },
    async news(query: DetailQuery, ports: DetailPorts): Promise<DetailResult<NewsFeed>> {
      try {
        return await newsOf(query, ports);
      } catch (error) {
        return failureOfError(error);
      }
    },
    async profile(query: DetailQuery, ports: DetailPorts): Promise<DetailResult<ProfileDocument>> {
      try {
        return await profileOf(query, ports);
      } catch (error) {
        return failureOfError(error);
      }
    },
  };
}
