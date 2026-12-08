// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 详情 provider：SEC EDGAR 的申报列表（`announcements`）与公司概况（`profile`）。
 *
 * 两个 section 都从同一份 submissions 索引读（`data.sec.gov/submissions/CIK…`），
 * 但面板会分别缓存（公告 300s / 简况 600s），所以这里不自己加缓存层。
 *
 * 出站只走 `ports.fetchJson`（代理/并发闸/退避/计量都在宿主里）。失败全部折成
 * 结果对象，绝不抛：公告是面板的一个 tab，抛错会让整块变成重试卡。
 *
 * 不做内部人交易与 13F：submissions 只给 Form 4 的索引，没有聚合好的持仓视图。
 *
 * @module dsh-invest-provider-sec/host/detail
 */

import type {
  DetailPorts,
  DetailProvider,
  DetailQuery,
  DetailResult,
  NewsFeed,
  ProfileDocument,
  ProfileFact,
  ProfileSection,
} from 'dsh-invest';
import {
  ARCHIVES_BASE,
  CIK_MAP_URL,
  DEFAULT_LIMIT,
  DETAIL_LABEL,
  MAX_LIMIT,
  PRIORITY,
  REQUEST_HEADERS,
  SUBMISSIONS_BASE,
  US_VENUES,
  VENUE_ID,
} from '../shared/descriptor.ts';
import {
  parseOverview,
  parseRecentFilings,
  submissionsUrl,
  toNewsItem,
} from './announcements.ts';
import { resolveCik, tickerOf } from './tickers.ts';

/** provider 的可注入面（测试/镜像用）。 */
export interface SecDetailOptions {
  /** submissions 端点根。 */
  readonly submissionsBase?: string;
  /** ticker → CIK 映射表。 */
  readonly tickersUrl?: string;
  /** 申报原文归档根。 */
  readonly archivesBase?: string;
}

/** 按界面语言选一句。 */
function say(locale: 'zh' | 'en', zh: string, en: string): string {
  return locale === 'en' ? en : zh;
}

/** 认领失败：不覆盖（不是故障）。 */
function notCovered(message: string): DetailResult<never> {
  return { ok: false, code: 'not-covered', message };
}

/** 上游故障；默认让调用方可以重试。 */
function upstream(message: string, retryable = true): DetailResult<never> {
  return { ok: false, code: 'upstream-error', message, retryable };
}

/**
 * 非 2xx 的失败分类。
 *
 * 404/410 是「这家公司在 SEC 索引里没有」，`not-covered`；429 与 5xx 可重试；
 * 其余（含 403 —— UA 不合规时 SEC 回它）是 `upstream-error`。
 * @param status - HTTP 状态。
 * @param locale - 界面语言。
 * @returns 结果对象；2xx 时 undefined。
 */
function failureOf(status: number, locale: 'zh' | 'en'): DetailResult<never> | undefined {
  if (status === 404 || status === 410) {
    return notCovered(say(locale, 'SEC 索引里没有这家公司。', 'The SEC index has no such company.'),
    );
  }
  if (status === 429) {
    return {
      ok: false,
      code: 'rate-limited',
      message: say(locale, 'SEC 限速（HTTP 429），请稍后再试。', 'SEC is rate limiting (HTTP 429); retry later.'),
      retryable: true,
    };
  }
  if (status >= 200 && status < 300) return undefined;
  return upstream(say(locale, `SEC 接口返回 HTTP ${status}。`, `SEC returned HTTP ${status}.`),
  );
}

/**
 * 分页偏移：游标就是数字偏移。
 * @param cursor - 上一次的 `nextCursor`。
 * @returns 非负整数偏移；坏值按 0。
 */
