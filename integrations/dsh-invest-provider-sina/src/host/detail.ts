// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 详情切面：A 股个股资讯（`news`）。
 *
 * 用新浪 7×24 财经快讯的 `ext.stocks` 关联过滤；它不是专门的个股新闻接口，
 * 只有最近一页能扫到这只票时才有内容，所以作为东财个股新闻的**第二源**。
 *
 * @module dsh-invest-provider-sina/host/detail
 */

import type {
  DetailFacet,
  MarketFamily,
  DetailPorts,
  DetailQuery,
  DetailResult,
  NewsFeed,
  NewsItem,
} from 'dsh-invest';

/** 7×24 财经快讯端点；`zhibo_id=152` 是财经直播。 */
const FEED_URL = 'https://zhibo.sina.com.cn/api/zhibo/feed?zhibo_id=152&dire=f&page=1&page_size=';

/** 只覆盖 A 股详情；港股/美股不在这个平面。 */
const CN_VENUES = new Set(['tencent', 'eastmoney', 'sse', 'szse', 'tdx', 'sina.cn']);

const USER_AGENT = 'dsh-invest-provider-sina/0.1 (+https://github.com/LinXueyuanStdio/dsh-invest)';

/** 6 位 A 股代码。 */
export function stockCodeOf(ticker: string): string | undefined {
  const digits = ticker.replace(/[^0-9]/gu, '');
  return digits.length === 6 ? digits : undefined;
}

/** 这个 venue/ticker 是不是 A 股资讯的候选。 */
export function accepts(query: { readonly venue: string; readonly ticker: string }): boolean {
  const target = targetOf(query.ticker);
  if (target === undefined) return false;
  const venue = query.venue.trim().toLowerCase();
  if (target.market === 'cn') {
    return CN_VENUES.has(venue) || /^(eastmoney|tencent)\./u.test(venue);
  }
  return venue === 'longbridge' || /^(futu|yahoo|infoway)\./u.test(venue);
}

/** 一个详情标的的归一身份。 */
export interface Target {
  readonly market: 'cn' | 'hk' | 'us' | 'fund';
  readonly value: string;
}

/** 按 ticker 判断市场：6 位 A 股、5 位港股、字母美股；ETF 由调用方给 family。 */
export function targetOf(ticker: string, family?: MarketFamily): Target | undefined {
  const cn = stockCodeOf(ticker);
  if (cn !== undefined) {
    return family === 'etf' || family === 'fund'
      ? { market: 'fund', value: cn }
      : { market: 'cn', value: cn };
  }
  const text = ticker.trim().toLowerCase();
  const hk = /^(?:hk)?(\d{1,5})(?:\.hk)?$/u.exec(text);
  if (hk !== null) return { market: 'hk', value: hk[1]!.padStart(5, '0') };
  const us = /^(?:us)?([a-z][a-z0-9.-]{0,9})$/u.exec(text);
  return us === null ? undefined : { market: 'us', value: us[1]!.toUpperCase() };
}

/** 解析 ext（对象或 JSON 字符串）。 */
function extOf(value: unknown): Record<string, unknown> | undefined {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (typeof value !== 'string' || value.trim() === '') return undefined;
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : undefined;
  } catch {
    return undefined;
  }
}

/** 快讯条目是否关联了这只 A 股。 */
function mentions(ext: Record<string, unknown> | undefined, target: Target): boolean {
  const stocks = ext?.['stocks'];
  if (!Array.isArray(stocks)) return false;
  for (const raw of stocks) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue;
    const one = raw as Record<string, unknown>;
    if (one['market'] !== target.market) continue;
    const rawSymbol = typeof one['symbol'] === 'string' ? one['symbol'] : '';
    const symbol = target.market === 'cn'
      ? rawSymbol.replace(/^(sh|sz|bj)/u, '')
      : target.market === 'fund'
        ? rawSymbol.replace(/[^0-9]/gu, '')
        : target.market === 'hk'
          ? rawSymbol.padStart(5, '0')
          : rawSymbol.toUpperCase();
    if (symbol === target.value) return true;
  }
  return false;
}

