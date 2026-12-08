// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 标的目录:腾讯的两个「排行榜」端点。
 *
 * K 线端点只按代码取数,不提供「有哪些标的」。腾讯网页端的选股/排行列表来自
 * `getBoardRankList`(A 股,按页给 `code` / `name` / `stock_type`),场内基金
 * 列表来自同一台主机上的 `rank/fund/getList`(`fund_type=inner` +
 * `board_type=ETF`)。本包用它们补上 `Venue.symbols` 与行情湖的
 * `listInstruments()` —— 两者共用同一份分页读取,免得「图表能搜到、湖里没有」。
 *
 * **ETF 不能复用 A 股榜**:`getBoardRankList` 的 `board_code=aStock` 只枚举股票,
 * 用它填 `tencent:etf` 会把五千多只 A 股写进 ETF 槽位。
 *
 * 端点是未公开文档的公开接口:一页最多 200 条,`total` 说明总条数。单页形状坏掉
 * 时整份目录作废(调用方会把它折成可读失败),单行坏掉只丢那一行 —— 一只新代码
 * 的字段缺失不该让整个市场都搜不到。
 *
 * @module dsh-invest-provider-tencent-finance/host/catalog
 */

import type { VenueSymbol } from 'dsh-invest';
import { tencentSymbolOf } from './symbol.ts';

/** 目录端点的 origin。与 K 线的 `ifzq.gtimg.cn` 是两个主机,别合并。 */
export const CATALOG_BASE = 'https://proxy.finance.qq.com';

/** A 股目录端点路径。 */
export const CATALOG_PATH = '/cgi/cgi-bin/rank/hs/getBoardRankList';

/** 场内基金目录端点路径。 */
export const ETF_CATALOG_PATH = '/cgi/cgi-bin/rank/fund/getList';

/** 上游一页最多 200 条(实测 500 会回 `count` 参数错误)。 */
export const CATALOG_PAGE_SIZE = 200;

/** 分页上限(200 × 100 = 2 万只);用于防止 `total` 恒缺失时的死循环。 */
export const CATALOG_MAX_PAGES = 100;

/** 目录里的一条标的。 */
export interface TencentInstrument {
  /** 腾讯写法(`sh600519`)。 */
  readonly symbol: string;
  /** 图表 / 自选 / 湖里的写法:股票用裸 6 位,其它保留前缀。 */
  readonly ticker: string;
  /** 中文名(上游缺省时退回 ticker)。 */
  readonly name: string;
  /** 资产类别(`equity` / `etf` / `index`,未知值保留上游原样)。 */
  readonly type: string;
  /** 上游的 `stock_type`(诊断/分类用;可能缺席)。 */
  readonly stockType?: string;
  /** 总市值（元）；上游 `zsz` 的单位是亿元，这里乘回 1e8。 */
  readonly marketCap?: number;
  /** 流通市值（元）；上游 `ltsz` 同为亿元。 */
  readonly floatMarketCap?: number;
  /** 成交额（元）；上游 `turnover` 的单位是万元。 */
  readonly turnover?: number;
  /** 成交量（手）。 */
  readonly volume?: number;
  /** 涨跌幅（百分数）。 */
  readonly changePct?: number;
  /** 最新价（元）。 */
  readonly price?: number;
}

