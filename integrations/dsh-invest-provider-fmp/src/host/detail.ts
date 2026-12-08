// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 详情 provider:美股「简况」与「资讯」。
 *
 * 两个 section 各打一个 stable 端点:
 *
 *  · `profile` → `stable/profile`,一行公司资料 → `ProfileDocument`(公司概况
 *    facts + 公司简介 text + 代码识别 facts);
 *  · `news`    → `stable/news/stock`,`cursor` 当页码透传 → `NewsFeed`。
 *
 * **不实现 `depth`**:FMP 的 `quote` 只有一档 bid/ask,不是五档盘口;把它画成
 * 「盘口」比空态更糟。面板的盘口 tab 对 FMP 标的显示 not-covered,这是正确答案。
 *
 * 三条与本包其它面共享的纪律:
 *
 * 1. 出站只走 `ports.fetchJson`(代理/并发闸/退避/计量都在宿主里);
 * 2. Key 只在请求头,不落 URL、不进日志、不进返回消息 —— 缺 Key 时把
 *    `auth.resolve()` 的说明折成 `unavailable`(指路凭据缝),不抛;
 * 3. 失败是结果对象:404/402 → `not-covered`,429 → `rate-limited`,5xx/网络 →
 *    `upstream-error`。面板据此给重试入口,而不是把整块打成错误页。
 *
 * @module dsh-invest-provider-fmp/host/detail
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
import { API_BASE, DETAIL_LABEL } from '../shared/descriptor.ts';
import type { FmpAuth } from './auth.ts';
import { fmpSymbolOf } from './symbol.ts';
import { newsUrl, profileUrl } from './url.ts';

/** 详情契约的 `limit` 缺省值(面板每页 20 条)。 */
const DEFAULT_NEWS_LIMIT = 20;

/** 详情契约的 `limit` 上限(与核心路由的 1–50 一致)。 */
const MAX_NEWS_LIMIT = 50;

/** 造详情 provider 的入参。 */
export interface FmpDetailOptions {
  /** 凭据解析器(每次请求解析一次;本包只经由它拿 Key)。 */
  readonly auth: FmpAuth;
  /** 端点 origin(测试/代理镜像可换)。 */
  readonly base?: string;
}

/** 对象但不是数组。 */
function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** 非空字符串(上游的 `null`/`''` 都按缺字段处理)。 */
function textOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return text === '' ? undefined : text;
}

/** 数字或数字字符串;`null`/布尔/NaN 一律 undefined。 */
function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value.trim())) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/** 只保留 http(s) 外链(与 `NewsItem.url` 的契约一致)。 */
function httpUrlOf(value: unknown): string | undefined {
  const text = textOf(value);
  return text !== undefined && /^https?:\/\//i.test(text) ? text : undefined;
}