/** 正文拆成标题与摘要：`【标题】正文`；没有方括号时取第一行。 */
function textOf(rich: string): { readonly title: string; readonly summary?: string } {
  const text = rich.trim();
  if (text === '') return { title: '' };
  const bracket = /^【([^】]+)】([\s\S]*)$/u.exec(text);
  if (bracket !== null) {
    const summary = bracket[2]?.trim() ?? '';
    return { title: bracket[1]!.trim(), ...(summary === '' ? {} : { summary }) };
  }
  const [first = '', ...rest] = text.split(/\r?\n/u);
  const summary = rest.join('\n').trim();
  return { title: first.trim().slice(0, 120), ...(summary === '' ? {} : { summary }) };
}

/** 一条快讯 → 详情条目。 */
function itemOf(raw: unknown, target: Target, locale: 'zh' | 'en'): NewsItem | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const item = raw as Record<string, unknown>;
  const ext = extOf(item['ext']);
  if (!mentions(ext, target)) return undefined;
  const rich = typeof item['rich_text'] === 'string' ? item['rich_text'] : '';
  const { title, summary } = textOf(rich);
  const createdAt = typeof item['create_time'] === 'string' ? item['create_time'] : '';
  const publishedAt = Date.parse(createdAt.replace(' ', 'T') + '+08:00');
  if (title === '' || !Number.isFinite(publishedAt)) return undefined;
  const id = typeof item['id'] === 'number' || typeof item['id'] === 'string'
    ? String(item['id'])
    : `${title}#${publishedAt}`;
  const rawUrl = ext?.['docurl'];
  const url = typeof rawUrl === 'string' && /^https?:\/\//iu.test(rawUrl) ? rawUrl : undefined;
  return {
    id,
    title,
    ...(summary === undefined ? {} : { summary }),
    source: locale === 'en' ? 'Sina Finance' : '新浪财经',
    publishedAt,
    ...(url === undefined ? {} : { url }),
    kind: 'news',
  };
}

/** 一个 section 的失败结果。 */
function failure(code: 'rate-limited' | 'upstream-error', message: string): DetailResult<never> {
  return { ok: false, code, message, retryable: true };
}

/**
 * 造新浪的详情切面。
 * @returns 只实现 `news` 的详情切面。
 */
export function sinaDetailFacet(): DetailFacet {
  return {
    caps: { sections: ['news'], planes: ['stock:cn', 'etf:cn', 'stock:intl'] },
    priority: 110,
    accepts: (ref) => accepts({ venue: ref.venue, ticker: ref.symbol }),
    planeOf: (ref) => {
      const target = targetOf(ref.symbol, ref.family);
      if (target === undefined) return undefined;
      if (target.market === 'fund') return 'etf:cn';
      return target.market === 'cn' ? 'stock:cn' : 'stock:intl';
    },
    async news(query: DetailQuery, ports: DetailPorts): Promise<DetailResult<NewsFeed>> {
      const target = targetOf(query.ticker, query.family);
      if (target === undefined) {
        return { ok: false, code: 'not-covered', message: query.locale === 'en'
          ? `${query.ticker} is not a supported stock`
          : `${query.ticker} 不是认得的股票代码` };
      }
      const limit = Math.max(1, Math.min(50, query.limit ?? 20));
      const pageSize = Math.min(100, limit * 3);
      let response: Awaited<ReturnType<DetailPorts['fetchJson']>>;
      try {
        response = await ports.fetchJson(`${FEED_URL}${pageSize}`, {
          headers: { 'user-agent': USER_AGENT, referer: 'https://finance.sina.com.cn/' },
        });
      } catch (error) {
        return failure('upstream-error', `新浪 7×24 请求失败：${error instanceof Error ? error.message : String(error)}`);
      }
      if (response.status === 429) return failure('rate-limited', '新浪 7×24 被限速（HTTP 429）。');
      if (response.status < 200 || response.status >= 300) {
        return failure('upstream-error', `新浪 7×24 返回 HTTP ${response.status}。`);
      }
      const body = response.body as {
        readonly result?: { readonly data?: { readonly feed?: { readonly list?: unknown } } };
      };
      const list = body.result?.data?.feed?.list;
      if (!Array.isArray(list)) {
        return failure('upstream-error', '新浪 7×24 响应里没有 feed.list 数组。');
      }
      const items = list
        .map((one) => itemOf(one, target, query.locale))
        .filter((one): one is NewsItem => one !== undefined)
        .sort((left, right) => right.publishedAt - left.publishedAt)
        .slice(0, limit);
      return { ok: true, data: { items }, asOf: ports.now() };
    },
  };
}
