// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 巨潮公告的两次请求：先查 orgId，再查公告。
 *
 * 为什么是两次：公告端点的 `stock` 参数要 `<code>,<orgId>`，而 orgId 不是
 * `gssx0<code>` 这种能算出来的东西（`601318→9900002221`、`601398→jjxt0000019`）。
 * 唯一可靠的来源是官方映射表 `szse_stock.json`（约 6200 条）。映射表在 provider
 * 实例里缓存一次：它是静态清单，不值得每 5 秒重拉。
 *
 * 这里只做「请求 → 纯数据」，异常分类与结果对象留给 `detail.ts`。
 *
 * @module dsh-invest-provider-cninfo/host/announcements
 */

import type { NewsFeed, NewsItem } from 'dsh-invest';
import { NEWS_SOURCE } from '../shared/descriptor.ts';

/** 一次公告查询的结果。 */
export interface AnnouncementPage {
  readonly feed: NewsFeed;
  /** 上游自报的总条数；缺省 undefined（诊断用，不参与分页判断）。 */
  readonly total?: number;
}

/** 对象但不是数组。 */
function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** 数组。 */
function arrayOf(value: unknown): readonly unknown[] | undefined {
  return Array.isArray(value) ? value : undefined;
}

/** 非空字符串。 */
function textOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

/** 有限数（上游把时间戳给成毫秒整数；字符串形式也认）。 */
function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/**
 * 解析 orgId 映射表。
 *
 * 只认「6 位代码 → 非空 orgId」的行；形状不对返回 undefined，由调用方折成
 * `upstream-error`（不能返回空表，否则每只股票都会变成「没有公告」）。
 * @param body - `szse_stock.json` 的响应体。
 * @returns 代码 → orgId；结构不符时 undefined。
 */
export function parseOrgMap(body: unknown): ReadonlyMap<string, string> | undefined {
  const root = recordOf(body);
  const list = arrayOf(root?.['stockList']);
  if (list === undefined) return undefined;
  const map = new Map<string, string>();
  for (const row of list) {
    const record = recordOf(row);
    if (record === undefined) continue;
    const code = textOf(record['code']);
    const orgId = textOf(record['orgId']);
    if (code === undefined || orgId === undefined || !/^\d{6}$/.test(code)) continue;
    map.set(code, orgId);
  }
  return map.size === 0 ? undefined : map;
}

/**
 * 解析一页公告。
 *
 * `announcements` 必须是数组：`null` 表示这只标的没有公告（合法空集），而字段
 * 缺失/变成对象是接口变了 —— 后者由调用方折成错误，不能悄悄当空。
 * @param body - 查询响应。
 * @returns 一页；结构不符时 undefined。
 */
export function parseAnnouncements(body: unknown): AnnouncementPage | undefined {
  const root = recordOf(body);
  if (root === undefined) return undefined;
  const rows = root['announcements'];
  if (rows === null) return { feed: { items: [] } };
  const list = arrayOf(rows);
  if (list === undefined) return undefined;

  const items: NewsItem[] = [];
  const seen = new Set<string>();
  for (const row of list) {
    const record = recordOf(row);
    if (record === undefined) continue;
    const id = textOf(record['announcementId']);
    const title = textOf(record['announcementTitle']);
    const publishedAt = numberOf(record['announcementTime']);
    if (id === undefined || title === undefined || publishedAt === undefined || seen.has(id)) continue;
    seen.add(id);
    const pdf = textOf(record['adjunctUrl']);
    const type = textOf(record['announcementTypeName']);
    items.push({
      id,
      title: stripTags(title),
      source: textOf(record['secName']) ?? NEWS_SOURCE,
      publishedAt,
      ...(pdf === undefined ? {} : { url: pdfUrl(pdf) }),
      kind: 'announcement',
      ...(type === undefined ? {} : { summary: stripTags(type) }),
    });
  }
  const total = numberOf(root['totalAnnouncement']);
  const hasMore = root['hasMore'] === true || root['hasMore'] === 1;
  return {
    feed: {
      items,
      ...(hasMore ? { nextCursor: String(Math.max(1, items.length) + 1) } : {}),
    },
    ...(total === undefined ? {} : { total }),
  };
}

/** 标题/类型里偶尔带高亮标签（`<em>`），面板是纯文本。 */
function stripTags(text: string): string {
  return text.replace(/<[^>]+>/g, '').trim();
}

/**
 * PDF 直链。
 *
 * `adjunctUrl` 是站内相对路径（`finalpage/2026-11-17/1234567890.PDF`），但上游
 * 偶尔给已经带协议头的绝对地址 —— 两种都要能出可用链接。
 * @param adjunct - 上游字段。
 * @returns http(s) URL。
 */
export function pdfUrl(adjunct: string): string {
  if (/^https?:\/\//i.test(adjunct)) return adjunct;
  return `https://static.cninfo.com.cn/${adjunct.replace(/^\/+/, '')}`;
}

/** 公告正文（表单）—— 字段顺序与东财/巨潮前端一致。 */
export function announcementForm(code: string, orgId: string, page: number, pageSize: number): string {
  const form = new URLSearchParams();
  form.set('stock', `${code},${orgId}`);
  form.set('tabName', 'fulltext');
  form.set('pageSize', String(pageSize));
  form.set('pageNum', String(page));
  form.set('column', 'szse');
  form.set('category', '');
  form.set('plate', '');
  form.set('seDate', '');
  form.set('searchkey', '');
  form.set('secid', '');
  form.set('sortName', '');
  form.set('sortType', '');
  form.set('isHLtitle', 'true');
  return form.toString();
}
