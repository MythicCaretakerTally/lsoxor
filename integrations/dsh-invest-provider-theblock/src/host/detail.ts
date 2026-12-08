// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 详情 provider:The Block 的加密资讯。
 *
 * 数据面只有一条:`GET https://www.theblock.co/rss.xml`。它是一份**全站新闻流**,
 * 不按币种分组,也没有分页 API。于是本 provider 的语义是:
 *
 *  · 拉当前 RSS(通常只有最近几十条);
 *  · 用 base 资产(代码或全名)过滤标题;
 *  · 按 `limit` 截断,不返回 `nextCursor` —— 没有「下一页」可翻。
 *
 * 没有匹配项时返回 `not-covered` 而不是空数组:核心的 `DetailService` 会**继续
 * 问下一个 provider**(例如 Binance 公告),空数组会把这个回退机会吞掉。
 *
 * 出站只走 `ports.fetchJson`(代理/并发闸/退避/计量都在宿主里);响应不是 JSON
 * 时核心保留原文,这里收到的是 XML 字符串。失败全部折成结果对象,绝不抛。
 *
 * @module dsh-invest-provider-theblock/host/detail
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
  DEFAULT_LIMIT,
  DETAIL_LABEL,
  MAX_LIMIT,
  NEWS_SOURCE,
  PRIORITY,
  RSS_ACCEPT,
  RSS_URL,
  USER_AGENT,
  VENUE_ID,
} from '../shared/descriptor.ts';
import { parseRssItems } from './rss.ts';
import { baseAssetOf, cryptoPairOf, isCryptoVenue, titleMatches } from './symbol.ts';

/** 摘要上限(按 Unicode 码点算,不把代理对切成半个字符)。 */
const SUMMARY_LIMIT = 200;

/** provider 的可注入面(测试/镜像用)。 */
export interface TheBlockDetailOptions {
  /** RSS 地址;缺省 {@link RSS_URL}。 */
  readonly rssUrl?: string;
}

/** 解析结果:一页新闻 + 这页里最新的数据点时间。 */
export interface ParsedTheBlockNews {
  readonly feed: NewsFeed;
  /** 最新一条的 `publishedAt`;没有条目时 undefined(调用方退回 now)。 */
  readonly latest?: number;
}

/** 按界面语言选一句。 */
function say(locale: 'zh' | 'en', zh: string, en: string): string {
  return locale === 'en' ? en : zh;
}

/** 诊断里只放一行人类可读的消息。 */
function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 只保留 http(s) 外链(与 `NewsItem.url` 的契约一致)。 */
function httpUrlOf(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? value : undefined;
  } catch {
    return undefined;
  }
}

/** 摘要:已去标签/实体,只截长度。 */
function summaryOf(description: string | undefined): string | undefined {
  if (description === undefined) return undefined;
  const points = Array.from(description);
  return points.slice(0, SUMMARY_LIMIT).join('');
}

/** RSS 的 `pubDate` → epoch 毫秒;不认识的格式返回 undefined。 */
function timeOf(pubDate: string | undefined): number | undefined {
  if (pubDate === undefined) return undefined;
  const parsed = Date.parse(pubDate);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/** `limit` 收进 1–50;缺省 20。 */
function limitOf(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return DEFAULT_LIMIT;
  return Math.min(MAX_LIMIT, Math.max(1, Math.floor(limit)));
}

/**
 * 解析 RSS 并过滤出与 base 资产相关的条目。
 *
 * 排序按 `publishedAt` 降序(不信任上游顺序),同 id 只留第一条。`description`
 * 已由 `plainText` 去标签/解码,这里只做 200 字截断。
 *
 * @param xml - RSS 响应原文。
 * @param options.base - base 资产(BTC / ETH …)。
 * @param options.limit - 最多返回几条(调用方已 clamp)。
 * @param options.now - `pubDate` 缺失/坏掉时的兜底时刻。
 * @returns 解析结果;不是可识别的 RSS 时 undefined。
 */
export function parseTheBlockNews(
  xml: string,
  options: { readonly base: string; readonly limit: number; readonly now: number },
): ParsedTheBlockNews | undefined {
  const items = parseRssItems(xml);
  if (items === undefined) return undefined;

  const matched: NewsItem[] = [];
  for (const item of items) {
    if (item.title === '') continue;
    if (!titleMatches(item.title, options.base)) continue;

    const publishedAt = timeOf(item.pubDate) ?? options.now;
    const url = httpUrlOf(item.link);
    const summary = summaryOf(item.description);
    // id 优先用源自己的 guid;没有就退到 url,再退到「时间 + 标题」。
    const id = item.guid ?? url ?? `${publishedAt}:${item.title}`;

    matched.push({
      id,
      title: item.title,
      source: NEWS_SOURCE,
      publishedAt,
      ...(summary === undefined || summary === '' ? {} : { summary }),
      ...(url === undefined ? {} : { url }),
      kind: 'news',
    });
  }

  matched.sort((left, right) => right.publishedAt - left.publishedAt);
  const seen = new Set<string>();
  const unique: NewsItem[] = [];
  for (const item of matched) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    unique.push(item);
    if (unique.length >= options.limit) break;
  }

  return {
    feed: { items: unique },
    ...(unique.length === 0
      ? {}
      : { latest: unique[0]?.publishedAt }),
  };
}

