/**
 * 巨潮公告全文检索：`hisAnnouncement/query` 的 `searchkey` 走法。
 *
 * 与按代码查公告**同一个端点**，区别只在 `stock` 留空、`searchkey` 填关键词 ——
 * 这时上游回的是全市场命中，`totalAnnouncement` 是总数、`announcements` 是一页。
 *
 * @module dsh-invest-provider-cninfo/host/datasets
 */

import type { DatasetProvider, DatasetReadContext, EgressPort } from 'dsh-invest';
import { STATIC_BASE, USER_AGENT } from '../shared/descriptor.ts';
import {
  ANNOUNCEMENT_SEARCH_DATASET,
  KEYWORD_MAX,
  SEARCH_LIMIT_DEFAULT,
  SEARCH_LIMIT_MAX,
  SEARCH_LIMIT_MIN,
  type AnnouncementHit,
  type AnnouncementSearchPayload,
} from '../shared/datasets.ts';

type Code = 'bad-args' | 'not-covered' | 'rate-limited' | 'upstream-error';

/** 带核心认识的 code 的错误；`dataset` 读取面靠它折状态。 */
export class CninfoError extends Error {
  readonly code: Code;

  constructor(code: Code, message: string) {
    super(message);
    this.name = 'CninfoError';
    this.code = code;
  }
}

/** 上海日界；公告的 `announcementTime` 是北京时间当天 0 点。 */
const SHANGHAI_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function textOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/** 剥掉高亮标签与常见实体。 */
function plainTitle(raw: string): string {
  return raw.replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .trim();
}

/** 附件路径 → 直链。 */
function pdfUrl(adjunct: string): string {
  if (/^https?:\/\//i.test(adjunct)) return adjunct;
  return `${STATIC_BASE}/${adjunct.replace(/^\/+/, '')}`;
}

/**
 * 解析一页检索结果。
 * @param root - 响应体。
 * @param keyword - 关键词（回填到载荷）。
 * @returns 载荷；结构不符抛 `upstream-error`。
 */
export function parseSearch(root: unknown, keyword: string): AnnouncementSearchPayload {
  const body = recordOf(root);
  if (body === undefined) throw new CninfoError('upstream-error', '巨潮检索返回的不是对象。');
  const list = body['announcements'];
  if (list === null) return { keyword, rows: [] };
  if (!Array.isArray(list)) throw new CninfoError('upstream-error', '巨潮检索缺少 announcements 数组。');
  const rows: AnnouncementHit[] = [];
  const seen = new Set<string>();
  for (const raw of list) {
    const row = recordOf(raw);
    if (row === undefined) continue;
    const id = textOf(row['announcementId']);
    const ticker = textOf(row['secCode']);
    const name = textOf(row['secName']);
    const title = textOf(row['announcementTitle']);
    const publishedAt = numberOf(row['announcementTime']);
    if (id === undefined || ticker === undefined || name === undefined
      || title === undefined || publishedAt === undefined || seen.has(id)) continue;
    seen.add(id);
    const adjunct = textOf(row['adjunctUrl']);
    rows.push({
      id,
      ticker,
      name,
      title: plainTitle(title),
      publishedAt: SHANGHAI_DAY.format(new Date(publishedAt)),
      ...(adjunct === undefined ? {} : { url: pdfUrl(adjunct) }),
    });
  }
  const total = numberOf(body['totalAnnouncement']);
  return { keyword, ...(total === undefined ? {} : { total }), rows };
}

/** 一次检索。 */
async function search(
  port: EgressPort,
  keyword: string,
  limit: number,
): Promise<AnnouncementSearchPayload> {
  const form = new URLSearchParams({
    searchkey: keyword,
    tabName: 'fulltext',
    pageSize: String(limit),
    pageNum: '1',
    column: '',
    category: '',
    plate: '',
    seDate: '',
    stock: '',
    secid: '',
    sortName: '',
    sortType: '',
    isHLtitle: 'true',
  });
  const response = await port.fetchJson('https://www.cninfo.com.cn/new/hisAnnouncement/query', {
    method: 'POST',
    headers: {
      'user-agent': USER_AGENT,
      'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
      referer: 'https://www.cninfo.com.cn/new/disclosure',
      origin: 'https://www.cninfo.com.cn',
    },
    body: form.toString(),
  });
  if (response.status === 429) throw new CninfoError('rate-limited', '巨潮检索被限速。');
  if (response.status < 200 || response.status >= 300) {
    throw new CninfoError('upstream-error', `巨潮检索返回 HTTP ${response.status}。`);
  }
  return parseSearch(response.body, keyword);
}

/**
 * 本包注册的 dataset。
 * @returns 全文检索一个 provider。
 */
export function cninfoDatasets(): readonly DatasetProvider[] {
  const announcementSearch: DatasetProvider = {
    id: ANNOUNCEMENT_SEARCH_DATASET,
    title: { zh: '公告全文检索', en: 'Filing full-text search' },
    description: {
      zh: '按关键词检索沪深京全部公告（标题命中），给 PDF 直链',
      en: 'Search every Shanghai/Shenzhen/Beijing filing by keyword, with PDF links',
    },
    minIntervalMs: 60_000,
    cacheTtlMs: 60_000,
    params: {
      keyword: { type: 'string', description: `必填，最多 ${KEYWORD_MAX} 个字` },
      limit: { type: 'number', description: `${SEARCH_LIMIT_MIN}–${SEARCH_LIMIT_MAX}，缺省 ${SEARCH_LIMIT_DEFAULT}` },
    },
    async read(ctx: DatasetReadContext) {
      const raw = ctx.params['keyword'];
      if (typeof raw !== 'string' || raw.trim() === '') {
        throw new CninfoError('bad-args', 'keyword 必填。');
      }
      const keyword = raw.trim();
      if (keyword.length > KEYWORD_MAX) {
        throw new CninfoError('bad-args', `keyword 最多 ${KEYWORD_MAX} 个字。`);
      }
      const rawLimit = ctx.params['limit'];
      const limit = typeof rawLimit === 'number' && Number.isFinite(rawLimit)
        ? Math.min(SEARCH_LIMIT_MAX, Math.max(SEARCH_LIMIT_MIN, Math.round(rawLimit)))
        : SEARCH_LIMIT_DEFAULT;
      return search(ctx.port, keyword, limit);
    },
  };
  return [announcementSearch];
}
