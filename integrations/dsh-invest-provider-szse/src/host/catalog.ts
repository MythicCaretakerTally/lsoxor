/**
 * 深交所 ETF 目录:报表接口 `ShowReport/data`(CATALOGID=1945)。
 *
 * K 线端点只按代码取数,不告诉你「有哪些标的」;目录按页返回**带 HTML 的单元格**
 * (`sys_key` 是代码链接、`kzjcurl` 是简称链接),本包用它补上 `Venue.symbols`,
 * 让图表的「搜索全部标的」里能出现深市 ETF。
 *
 * 四条纪律:
 *
 *  · **单元格先剥 HTML 再取值**。上游给的是 `<a><u>159915</u></a>` 这类片段,
 *    直接 `JSON.parse` 出来的不是代码;`title` 属性里放的却是「点击简称查询公告」
 *    这类**操作提示**,不能当名称用。
 *  · **坏行只丢那一行**。一行缺 `sys_key` 不该让整页作废 —— 作废一页的表现是
 *    「某一段 ETF 永远搜不到」。
 *  · **按原始行数推进分页**,不按有效行数:坏行也要占页码,否则会漏页。
 *  · **首页零解析是错误,不是空目录**。上游换了页签/列名时,静默回一个空数组
 *    看起来和「深交所没有 ETF」一模一样。
 *
 * @module dsh-invest-provider-szse/host/catalog
 */

import type { VenueSymbol } from 'dsh-invest';
import {
  CATALOG_ID,
  CATALOG_MAX_PAGES,
  CATALOG_PAGE_SIZE,
  REFERER,
  SITE_BASE,
} from '../shared/descriptor.ts';
import { isSzseEtfCode } from './symbol.ts';

/** 带 `headers` 的读取面(与核心 `FetchJson` 结构一致,只要求我们用的那一项)。 */
export type CatalogHttp = (
  url: string,
  init?: { headers?: Record<string, string> },
) => Promise<{ status: number; body: unknown }>;

/**
 * 单页最多再试几次(不含首次)。
 *
 * 深交所报表接口在连续抓几十页时会偶发 502/429;一页失败就丢掉整份目录
 * (77 页)代价太大,所以给两次机会。
 */
export const CATALOG_RETRIES = 2;

/** 重试退避基数:第 n 次重试前等 `n × 这个值`。 */
export const CATALOG_RETRY_BASE_MS = 600;

/** 抓目录的可调参数(端点/上限/重试/诊断,测试可注入)。 */
export interface CatalogFetchOptions {
  readonly base?: string;
  readonly maxPages?: number;
  /** 单页最多再试几次(不含首次);0 = 不重试。 */
  readonly retries?: number;
  /** 第 `attempt` 次重试前等多少毫秒(attempt 从 1 开始)。 */
  readonly retryDelayMs?: (attempt: number) => number;
  /** 等待面;测试注入 no-op,免得用例真的睡。 */
  readonly sleep?: (ms: number) => Promise<void>;
  /** 诊断出口(部分成功时说明在哪一页中断)。 */
  readonly warn?: (message: string) => void;
}

/** 默认诊断出口:宿主没接 logger 时的 console 后备。 */
function defaultWarn(message: string): void {
  console.warn(`[dsh-invest-provider-szse] ${message}`);
}

/** 默认等待面。 */
function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, Math.max(0, ms)); });
}

/** 错误 → 一行可读原因。 */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 这个状态码值不值得等一会儿再试。
 *
 * 429 是限速(上游明确要求稍后),5xx 是上游/边缘节点的瞬时故障;4xx(除 429)
 * 是请求本身或权限问题,重试只会把同一个错误打三遍。
 * @param status - HTTP 状态码。
 * @returns 可重试时为 true。
 */
export function isRetryableStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599);
}

/** 目录里的一只 ETF。 */
export interface SzseInstrument {
  /** 裸 6 位代码。 */
  readonly code: string;
  /** 简称(上游缺省时退回代码)。 */
  readonly name: string;
}