/** 一页目录的解析结果。 */
export interface CatalogPage {
  readonly instruments: readonly TencentInstrument[];
  /** 上游给的总条数;没给就是 undefined。 */
  readonly total?: number;
  /** 这一页的原始行数(分页游标按它推进,不是按有效行数)。 */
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

/** 非 0 的 `code` 是上游自己报的错。 */
function checkCode(payload: Record<string, unknown>): void {
  const code = payload['code'];
  if (code === undefined || code === 0 || code === '0') return;
  const msg = typeof payload['msg'] === 'string' && payload['msg'].trim() !== ''
    ? `:${payload['msg']}`
    : '';
  throw new Error(`腾讯排行榜返回 code=${String(code)}${msg}`);
}

/** 上游 `stock_type` → `ASSET_CLASSES` 词表。未知值原样保留，交给上层兜底。 */
function assetClassOf(stockType: string): string {
  if (stockType.startsWith('GP-')) return 'equity';
  if (stockType === 'ZS' || stockType.toUpperCase().includes('INDEX')) return 'index';
  if (stockType.toUpperCase().includes('ETF')) return 'etf';
  return stockType;
}

/** 裸 6 位 A 股代码;`GP-A` 一类才是股票。 */
function tickerOf(symbol: string, stockType: string): string {
  // 指数也必须能进目录:`sh000001` 的裸写法和平安银行 `000001` 是两只标的,
  // 所以只有确认是股票时才去掉前缀。
  if (stockType.startsWith('GP-A')) return symbol.slice(2);
  return symbol;
}

/** 上游把数值都给成字符串；非有限数按缺省处理。 */
function numberOf(row: Record<string, unknown>, key: string): number | undefined {
  const raw = row[key];
  const value = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number.parseFloat(raw) : NaN;
  return Number.isFinite(value) ? value : undefined;
}

/**
 * 解析一页排行榜。
 *
 * 分页游标要用**原始行数**推进:这里会丢掉形状不对的行,用有效行数会漏页。
 * @param payload - `getBoardRankList` / `fund/getList` 的响应。
 * @param defaultStockType - 行里缺 `stock_type` 时按什么品种处理;A 股榜缺省 `GP-A`,ETF 榜传 `ETF`。
 * @returns 有效标的、总数与原始行数。
 */
export function parseCatalogPage(payload: unknown, defaultStockType = 'GP-A'): CatalogPage {
  const record = recordOf(payload);
  if (record === undefined) throw new Error('腾讯排行榜响应不是对象。');
  checkCode(record);
  const data = recordOf(record['data']);
  if (data === undefined) throw new Error('腾讯排行榜没有 data。');
  const rankList = data['rank_list'];
  if (!Array.isArray(rankList)) throw new Error('腾讯排行榜缺 data.rank_list 数组。');

  const total = typeof data['total'] === 'number' && Number.isFinite(data['total'])
    ? data['total']
    : undefined;

  const instruments: TencentInstrument[] = [];
  for (const raw of rankList) {
    const item = recordOf(raw);
    if (item === undefined) continue;
    const code = item['code'];
    if (typeof code !== 'string') continue;
    const symbol = tencentSymbolOf(code);
    if (symbol === undefined) continue;
    const rawType = typeof item['stock_type'] === 'string' ? item['stock_type'].trim() : '';
    const stockType = rawType === '' ? defaultStockType : rawType;
    const ticker = tickerOf(symbol, stockType);
    if (ticker === '') continue;
    const name = typeof item['name'] === 'string' && item['name'].trim() !== ''
      ? item['name'].trim()
      : ticker;
    const marketCap = numberOf(item, 'zsz');
    const floatMarketCap = numberOf(item, 'ltsz');
    const turnover = numberOf(item, 'turnover');
    const volume = numberOf(item, 'volume');
    const changePct = numberOf(item, 'zdf');
    const price = numberOf(item, 'zxj');
    instruments.push({
      symbol,
      ticker,
      name,
      type: assetClassOf(stockType),
      stockType,
      ...(marketCap === undefined ? {} : { marketCap: marketCap * 1e8 }),
      ...(floatMarketCap === undefined ? {} : { floatMarketCap: floatMarketCap * 1e8 }),
      ...(turnover === undefined ? {} : { turnover: turnover * 1e4 }),
      ...(volume === undefined ? {} : { volume }),
      ...(changePct === undefined ? {} : { changePct }),
      ...(price === undefined ? {} : { price }),
    });
  }
  return { instruments, rows: rankList.length, ...(total === undefined ? {} : { total }) };
}

/**
 * 一页目录的 URL。
 * @param offset - 从第几条开始(按原始行数)。
 * @param count - 一页条数;大于 200 上游会拒绝。
 * @param base - 端点 origin(测试可换)。
 * @returns 完整 URL。
 */
export function catalogUrl(offset: number, count = CATALOG_PAGE_SIZE, base = CATALOG_BASE): string {
  const params = new URLSearchParams({
    _appver: '11.17.0',
    board_code: 'aStock',
    sort_type: 'price',
    direct: 'down',
    offset: String(Math.max(0, Math.floor(offset))),
    count: String(Math.max(1, Math.floor(count))),
  });
  return `${base}${CATALOG_PATH}?${params.toString()}`;
}

/**
 * 一页场内基金目录的 URL。
 * @param offset - 从第几条开始(按原始行数)。
 * @param count - 一页条数;大于 200 上游会拒绝。
 * @param base - 端点 origin(测试可换)。
 * @returns 完整 URL。
 */
export function etfCatalogUrl(offset: number, count = CATALOG_PAGE_SIZE, base = CATALOG_BASE): string {
  const params = new URLSearchParams({
    _appver: '11.17.0',
    // 场内基金;场外基金是 `outer`,K 线端点取不到。
    fund_type: 'inner',
    // 大写 `ETF` 才是 ETF 榜;小写 `etf` 上游回空表。
    board_type: 'ETF',
    sort_type: 'price',
    direct: 'down',
    offset: String(Math.max(0, Math.floor(offset))),
    count: String(Math.max(1, Math.floor(count))),
  });
  return `${base}${ETF_CATALOG_PATH}?${params.toString()}`;
}

/** 单页的重试次数(含首次)。 */
export const CATALOG_ATTEMPTS = 2;

/** 首页之后最多几页同时在飞。 */
export const CATALOG_CONCURRENCY = 8;

/** 分页参数。 */
export interface CatalogFetchOptions {
  readonly pageSize?: number;
  readonly maxPages?: number;
  readonly base?: string;
}

/** 一个排行榜端点的读取口径。 */
interface CatalogEndpoint {
  readonly url: (offset: number, pageSize: number, base: string) => string;
  readonly defaultStockType: string;
  readonly label: string;
}

/** A 股榜。 */
const A_SHARE_ENDPOINT: CatalogEndpoint = {
  url: catalogUrl,
  defaultStockType: 'GP-A',
  label: '腾讯排行榜',
};

/** 场内基金榜。 */
const ETF_ENDPOINT: CatalogEndpoint = {
  url: etfCatalogUrl,
  defaultStockType: 'ETF',
  label: '腾讯场内基金榜',
};

/**
 * 读一页,失败重试一次。
 * @param http - 核心的出站面。
 * @param offset - 从第几条开始。
 * @param pageSize - 一页条数。
 * @param base - 端点 origin。
 * @param endpoint - 读哪个榜。
 * @returns 解析后的一页。
 */
async function fetchPage(
  http: (url: string) => Promise<{ status: number; body: unknown }>,
  offset: number,
  pageSize: number,
  base: string,
  endpoint: CatalogEndpoint,
): Promise<CatalogPage> {
  let failure: unknown;
  for (let attempt = 0; attempt < CATALOG_ATTEMPTS; attempt += 1) {
    try {
      const response = await http(endpoint.url(offset, pageSize, base));
      if (response.status < 200 || response.status >= 300) {
        throw httpStatusError(response.status, endpoint.label);
      }
      return parseCatalogPage(response.body, endpoint.defaultStockType);
    } catch (error) {
      failure = error;
    }
  }
  throw failure instanceof Error
    ? failure
    : new Error(`${endpoint.label} offset=${offset} 读不到:${String(failure)}`);
}

/**
 * 逐页读完一个榜(见文件头:首页定页数,其余页有界并发 + 每页重试)。
 *
 * 为什么不是「串行 + 一次性」:整份 A 股目录是 28 页(5576 只 / 每页 200),而**宿主
 * 出站每页约 1.7s**(实测经全局代理)。串行读完要 50s 上下,而且任意一页撞上核心
 * 那条 10s 单请求超时,**整份目录就作废** —— Vela 的标的索引会留空,表现正是
 * 「Stocks 页签里什么都没有」。所以这里两件事:
 *
 *  · **每页可重试**(一次超时不该让整份目录消失);
 *  · 首页拿到 `total` 之后,其余页**有界并发**(8 路),把 28 次串行往返压成
 *    几轮。8 仍远低于「一次并发 28 枪」那个会被限速的量级,而实测在全局代理下
 *    整份目录从 50s 量级降到 8~25s。
 *
 * `total` 缺席时退回串行早停:不知道有多少页,并发只会打空枪。
 * @param http - 核心的出站面。
 * @param options - 分页/端点覆盖(测试用)。
 * @param endpoint - 读哪个榜。
 * @returns 去重后的目录(顺序与上游一致)。
 */
async function fetchPaged(
  http: (url: string) => Promise<{ status: number; body: unknown }>,
  options: CatalogFetchOptions,
  endpoint: CatalogEndpoint,
): Promise<TencentInstrument[]> {
  const pageSize = Math.max(1, Math.floor(options.pageSize ?? CATALOG_PAGE_SIZE));
  const maxPages = Math.max(1, Math.floor(options.maxPages ?? CATALOG_MAX_PAGES));
  const base = options.base ?? CATALOG_BASE;
  const first = await fetchPage(http, 0, pageSize, base, endpoint);
  const pages: CatalogPage[] = [first];

  if (first.rows >= pageSize && first.total !== undefined) {
    const wanted = Math.min(maxPages, Math.ceil(first.total / pageSize));
    // 上游每页给的都是整页,所以第 n 页的起点就是 rows × n;末页不足一页也落在同一个起点上。
    const offsets = Array.from({ length: Math.max(0, wanted - 1) }, (_, index) => first.rows * (index + 1));
    const results = new Array<CatalogPage | undefined>(offsets.length);
    let next = 0;
    const worker = async (): Promise<void> => {
      for (;;) {
        const index = next;
        next += 1;
        if (index >= offsets.length) return;
        results[index] = await fetchPage(http, offsets[index]!, pageSize, base, endpoint);
      }
    };
    await Promise.all(Array.from(
      { length: Math.min(CATALOG_CONCURRENCY, offsets.length) },
      worker,
    ));
    for (const page of results) if (page !== undefined) pages.push(page);
  } else if (first.rows >= pageSize) {
    // 不知道总页数:只能串行早停(并发只会打空枪,还容易被限速)。
    let offset = first.rows;
    for (let index = 1; index < maxPages; index += 1) {
      const page = await fetchPage(http, offset, pageSize, base, endpoint);
      pages.push(page);
      offset += page.rows;
      if (page.rows === 0 || page.rows < pageSize) break;
      if (page.total !== undefined && offset >= page.total) break;
    }
  }

  const seen = new Set<string>();
  const out: TencentInstrument[] = [];
  for (const page of pages) {
    for (const instrument of page.instruments) {
      if (seen.has(instrument.ticker)) continue;
      seen.add(instrument.ticker);
      out.push(instrument);
    }
    if (page.rows < pageSize) break;
  }
  return out;
}

/**
 * 读完整个 A 股目录。
 * @param http - 核心的出站面。
 * @param options - 分页/端点覆盖(测试用)。
 * @returns 去重后的目录(顺序与上游一致)。
 */
export async function fetchCatalog(
  http: (url: string) => Promise<{ status: number; body: unknown }>,
  options: CatalogFetchOptions = {},
): Promise<TencentInstrument[]> {
  return fetchPaged(http, options, A_SHARE_ENDPOINT);
}

/**
 * 读完整个场内基金(ETF)目录。
 * @param http - 核心的出站面。
 * @param options - 分页/端点覆盖(测试用)。
 * @returns 去重后的目录(顺序与上游一致)。
 */
export async function fetchEtfCatalog(
  http: (url: string) => Promise<{ status: number; body: unknown }>,
  options: CatalogFetchOptions = {},
): Promise<TencentInstrument[]> {
  return fetchPaged(http, options, ETF_ENDPOINT);
}

/**
 * 把目录的一条折成核心的标的描述。
 * @param instrument - 目录行。
 * @returns `VenueSymbol`。
 */
export function venueSymbolOf(instrument: TencentInstrument): VenueSymbol {
  return {
    ticker: instrument.ticker,
    description: instrument.name,
    type: instrument.type,
    // A 股最小价格变动是 0.01 元。目录只装 A 股,指数走手动输入,不在这里猜。
    ...(instrument.type === 'equity' ? { mintick: 0.01 } : {}),
    ...(instrument.marketCap === undefined ? {} : { marketCap: instrument.marketCap }),
    ...(instrument.floatMarketCap === undefined ? {} : { floatMarketCap: instrument.floatMarketCap }),
    ...(instrument.turnover === undefined ? {} : { turnover: instrument.turnover }),
    ...(instrument.volume === undefined ? {} : { volume: instrument.volume }),
    ...(instrument.changePct === undefined ? {} : { changePct: instrument.changePct }),
    ...(instrument.price === undefined ? {} : { price: instrument.price }),
  };
}

/**
 * 把任意错误折成腾讯的分类。
 *
 * 只用于 `Venue` 的 SDK 面:`429` 是限速,其余都留给宿主的 upstream-error。
 * @param error - 任意异常。
 * @returns 核心认识的错误码,或 undefined(按 upstream-error)。
 */
export function classifyTencentError(error: unknown): 'rate-limited' | 'upstream-error' | undefined {
  const status = statusOf(error);
  if (status === 429) return 'rate-limited';
  if (status !== undefined && status >= 500) return 'upstream-error';
  if (error instanceof Error && /超时|timeout|ECONN|ENOTFOUND|EAI_AGAIN|fetch failed/i.test(error.message)) {
    return 'upstream-error';
  }
  return undefined;
}
