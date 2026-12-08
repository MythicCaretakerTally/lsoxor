/**
 * detail 切面：个股新闻（免费档最近一年）与公司简况。
 *
 * 新闻与简况是**两个 section**：新闻是媒体报道，简况是公司档案。两者都可以单独
 * 失败而不拖垮对方 —— 这里按核心的约定返回 `DetailResult`，不抛。
 *
 * @module dsh-invest-provider-finnhub/host/detail
 */

import type {
  DetailFacet,
  DetailPorts,
  DetailQuery,
  DetailResult,
  NewsFeed,
  NewsItem,
  ProfileDocument,
  ProfileSection,
} from 'dsh-invest';
import {
  NEWS_DEFAULT_LIMIT,
  NEWS_MAX_LIMIT,
  NEWS_WINDOW_DAYS,
  SOURCE_ID,
} from '../shared/descriptor.ts';
import type { FinnhubAuthOptions } from './auth.ts';
import type { TokenGate } from './gate.ts';
import { callFinnhub, endpoint, FinnhubError } from './http.ts';
import { numberOf, recordOf, textOf } from './parse.ts';
import { finnhubSymbolOf } from './symbol.ts';
import { companyNewsUrl, profileUrl } from './url.ts';

const DAY = 86_400_000;

/** 详情里一个 section 的失败结果。 */
function failure(code: 'bad-args' | 'not-covered' | 'rate-limited' | 'upstream-error', message: string): DetailResult<never> {
  return { ok: false, code, message };
}

/** 把上游异常折成详情错误码。 */
function failureOf(error: unknown, what: string): DetailResult<never> {
  if (error instanceof FinnhubError) {
    if (error.code === 'rate-limited') return failure('rate-limited', `${what}：${error.message}`);
    if (error.code === 'missing-key' || error.code === 'unauthorized' || error.code === 'forbidden') {
      return failure('not-covered', `${what}：${error.message}`);
    }
  }
  return failure('upstream-error', `${what}：${error instanceof Error ? error.message : String(error)}`);
}

/**
 * `/company-news` 的数组 → 条目流。
 * @param body - 上游 JSON。
 * @param limit - 最多几条（按时间倒序取）。
 * @returns 条目流；形状不认识时抛错。
 */