/** 千分位(不依赖 ICU)。 */
function groupDigits(value: number): string {
  return String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/**
 * 市值/金额的口语写法。
 *
 * 面板只排版、不换算,所以「3.90T USD」这种紧凑写法由 provider 给;币种用上游的
 * `currency`(缺省 USD),不猜。
 */
function compactMoney(value: number, currency: string): string {
  if (value >= 1e12) return `${(value / 1e12).toFixed(2)}T ${currency}`;
  if (value >= 1e9) return `${(value / 1e9).toFixed(2)}B ${currency}`;
  if (value >= 1e6) return `${(value / 1e6).toFixed(2)}M ${currency}`;
  return `${groupDigits(value)} ${currency}`;
}

/** 员工人数(上游给字符串;能认成整数就加千分位,否则原样)。 */
function countText(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  return /^\d+$/.test(raw) ? groupDigits(Number(raw)) : raw;
}

/**
 * 一条新闻的时间。
 *
 * FMP 的 `publishedDate` 不带时区标记(`YYYY-MM-DD HH:mm:ss`)。这里按 **UTC** 折
 * epoch —— FMP 其它时间戳(如 `acceptanceTime`)都是 UTC;若上游实际给的是美东,
 * 相对时间会偏 4–5 小时,但不影响同一次响应内的先后顺序。
 */
function newsTimeOf(raw: unknown): number | undefined {
  if (typeof raw !== 'string') return undefined;
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(raw.trim());
  if (match === null) return undefined;
  const time = Date.parse(
    `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6] ?? '00'}Z`,
  );
  return Number.isFinite(time) ? time : undefined;
}

/** 只收有值的 key/value(上游的 null 不写成 0,也不写成空串)。 */
function factsOf(pairs: ReadonlyArray<readonly [string, string | undefined]>): ProfileFact[] {
  const facts: ProfileFact[] = [];
  for (const [label, value] of pairs) {
    if (value !== undefined) facts.push({ label, value });
  }
  return facts;
}

/** 地址一行(缺哪段就跳哪段)。 */
function addressOf(row: Record<string, unknown>): string | undefined {
  const parts = [textOf(row['address']), textOf(row['city']), textOf(row['state']), textOf(row['zip'])];
  const kept = parts.filter((one): one is string => one !== undefined);
  return kept.length === 0 ? undefined : kept.join(', ');
}

/**
 * 解析 `stable/profile` 的一行。
 *
 * 返回 undefined 表示「响应不认识」(不是数组里的对象、也没有任何身份字段);
 * 空数组是另一种情况,由调用方折成 `not-covered`。
 * @param body - 上游 JSON。
 * @param now - 取数时刻(写进 `updatedAt`)。
 * @returns 面板的简况文档;认不出来时 undefined。
 */
export function parseFmpProfile(body: unknown, now: number): ProfileDocument | undefined {
  if (!Array.isArray(body)) return undefined;
  const row = recordOf(body[0]);
  if (row === undefined) return undefined;

  const symbol = textOf(row['symbol']);
  const companyName = textOf(row['companyName']);
  if (symbol === undefined && companyName === undefined) return undefined;

  const currency = textOf(row['currency']) ?? 'USD';
  const exchange = textOf(row['exchangeFullName']) ?? textOf(row['exchange']);
  const marketCap = numberOf(row['marketCap']) ?? numberOf(row['mktCap']);
  const description = textOf(row['description']);

  const company = factsOf([
    ['公司名称', companyName],
    ['代码', symbol],
    ['交易所', exchange],
    ['板块', textOf(row['sector'])],
    ['行业', textOf(row['industry'])],
    ['CEO', textOf(row['ceo'])],
    ['员工人数', countText(textOf(row['fullTimeEmployees']))],
    ['国家/地区', textOf(row['country'])],
    ['上市日期', textOf(row['ipoDate'])],
    ['市值', marketCap === undefined ? undefined : compactMoney(marketCap, currency)],
    ['官网', httpUrlOf(row['website'])],
    ['电话', textOf(row['phone'])],
    ['地址', addressOf(row)],
  ]);

  const identifiers = factsOf([
    ['CIK', textOf(row['cik'])],
    ['ISIN', textOf(row['isin'])],
    ['CUSIP', textOf(row['cusip'])],
    ['币种', textOf(row['currency'])],
  ]);

  const sections: ProfileSection[] = [];
  if (company.length > 0) {
    sections.push({ id: 'company', title: '公司概况', kind: 'facts', facts: company });
  }
  if (description !== undefined) {
    sections.push({ id: 'description', title: '公司简介', kind: 'text', text: description });
  }
  if (identifiers.length > 0) {
    sections.push({ id: 'identifiers', title: '代码与识别', kind: 'facts', facts: identifiers });
  }
  if (sections.length === 0) return undefined;

  const subtitle = [symbol, exchange, textOf(row['sector'])]
    .filter((one): one is string => one !== undefined)
    .join(' · ');

  return {
    title: companyName ?? symbol ?? '',
    ...(subtitle === '' ? {} : { subtitle }),
    updatedAt: now,
    sections,
  };
}

/** 一页新闻 + 这一页里最新的数据点时间。 */
export interface ParsedFmpNews {
  readonly feed: NewsFeed;
  /** 最新一条的 `publishedAt`;没有条目时 undefined(调用方退回 now)。 */
  readonly latest?: number;
}

/**
 * 解析 `stable/news/stock` 的一页。
 *
 * @param body - 上游 JSON(必须是数组;否则 undefined = 响应不认识)。
 * @param options.page - 本次页码(0 起),满一页时下一页游标是 `page + 1`。
 * @param options.limit - 每页条数,决定「还有没有下一页」。
 * @param options.now - 时间解析失败时的兜底时刻。
 * @returns 一页新闻;响应不是数组时 undefined。
 */
export function parseFmpNews(
  body: unknown,
  options: { readonly page: number; readonly limit: number; readonly now: number },
): ParsedFmpNews | undefined {
  if (!Array.isArray(body)) return undefined;

  const items: NewsItem[] = [];
  for (const raw of body) {
    const row = recordOf(raw);
    if (row === undefined) continue;
    const title = textOf(row['title']);
    if (title === undefined) continue;

    const publishedAt = newsTimeOf(row['publishedDate']) ?? options.now;
    const url = httpUrlOf(row['url']);
    const summary = textOf(row['text'])?.slice(0, 200);
    const source = textOf(row['publisher']) ?? textOf(row['site']) ?? 'FMP';
    // id 用 url —— 它天然稳定;没有合法外链时退到「时间 + 标题」。
    const id = url ?? `${publishedAt}:${title}`;

    items.push({
      id,
      title,
      source,
      publishedAt,
      ...(summary === undefined ? {} : { summary }),
      ...(url === undefined ? {} : { url }),
      kind: 'news',
    });
  }

  const nextCursor = items.length >= options.limit ? String(options.page + 1) : undefined;
  return {
    feed: { items, ...(nextCursor === undefined ? {} : { nextCursor }) },
    ...(items.length === 0
      ? {}
      : { latest: items.reduce((latest, one) => Math.max(latest, one.publishedAt), 0) }),
  };
}

/** 把凭据解析失败折成一条可重试的说明(指路凭据缝,不回显值)。 */
function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 非 2xx 的失败分类。
 *
 * 401 用 `unavailable`:用户改 Key 之后重试就会成功,与「源暂时不可用」同一个动作。
 * 402 是 FMP 的「这个端点/标的不在你的订阅里」,用 `not-covered`(retryable 缺省
 * false);重试不会变,但用户可以换标的或升级订阅。
 * @param status - HTTP 状态。
 * @param what - 出错的动作(诊断用,不含 URL 与 Key)。
 * @returns 结果对象;2xx 时 undefined。
 */
function failureOf(status: number, what: string): DetailResult<never> | undefined {
  if (status === 401) {
    return { ok: false, code: 'unavailable', message: `${what}:FMP 认证失败(HTTP 401):API Key 无效。`, retryable: true };
  }
  if (status === 404) {
    return { ok: false, code: 'not-covered', message: `${what}:FMP 没有这个标的(HTTP 404)。` };
  }
  if (status === 402) {
    return {
      ok: false,
      code: 'not-covered',
      message: `${what}:FMP 免费订阅不覆盖它(HTTP 402);升级订阅或换一只标的。`,
    };
  }
  if (status === 429) {
    return { ok: false, code: 'rate-limited', message: `${what}:FMP 限速(HTTP 429),请稍后再试。`, retryable: true };
  }
  if (status < 200 || status >= 300) {
    return { ok: false, code: 'upstream-error', message: `${what}:FMP 返回 HTTP ${status}。`, retryable: true };
  }
  return undefined;
}

/** 页数:非负整数才认,其余退回 0(游标是 provider 自己的格式,坏值不该变成错误页)。 */
function pageOf(cursor: string | undefined): number {
  if (cursor === undefined) return 0;
  return /^\d+$/.test(cursor.trim()) ? Number(cursor) : 0;
}

/** limit 收进 1–50。 */
function limitOf(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return DEFAULT_NEWS_LIMIT;
  return Math.min(MAX_NEWS_LIMIT, Math.max(1, Math.floor(limit)));
}

/**
 * 造 FMP 详情 provider。
 *
 * 返回 `id: 'fmp:stock'`,只提供 `profile` 与 `news`(见模块注释:不编盘口)。
 * @param options - 凭据解析器与端点 origin。
 * @returns 可注册进 `detail 切面` 的 provider。
 */
export function fmpDetailProvider(options: FmpDetailOptions): DetailProvider {
  const base = options.base ?? API_BASE;

  /** 解析一次 Key;失败折成 `unavailable`,不抛。 */
  async function keyOf(credentials?: Readonly<Record<string, string>>): Promise<{ key: string } | { failure: DetailResult<never> }> {
    const supplied = credentials?.['FMP_API_KEY']?.trim() ?? credentials?.['apiKey']?.trim();
    if (supplied !== undefined && supplied !== '') return { key: supplied };
    try {
      return { key: await options.auth.resolve() };
    } catch (error) {
      return {
        failure: {
          ok: false,
          code: 'unavailable',
          message: describeError(error),
          retryable: true,
        },
      };
    }
  }

  return {
    id: 'fmp:stock',
    label: DETAIL_LABEL,
    priority: 100,
    accepts: ({ venue, ticker }) => (venue === 'fmp' || venue === 'fmp-1d') && fmpSymbolOf(ticker) !== undefined,

    async profile(query: DetailQuery, ports: DetailPorts): Promise<DetailResult<ProfileDocument>> {
      const symbol = fmpSymbolOf(query.ticker);
      if (symbol === undefined) {
        return { ok: false, code: 'bad-args', message: `${query.ticker} 不是 FMP 代码。` };
      }
      const resolved = await keyOf(query.credentials);
      if ('failure' in resolved) return resolved.failure;

      try {
        const response = await ports.fetchJson(profileUrl(symbol, base), {
          headers: { apikey: resolved.key },
        });
        const failed = failureOf(response.status, 'FMP 公司资料');
        if (failed !== undefined) return failed;

        if (Array.isArray(response.body) && response.body.length === 0) {
          return { ok: false, code: 'not-covered', message: `FMP 没有 ${symbol} 的公司资料。` };
        }
        const now = ports.now();
        const data = parseFmpProfile(response.body, now);
        if (data === undefined) {
          return { ok: false, code: 'upstream-error', message: 'FMP 公司资料响应不认识。', retryable: true };
        }
        return { ok: true, data, asOf: now };
      } catch (error) {
        return { ok: false, code: 'upstream-error', message: describeError(error), retryable: true };
      }
    },

    async news(query: DetailQuery, ports: DetailPorts): Promise<DetailResult<NewsFeed>> {
      const symbol = fmpSymbolOf(query.ticker);
      if (symbol === undefined) {
        return { ok: false, code: 'bad-args', message: `${query.ticker} 不是 FMP 代码。` };
      }
      const resolved = await keyOf(query.credentials);
      if ('failure' in resolved) return resolved.failure;

      const page = pageOf(query.cursor);
      const limit = limitOf(query.limit);
      try {
        const response = await ports.fetchJson(newsUrl(symbol, page, limit, base), {
          headers: { apikey: resolved.key },
        });
        const failed = failureOf(response.status, 'FMP 个股新闻');
        if (failed !== undefined) return failed;

        const now = ports.now();
        const parsed = parseFmpNews(response.body, { page, limit, now });
        if (parsed === undefined) {
          return { ok: false, code: 'upstream-error', message: 'FMP 个股新闻响应不认识。', retryable: true };
        }
        return { ok: true, data: parsed.feed, asOf: parsed.latest ?? now };
      } catch (error) {
        return { ok: false, code: 'upstream-error', message: describeError(error), retryable: true };
      }
    },
  };
}
