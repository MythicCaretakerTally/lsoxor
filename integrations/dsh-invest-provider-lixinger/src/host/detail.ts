/**
 * 详情切面：A 股公告（`announcements`）。
 *
 * 数据来自 `lixinger:company-announcement` 同一个端点；这里只把它折成详情面的
 * `NewsFeed`，不新增 dataset。Token 没配时回 `unavailable`，核心会把它记为
 * 中性尝试，不会把「没配」算成源坏了。
 *
 * @module dsh-invest-provider-lixinger/host/detail
 */

import type {
  DatasetReadContext,
  DetailPorts,
  DetailQuery,
  DetailResult,
  NewsFeed,
  NewsItem,
} from 'dsh-invest';
import { AREA_PATHS } from '../shared/descriptor.ts';
import { resolveToken, type TokenSourceOptions } from './auth.ts';
import { latestWindow } from './clock.ts';
import { callLixinger, type CallOptions } from './http.ts';
import { LixingerError, classifyLixingerError } from './errors.ts';
import { dateOf, isRecord, textOf } from './parse.ts';

/** 只覆盖 A 股详情；港股/美股不在这个平面。 */
const CN_VENUES = new Set(['tencent', 'eastmoney', 'sse', 'szse', 'tdx', 'sina.cn']);

/** 公告回溯天数。 */
const DAYS = 90;

/** 详情 provider 的注入面。 */
export interface LixingerDetailOptions {
  readonly credentials?: TokenSourceOptions['credentials'];
  readonly environment?: TokenSourceOptions['environment'];
  readonly now?: () => number;
}

/** 6 位 A 股代码，认带前缀/后缀的写法。 */
export function stockCodeOf(ticker: string): string | undefined {
  return /^(?:sh|sz|bj)?(\d{6})(?:\.(?:sh|sz|bj))?$/u.exec(ticker.trim().toLowerCase())?.[1];
}

/** 这个 venue 是不是 A 股详情的候选。 */
function isCnVenue(venue: string): boolean {
  const id = venue.trim().toLowerCase();
  return CN_VENUES.has(id) || id.startsWith('eastmoney.') || id.startsWith('tencent.');
}

/** 一条公告 → 详情条目。 */
function itemOf(raw: unknown, locale: 'zh' | 'en'): NewsItem | undefined {
  if (!isRecord(raw)) return undefined;
  const date = dateOf(raw['date']);
  const title = textOf(raw['linkText']);
  if (date === undefined || title === undefined) return undefined;
  const url = textOf(raw['linkUrl']);
  const publishedAt = Date.parse(`${date}T00:00:00+08:00`);
  if (!Number.isFinite(publishedAt)) return undefined;
  return {
    id: url !== undefined ? `${date}#${url}` : `${date}#${title}`,
    title,
    source: locale === 'en' ? 'Lixinger' : '理杏仁',
    publishedAt,
    ...(url === undefined || !/^https?:\/\//iu.test(url) ? {} : { url }),
    kind: 'announcement',
  };
}

/** 一个 section 的失败结果。 */
function failure(
  code: 'not-covered' | 'unavailable' | 'rate-limited' | 'upstream-error',
  message: string,
): DetailResult<never> {
  return { ok: false, code, message };
}

/**
 * 造理杏仁的详情面。
 * @param options - Token 来源与时钟。
 * @returns 只实现 `announcements` 的详情切面。
 */
export function lixingerDetailFacet(options: LixingerDetailOptions = {}) {
  const now = options.now ?? Date.now;
  return {
    caps: { sections: ['announcements'] as const, planes: ['stock:cn'] },
    priority: 110,
    accepts: (ref: { readonly venue: string; readonly symbol: string }) => (
      isCnVenue(ref.venue) && stockCodeOf(ref.symbol) !== undefined
    ),
    async announcements(query: DetailQuery, ports: DetailPorts): Promise<DetailResult<NewsFeed>> {
      const code = stockCodeOf(query.ticker);
      if (code === undefined) {
        return failure('not-covered', query.locale === 'en'
          ? `${query.ticker} is not a mainland stock`
          : `${query.ticker} 不是 A 股代码`);
      }
      const token = await resolveToken({
        ...(options.credentials === undefined ? {} : { credentials: options.credentials }),
        ...(options.environment === undefined ? {} : { environment: options.environment }),
      });
      if (token === undefined) {
        return failure('unavailable', query.locale === 'en'
          ? 'Lixinger token is not configured'
          : '未配置理杏仁 Token');
      }
      const ctx = {
        params: {},
        port: { fetchJson: ports.fetchJson },
        signal: new AbortController().signal,
      } as unknown as DatasetReadContext;
      const body: CallOptions['body'] = {
        stockCode: code,
        ...latestWindow(now(), DAYS),
      };
      try {
        const data = await callLixinger(ctx, {
          path: AREA_PATHS.cn.announcement,
          body,
          token,
          what: '理杏仁公告',
        });
        if (!Array.isArray(data)) {
          return failure('upstream-error', query.locale === 'en'
            ? 'Lixinger announcements payload is not an array'
            : '理杏仁公告返回的不是数组');
        }
        const items = data
          .map((one) => itemOf(one, query.locale))
          .filter((one): one is NewsItem => one !== undefined)
          .sort((left, right) => right.publishedAt - left.publishedAt)
          .slice(0, Math.max(1, Math.min(100, query.limit ?? 20)));
        return { ok: true, data: { items }, asOf: now() };
      } catch (error) {
        const code = error instanceof LixingerError ? classifyLixingerError(error) : undefined;
        return failure(
          code === 'unconfigured' ? 'unavailable' : code ?? 'upstream-error',
          error instanceof Error ? error.message : String(error),
        );
      }
    },
  };
}
