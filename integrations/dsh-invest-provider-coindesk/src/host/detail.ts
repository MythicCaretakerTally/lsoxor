/**
 * 详情 provider：CoinDesk 的通用加密资讯（`news`）。
 *
 * 上游只有一个公开 RSS，没有按标的的端点。所以这里的做法是「宽取窄给」：
 *
 *  1. 取整份 feed（核心出站面负责代理/并发/超时）；
 *  2. 用标题匹配币种代码或别名（`BTC` / `Bitcoin` / `XBT` …）；
 *  3. 只把命中的条目录成 `NewsItem`。
 *
 * **只实现 `news`**：加密没有公司 F10（`profile` 空态）；盘口走 market 的
 * `orderbook` 通道，不在详情里。不拿新闻编一份「币种资料」。
 *
 * 命中 0 条时返回 `not-covered` 而不是空列表 —— 核心服务据此继续回退到
 * Binance 公告 / The Block；空列表会被当成「这个源有数据，只是今天没有」，
 * 回退就断了。同理，404/429/5xx 全部折成结果对象，一个都不抛。
 *
 * 本 provider 是**通用市场新闻**，不是交易所公告：一条「SEC 批准现货 ETF」的
 * 标题会出现在所有相关币种下，但它不是某家交易所的上币/维护公告。
 *
 * @module dsh-invest-provider-coindesk/host/detail
 */

import type {
  DetailPorts,
  DetailProvider,
  DetailQuery,
  DetailResult,
  NewsFeed,
  NewsItem,
} from 'dsh-invest';
import {
  DEFAULT_NEWS_LIMIT,
  DETAIL_LABEL,
  DETAIL_PRIORITY,
  FEED_URL,
  MAX_NEWS_LIMIT,
  NEWS_SOURCE,
  USER_AGENT,
  VENUE_ID,
} from '../shared/descriptor.ts';
import { parseRssFeed, type RssItem } from './rss.ts';
import { createHeadlineMatcherPool, cryptoPairOf, isCryptoVenue } from './symbol.ts';

/** 成功分支被排除后的失败类型。 */
type DetailFailure = Extract<DetailResult<never>, { readonly ok: false }>;

/** 造 provider 的入参（端点可换，测试不碰网络）。 */
export interface CoinDeskDetailOptions {
  /** RSS 端点；缺省 `FEED_URL`。 */
  readonly feedUrl?: string;
}

/** 按界面语言选一句。 */
function say(locale: 'zh' | 'en', zh: string, en: string): string {
  return locale === 'en' ? en : zh;
}

/** 任意异常 → 一行可读消息。 */
function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** limit 收进 1–50；坏值退回缺省。 */
function limitOf(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return DEFAULT_NEWS_LIMIT;
  return Math.min(MAX_NEWS_LIMIT, Math.max(1, Math.floor(limit)));
}