/** 一页目录的解析结果。 */
export interface CatalogPage {
  readonly instruments: readonly SzseInstrument[];
  /** 上游给的总条数(`metadata.recordcount`);没给就是 undefined。 */
  readonly total?: number;
  /** 这一页的**原始**行数(分页游标按它推进)。 */
  readonly rows: number;
  /** 上游声明的每页条数;缺省时用实际行数/常量兜底。 */
  readonly pageSize: number;
}

/** `<u>…</u>` 里的文本(上游把可点内容都包在 `<u>` 里)。 */
const UNDERLINED = /<u[^>]*>([\s\S]*?)<\/u>/gi;

/** 属性值:同时认单双引号(上游用单引号)。 */
const TITLE_ATTR = /\btitle\s*=\s*(['"])([\s\S]*?)\1/i;

/** 链接里的 `code=NNNNNN`(单元格结构变了时的兜底)。 */
const CODE_IN_URL = /[?&]code=(\d{6})(?!\d)/;

/** 对象但不是数组。 */
function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** 6 位数字。 */
const SIX_DIGITS = /^\d{6}$/;

/**
 * 取单元格里所有 `<u>` 文本(去空白、丢空串)。
 * @param html - 单元格。
 * @returns 文本列表;不是字符串时为空数组。
 */
function underlinedTexts(html: unknown): string[] {
  if (typeof html !== 'string') return [];
  const out: string[] = [];
  for (const match of html.matchAll(UNDERLINED)) {
    const text = (match[1] ?? '').trim();
    if (text !== '') out.push(text);
  }
  return out;
}

/**
 * 从代码单元格取 6 位代码。
 *
 * 优先 `<u>` 里的纯数字(`<a …><u>159915</u></a>`);退一步取链接里的 `code=`
 * —— 上游把代码挪出 `<u>` 时,后者仍然在 href 里。
 * @param html - `sys_key` 单元格。
 * @returns 6 位代码,或 undefined。
 */
export function codeOfCell(html: unknown): string | undefined {
  const fromCell = underlinedTexts(html).find((text) => SIX_DIGITS.test(text));
  if (fromCell !== undefined) return fromCell;
  if (typeof html !== 'string') return undefined;
  return CODE_IN_URL.exec(html)?.[1];
}

/**
 * 从简称单元格取名称。
 *
 * `<u>` 里的第一个非纯数字文本就是简称;上游只给 `title` 时用 `title`,但**必须**
 * 含 `ETF`:深交所 ETF 简称全部带这个后缀(目录 770 条实测),而同一个单元格里的
 * `title='点击简称查询公告'` 是操作提示 —— 不加这条判据,整份目录的名称会全变成
 * 那六个字。
 * @param html - `kzjcurl` 单元格。
 * @param fallback - 取不到名称时用的文本(通常是代码)。
 * @returns 名称。
 */
export function nameOfCell(html: unknown, fallback: string): string {
  const fromCell = underlinedTexts(html).find((text) => !SIX_DIGITS.test(text));
  if (fromCell !== undefined) return fromCell;
  if (typeof html !== 'string') return fallback;
  const title = TITLE_ATTR.exec(html)?.[2]?.trim();
  return title !== undefined && /ETF/i.test(title) ? title : fallback;
}

/**
 * 选 ETF 列表那一段响应。
 *
 * 上游的一次响应是**数组**,每个元素是一条报表页签:实测第一段是
 * `tabkey: 'tab1'` 的「ETF列表」(770 条),第二段是 `tabkey: 'tab2'` 的
 * 「ETFs最新净值列表」(列为 `fund_code` / `nav_per_share`,没有 `sys_key`)。
 * 所以按 `tabkey` 选 `tab1`;上游某天不带 `tabkey` 时退回第一段(实测顺序)。
 * @param payload - 上游 JSON。
 * @returns 选中的那一段。
 */
function etfTabOf(payload: unknown): Record<string, unknown> {
  if (!Array.isArray(payload)) {
    throw new Error('深交所目录响应不是数组。');
  }
  const tabs = payload.map(recordOf).filter((tab): tab is Record<string, unknown> => tab !== undefined);
  if (tabs.length === 0) throw new Error('深交所目录响应里没有可用的页签。');
  return tabs.find((tab) => recordOf(tab['metadata'])?.['tabkey'] === 'tab1') ?? tabs[0]!;
}

/**
 * 解析一页目录。
 * @param payload - `ShowReport/data` 的响应。
 * @returns 有效标的、总数、原始行数与上游页宽。
 */
export function parseCatalogPage(payload: unknown): CatalogPage {
  const tab = etfTabOf(payload);
  const metadata = recordOf(tab['metadata']);
  if (metadata === undefined) throw new Error('深交所目录没有 metadata。');
  /*
   * `data` 缺省或 `null` 当作**空页**(读到页尾就停),其它非数组值则是上游形状
   * 变了 —— 后者如果也当空页,整份目录会静默变成空数组。
   */
  const rawData = tab['data'];
  if (rawData !== undefined && rawData !== null && !Array.isArray(rawData)) {
    throw new Error('深交所目录的 data 不是数组。');
  }
  const rawRows = Array.isArray(rawData) ? rawData : [];

  const totalRaw = metadata['recordcount'];
  const total = typeof totalRaw === 'number' && Number.isFinite(totalRaw) ? totalRaw
    : typeof totalRaw === 'string' && totalRaw.trim() !== '' && Number.isFinite(Number(totalRaw))
      ? Number(totalRaw)
      : undefined;

  const sizeRaw = metadata['pagesize'];
  const declared = typeof sizeRaw === 'number' && Number.isFinite(sizeRaw) && sizeRaw > 0
    ? Math.floor(sizeRaw)
    : undefined;

  const instruments: SzseInstrument[] = [];
  for (const raw of rawRows) {
    const row = recordOf(raw);
    if (row === undefined) continue;
    const code = codeOfCell(row['sys_key']);
    // 与 accepts 共用同一只筛子:目录里收的代码段必须正好是这一只能手写的范围。
    if (code === undefined || !isSzseEtfCode(code)) continue;
    instruments.push({ code, name: nameOfCell(row['kzjcurl'], code) });
  }

  return {
    instruments,
    rows: rawRows.length,
    pageSize: declared ?? (rawRows.length > 0 ? rawRows.length : CATALOG_PAGE_SIZE),
    ...(total === undefined ? {} : { total }),
  };
}

/**
 * 一页目录的请求。
 *
 * `Referer` 的取舍见 `descriptor.ts`;`PAGENO` 从 1 开始,页宽是服务端固定的
 * `pagesize`,不可调。
 * @param page - 页码(从 1 开始)。
 * @param base - 端点 origin(测试可换)。
 * @returns URL 与请求头。
 */
export function catalogRequest(
  page: number,
  base = SITE_BASE,
): { url: string; init: { headers: Record<string, string> } } {
  const params = new URLSearchParams({
    SHOWTYPE: 'JSON',
    CATALOGID: CATALOG_ID,
    loading: 'first',
    PAGENO: String(Math.max(1, Math.floor(page))),
  });
  return {
    url: `${base}/api/report/ShowReport/data?${params.toString()}`,
    init: { headers: { Referer: REFERER } },
  };
}

/**
 * 读一页,可重试的失败按退避再来。
 *
 * 返回**最后一次**响应(即使还是 429/5xx),让调用方保持原来的错误口径;
 * 网络层抛错则重试后原样抛出。解析失败不在这里重试 —— 那是上游形状变了,
 * 连打三次只会得到同一份坏 JSON。
 * @param http - 核心的出站面。
 * @param page - 页码(只用于错误/诊断)。
 * @param options - 端点、重试次数、退避与等待面(忽略本函数用不到的字段)。
 * @returns 上游响应(可能是最后一次仍失败的 429/5xx)。
 */
async function requestPage(
  http: CatalogHttp,
  page: number,
  options: CatalogFetchOptions,
): Promise<{ status: number; body: unknown }> {
  const retries = Math.max(0, Math.floor(options.retries ?? CATALOG_RETRIES));
  const delayOf = options.retryDelayMs ?? ((attempt: number) => attempt * CATALOG_RETRY_BASE_MS);
  const sleep = options.sleep ?? defaultSleep;
  const request = catalogRequest(page, options.base ?? SITE_BASE);
  let last: { status: number; body: unknown } | undefined;
  let lastError: unknown;

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    if (attempt > 0) await sleep(delayOf(attempt));
    try {
      const response = await http(request.url, request.init);
      last = response;
      lastError = undefined;
      if (!isRetryableStatus(response.status)) return response;
    } catch (error) {
      last = undefined;
      lastError = error;
    }
  }
  if (last !== undefined) return last;
  throw lastError instanceof Error ? lastError : new Error(messageOf(lastError));
}

/**
 * 逐页读完整个 ETF 目录。
 *
 * 串行而不是并发:这是公开报表接口,一次打开图表搜索就并发十几枪更容易被限速
 * (实测连续抓 77 页时出现过 502),宿主还会把结果缓存一小时。
 *
 * 停止条件:**空页**、**短页**(行数 < 上游页宽)、**到达 recordcount**,以及
 * **某一页重试后仍失败**(此时返回已抓到的部分,见下)。`maxPages` 只防
 * 「recordcount 恒缺席 + 永远回满页」的死循环。
 *
 * 失败语义:**首页失败整次枚举失败**(空目录与「深交所没有 ETF」在界面上一样,
 * 不能假装成功);后续页失败则返回**已抓到的部分**并告警 —— 77 页串行里丢一页
 * 就丢掉整份目录,代价比缺少尾部若干只 ETF 大得多。下一轮预热会重来。
 *
 * @param http - 核心的出站面(目录与 K 线共用,代理设置因此一致)。
 * @param options - 端点、页数上限、重试与诊断覆盖(测试用)。
 * @returns 去重后的目录(顺序与上游一致;可能因中途失败而是部分目录)。
 */
export async function fetchCatalog(
  http: CatalogHttp,
  options: CatalogFetchOptions = {},
): Promise<SzseInstrument[]> {
  const base = options.base ?? SITE_BASE;
  const maxPages = Math.max(1, Math.floor(options.maxPages ?? CATALOG_MAX_PAGES));
  const warn = options.warn ?? defaultWarn;
  const seen = new Set<string>();
  const out: SzseInstrument[] = [];

  for (let page = 1; page <= maxPages; page += 1) {
    let body: unknown;
    let failure: { readonly transient: boolean; readonly reason: string; readonly error?: unknown } | undefined;
    try {
      const response = await requestPage(http, page, options);
      if (response.status === 429) {
        failure = { transient: true, reason: '深交所目录接口限速(HTTP 429)。' };
      } else if (response.status < 200 || response.status >= 300) {
        failure = {
          transient: isRetryableStatus(response.status),
          reason: `深交所目录接口返回 HTTP ${response.status}。`,
        };
      } else {
        body = response.body;
      }
    } catch (error) {
      // 网络/超时是瞬时的;解析错误不在这里(见 parseCatalogPage,它会直接抛)。
      failure = { transient: true, reason: messageOf(error), error };
    }
    if (failure !== undefined) {
      /*
       * 只有**瞬时**失败才值得用残缺目录收尾:4xx(除 429)是端点/参数变了,
       * 返回半份目录只会让界面上「少几只」看起来像上游真的没有它们。
       */
      if (page === 1 || out.length === 0 || !failure.transient) {
        throw failure.error instanceof Error ? failure.error : new Error(failure.reason);
      }
      warn(`目录在第 ${page} 页中断(已收 ${out.length} 只 ETF),本轮先返回已抓到的部分:${failure.reason}`);
      break;
    }
    const parsed = parseCatalogPage(body);

    if (page === 1 && parsed.rows > 0 && parsed.instruments.length === 0) {
      throw new Error('深交所目录首页没有可解析的 ETF 行 —— 上游的列名或页签形状变了。');
    }

    for (const instrument of parsed.instruments) {
      if (seen.has(instrument.code)) continue;
      seen.add(instrument.code);
      out.push(instrument);
    }

    if (parsed.rows === 0 || parsed.rows < parsed.pageSize) break;
    if (parsed.total !== undefined && page * parsed.pageSize >= parsed.total) break;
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
export function venueSymbolOf(instrument: SzseInstrument): VenueSymbol {
  return {
    ticker: instrument.code,
    description: instrument.name,
    type: 'etf',
  };
}