export function newsOf(body: unknown, limit: number): NewsFeed {
  if (!Array.isArray(body)) throw new Error('Finnhub 新闻响应不是数组');
  const items: NewsItem[] = [];
  const seen = new Set<string>();
  for (const value of body) {
    const record = recordOf(value);
    if (record === undefined) continue;
    const headline = textOf(record['headline']);
    const seconds = numberOf(record['datetime']);
    if (headline === undefined || seconds === undefined || seconds <= 0) continue;
    const publishedAt = Math.floor(seconds * 1000);
    const url = textOf(record['url']);
    // 上游的 id 是数字；`textOf` 只收字符串，直接用它会让每条都退化成派生 id。
    const numericId = numberOf(record['id']);
    const id = (numericId === undefined ? textOf(record['id']) : String(numericId))
      ?? (url !== undefined ? `${url}#${publishedAt}` : `${headline}#${publishedAt}`);
    if (seen.has(id)) continue;
    seen.add(id);
    items.push({
      id,
      title: headline,
      ...(textOf(record['summary']) === undefined ? {} : { summary: textOf(record['summary']) }),
      source: textOf(record['source']) ?? 'Finnhub',
      publishedAt,
      ...(url === undefined || !/^https?:\/\//i.test(url) ? {} : { url }),
      kind: 'news',
    });
  }
  items.sort((left, right) => right.publishedAt - left.publishedAt);
  return { items: items.slice(0, limit) };
}

/**
 * `/stock/filings` 的数组 → 公告流。
 * @param body - 上游 JSON。
 * @param limit - 最多几条（按披露日倒序）。
 * @param locale - 界面语言。
 * @returns 条目流；形状不认识时抛错。
 */
export function filingsOf(body: unknown, limit: number, locale: 'zh' | 'en'): NewsFeed {
  if (!Array.isArray(body)) throw new Error('Finnhub SEC 公告响应不是数组');
  const items: NewsItem[] = [];
  const seen = new Set<string>();
  for (const value of body) {
    const record = recordOf(value);
    if (record === undefined) continue;
    const form = textOf(record['form']);
    const filed = textOf(record['filedDate']);
    if (form === undefined || filed === undefined) continue;
    const publishedAt = Date.parse(`${filed}T00:00:00Z`);
    if (!Number.isFinite(publishedAt)) continue;
    const url = textOf(record['filingUrl']) ?? textOf(record['documentUrl']) ?? textOf(record['reportUrl']);
    const access = textOf(record['accessNumber']);
    const id = access ?? (url !== undefined ? `${url}#${filed}` : `${form}#${filed}`);
    if (seen.has(id)) continue;
    seen.add(id);
    items.push({
      id,
      title: `${form} · ${filed}`,
      source: locale === 'en' ? 'SEC EDGAR' : 'SEC',
      publishedAt,
      ...(url === undefined || !/^https?:\/\//iu.test(url) ? {} : { url }),
      kind: 'announcement',
    });
  }
  items.sort((left, right) => right.publishedAt - left.publishedAt);
  return { items: items.slice(0, limit) };
}

/** 百万单位的金额 → 一行可读文本（Finnhub 的市值与流通股都以百万计）。 */
function compactMillions(millions: number, currency: string): string {
  if (millions >= 1_000_000) return `${(millions / 1_000_000).toFixed(2)}T ${currency}`;
  if (millions >= 1_000) return `${(millions / 1_000).toFixed(2)}B ${currency}`;
  return `${millions.toFixed(0)}M ${currency}`;
}

/**
 * `/stock/profile2` → 简况文档。
 * @param body - 上游 JSON。
 * @param symbol - 请求的代码（上游缺 `ticker` 时用它兜底）。
 * @param locale - 界面语言。
 * @returns 简况；上游没有这家公司时 undefined。
 */
export function profileOf(body: unknown, symbol: string, locale: 'zh' | 'en'): ProfileDocument | undefined {
  const record = recordOf(body);
  if (record === undefined) return undefined;
  const name = textOf(record['name']);
  const ticker = textOf(record['ticker']) ?? symbol;
  const exchange = textOf(record['exchange']);
  const industry = textOf(record['finnhubIndustry']);
  const country = textOf(record['country']);
  const currency = textOf(record['currency']);
  const ipo = textOf(record['ipo']);
  const weburl = textOf(record['weburl']);
  const marketCap = numberOf(record['marketCapitalization']);
  const shares = numberOf(record['shareOutstanding']);

  // 只有代码、别的一无所有 = 上游没有这家公司，不是「一份空简况」。
  if (name === undefined && exchange === undefined && industry === undefined && marketCap === undefined) {
    return undefined;
  }

  const zh = locale === 'zh';
  const companyFacts = [
    { label: zh ? '代码' : 'Ticker', value: ticker },
    ...(exchange === undefined ? [] : [{ label: zh ? '交易所' : 'Exchange', value: exchange }]),
    ...(industry === undefined ? [] : [{ label: zh ? '行业' : 'Industry', value: industry }]),
    ...(country === undefined ? [] : [{ label: zh ? '国家' : 'Country', value: country }]),
    ...(currency === undefined ? [] : [{ label: zh ? '币种' : 'Currency', value: currency }]),
    ...(ipo === undefined ? [] : [{ label: zh ? '上市日' : 'IPO', value: ipo }]),
  ];
  const sizeFacts = [
    ...(marketCap === undefined || marketCap <= 0
      ? []
      : [{ label: zh ? '市值' : 'Market cap', value: compactMillions(marketCap, currency ?? 'USD') }]),
    ...(shares === undefined || shares <= 0
      ? []
      : [{ label: zh ? '流通股' : 'Shares outstanding', value: compactMillions(shares, zh ? '股' : 'shares') }]),
  ];
  const sections: ProfileSection[] = [
    { id: 'company', title: zh ? '公司' : 'Company', kind: 'facts', facts: companyFacts },
    ...(sizeFacts.length === 0 ? [] : [{ id: 'size', title: zh ? '规模' : 'Size', kind: 'facts' as const, facts: sizeFacts }]),
    ...(weburl === undefined ? [] : [{ id: 'website', title: zh ? '官网' : 'Website', kind: 'text' as const, text: weburl }]),
  ];
  const subtitle = [ticker, exchange, industry].filter((one) => one !== undefined).join(' · ');
  return {
    title: name ?? ticker,
    ...(subtitle === '' ? {} : { subtitle }),
    sections,
  };
}

/**
 * `/stock/profile` 的追加事实；只取 profile2 没有的字段。
 * @param body - 上游 JSON。
 * @param locale - 界面语言。
 * @returns 事实行；没有可加的返回空数组。
 */
export function premiumExtrasOf(body: unknown, locale: 'zh' | 'en'): readonly { label: string; value: string }[] {
  const record = recordOf(body);
  if (record === undefined) return [];
  const zh = locale === 'zh';
  const phone = textOf(record['phone']);
  return [
    ...(phone === undefined ? [] : [{ label: zh ? '电话' : 'Phone', value: phone }]),
  ];
}

/** 一页新闻的条数。 */
function newsLimitOf(q: DetailQuery): number {
  const raw = q.limit;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return NEWS_DEFAULT_LIMIT;
  return Math.min(NEWS_MAX_LIMIT, Math.max(1, Math.floor(raw)));
}

/**
 * 造 detail 切面。
 * @param options - 认证面、令牌闸、origin 与时钟。
 * @returns 个股新闻 + 公司简况。
 */
export function finnhubDetailFacet(options: {
  readonly auth: FinnhubAuthOptions;
  readonly gate?: TokenGate;
  readonly base?: string;
  readonly now?: () => number;
}): DetailFacet {
  const now = options.now ?? (() => Date.now());
  const fetchJson = (ports: DetailPorts) => ports.fetchJson;

  return {
    caps: { sections: ['news', 'announcements', 'profile'], planes: ['stock:us'] },
    accepts: (ref) => ref.venue === SOURCE_ID,
    async news(q, ports) {
      const symbol = finnhubSymbolOf(q.ticker);
      if (symbol === undefined) return failure('bad-args', `${q.ticker} 不是美股代码`);
      const limit = newsLimitOf(q);
      const to = now();
      const from = to - NEWS_WINDOW_DAYS * DAY;
      try {
        const body = await callFinnhub({
          fetch: fetchJson(ports),
          url: companyNewsUrl({ symbol, from, to, ...(options.base === undefined ? {} : { base: options.base }) }),
          auth: options.auth,
          ...(options.gate === undefined ? {} : { gate: options.gate }),
          ...(q.credentials === undefined ? {} : { supplied: q.credentials }),
        });
        return { ok: true, data: newsOf(body, limit), asOf: to };
      } catch (error) {
        return failureOf(error, 'Finnhub 个股新闻');
      }
    },
    async announcements(q, ports) {
      const symbol = finnhubSymbolOf(q.ticker);
      if (symbol === undefined) return failure('bad-args', `${q.ticker} 不是美股代码`);
      const to = now();
      const from = to - 365 * DAY;
      const ymd = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
      try {
        const body = await callFinnhub({
          fetch: fetchJson(ports),
          url: endpoint('/stock/filings', { symbol, from: ymd(from), to: ymd(to) }, options.base),
          auth: options.auth,
          ...(options.gate === undefined ? {} : { gate: options.gate }),
          ...(q.credentials === undefined ? {} : { supplied: q.credentials }),
        });
        return { ok: true, data: filingsOf(body, q.limit ?? 20, q.locale), asOf: to };
      } catch (error) {
        return failureOf(error, 'Finnhub SEC 公告');
      }
    },
    async profile(q, ports) {
      const symbol = finnhubSymbolOf(q.ticker);
      if (symbol === undefined) return failure('bad-args', `${q.ticker} 不是美股代码`);
      const base = options.base === undefined ? {} : { base: options.base };
      let error: unknown;
      let body: unknown;
      try {
        body = await callFinnhub({
          fetch: fetchJson(ports),
          url: profileUrl({ symbol, ...base }),
          auth: options.auth,
          ...(options.gate === undefined ? {} : { gate: options.gate }),
          ...(q.credentials === undefined ? {} : { supplied: q.credentials }),
        });
      } catch (caught) {
        error = caught;
      }
      let profile = body === undefined ? undefined : profileOf(body, symbol, q.locale);
      // `/stock/profile` 是付费版：拿到就补一段电话/Logo，403 不影响免费简况。
      try {
        const full = await callFinnhub({
          fetch: fetchJson(ports),
          url: endpoint('/stock/profile', { symbol }, options.base),
          auth: options.auth,
          ...(options.gate === undefined ? {} : { gate: options.gate }),
          ...(q.credentials === undefined ? {} : { supplied: q.credentials }),
        });
        if (profile === undefined) profile = profileOf(full, symbol, q.locale);
        else {
          const extra = premiumExtrasOf(full, q.locale);
          if (extra.length > 0) {
            profile = {
              ...profile,
              sections: [...profile.sections, {
                id: 'listing',
                title: q.locale === 'zh' ? '上市信息' : 'Listing',
                kind: 'facts',
                facts: extra,
              }],
            };
          }
        }
      } catch {
        // 付费端点缺席时只丢追加段。
      }
      if (profile === undefined) {
        return error === undefined
          ? failure('not-covered', `Finnhub 没有 ${symbol} 的公司简况`)
          : failureOf(error, 'Finnhub 公司简况');
      }
      return { ok: true, data: profile, asOf: now() };
    },
  };
}