function offsetOf(cursor: string | undefined): number {
  if (cursor === undefined) return 0;
  const parsed = Number.parseInt(cursor, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/**
 * 每页条数。
 * @param limit - 调用方给的 `limit`。
 * @returns 1–100 的整数（缺省 20）。
 */
function limitOf(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return DEFAULT_LIMIT;
  return Math.min(MAX_LIMIT, Math.max(1, Math.trunc(limit)));
}

/** 已解析到 CIK 的标的。 */
type Target =
  | { readonly ok: true; readonly symbol: string; readonly cik: string }
  | { readonly ok: false; readonly result: DetailResult<never> };

/**
 * 标的 → CIK。
 *
 * venue/ticker 不在认领范围时不发请求；映射表读不到与「公司不存在」分开。
 * @param query - 详情查询。
 * @param ports - provider 端口。
 * @param tickersUrl - 映射表地址。
 * @returns CIK 或一个已成型的结果对象。
 */
async function targetOf(
  query: DetailQuery,
  ports: DetailPorts,
  tickersUrl: string,
): Promise<Target> {
  const venue = typeof query.venue === 'string' ? query.venue.trim().toLowerCase() : '';
  const symbol = tickerOf(typeof query.ticker === 'string' ? query.ticker : '');
  if (!US_VENUES.has(venue) || symbol === undefined) {
    return {
      ok: false,
      result: notCovered(say(
          query.locale,
          `${query.ticker} 不是美股标的，SEC 不覆盖。`,
          `${query.ticker} is not a US-listed instrument; SEC does not cover it.`,
        ),
      ),
    };
  }

  const lookup = await resolveCik(symbol, ports.fetchJson, tickersUrl);
  if (lookup.kind === 'failed') {
    return {
      ok: false,
      result: upstream(say(query.locale, 'SEC 代码表读取失败，请重试。', 'Could not load the SEC ticker map; retry.'),
      ),
    };
  }
  if (lookup.kind === 'missing') {
    return {
      ok: false,
      result: notCovered(say(
          query.locale,
          `SEC 索引里没有 ${symbol}。`,
          `${symbol} is not in the SEC company index.`,
        ),
      ),
    };
  }
  return { ok: true, symbol, cik: lookup.cik };
}

/**
 * 上市状态一句话。
 * @param locale - 界面语言。
 * @param exchanges - 交易所名。
 * @param tickers - 交易代码。
 * @returns 一句话；两者都空时 undefined（这一句是可选的）。
 */
function listingText(
  locale: 'zh' | 'en',
  exchanges: readonly string[],
  tickers: readonly string[],
): string | undefined {
  const exchangeText = exchanges.join(', ');
  const tickerText = tickers.join(', ');
  if (exchangeText === '' && tickerText === '') return undefined;
  if (locale === 'en') {
    if (exchangeText !== '' && tickerText !== '') return `Listed on ${exchangeText} as ${tickerText}.`;
    if (exchangeText !== '') return `Listed on ${exchangeText}.`;
    return `Ticker ${tickerText}.`;
  }
  if (exchangeText !== '' && tickerText !== '') return `${exchangeText} 上市，交易代码 ${tickerText}。`;
  if (exchangeText !== '') return `${exchangeText} 上市。`;
  return `交易代码 ${tickerText}。`;
}

/**
 * 造详情 provider。
 * @param options - 端点覆盖（测试/镜像）。
 * @returns 实现 `announcements` 与 `profile` 的 provider。
 */
export function secDetailProvider(options: SecDetailOptions = {}): DetailProvider {
  const submissionsBase = options.submissionsBase ?? SUBMISSIONS_BASE;
  const archivesBase = options.archivesBase ?? ARCHIVES_BASE;
  const tickersUrl = options.tickersUrl ?? CIK_MAP_URL;

  /** 一次 submissions 请求；网络异常折成结果对象。 */
  const submissionsOf = async (
    cik: string,
    query: DetailQuery,
    ports: DetailPorts,
  ): Promise<{ readonly ok: true; readonly body: unknown } | { readonly ok: false; readonly result: DetailResult<never> }> => {
    let response: { readonly status: number; readonly body: unknown };
    try {
      response = await ports.fetchJson(submissionsUrl(cik, submissionsBase), {
        headers: { ...REQUEST_HEADERS },
      });
    } catch (error) {
      return {
        ok: false,
        result: upstream(say(
            query.locale,
            `SEC 申报索引请求失败：${error instanceof Error ? error.message : String(error)}`,
            `SEC submissions request failed: ${error instanceof Error ? error.message : String(error)}`,
          ),
        ),
      };
    }
    const failed = failureOf(response.status, query.locale);
    if (failed !== undefined) return { ok: false, result: failed };
    return { ok: true, body: response.body };
  };

  return {
    // 与核心的投影同名（`<manifest.id>:detail`），注册表里看到的就是这一份。
    id: `${VENUE_ID}:detail`,
    label: DETAIL_LABEL,
    priority: PRIORITY,

    accepts: ({ venue, ticker }) => {
      try {
        return US_VENUES.has(venue.trim().toLowerCase()) && tickerOf(ticker) !== undefined;
      } catch {
        // accepts 抛错会被核心按 false 处理；这里自己吞掉更明确。
        return false;
      }
    },

    async announcements(query: DetailQuery, ports: DetailPorts): Promise<DetailResult<NewsFeed>> {
      const target = await targetOf(query, ports, tickersUrl);
      if (!target.ok) return target.result;

      const submissions = await submissionsOf(target.cik, query, ports);
      if (!submissions.ok) return submissions.result;

      const rows = parseRecentFilings(submissions.body);
      if (rows === undefined) {
        return upstream(say(
            query.locale,
            'SEC 申报索引响应不认识，接口可能已变。',
            'The SEC submissions response is not recognized; the API may have changed.',
          ),
        );
      }

      const offset = offsetOf(query.cursor);
      const limit = limitOf(query.limit);
      const page = rows.slice(offset, offset + limit).map((row) => toNewsItem(row, target.cik, archivesBase));
      const more = offset + limit < rows.length;
      const newest = page[0]?.publishedAt ?? rows[0]?.filedAt ?? ports.now();
      return {
        ok: true,
        data: {
          items: page,
          ...(more ? { nextCursor: String(offset + limit) } : {}),
        },
        // 数据点时间：最新一条的申报日；没有记录时退回取数时刻。
        asOf: newest,
      };
    },

    /**
     * 公司概况。
     *
     * 它进 `profile` 而不是新 section：核心对 `profile` 是**合并**语义（多个
     * provider 的段落拼接），所以东财 F10 与本段能同时出现。`not-covered` 会被
     * 合并跳过，不会留下一段空表。
     */
    async profile(query: DetailQuery, ports: DetailPorts): Promise<DetailResult<ProfileDocument>> {
      const target = await targetOf(query, ports, tickersUrl);
      if (!target.ok) return target.result;

      const submissions = await submissionsOf(target.cik, query, ports);
      if (!submissions.ok) return submissions.result;

      const overview = parseOverview(submissions.body);
      if (overview === undefined) {
        return upstream(say(
            query.locale,
            'SEC 公司索引缺少名称或 CIK，响应可能已变。',
            'The SEC company index is missing its name or CIK; the response may have changed.',
          ),
        );
      }

      const facts: ProfileFact[] = [
        { label: say(query.locale, 'CIK', 'CIK'), value: overview.cik },
        { label: say(query.locale, '交易代码', 'Tickers'), value: overview.tickers.join(', ') || '—' },
        { label: say(query.locale, '交易所', 'Exchanges'), value: overview.exchanges.join(', ') || '—' },
      ];
      const optional: ReadonlyArray<readonly [string | undefined, string]> = [
        [overview.sicDescription, say(query.locale, '行业（SIC）', 'Industry (SIC)')],
        [overview.category, say(query.locale, '申报人类别', 'Filer category')],
        [overview.fiscalYearEnd, say(query.locale, '财年结束', 'Fiscal year end')],
        [overview.stateOfIncorporation, say(query.locale, '注册州', 'State of incorporation')],
      ];
      for (const [value, label] of optional) {
        if (value !== undefined) facts.push({ label, value });
      }

      const sections: ProfileSection[] = [{
        id: 'sec:overview',
        title: say(query.locale, '公司概况', 'Company overview'),
        kind: 'facts',
        facts,
      }];
      const listing = listingText(query.locale, overview.exchanges, overview.tickers);
      if (listing !== undefined) {
        sections.push({
          id: 'sec:listing',
          title: say(query.locale, '上市信息', 'Listing'),
          kind: 'text',
          text: listing,
        });
      }

      return {
        ok: true,
        data: {
          title: overview.name,
          subtitle: `${target.symbol} · CIK ${overview.cik}`,
          sections,
          ...(overview.latestFiledAt === undefined ? {} : { updatedAt: overview.latestFiledAt }),
        },
        asOf: overview.latestFiledAt ?? ports.now(),
      };
    },
  };
}
