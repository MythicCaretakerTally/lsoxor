/**
 * 详情 provider：巨潮资讯的上市公司公告（`announcements` section）。
 *
 * 两次请求：orgId 映射表（进程内缓存一次）+ 公告检索（表单 POST）。公告与个股
 * 新闻是**两个 section** —— 同一 section 的多个 provider 在核心那边是回退链而
 * 不是合并，塞进 `news` 只会挤掉资讯。
 *
 * 出站只走 `ports.fetchJson`（代理/并发闸/退避/计量都在宿主里）。失败全部折成
 * 结果对象，绝不抛：`announcements` 是面板的一个 tab，抛错会让整块变成重试卡。
 *
 * @module dsh-invest-provider-cninfo/host/detail
 */

import type {
  DetailPorts,
  DetailProvider,
  DetailQuery,
  DetailResult,
  NewsFeed,
  ProfileDocument,
} from 'dsh-invest';
import {
  DEFAULT_LIMIT,
  DETAIL_LABEL,
  IRM_LOOKUP_URL,
  IRM_QUERY_URL,
  IRM_ROWS,
  MAX_LIMIT,
  ORG_MAP_URL,
  PRIORITY,
  QUERY_URL,
  STOCK_CODE,
  USER_AGENT,
  VENUE_ID,
} from '../shared/descriptor.ts';
import {
  announcementForm,
  parseAnnouncements,
  parseOrgMap,
} from './announcements.ts';
import { irmQuery, parseIrmCompany, parseIrmRows } from './irm.ts';

/** 表单请求头（互动易两步都是表单/空 body 的 POST）。 */
const FORM_HEADERS = {
  ...{},
  'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
  accept: 'application/json, text/javascript, */*; q=0.01',
  'x-requested-with': 'XMLHttpRequest',
} as const;

/** 请求头：两个端点都要。 */
const HEADERS = {
  'user-agent': USER_AGENT,
  referer: 'https://www.cninfo.com.cn/new/disclosure',
} as const;

/** 认哪些 venue：整个 A 股链路上的行情源。 */
const CN_VENUES: ReadonlySet<string> = new Set(['tencent', 'eastmoney', 'sse', 'szse']);

/** provider 的可注入面（测试/镜像用）。 */
export interface CninfoDetailOptions {
  /** 公告检索端点。 */
  readonly queryUrl?: string;
  /** orgId 映射表。 */
  readonly orgMapUrl?: string;
  /** 直接给一份映射（测试用；给了就不发那次请求）。 */
  readonly orgMap?: ReadonlyMap<string, string>;
}

/** 按界面语言选一句。 */
function say(locale: 'zh' | 'en', zh: string, en: string): string {
  return locale === 'en' ? en : zh;
}

/**
 * 从图表 ticker 取 6 位代码。
 *
 * 图表里有三种写法（`600519` / `sh600519` / `600519.SH`），公告端点只认裸 6 位。
 * @param ticker - 标的原文。
 * @returns 6 位代码；认不出时 undefined。
 */
export function stockCodeOf(ticker: string): string | undefined {
  const text = ticker.trim().toLowerCase();
  const suffixed = /^(\d{6})\.(sh|sz|bj)$/.exec(text);
  if (suffixed !== null) return suffixed[1];
  const prefixed = /^(sh|sz|bj)(\d{6})$/.exec(text);
  if (prefixed !== null) return prefixed[2];
  return /^\d{6}$/.test(text) ? text : undefined;
}

/** 页码：游标是上一次返回的 `nextCursor`，坏值按第一页。 */
function pageOf(cursor: string | undefined): number {
  if (cursor === undefined) return 1;
  const parsed = Number.parseInt(cursor, 10);
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : 1;
}

/** 每页条数。 */
function limitOf(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return DEFAULT_LIMIT;
  return Math.min(MAX_LIMIT, Math.max(1, Math.trunc(limit)));
}

/**
 * 非 2xx 的失败分类。
 *
 * 404/410 是「这只标的在巨潮没有披露」，`not-covered`；429 与 5xx 标可重试。
 * @param status - HTTP 状态。
 * @param locale - 界面语言。
 * @returns 结果对象；2xx 时 undefined。
 */
