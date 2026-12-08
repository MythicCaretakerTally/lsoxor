// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 详情 provider:CoinGecko 的「币种简况」。
 *
 * 只实现 `profile`。CoinGecko 的 News 端点是 PRO(公开 API 不返回新闻),
 * 盘口也不在币种资料里 —— 这两个 tab 对加密标的显示空态是正确答案,不抓页面、
 * 不伪造新闻、不拿行情编盘口。
 *
 * 取数分两跳:
 *
 *  1. `GET /api/v3/search?query=<base>` 拿到候选币种(交易对已经归一成币种代码);
 *  2. `GET /api/v3/coins/<id>?localization=false&…` 拿资料。
 *
 * 两跳都**不缓存**:跨请求缓存会让同一份数据在 10 分钟内假装是新的(I-04)。
 * 面板切 tab 的重复读取由宿主的详情服务按 TTL 合并,provider 只负责取数。
 *
 * 三条纪律:
 *
 * 1. 出站只走 `ports.fetchJson`(代理/并发闸/退避/计量都在宿主里);
 * 2. Key 是可选的,只在请求头,不进 URL、不进日志、不进返回消息;
 * 3. 失败是结果对象:404/空结果 → `not-covered`,429 → `rate-limited`,5xx/网络 →
 *    `upstream-error`。一个都不抛到面板。
 *
 * @module dsh-invest-provider-coingecko/host/detail
 */

import type {
  DetailPorts,
  DetailProvider,
  DetailQuery,
  DetailResult,
  ProfileDocument,
} from 'dsh-invest';
import {
  API_BASE,
  API_KEY_HEADER,
  REQUEST_HEADERS,
  DETAIL_LABEL,
  DETAIL_PRIORITY,
  VENUE_ID,
} from '../shared/descriptor.ts';
import type { CoingeckoAuth } from './auth.ts';
import {
  documentOf,
  findCoin,
  parseCoin,
  parseSearch,
  type CoinProfile,
  type CoinSearchHit,
} from './parse.ts';
import { acceptsCryptoPair, baseAssetOf } from './symbol.ts';
import { coinUrl, searchUrl } from './url.ts';

/** 一个失败结果(成功分支被排除,便于直接读 `code`)。 */
type DetailFailure = Extract<DetailResult<never>, { readonly ok: false }>;

/** 一次内部读取:成功给值,失败给 provider 结果。 */
type Read<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly failure: DetailFailure };

/**
 * 造详情 provider 的入参。
 *
 * `auth` 是**必填**的注入点：provider 自己不再读 `process.env`。插件入口传的是
 * 带凭据域（并允许环境兜底）的解析器；测试传固定 Key 或 undefined。这样
 * 「Key 从哪来」只有一处决定，显式注入永远优先于环境。
 */
export interface CoingeckoDetailOptions {
  /** 凭据解析器(每次请求解析一次;本包只经由它拿 Key)。 */
  readonly auth: CoingeckoAuth;
  /** 端点 origin(测试/代理镜像可换)。 */
  readonly base?: string;
}

/** 按界面语言选一句。 */
function say(locale: 'zh' | 'en', zh: string, en: string): string {
  return locale === 'en' ? en : zh;
}

/** 诊断里只放一行人类可读的消息。 */
function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 非 2xx 的失败分类。
 *
 * 404 是「没有这个币」;401/403 在 CoinGecko 上通常是 Key 无效(可选的 Key 配错
 * 了),给出 `unavailable` 让用户去改配置或清空;429 是限速;5xx 与其余状态是
 * 上游错误。`retryable` 对 404 缺省为 false。
 * @param status - HTTP 状态。
 * @param what - 出错的动作(诊断用,不含 URL 与 Key)。
 * @param locale - 界面语言。
 * @returns 结果对象;2xx 时 undefined。
 */
function failureOf(status: number, what: string, locale: 'zh' | 'en'): DetailFailure | undefined {
  if (status === 404) {
    return {
      ok: false,
      code: 'not-covered',
      message: say(locale, `${what}:CoinGecko 没有这个币种(HTTP 404)。`, `${what}: CoinGecko does not have this coin (HTTP 404).`),
    };
  }
  if (status === 429) {
    return {
      ok: false,
      code: 'rate-limited',
      message: say(locale, `${what}:CoinGecko 限速(HTTP 429),请稍后再试。`, `${what}: CoinGecko rate-limited the request (HTTP 429); try again later.`),
      retryable: true,
    };
  }
  if (status === 401 || status === 403) {
    return {
      ok: false,
      code: 'unavailable',
      message: say(
        locale,
        `${what}:CoinGecko 认证失败(HTTP ${status});检查配置里的 apiKey 或把它清空改走公共端点。`,
        `${what}: CoinGecko authentication failed (HTTP ${status}); check the configured apiKey or clear it to use the public endpoint.`,
      ),
      retryable: true,
    };
  }
  if (status < 200 || status >= 300) {
    return {
      ok: false,
      code: 'upstream-error',
      message: say(locale, `${what}:CoinGecko 返回 HTTP ${status}。`, `${what}: CoinGecko returned HTTP ${status}.`),
      retryable: true,
    };
  }
  return undefined;
}

/**
 * 造 CoinGecko 详情 provider。
 *
 * 缓存是**每个 provider 实例一份**:注册表里只有一个实例,测试则可以每次造新的,
 * 不会互相污染。
 *
 * @param options - 凭据解析器、端点 origin 与缓存有效期。
 * @returns 可注册进 `detail 切面` 的 provider(只有 `profile`)。
 */