/**
 * 非 2xx 的失败分类。
 *
 * 404/410 是「这个 RSS 不在这儿」,与「这个标的不覆盖」对用户是同一个动作
 * (换源/稍后),所以用 `not-covered`;429 与 5xx 是上游的暂时状态,标可重试。
 * @param status - HTTP 状态。
 * @param locale - 界面语言。
 * @returns 结果对象;2xx 时 undefined。
 */
function failureOf(status: number, locale: 'zh' | 'en'): DetailResult<never> | undefined {
  if (status === 404 || status === 410) {
    return {
      ok: false,
      code: 'not-covered',
      message: say(locale, 'The Block 的 RSS 不存在(HTTP 404)。', 'The Block RSS is not available (HTTP 404).'),
    };
  }
  if (status === 429) {
    return {
      ok: false,
      code: 'rate-limited',
      message: say(locale, 'The Block 限速(HTTP 429),请稍后再试。', 'The Block is rate limiting (HTTP 429); retry later.'),
      retryable: true,
    };
  }
  if (status >= 200 && status < 300) return undefined;
  return {
    ok: false,
    code: 'upstream-error',
    message: say(locale, `The Block RSS 返回 HTTP ${status}。`, `The Block RSS returned HTTP ${status}.`),
    retryable: true,
  };
}

/**
 * 造 The Block 资讯 provider。
 *
 * 只实现 `news`;The Block 没有公司简况,也没有盘口,拿它编 `profile`/`depth`
 * 只会把空态伪装成数据。
 * @param options - RSS 地址(测试/镜像可换)。
 * @returns 可注册进 `detail 切面` 的 provider。
 */
export function theBlockNewsProvider(options: TheBlockDetailOptions = {}): DetailProvider {
  const rssUrl = options.rssUrl ?? RSS_URL;

  return {
    // 与核心的投影同名(`<manifest.id>:detail`),注册表里看到的就是这一份。
    id: `${VENUE_ID}:detail`,
    label: DETAIL_LABEL,
    priority: PRIORITY,

    accepts: (query) => {
      try {
        const crypto = query.assetClass === 'crypto'
          || (query.assetClass === undefined && isCryptoVenue(query.venue.trim().toLowerCase()));
        return crypto && cryptoPairOf(query.ticker) !== undefined;
      } catch {
        // accepts 抛错会被核心按 false 处理,但这里自己吞掉更明确。
        return false;
      }
    },

    async news(query: DetailQuery, ports: DetailPorts): Promise<DetailResult<NewsFeed>> {
      const pair = cryptoPairOf(query.ticker);
      const venue = typeof query.venue === 'string' ? query.venue.trim().toLowerCase() : '';
      const crypto = query.assetClass === 'crypto'
        || (query.assetClass === undefined && isCryptoVenue(venue));
      if (pair === undefined || !crypto) {
        return {
          ok: false,
          code: 'not-covered',
          message: say(
            query.locale,
            `${query.ticker} 不是 The Block 能匹配的加密交易对。`,
            `${query.ticker} is not a crypto pair The Block can match.`,
          ),
        };
      }

      const base = baseAssetOf(pair);
      if (base === undefined) {
        return { ok: false, code: 'bad-args', message: say(query.locale, `无法从 ${pair} 取出 base 资产。`, `Cannot derive a base asset from ${pair}.`) };
      }

      const limit = limitOf(query.limit);
      try {
        const response = await ports.fetchJson(rssUrl, {
          headers: {
            accept: RSS_ACCEPT,
            'user-agent': USER_AGENT,
          },
        });
        const failed = failureOf(response.status, query.locale);
        if (failed !== undefined) return failed;

        // 核心对非 JSON 响应保留原文;对象/数组说明拿到的不是 RSS。
        if (typeof response.body !== 'string') {
          return {
            ok: false,
            code: 'upstream-error',
            message: say(query.locale, 'The Block RSS 响应不是文本。', 'The Block RSS response is not text.'),
            retryable: true,
          };
        }

        const now = ports.now();
        const parsed = parseTheBlockNews(response.body, { base, limit, now });
        if (parsed === undefined) {
          return {
            ok: false,
            code: 'upstream-error',
            message: say(query.locale, 'The Block RSS 响应不认识。', 'The Block RSS response is not recognized.'),
            retryable: true,
          };
        }
        if (parsed.feed.items.length === 0) {
          // 关键:返回 not-covered 让核心继续问下一个 provider,而不是用空数组
          // 把回退机会吞掉。RSS 本身没有币种字段,标题也没有提到 = 没覆盖。
          return {
            ok: false,
            code: 'not-covered',
            message: say(
              query.locale,
              `The Block 的 RSS 里没有与 ${base} 相关的条目(它是全站新闻流,不是按币种的接口)。`,
              `No The Block RSS item mentions ${base}; the feed is a site-wide stream, not a per-coin API.`,
            ),
          };
        }

        return {
          ok: true,
          asOf: parsed.latest ?? now,
          data: parsed.feed,
        };
      } catch (error) {
        return {
          ok: false,
          code: 'upstream-error',
          message: say(
            query.locale,
            `The Block RSS 读取失败:${describeError(error)}`,
            `The Block RSS read failed: ${describeError(error)}`,
          ),
          retryable: true,
        };
      }
    },
  };
}