function failureOf(status: number, locale: 'zh' | 'en'): DetailResult<never> | undefined {
  if (status === 404 || status === 410) {
    return {
      ok: false,
      code: 'not-covered',
      message: say(locale, '巨潮没有这只标的的公告。', 'CNINFO has no filings for this instrument.'),
    };
  }
  if (status === 429) {
    return {
      ok: false,
      code: 'rate-limited',
      message: say(locale, '巨潮限速（HTTP 429），请稍后再试。', 'CNINFO is rate limiting (HTTP 429); retry later.'),
      retryable: true,
    };
  }
  if (status >= 200 && status < 300) return undefined;
  return {
    ok: false,
    code: 'upstream-error',
    message: say(locale, `巨潮公告接口返回 HTTP ${status}。`, `CNINFO returned HTTP ${status}.`),
    retryable: true,
  };
}

/**
 * 造公告 provider。
 *
 * orgId 映射表按 provider 实例缓存（插件加载一次、活到进程结束）：它是静态清单，
 * 6200 条，每 5 秒重拉既没意义也会被上游当爬虫。拉失败**不缓存**，下一次读重试。
 * @param options - 上游地址/映射覆盖（测试）。
 * @returns 只实现 `announcements` 的 provider。
 */
export function cninfoDetailProvider(options: CninfoDetailOptions = {}): DetailProvider {
  const queryUrl = options.queryUrl ?? QUERY_URL;
  const orgMapUrl = options.orgMapUrl ?? ORG_MAP_URL;
  let orgMap: ReadonlyMap<string, string> | undefined = options.orgMap;
  let orgMapFlight: Promise<ReadonlyMap<string, string> | undefined> | undefined;

  /** 取 orgId 表；并发读共用一次请求，失败不缓存。 */
  const mapOf = async (ports: DetailPorts): Promise<ReadonlyMap<string, string> | undefined> => {
    if (orgMap !== undefined) return orgMap;
    if (orgMapFlight !== undefined) return orgMapFlight;
    orgMapFlight = (async () => {
      try {
        const response = await ports.fetchJson(orgMapUrl, { headers: { ...HEADERS } });
        if (response.status < 200 || response.status >= 300) return undefined;
        const parsed = parseOrgMap(response.body);
        if (parsed !== undefined) orgMap = parsed;
        return parsed;
      } catch {
        return undefined;
      }
    })();
    try {
      return await orgMapFlight;
    } finally {
      orgMapFlight = undefined;
    }
  };

  return {
    // 与核心的投影同名（`<manifest.id>:detail`），注册表里看到的就是这一份。
    id: `${VENUE_ID}:detail`,
    label: DETAIL_LABEL,
    priority: PRIORITY,

    accepts: ({ venue, ticker }) => {
      try {
        const id = venue.trim().toLowerCase();
        const code = stockCodeOf(ticker);
        return CN_VENUES.has(id) && code !== undefined && STOCK_CODE.test(code);
      } catch {
        // accepts 抛错会被核心按 false 处理；这里自己吞掉更明确。
        return false;
      }
    },

    async announcements(query: DetailQuery, ports: DetailPorts): Promise<DetailResult<NewsFeed>> {
      const venue = typeof query.venue === 'string' ? query.venue.trim().toLowerCase() : '';
      const code = stockCodeOf(query.ticker);
      if (!CN_VENUES.has(venue) || code === undefined || !STOCK_CODE.test(code)) {
        return {
          ok: false,
          code: 'not-covered',
          message: say(query.locale, `${query.ticker} 不是沪深京个股，巨潮不覆盖。`, `${query.ticker} is not a mainland stock; CNINFO does not cover it.`),
        };
      }

      const map = await mapOf(ports);
      if (map === undefined) {
        return {
          ok: false,
          code: 'upstream-error',
          message: say(query.locale, '巨潮代码表读取失败，请重试。', 'Could not load the CNINFO code table; retry.'),
          retryable: true,
        };
      }
      const orgId = map.get(code);
      if (orgId === undefined) {
        return {
          ok: false,
          code: 'not-covered',
          message: say(query.locale, `巨潮代码表里没有 ${code}。`, `${code} is not in the CNINFO code table.`),
        };
      }

      const page = pageOf(query.cursor);
      const pageSize = limitOf(query.limit);
      let response: { readonly status: number; readonly body: unknown };
      try {
        response = await ports.fetchJson(queryUrl, {
          method: 'POST',
          headers: {
            ...HEADERS,
            'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
            accept: 'application/json, text/javascript, */*; q=0.01',
            'x-requested-with': 'XMLHttpRequest',
          },
          body: announcementForm(code, orgId, page, pageSize),
        });
      } catch (error) {
        return {
          ok: false,
          code: 'upstream-error',
          message: say(query.locale, `巨潮公告请求失败：${error instanceof Error ? error.message : String(error)}`, `CNINFO request failed: ${error instanceof Error ? error.message : String(error)}`),
          retryable: true,
        };
      }

      const failed = failureOf(response.status, query.locale);
      if (failed !== undefined) return failed;

      const parsed = parseAnnouncements(response.body);
      if (parsed === undefined) {
        return {
          ok: false,
          code: 'upstream-error',
          message: say(query.locale, '巨潮公告响应不认识，接口可能已变。', 'The CNINFO response is not recognized; the API may have changed.'),
          retryable: true,
        };
      }

      const latest = parsed.feed.items[0]?.publishedAt;
      return {
        ok: true,
        data: parsed.feed,
        // 数据点时间：取最新一条的发布时刻；没有条目时退回取数时刻。
        asOf: latest ?? ports.now(),
      };
    },

    /**
     * 简况：投资者互动问答（互动易）。
     *
     * 它进 `profile` 而不是新 section：核心对 `profile` 是**合并**语义（多个
     * provider 的段落拼接），所以东财 F10 与本段能同时出现；而 `news`/`announcements`
     * 是回退链，塞进去只会挤掉别人。`not-covered`（该公司近期没有问答）会被合并
     * 跳过，不会留下一段空表。
     */
    async profile(query: DetailQuery, ports: DetailPorts): Promise<DetailResult<ProfileDocument>> {
      const code = stockCodeOf(query.ticker);
      if (code === undefined || !STOCK_CODE.test(code)) {
        return {
          ok: false,
          code: 'not-covered',
          message: say(query.locale, `${query.ticker} 不是沪深京个股，互动易不覆盖。`, `${query.ticker} is not a mainland stock; IRM does not cover it.`),
        };
      }

      const lookup = await ports.fetchJson(IRM_LOOKUP_URL, {
        method: 'POST',
        headers: { ...HEADERS, ...FORM_HEADERS },
        body: `keyWord=${encodeURIComponent(code)}`,
      });
      const lookupFailure = failureOf(lookup.status, query.locale);
      if (lookupFailure !== undefined) return lookupFailure;
      const secid = parseIrmCompany(lookup.body);
      if (secid === undefined) {
        // 换不到公司 → 这家公司不在互动易（沪市大多数如此）。
        return {
          ok: false,
          code: 'not-covered',
          message: say(query.locale, `互动易没有 ${code} 的公司记录。`, `IRM has no company record for ${code}.`),
        };
      }

      const response = await ports.fetchJson(`${IRM_QUERY_URL}?${irmQuery(code, secid, IRM_ROWS)}`, {
        method: 'POST',
        headers: { ...HEADERS, ...FORM_HEADERS },
        body: '',
      });
      const failed = failureOf(response.status, query.locale);
      if (failed !== undefined) return failed;

      const rows = parseIrmRows(response.body, IRM_ROWS);
      if (rows === undefined) {
        return {
          ok: false,
          code: 'upstream-error',
          message: say(query.locale, '互动易响应不认识，接口可能已变。', 'The IRM response is not recognized; the API may have changed.'),
          retryable: true,
        };
      }
      if (rows.length === 0) {
        return {
          ok: false,
          code: 'not-covered',
          message: say(query.locale, `${code} 近期没有投资者问答。`, `No recent investor Q&A for ${code}.`),
        };
      }

      const latest = rows.find((row) => row.date !== undefined)?.date;
      return {
        ok: true,
        data: {
          title: say(query.locale, '投资者互动', 'Investor Q&A'),
          subtitle: `${code} · 巨潮互动易`,
          sections: [{
            id: 'irm',
            title: say(query.locale, '最新问答', 'Latest Q&A'),
            kind: 'table',
            columns: [
              say(query.locale, '日期', 'Date'),
              say(query.locale, '提问', 'Question'),
              say(query.locale, '回复', 'Answer'),
            ],
            rows: rows.map((row) => [row.date ?? '—', row.question, row.answer ?? '—']),
            note: say(query.locale, '来自巨潮互动易；未回复的以「—」表示。', 'From CNINFO IRM; unreplied entries show “—”.'),
          }],
        },
        asOf: latest === undefined ? ports.now() : Date.parse(`${latest}T00:00:00+08:00`),
      };
    },
  };
}