export function coingeckoDetailProvider(options: CoingeckoDetailOptions): DetailProvider {
  const auth = options.auth;
  const baseUrl = options.base ?? API_BASE;

  /**
   * 解析一次 Key;失败/没配都按「公共端点」处理。
   *
   * 只认 CoinGecko 自己的字段名:宿主注入的是**目标交易所**的连接凭据
   * (`binance` 的 `apiKey` 等),把它当 CoinGecko Key 发出去就是拿一家交易所的
   * 密钥去调另一家的 API。
   */
  async function headersOf(credentials?: Readonly<Record<string, string>>): Promise<Record<string, string> | undefined> {
    const supplied = credentials?.['COINGECKO_API_KEY']?.trim();
    if (supplied !== undefined && supplied !== '') return { ...REQUEST_HEADERS, [API_KEY_HEADER]: supplied };
    try {
      const key = await auth.resolve();
      return key === undefined ? { ...REQUEST_HEADERS } : { ...REQUEST_HEADERS, [API_KEY_HEADER]: key };
    } catch {
      // 解析器按契约不抛;这里兜底成公共端点,不让一次凭据故障变成整块不可用。
      return { ...REQUEST_HEADERS };
    }
  }

  /** 发一次请求;网络异常折成可重试的上游错误。 */
  async function fetchJson(
    url: string,
    ports: DetailPorts,
    what: string,
    locale: 'zh' | 'en',
  ): Promise<Read<unknown>> {
    try {
      const headers = await headersOf(ports.credentials);
      const response = await ports.fetchJson(url, headers === undefined ? undefined : { headers });
      const failure = failureOf(response.status, what, locale);
      if (failure !== undefined) return { ok: false, failure };
      return { ok: true, value: response.body };
    } catch (error) {
      return {
        ok: false,
        failure: {
          ok: false,
          code: 'upstream-error',
          message: say(
            locale,
            `${what}:CoinGecko 请求失败:${describeError(error)}`,
            `${what}: CoinGecko request failed: ${describeError(error)}`,
          ),
          retryable: true,
        },
      };
    }
  }

  /** 搜索。 */
  async function readSearch(
    base: string,
    ports: DetailPorts,
    locale: 'zh' | 'en',
  ): Promise<Read<readonly CoinSearchHit[]>> {
    const read = await fetchJson(searchUrl(base, baseUrl), ports, 'CoinGecko 搜索', locale);
    if (!read.ok) return read;

    const hits = parseSearch(read.value);
    if (hits === undefined) {
      return {
        ok: false,
        failure: {
          ok: false,
          code: 'upstream-error',
          message: say(locale, 'CoinGecko 搜索响应不认识。', 'CoinGecko returned an unrecognized search response.'),
          retryable: true,
        },
      };
    }

    return { ok: true, value: hits };
  }

  /** 资料。 */
  async function readCoin(
    id: string,
    ports: DetailPorts,
    locale: 'zh' | 'en',
  ): Promise<Read<CoinProfile>> {
    const read = await fetchJson(coinUrl(id, baseUrl), ports, 'CoinGecko 币种资料', locale);
    if (!read.ok) return read;

    const profile = parseCoin(read.value);
    if (profile === undefined) {
      // 200 + 空对象/缺身份字段:CoinGecko 对不存在的 id 通常回 404,这里把
      // 「空」也按 not-covered 处理,而不是编一份空资料。
      return {
        ok: false,
        failure: {
          ok: false,
          code: 'not-covered',
          message: say(locale, `CoinGecko 没有 ${id} 的资料。`, `CoinGecko has no profile for ${id}.`),
        },
      };
    }

    return { ok: true, value: profile };
  }

  return {
    // 与核心的投影同名(`<manifest.id>:detail`),注册表里看到的就是这一份。
    id: `${VENUE_ID}:detail`,
    label: DETAIL_LABEL,
    priority: DETAIL_PRIORITY,
    accepts: ({ venue, ticker }) => acceptsCryptoPair(venue, ticker),

    async profile(query: DetailQuery, ports: DetailPorts): Promise<DetailResult<ProfileDocument>> {
      if (!acceptsCryptoPair(query.venue, query.ticker)) {
        return {
          ok: false,
          code: 'bad-args',
          message: say(
            query.locale,
            `CoinGecko 只认加密交易对;${query.ticker} 不是。`,
            `CoinGecko only handles crypto pairs; ${query.ticker} is not one.`,
          ),
        };
      }

      const base = baseAssetOf(query.ticker);
      if (base === undefined) {
        return {
          ok: false,
          code: 'bad-args',
          message: say(query.locale, `${query.ticker} 不是加密交易对。`, `${query.ticker} is not a crypto pair.`),
        };
      }

      const search = await readSearch(base, ports, query.locale);
      if (!search.ok) return search.failure;

      const hit = findCoin(search.value, base);
      if (hit === undefined) {
        return {
          ok: false,
          code: 'not-covered',
          message: say(
            query.locale,
            `CoinGecko 没有找到 ${base} 这个币种。`,
            `CoinGecko could not find a coin with symbol ${base}.`,
          ),
        };
      }

      const coin = await readCoin(hit.id, ports, query.locale);
      if (!coin.ok) return coin.failure;

      // 契约:asOf 是数据点时间。CoinGecko 的行情是「当前快照」,没有更细的
      // 数据点时间,所以这里就是取数时刻;即使命中缓存也报 now。
      const now = ports.now();
      return { ok: true, data: documentOf(coin.value, now), asOf: now };
    },
  };
}
