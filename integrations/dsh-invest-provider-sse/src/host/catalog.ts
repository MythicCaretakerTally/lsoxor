/**
 * 上交所 ETF 目录:`commonQuery.do` 的分页查询。
 *
 * K 线端点只按代码取数,不告诉你「有哪些标的」;目录按页返回
 * `SEC_CODE` / `SEC_NAME`,本包用它补上 `Venue.symbols`,让图表的「搜索全部标的」
 * 里能出现沪市 ETF。
 *
 * 五条纪律:
 *
 *  · **响应有两种页形状**。实测(2026-11-02)同一份响应同时带 `pageHelp.data` 与
 *    顶层 `result`,两份内容相同;前者还带 `total` / `pageCount`。所以优先读
 *    `pageHelp.data`,它缺席时退到 `result` —— 只认一种会在上游改结构时静默成空目录。
 *  · **必须带 Referer**。不带时回的是 `({...System Error...})`,不是 JSON(见
 *    `shared/descriptor.ts`),核心的 `fetchJson` 会把 body 折成 `undefined`;
 *    所以「响应不是对象」这条错误信息要指回 Referer,而不是说「目录是空的」。
 *  · **坏行只丢那一行**,不整页作废 —— 一行缺代码不该让一段 ETF 永远搜不到。
 *  · **按原始行数推进分页**,不按有效行数:坏行也占页内位置,用有效行数判断
 *    「短页」会提前停,表现是漏页。
 *  · **首页零条不是错误**(上游确实可能回空),但结构不符要抛错:静默回空数组
 *    看起来和「上交所没有 ETF」一模一样。
 *
 * @module dsh-invest-provider-sse/host/catalog
 */

import type { FetchJson, VenueSymbol } from 'dsh-invest';
import {
  CATALOG_BASE,
  CATALOG_SQL_ID,
  REFERER,
} from '../shared/descriptor.ts';
import { isSseEtfCode } from './symbol.ts';

/** 上游一页最多 100 条(实测 `pageHelp.pageSize=100` 回 100 行)。 */
export const CATALOG_PAGE_SIZE = 100;

/** 分页上限(100 × 100 = 1 万只);防止 `total` 恒缺席时的死循环。 */
export const CATALOG_MAX_PAGES = 100;

/** 目录里的一只 ETF。 */
export interface SseInstrument {
  /** 裸 6 位代码。 */
  readonly code: string;
  /** 简称(上游缺省时退回代码)。 */
  readonly name: string;
}

/** 一页目录的解析结果。 */
export interface CatalogPage {
  readonly instruments: readonly SseInstrument[];
  /** 上游给的总条数;没给就是 undefined。 */
  readonly total?: number;
  /** 这一页的**原始**行数(分页游标按它推进)。 */
  readonly rows: number;
}

/** 带 HTTP 状态码的错误;分类器靠它区分限速与坏响应。 */
export interface StatusError extends Error {
  readonly status: number;
}

/**
 * 把 HTTP 状态折成一个可分类的错误。
 * @param status - 上游状态码。
 * @param what - 出错的动作(诊断用)。
 * @returns 带 `status` 的 Error。
 */
export function httpStatusError(status: number, what: string): StatusError {
  const error = new Error(`${what}返回 HTTP ${status}。`) as StatusError & { status: number };
  error.status = status;
  return error;
}

/**
 * 读错误对象上的 HTTP 状态(没有就是 undefined)。
 * @param error - 任意异常。
 * @returns 状态码。
 */
export function statusOf(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const status = (error as { status?: unknown }).status;
  return typeof status === 'number' && Number.isFinite(status) ? status : undefined;
}

/** 对象但不是数组。 */
function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/**
 * 一页的数据数组;不是数组时 undefined。
 * @param value - `pageHelp.data` 或顶层 `result`。
 * @returns 行数组。
 */
function rowsOf(value: unknown): unknown[] | undefined {
  return Array.isArray(value) ? value : undefined;
}

/**
 * 解析一页目录。
 * @param payload - `commonQuery.do` 的响应。
 * @returns 有效标的、总数与原始行数。
 */