/** 只保留 http(s) 外链（`NewsItem.url` 的契约）。 */
function httpUrlOf(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const text = value.trim();
  if (text === '') return undefined;
  try {
    const url = new URL(text);
    return url.protocol === 'http:' || url.protocol === 'https:' ? text : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 一条 RSS 条目的稳定 id。
 *
 * 优先用上游 `guid`（它本来就是给聚合器做去重的），其次 url，最后「时间 + 标题」。
 * 不用标题单独做 id：同一分钟里两条不同标题可以合理共存，而改写过的标题会让
 * 已读状态丢失。
 */
function idOf(item: RssItem): string {
  return item.guid ?? item.link ?? `${item.publishedAt}:${item.title}`;
}

/** RSS 条目 → 面板的 `NewsItem`。 */
function newsItemOf(item: RssItem): NewsItem {
  const url = httpUrlOf(item.link);
  return {
    id: idOf(item),
    title: item.title,
    source: NEWS_SOURCE,
    publishedAt: item.publishedAt,
    ...(item.summary === undefined || item.summary === '' ? {} : { summary: item.summary }),
    ...(url === undefined ? {} : { url }),
    kind: 'news',
  };
}

/**
 * 非 2xx → 契约错误码。
 *
 * 404 用 `not-covered`（feed 被撤/路径变了：这个源今天没东西，继续找下一个源）；
 * 429 用 `rate-limited`；其余（含 5xx）用 `upstream-error`。三者都带
 * `retryable` 的缺省语义：not-covered 不重试，其余重试。
 * @param status - HTTP 状态。
 * @param locale - 界面语言。
 * @returns 失败结果；2xx 时 undefined。
 */
function failureOf(status: number, locale: 'zh' | 'en'): DetailFailure | undefined {
  if (status === 404) {
    return {
      ok: false,
      code: 'not-covered',
      message: say(locale, 'CoinDesk 没有这个 RSS（HTTP 404）。', 'CoinDesk RSS is missing (HTTP 404).'),
    };
  }
  if (status === 429) {
    return {
      ok: false,
      code: 'rate-limited',
      message: say(locale, 'CoinDesk 限速（HTTP 429），请稍后再试。', 'CoinDesk rate-limited the request (HTTP 429); try again later.'),
      retryable: true,
    };
  }
  if (status < 200 || status >= 300) {
    return {
      ok: false,
      code: 'upstream-error',
      message: say(locale, `CoinDesk 返回 HTTP ${status}。`, `CoinDesk returned HTTP ${status}.`),
      retryable: true,
    };
  }
  return undefined;
}

/**
 * 造 CoinDesk 详情 provider。
 *
 * @param options - 端点覆盖（测试/镜像）。
 * @returns `id: 'coindesk:detail'`（与核心的投影同名），只实现 `news`。
 */
export function coindeskDetailProvider(options: CoinDeskDetailOptions = {}): DetailProvider {
  const feedUrl = options.feedUrl ?? FEED_URL;
  // 正则缓存按工作区分桶：provider 是全局单例，实例级缓存会让两个工作区互相命中。
  const headlines = createHeadlineMatcherPool();

  /** 一次完整的读取；任何异常都在这里折成结果对象。 */
  async function readNews(
    query: DetailQuery,
    ports: DetailPorts,
  ): Promise<DetailResult<NewsFeed>> {
    const pair = cryptoPairOf(query.ticker);
    if (pair === undefined) {
      return {
        ok: false,
        code: 'not-covered',
        message: say(
          query.locale,
          `CoinDesk 不覆盖 ${query.ticker}：它不是加密交易对。`,
          `CoinDesk does not cover ${query.ticker}: it is not a crypto pair.`,
        ),
      };
    }

    let response: { readonly status: number; readonly body: unknown };
    try {
      response = await ports.fetchJson(feedUrl, {
        headers: {
          accept: 'application/rss+xml, application/xml;q=0.9, text/xml;q=0.8, */*;q=0.5',
          'user-agent': USER_AGENT,
        },
      });
    } catch (error) {
      return {
        ok: false,
        code: 'upstream-error',
        message: say(
          query.locale,
          `CoinDesk 请求失败：${describeError(error)}`,
          `CoinDesk request failed: ${describeError(error)}`,
        ),
        retryable: true,
      };
    }

    const failed = failureOf(response.status, query.locale);
    if (failed !== undefined) return failed;

    // 核心对非 JSON 响应保留原文；如果这里不是字符串，说明拿到的是 JSON/空 body，
    // 不是我们认识的 RSS。不要 JSON.parse 一个 200 的错误信封。
    if (typeof response.body !== 'string') {
      return {
        ok: false,
        code: 'upstream-error',
        message: say(
          query.locale,
          'CoinDesk 返回的不是 RSS 文本。',
          'CoinDesk returned something that is not RSS text.',
        ),
        retryable: true,
      };
    }

    const parsed = parseRssFeed(response.body, ports.now());
    if (parsed === undefined) {
      return {
        ok: false,
        code: 'upstream-error',
        message: say(
          query.locale,
          'CoinDesk RSS 响应不认识。',
          'The CoinDesk RSS response was not recognized.',
        ),
        retryable: true,
      };
    }

    // RSS 一般已经按时间倒序；仍排一次，避免上游换排序后「最新」显示成第一条。
    const matched = parsed.items
      .filter((item) => headlines.for(ports.fetchJson).matches(item.title, pair.base))
      .sort((left, right) => right.publishedAt - left.publishedAt);

    if (matched.length === 0) {
      // 0 条命中是 not-covered（让服务回退），不是「一页空新闻」。
      return {
        ok: false,
        code: 'not-covered',
        message: say(
          query.locale,
          `CoinDesk 的通用加密新闻里没有提到 ${pair.base} 的标题。`,
          `No CoinDesk headline mentions ${pair.base}.`,
        ),
      };
    }

    const seen = new Set<string>();
    const items: NewsItem[] = [];
    for (const item of matched) {
      const news = newsItemOf(item);
      if (seen.has(news.id)) continue;
      seen.add(news.id);
      items.push(news);
      if (items.length >= limitOf(query.limit)) break;
    }

    const asOf = items.reduce((newest, item) => Math.max(newest, item.publishedAt), 0);
    // 没有可用时间（全部 pubDate 缺失时解析器已经填了 now，所以这里只是兜底）。
    return {
      ok: true,
      data: { items },
      asOf: asOf > 0 ? asOf : ports.now(),
    };
  }

  return {
    // 与核心的投影同名(`<manifest.id>:detail`),注册表里看到的就是这一份。
    id: `${VENUE_ID}:detail`,
    label: DETAIL_LABEL,
    priority: DETAIL_PRIORITY,
    accepts: (query) => (query.assetClass === 'crypto' || (query.assetClass === undefined && isCryptoVenue(query.venue)))
      && cryptoPairOf(query.ticker) !== undefined,

    async news(query: DetailQuery, ports: DetailPorts): Promise<DetailResult<NewsFeed>> {
      try {
        return await readNews(query, ports);
      } catch (error) {
        // provider 契约要求「不抛」：连一个正则/日期解析的意外都不该把面板打成错误页。
        return {
          ok: false,
          code: 'upstream-error',
          message: say(
            query.locale,
            `CoinDesk 资讯读取失败：${describeError(error)}`,
            `CoinDesk news failed: ${describeError(error)}`,
          ),
          retryable: true,
        };
      }
    },
  };
}