export function parseCatalogPage(payload: unknown): CatalogPage {
  const record = recordOf(payload);
  if (record === undefined) {
    throw new Error('上交所 ETF 目录响应不是对象(上游要求 Referer 头?)。');
  }
  const pageHelp = recordOf(record['pageHelp']);
  const rawRows = rowsOf(pageHelp?.['data']) ?? rowsOf(record['result']);
  if (rawRows === undefined) {
    throw new Error('上交所 ETF 目录既没有 pageHelp.data,也没有 result 数组。');
  }

  const total = typeof pageHelp?.['total'] === 'number' && Number.isFinite(pageHelp['total'])
    ? pageHelp['total']
    : undefined;

  const instruments: SseInstrument[] = [];
  for (const raw of rawRows) {
    const item = recordOf(raw);
    if (item === undefined) continue;
    const code = item['SEC_CODE'];
    // 上游实测给字符串;数字代码按坏行丢掉,免得把 600519 一类的股票也收进来。
    if (typeof code !== 'string' || !isSseEtfCode(code)) continue;
    const rawName = item['SEC_NAME'];
    const name = typeof rawName === 'string' && rawName.trim() !== '' ? rawName.trim() : code;
    instruments.push({ code, name });
  }
  return { instruments, rows: rawRows.length, ...(total === undefined ? {} : { total }) };
}

/**
 * 一页目录的 URL。
 * @param page - 页码(从 1 开始)。
 * @param pageSize - 一页条数。
 * @param base - 端点 origin(测试可换)。
 * @returns 完整 URL。
 */
export function catalogUrl(page: number, pageSize = CATALOG_PAGE_SIZE, base = CATALOG_BASE): string {
  const size = Math.max(1, Math.min(CATALOG_PAGE_SIZE, Math.floor(pageSize)));
  const no = Math.max(1, Math.floor(page));
  const params = new URLSearchParams({
    sqlId: CATALOG_SQL_ID,
    isPagination: 'true',
    'pageHelp.pageSize': String(size),
    'pageHelp.pageNo': String(no),
    'pageHelp.beginPage': String(no),
    'pageHelp.cacheSize': '1',
    'pageHelp.endPage': String(no),
  });
  return `${base}/commonQuery.do?${params.toString()}`;
}

/**
 * 逐页读完整个 ETF 目录。
 *
 * 串行而不是并发:这是公开列表接口,一次打开图表搜索就并发十几枪更容易被限速;
 * 宿主还会把结果缓存一小时。
 * @param http - 核心的出站面。
 * @param options - 分页/端点覆盖(测试用)。
 * @returns 去重后的目录(顺序与上游一致)。
 */
export async function fetchCatalog(
  http: FetchJson,
  options: {
    readonly pageSize?: number;
    readonly maxPages?: number;
    readonly base?: string;
  } = {},
): Promise<SseInstrument[]> {
  const pageSize = Math.max(1, Math.min(CATALOG_PAGE_SIZE, Math.floor(options.pageSize ?? CATALOG_PAGE_SIZE)));
  const maxPages = Math.max(1, Math.floor(options.maxPages ?? CATALOG_MAX_PAGES));
  const base = options.base ?? CATALOG_BASE;
  const seen = new Set<string>();
  const out: SseInstrument[] = [];

  for (let page = 1; page <= maxPages; page += 1) {
    // Referer 是硬门槛(K 线不需要,但同一站点统一带);不带时上游回的不是 JSON。
    const response = await http(catalogUrl(page, pageSize, base), { headers: { Referer: REFERER } });
    if (response.status < 200 || response.status >= 300) {
      throw httpStatusError(response.status, '上交所 ETF 目录');
    }
    const parsed = parseCatalogPage(response.body);
    for (const instrument of parsed.instruments) {
      if (seen.has(instrument.code)) continue;
      seen.add(instrument.code);
      out.push(instrument);
    }
    // 空页 / 短页 / 已到总数,三种都说明读完了。短页按**原始**行数判。
    if (parsed.rows === 0 || parsed.rows < pageSize) break;
    if (parsed.total !== undefined && page * pageSize >= parsed.total) break;
  }
  return out;
}

/**
 * 把目录的一条折成核心的标的描述。
 *
 * `type` 必须是 `etf`:Vela 的标的搜索按它分页签(`ETFs` 只认这个值)。
 * 最小价格变动不给 —— 场内基金的价格小数位由上游决定,猜一个会让价格轴跳刻度。
 * @param instrument - 目录行。
 * @returns `VenueSymbol`。
 */
export function venueSymbolOf(instrument: SseInstrument): VenueSymbol {
  return {
    ticker: instrument.code,
    description: instrument.name,
    type: 'etf',
  };
}
