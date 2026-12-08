/**
 * 东财个股新闻 + F10 + 场内 ETF 基金资料/盘口 provider。
 *
 * ETF 与 A 股走**不同的上游**：A 股的简况是公司 F10，ETF 的简况是基金资料
 * （跟踪指数/费率/规模），两者不能互相顶替。ETF 的盘口走东财行情快照。
 *
 * 出站一律过 `./pacing` 的按主机配额与退避：东财不是交易所，并发与突发会把本机
 * IP 送进风控（实测一分钟后就整片 `Empty reply`）。核心出站层的 `OutboundGuard`
 * 按 host+pathname 退避 2s→60s——粒度过细（K 线/分时/目录各退各的）且太短（一次
 * 封禁按小时计），所以配额按主机记、退避到分钟级。配额挂在进程上，与核心出站层
 * 同一粒度（跨工作区共用一份）。
 *
 * @module dsh-invest-provider-eastmoney/host/detail
 */

import type {
  DepthLevel,
  DepthSnapshot,
  DetailPorts,
  DetailProvider,
  DetailQuery,
  DetailResult,
  NewsFeed,
  NewsItem,
  ProfileDocument,
  ProfileFact,
  ProfileSection,
  StreamTicker,
} from 'dsh-invest';
import { DETAIL_LABEL, SOURCE_ID } from '../shared/descriptor.ts';
import { pacedFetch } from './pacing.ts';
import { eastmoneySymbolOf, eastmoneySymbolOfAny, type EastmoneySymbol } from './symbol.ts';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36';
const NEWS_URL = 'https://search-api-web.eastmoney.com/search/jsonp';
const CN_VENUES = new Set(['tencent', 'eastmoney.sh.etf', 'eastmoney.sh.stock', 'eastmoney.sz.etf', 'eastmoney.sz.stock', 'eastmoney.bj.stock', 'sse', 'szse']);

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

/** 去 HTML 标签。 */
function plain(value: unknown): string {
  return typeof value === 'string'
    ? value.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim()
    : '';
}

/** 6 位 A 股代码（剥掉 sh/sz 前缀）。 */
function codeOf(ticker: string): string | undefined {
  const text = ticker.trim().toLowerCase().replace(/^(sh|sz)/, '');
  if (!/^\d{6}$/.test(text)) return undefined;
  return text.startsWith('0') || text.startsWith('3') || text.startsWith('6') ? text : undefined;
}

/** 代码写法：SH/SZ + 6 位。 */
function marketCodeOf(code: string): string {
  return code.startsWith('6') ? `SH${code}` : `SZ${code}`;
}

/** 本 provider 能接的两类标的。 */
type DetailTarget =
  | { readonly kind: 'stock'; readonly code: string }
  | { readonly kind: 'etf'; readonly symbol: EastmoneySymbol };

/**
 * 把 ticker 折成 A 股或场内 ETF。
 *
 * ETF 的判定复用 K 线源的 `eastmoneySymbolOf`：代码段（5/15/16/18）与
 * `sh`/`sz` 前缀必须一致。否则 `sh159915` 这种写法会被当成深市 ETF，
 * 去拉一个不存在的 secid。
 */
function targetOf(venue: string, ticker: string): DetailTarget | undefined {
  const stock = codeOf(ticker);
  if (stock !== undefined) return { kind: 'stock', code: stock };
  const symbol = eastmoneySymbolOf(venue, ticker) ?? eastmoneySymbolOfAny(ticker);
  return symbol === undefined ? undefined : { kind: 'etf', symbol };
}

/** 东财日期 → epoch（上海）。 */
function timeOf(raw: unknown, fallback: number): number {
  if (typeof raw !== 'string') return fallback;
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(raw.trim());
  if (match === null) return fallback;
  const time = Date.parse(`${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6] ?? '00'}+08:00`);
  return Number.isFinite(time) ? time : fallback;
}

/** 状态码 → 失败。 */
function failureOf(status: number): DetailResult<never> | undefined {
  if (status === 404) return { ok: false, code: 'not-covered', message: '东财没有这只标的的资讯。' };
  if (status === 429) return { ok: false, code: 'rate-limited', message: '东财限速，请稍后重试。', retryable: true };
  if (status < 200 || status >= 300) {
    return { ok: false, code: 'upstream-error', message: `东财新闻返回 HTTP ${status}。`, retryable: true };
  }
  return undefined;
}

/** 解析一页新闻。 */
export function parseEastmoneyNews(body: unknown, now: number): { feed: NewsFeed; hitsTotal: number } {
  const result = recordOf(recordOf(body)?.['result']);
  const rows = arrayOf(result?.['cmsArticleWebOld']) ?? [];
  const hitsTotal = typeof body === 'object' && body !== null && typeof (body as Record<string, unknown>)['hitsTotal'] === 'number'
    ? (body as Record<string, unknown>)['hitsTotal'] as number
    : rows.length;
  const items: NewsItem[] = [];
  for (const raw of rows) {
    const item = recordOf(raw);
    if (item === undefined) continue;
    const title = plain(item['title']);
    if (title === '') continue;
    const publishedAt = timeOf(item['date'], now);
    const url = typeof item['url'] === 'string' && /^https?:\/\//i.test(item['url']) ? item['url'] : undefined;
    const summary = plain(item['content']).slice(0, 200);
    items.push({
      id: typeof item['code'] === 'string' && item['code'] !== '' ? item['code'] : `${publishedAt}-${items.length}`,
      title,
      ...(summary === '' ? {} : { summary }),
      source: plain(item['mediaName']) || '东方财富',
      publishedAt,
      ...(url === undefined ? {} : { url }),
      kind: 'news',
    });
  }
  return { feed: { items }, hitsTotal };
}


const F10 = 'https://emweb.securities.eastmoney.com/PC_HSF10';
const F10_HEADERS = { 'user-agent': UA, referer: 'https://emweb.securities.eastmoney.com/' };

/**
 * 基金资料端点（东财基金移动端公开 JSON）。
 *
 * `FundDetailInformation` 是必需的那一枪：全称/跟踪指数/费率/规模都在这里。
 * `FundBaseTypeInformation` 补最新净值（算折溢价用），可选。
 *
 * 天天基金的 `fundf10` 页面是服务端渲染的 HTML，`fetchJson` 只能拿到 JSON，
 * 所以不能拿那两张页面；这两个 `.ashx` 是同一份数据在移动端的 JSON 面。
 */
const FUND_API = 'https://fundmobapi.eastmoney.com/FundMApi';
const FUND_HEADERS = { 'user-agent': UA, referer: 'https://fundf10.eastmoney.com/' };

/**
 * ETF 行情快照（五档 + 上市日期）。
 *
 * 字段编号是东财 push2 的协议知识，只留在本包：`f11/f12` 是买五价/量，
 * `f19/f20` 是买一，`f31/f32` 是卖五，`f39/f40` 是卖一；`f43` 最新价、
 * `f47` 成交量（手）、`f48` 成交额、`f51/f52` 涨停/跌停、`f58` 名称、
 * `f59` 价格小数位、`f60` 昨收、`f86` 行情时间（秒）、`f168` 换手率、
 * `f26` 上市日期（YYYYMMDD）。
 *
 * 主站 `push2` 在部分网络下会连接直接失败（见 `shared/descriptor.ts` 的
 * 同名说明）；失败就是失败，不拿 K 线或别的票的报价去顶。
 */
const QUOTE_URL = 'https://push2.eastmoney.com/api/qt/stock/get';
const QUOTE_HEADERS = { 'user-agent': UA, referer: 'https://quote.eastmoney.com/' };
const QUOTE_FIELDS = [
  'f11', 'f12', 'f13', 'f14', 'f15', 'f16', 'f17', 'f18', 'f19', 'f20',
  'f26', 'f31', 'f32', 'f33', 'f34', 'f35', 'f36', 'f37', 'f38', 'f39', 'f40',
  'f43', 'f44', 'f45', 'f46', 'f47', 'f48', 'f51', 'f52',
  'f57', 'f58', 'f59', 'f60', 'f86', 'f168', 'f169', 'f170',
].join(',');

/** 场内基金成交量/五档量的单位是手（100 份）。 */
const ETF_LOT = 100;

/** 买一→买五的字段对。 */
const BID_PAIRS = [['f19', 'f20'], ['f17', 'f18'], ['f15', 'f16'], ['f13', 'f14'], ['f11', 'f12']] as const;

/** 卖一→卖五的字段对。 */
const ASK_PAIRS = [['f39', 'f40'], ['f37', 'f38'], ['f35', 'f36'], ['f33', 'f34'], ['f31', 'f32']] as const;

/** 基金资料 URL。 */
function fundUrl(kind: 'FundDetailInformation' | 'FundBaseTypeInformation', code: string): string {
  return `${FUND_API}/${kind}.ashx?FCODE=${code}&deviceid=Wap&plat=Wap&product=EFund&version=2.0.0`;
}

/**
 * 行情快照 URL。
 *
 * `fltt=2&invt=2` 不能省：不带上游按 `f59` 给整数（茅台 `f43=146900`、涨跌幅
 * `f170=-40`），当小数读会把价格放大 100 倍。
 */
function quoteUrl(symbol: EastmoneySymbol): string {
  return `${QUOTE_URL}?secid=${symbol.market}.${symbol.code}&fltt=2&invt=2&fields=${QUOTE_FIELDS}`;
}

/** 日期只留 YYYY-MM-DD；缺失时 undefined（不写「—」占位）。 */
function dayOf(value: unknown): string | undefined {
  const raw = text(value);
  return raw === undefined ? undefined : raw.slice(0, 10);
}

/** `YYYYMMDD` → `YYYY-MM-DD`。 */
function compactDayOf(value: unknown): string | undefined {
  const raw = num(value);
  if (raw === undefined) return undefined;
  const text = String(Math.trunc(raw));
  return /^\d{8}$/.test(text) ? `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}` : undefined;
}

/** 价格按上游给的小数位格式化。 */
function priceOf(value: unknown, decimals: unknown): string | undefined {
  const number = num(value);
  if (number === undefined) return undefined;
  const places = num(decimals);
  return number.toFixed(places !== undefined && places >= 0 && places <= 6 ? Math.trunc(places) : 3);
}

/** 带符号的百分比（折溢价的正负号要看得见）。 */
function signedPct(value: number): string {
  return `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`;
}

/** 行情时间（东财给的是秒）。 */
function quoteTimeOf(value: unknown): number | undefined {
  const raw = num(value);
  if (raw === undefined || raw <= 0) return undefined;
  return raw < 1e11 ? raw * 1_000 : raw;
}

/** 快照里的 data 对象；`data: null` 表示东财没有这只标的。 */
function quoteDataOf(body: unknown): Record<string, unknown> | undefined {
  return recordOf(recordOf(body)?.['data']);
}

/** 一组五档；价格或量非正视为缺档，不补 0。 */
function levelsOf(data: Record<string, unknown>, pairs: readonly (readonly [string, string])[]): DepthLevel[] {
  const levels: DepthLevel[] = [];
  for (const [priceKey, volumeKey] of pairs) {
    const price = num(data[priceKey]);
    const lots = num(data[volumeKey]);
    if (price === undefined || lots === undefined || price <= 0 || lots <= 0) continue;
    levels.push({ price, volume: lots * ETF_LOT });
  }
  return levels;
}

/** 数字读成有限数。 */
function num(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/** 文本；空值一律 undefined，避免把 null 写成 0/空串。 */
function text(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim() !== '') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
}

/** 金额：亿/万/元。 */
function money(value: unknown): string {
  const number = num(value);
  if (number === undefined) return '—';
  const abs = Math.abs(number);
  if (abs >= 1e8) return `${(number / 1e8).toFixed(2)}亿`;
  if (abs >= 1e4) return `${(number / 1e4).toFixed(2)}万`;
  return number.toFixed(2);
}

/** 注册资本：东财给万元，换算成元再走金额格式。 */
function capitalMoney(value: unknown): string {
  const number = num(value);
  return number === undefined ? '—' : money(number * 10_000);
}

/** 百分比。 */
function pct(value: unknown): string {
  const number = num(value);
  return number === undefined ? '—' : `${number.toFixed(2)}%`;
}

/** 东财主营构成给的是 0–1 的小数，不是百分数。 */
function ratioPct(value: unknown): string {
  const number = num(value);
  return number === undefined ? '—' : `${(number * 100).toFixed(2)}%`;
}

/** 主营构成类型：1 行业 / 2 产品 / 3 地区。 */
function businessType(value: unknown): string {
  if (value === 1 || value === '1') return '行业';
  if (value === 2 || value === '2') return '产品';
  if (value === 3 || value === '3') return '地区';
  return cell(value);
}

/** 日期只留 YYYY-MM-DD。 */
function day(value: unknown): string {
  const raw = text(value);
  return raw === undefined ? '—' : raw.slice(0, 10);
}

/** 表格单元格。 */
function cell(value: unknown): string {
  return text(value) ?? '—';
}

/** 一组 fact；空值跳过。 */
function factsOf(entries: readonly (readonly [string, unknown])[]): ProfileFact[] {
  const out: ProfileFact[] = [];
  for (const [label, raw] of entries) {
    const value = text(raw);
    if (value !== undefined) out.push({ label, value });
  }
  return out;
}

/** 从数组里取对象。 */
function rowsOf(value: unknown): Record<string, unknown>[] {
  return (Array.isArray(value) ? value : [])
    .map((one) => recordOf(one))
    .filter((one): one is Record<string, unknown> => one !== undefined);
}

/**
 * 详情切面的出站一律过配额闸。
 *
 * `DetailPorts` 是宿主 `EgressPort` 的结构重述（这里不 import host），形状对不上，
 * 所以按函数套，而不是按端口套。
 * @param ports - 宿主提供的端口。
 * @returns 同形的出站函数。
 */
function outbound(ports: DetailPorts): DetailPorts['fetchJson'] {
  return pacedFetch(ports.fetchJson);
}

/** 读一份 JSON；失败折成 undefined + warning（可选段共用）。 */
async function readJson(
  url: string,
  headers: Record<string, string>,
  ports: DetailPorts,
  locale: 'zh' | 'en',
  warnings: string[],
  label: string,
): Promise<Record<string, unknown> | undefined> {
  try {
    const { status, body } = await outbound(ports)(url, { headers });
    if (status < 200 || status >= 300) {
      warnings.push(locale === 'en' ? `${label} failed (HTTP ${status}).` : `${label}读取失败（HTTP ${status}）。`);
      return undefined;
    }
    return recordOf(body);
  } catch (error) {
    warnings.push(locale === 'en'
      ? `${label} failed: ${error instanceof Error ? error.message : String(error)}`
      : `${label}读取失败：${error instanceof Error ? error.message : String(error)}`);
    return undefined;
  }
}

/** 东财 F10 请求；失败折成 undefined + warning。 */
async function readF10(
  path: string,
  ports: DetailPorts,
  locale: 'zh' | 'en',
  warnings: string[],
  label: string,
): Promise<Record<string, unknown> | undefined> {
  return readJson(`${F10}/${path}`, F10_HEADERS, ports, locale, warnings, label);
}

/** 基金资料（必需枪）；HTTP 失败返回 undefined，由调用方折成 upstream-error。 */
async function readFundRequired(
  kind: 'FundDetailInformation',
  code: string,
  ports: DetailPorts,
  locale: 'zh' | 'en',
  warnings: string[],
  label: string,
): Promise<Record<string, unknown> | undefined> {
  return readJson(fundUrl(kind, code), FUND_HEADERS, ports, locale, warnings, label);
}

/** 基金净值（可选枪）。 */
async function readFundOptional(
  kind: 'FundBaseTypeInformation',
  code: string,
  ports: DetailPorts,
  locale: 'zh' | 'en',
  warnings: string[],
  label: string,
): Promise<Record<string, unknown> | undefined> {
  return readJson(fundUrl(kind, code), FUND_HEADERS, ports, locale, warnings, label);
}

/** ETF 行情快照（可选枪；盘口那一路自己处理状态码）。 */
async function readQuoteOptional(
  symbol: EastmoneySymbol,
  ports: DetailPorts,
  locale: 'zh' | 'en',
  warnings: string[],
  label: string,
): Promise<Record<string, unknown> | undefined> {
  try {
    const { status, body } = await outbound(ports)(quoteUrl(symbol), { headers: QUOTE_HEADERS });
    if (status < 200 || status >= 300) {
      warnings.push(locale === 'en' ? `${label} failed (HTTP ${status}).` : `${label}读取失败（HTTP ${status}）。`);
      return undefined;
    }
    return quoteDataOf(body);
  } catch (error) {
    warnings.push(locale === 'en'
      ? `${label} failed: ${error instanceof Error ? error.message : String(error)}`
      : `${label}读取失败：${error instanceof Error ? error.message : String(error)}`);
    return undefined;
  }
}

/**
 * ETF 的基金资料段。
 *
 * 这和 A 股的 15 段 F10 是**两套东西**：基金没有董事长/主营构成，只有
 * 跟踪指数、费率、规模、上市日与折溢价。折溢价按「最新净值」算，不是
 * IOPV（东财这份 JSON 不提供 IOPV），所以标签写清楚口径。
 */
function fundSections(
  fund: Record<string, unknown>,
  nav: Record<string, unknown> | undefined,
  quote: Record<string, unknown> | undefined,
): ProfileSection[] {
  const code = text(fund['FCODE']);
  const listingDate = compactDayOf(quote?.['f26']);
  const sections: ProfileSection[] = [];

  sections.push({
    id: 'fund-overview',
    title: '基金概况',
    kind: 'facts',
    facts: factsOf([
      ['基金全称', fund['FULLNAME']],
      ['基金简称', fund['SHORTNAME']],
      ['基金代码', code],
      ['基金类型', fund['FTYPE']],
      ['成立日期', dayOf(fund['ESTABDATE'])],
      ['上市日期', listingDate],
      ['基金管理人', fund['JJGS']],
      ['基金托管人', fund['TGYH']],
      ['基金经理', fund['JJJL']],
      ['跟踪指数', fund['INDEXNAME'] ?? fund['BENCH']],
      ['跟踪指数代码', fund['INDEXCODE']],
      ['业绩比较基准', fund['BENCH']],
    ]),
  });

  sections.push({
    id: 'fund-fees',
    title: '费率',
    kind: 'facts',
    facts: factsOf([
      ['管理费率', fund['MGREXP']],
      ['托管费率', fund['TRUSTEXP']],
      ['销售服务费率', fund['SALESEXP']],
    ]),
  });

  sections.push({
    id: 'fund-size',
    title: '规模',
    kind: 'facts',
    facts: factsOf([
      ['净资产规模', fund['ENDNAV'] === undefined ? undefined : money(fund['ENDNAV'])],
      ['规模截止日', dayOf(fund['FEGMRQ'])],
      ['份额规模', nav?.['FEGM'] === undefined ? undefined : `${money(nav['FEGM'])}份`],
    ]),
  });

  const last = num(quote?.['f43']);
  const unitNav = num(nav?.['DWJZ']);
  if (last !== undefined || unitNav !== undefined) {
    const premium = last !== undefined && unitNav !== undefined && unitNav > 0
      ? signedPct(((last - unitNav) / unitNav) * 100)
      : undefined;
    sections.push({
      id: 'fund-premium',
      title: '折溢价',
      kind: 'facts',
      facts: factsOf([
        ['最新价', priceOf(quote?.['f43'], quote?.['f59'])],
        ['最新净值', nav?.['DWJZ']],
        ['净值日期', dayOf(nav?.['FSRQ'])],
        ['折溢价（按最新净值）', premium],
      ]),
    });
  }

  return sections;
}

/** 把东财快照折成 `DepthSnapshot`；只给 ETF 用。 */
function depthOf(data: Record<string, unknown>, now: number): DetailResult<DepthSnapshot> {
  const last = num(data['f43']);
  const prevClose = num(data['f60']);
  if (last === undefined && prevClose === undefined) {
    return { ok: false, code: 'not-covered', message: '东财没有返回这只 ETF 的行情。' };
  }
  const asOf = quoteTimeOf(data['f86']) ?? now;
  const stale = now - asOf > 5 * 60_000;
  const volume = num(data['f47']);
  const change = num(data['f169']);
  const changePct = num(data['f170']);
  return {
    ok: true,
    asOf,
    ...(stale ? { stale: true } : {}),
    data: {
      ...(text(data['f58']) === undefined ? {} : { name: text(data['f58']) }),
      ...(last === undefined ? {} : { last }),
      ...(prevClose === undefined ? {} : { prevClose }),
      ...(num(data['f46']) === undefined ? {} : { open: num(data['f46']) }),
      ...(num(data['f44']) === undefined ? {} : { high: num(data['f44']) }),
      ...(num(data['f45']) === undefined ? {} : { low: num(data['f45']) }),
      ...(change === undefined ? {} : { change }),
      ...(changePct === undefined ? {} : { changePct }),
      ...(volume === undefined ? {} : { volume: volume * ETF_LOT }),
      ...(num(data['f48']) === undefined ? {} : { turnover: num(data['f48']) }),
      ...(num(data['f168']) === undefined ? {} : { turnoverRate: num(data['f168']) }),
      ...(num(data['f51']) === undefined ? {} : { limitUp: num(data['f51']) }),
      ...(num(data['f52']) === undefined ? {} : { limitDown: num(data['f52']) }),
      currency: 'CNY',
      timezone: 'Asia/Shanghai',
      bids: levelsOf(data, BID_PAIRS),
      asks: levelsOf(data, ASK_PAIRS),
    },
  };
}


/** 数据中心（调研/增减持/回购）。 */
const DATACENTER_URL = 'https://datacenter-web.eastmoney.com/api/data/v1/get';

/** 个股概念热度（emappdata，POST）。 */
const HOT_CONCEPT_URL = 'https://emappdata.eastmoney.com/stockrank/getHotStockRankList';

/** 概念热度的公开 appId。 */
const HOT_CONCEPT_BODY = { appId: 'appId01', globalId: '786e4c21-70dc-435a-93bb-38' } as const;

/** 回购进度码 → 文字；上游另有两个未公开码，认不出就留原码。 */
const BUYBACK_PROGRESS: Readonly<Record<string, string>> = {
  '001': '董事会预案',
  '002': '股东大会通过',
  '003': '股东大会否决',
  '004': '实施中',
  '005': '停止实施',
  '006': '完成实施',
};

/** 回购进度。 */
function buybackProgress(value: unknown): string {
  const code = text(value);
  if (code === undefined) return '—';
  return BUYBACK_PROGRESS[code] ?? code;
}

/** 数据中心的一页（可选段：失败记 warning，不拖垮简况）。 */
async function readDatacenterRows(
  ports: DetailPorts,
  reportName: string,
  filter: string,
  pageSize: number,
  sortColumns: string,
  sortTypes: string,
  warnings: string[],
  label: string,
): Promise<readonly Record<string, unknown>[] | undefined> {
  const query = new URLSearchParams({
    reportName,
    columns: 'ALL',
    filter,
    pageNumber: '1',
    pageSize: String(pageSize),
    sortColumns,
    sortTypes,
    source: 'WEB',
    client: 'WEB',
  });
  try {
    const { status, body } = await outbound(ports)(`${DATACENTER_URL}?${query.toString()}`, {
      headers: { 'user-agent': UA, referer: 'https://data.eastmoney.com/' },
    });
    if (status < 200 || status >= 300) {
      warnings.push(`${label}：东财数据中心返回 HTTP ${String(status)}。`);
      return undefined;
    }
    const payload = recordOf(body);
    // 9201 = 这个条件确实没有数据，不是失败。
    if (payload?.['success'] === false) {
      if (payload['code'] === 9201) return [];
      warnings.push(`${label}：东财数据中心返回失败。`);
      return undefined;
    }
    const result = recordOf(payload?.['result']);
    return rowsOf(result?.['data']);
  } catch (error) {
    warnings.push(`${label}：${error instanceof Error ? error.message : String(error)}`);
    return undefined;
  }
}

/** 个股被归到哪些概念在炒（按热度降序）。 */
async function readHotConcepts(
  ports: DetailPorts,
  code: string,
  warnings: string[],
): Promise<readonly Record<string, unknown>[] | undefined> {
  const market = code.startsWith('92') || /^[48]/.test(code) ? 'BJ' : /^[569]/.test(code) ? 'SH' : 'SZ';
  try {
    const { status, body } = await outbound(ports)(HOT_CONCEPT_URL, {
      method: 'POST',
      headers: { 'user-agent': UA, 'content-type': 'application/json', referer: 'https://quote.eastmoney.com/' },
      body: JSON.stringify({ ...HOT_CONCEPT_BODY, srcSecurityCode: `${market}${code}` }),
    });
    if (status < 200 || status >= 300) {
      warnings.push(`概念热度：东财返回 HTTP ${String(status)}。`);
      return undefined;
    }
    return rowsOf(recordOf(body)?.['data']);
  } catch (error) {
    warnings.push(`概念热度：${error instanceof Error ? error.message : String(error)}`);
    return undefined;
  }
}

/** 龙虎榜席位（买入前五 + 卖出前五 + 机构专用合计）。 */
async function readLhbSeats(
  ports: DetailPorts,
  code: string,
  warnings: string[],
): Promise<{ readonly buys: readonly Record<string, unknown>[]; readonly sells: readonly Record<string, unknown>[] } | undefined> {
  const buys = await readDatacenterRows(ports, 'RPT_BILLBOARD_DAILYDETAILSBUY',
    `(SECURITY_CODE="${code}")`, 50, 'TRADE_DATE', '-1', warnings, '龙虎榜买入席位');
  if (buys === undefined) return undefined;
  if (buys.length === 0) return { buys: [], sells: [] };
  const latest = text(buys[0]?.['TRADE_DATE']);
  if (latest === undefined) return { buys: [], sells: [] };
  const day = latest.slice(0, 10);
  const sells = await readDatacenterRows(ports, 'RPT_BILLBOARD_DAILYDETAILSSELL',
    `(SECURITY_CODE="${code}")(TRADE_DATE='${day}')`, 50, 'TRADE_DATE', '-1', warnings, '龙虎榜卖出席位');
  if (sells === undefined) return undefined;
  // 买入那一页按交易日倒序取的，可能混着更早的日期：只留最新那一天。
  return { buys: buys.filter((row) => text(row['TRADE_DATE'])?.slice(0, 10) === day), sells };
}

/** 席位金额（元 → 亿/万）；缺值不补 0。 */
function seatMoney(value: unknown): string {
  const number = num(value);
  return number === undefined ? '—' : money(number);
}

/** 机构专用席位的净额（买卖两侧同名席位会重复出现，只按买入侧算一次）。 */
function institutionalNet(buys: readonly Record<string, unknown>[]): number | undefined {
  const seats = buys.filter((row) => String(row['OPERATEDEPT_CODE'] ?? '') === '0');
  if (seats.length === 0) return undefined;
  let net = 0;
  for (const row of seats) {
    const value = num(row['NET']);
    if (value === undefined) return undefined;
    net += value;
  }
  return net;
}

/** 研报/事件/概念四段（都来自数据中心与 emappdata，缺一段只少一段）。 */
function researchSections(input: {
  readonly survey: readonly Record<string, unknown>[] | undefined;
  readonly insider: readonly Record<string, unknown>[] | undefined;
  readonly buyback: readonly Record<string, unknown>[] | undefined;
  readonly concepts: readonly Record<string, unknown>[] | undefined;
  readonly seats: { readonly buys: readonly Record<string, unknown>[]; readonly sells: readonly Record<string, unknown>[] } | undefined;
  readonly pledge: readonly Record<string, unknown>[] | undefined;
}): ProfileSection[] {
  const sections: ProfileSection[] = [];

  const pledge = (input.pledge ?? []).slice(0, 6);
  if (pledge.length > 0) {
    sections.push({
      id: 'pledge',
      title: '股权质押',
      kind: 'table',
      columns: ['统计日', '质押比例', '质押股数', '质押市值', '笔数'],
      rows: pledge.map((row) => {
        const ratio = num(row['PLEDGE_RATIO']);
        const shares = num(row['REPURCHASE_BALANCE']);
        const cap = num(row['PLEDGE_MARKET_CAP']);
        return [
          day(row['TRADE_DATE']),
          ratio === undefined ? '—' : `${ratio.toFixed(2)}%`,
          shares === undefined ? '—' : money(shares * 1e4),
          cap === undefined ? '—' : money(cap * 1e4),
          cell(row['PLEDGE_DEAL_NUM']),
        ];
      }),
    });
  }

  const buys = (input.seats?.buys ?? []).slice(0, 5);
  const sells = (input.seats?.sells ?? []).slice(0, 5);
  if (buys.length > 0 || sells.length > 0) {
    const institutional = institutionalNet(buys);
    const note = institutional === undefined ? undefined : `机构专用净额：${money(institutional)}`;
    sections.push({
      id: 'lhb-seats',
      title: '龙虎榜席位',
      kind: 'table',
      columns: ['方向', '席位', '买入', '卖出', '净额'],
      rows: [
        ...buys.map((row) => ['买入', cell(row['OPERATEDEPT_NAME']), seatMoney(row['BUY']), seatMoney(row['SELL']), seatMoney(row['NET'])] as const),
        ...sells.map((row) => ['卖出', cell(row['OPERATEDEPT_NAME']), seatMoney(row['BUY']), seatMoney(row['SELL']), seatMoney(row['NET'])] as const),
      ],
      ...(note === undefined ? {} : { note }),
    });
  }

  const survey = (input.survey ?? []).slice(0, 6);
  if (survey.length > 0) {
    sections.push({
      id: 'survey',
      title: '机构调研',
      kind: 'table',
      columns: ['公告日', '接待日', '机构数', '方式', '接待人'],
      rows: survey.map((row) => [
        day(row['NOTICE_DATE']),
        day(row['RECEIVE_START_DATE']),
        cell(row['SUM']),
        cell(row['RECEIVE_WAY_EXPLAIN']),
        cell(row['RECEPTIONIST']),
      ]),
    });
  }

  const insider = (input.insider ?? []).slice(0, 6);
  if (insider.length > 0) {
    sections.push({
      id: 'insider-trades',
      title: '股东增减持',
      kind: 'table',
      columns: ['公告日', '股东', '方向', '变动(万股)', '均价'],
      rows: insider.map((row) => [
        day(row['NOTICE_DATE']),
        cell(row['HOLDER_NAME']),
        cell(row['DIRECTION']),
        cell(row['CHANGE_NUM_SYMBOL']),
        row['TRADE_AVERAGE_PRICE'] === undefined ? '—' : `${num(row['TRADE_AVERAGE_PRICE'])?.toFixed(2) ?? '—'}元`,
      ]),
    });
  }

  const buyback = (input.buyback ?? []).slice(0, 4);
  if (buyback.length > 0) {
    sections.push({
      id: 'buyback',
      title: '股份回购',
      kind: 'table',
      columns: ['进度', '金额区间', '价格上限', '已回购', '公告日'],
      rows: buyback.map((row) => {
        const lower = num(row['REPURAMOUNTLOWER']);
        const upper = num(row['REPURAMOUNTLIMIT']);
        const range = lower === undefined || upper === undefined
          ? (lower === undefined ? money(upper) : money(lower))
          : `${money(lower)}~${money(upper)}`;
        const cap = num(row['REPURPRICECAP']);
        return [
          buybackProgress(row['REPURPROGRESS']),
          range,
          cap === undefined ? '—' : `${cap.toFixed(2)}元`,
          money(row['REPURAMOUNT']),
          day(row['UPDATEDATE']),
        ];
      }),
    });
  }

  const concepts = (input.concepts ?? []).slice(0, 8);
  if (concepts.length > 0) {
    sections.push({
      id: 'hot-concepts',
      title: '概念热度',
      kind: 'facts',
      facts: factsOf(concepts.map((row) => [cell(row['conceptName']), text(row['hitCount'])] as const)),
    });
  }

  return sections;
}

/** 构造 15 段。 */
function profileSections(
  survey: Record<string, unknown>,
  operations: Record<string, unknown> | undefined,
  shareholders: Record<string, unknown> | undefined,
  business: Record<string, unknown> | undefined,
  bonus: Record<string, unknown> | undefined,
): ProfileSection[] {
  const jbzl = rowsOf(survey['jbzl'])[0] ?? {};
  const fxxg = rowsOf(survey['fxxg'])[0] ?? {};
  const sections: ProfileSection[] = [];

  sections.push({
    id: 'overview',
    title: '公司概况',
    kind: 'facts',
    facts: factsOf([
      ['公司全称', jbzl['ORG_NAME']],
      ['证券简称', jbzl['SECURITY_NAME_ABBR']],
      ['证券代码', jbzl['SECURITY_CODE']],
      ['上市市场', jbzl['TRADE_MARKET']],
      ['证券类型', jbzl['SECURITY_TYPE']],
      ['所属行业', jbzl['EM2016']],
      ['证监会行业', jbzl['INDUSTRYCSRC1']],
      ['注册地址', jbzl['REG_ADDRESS']],
      ['办公地址', jbzl['ADDRESS']],
      ['公司网址', jbzl['ORG_WEB']],
      ['电子邮箱', jbzl['ORG_EMAIL']],
      ['联系电话', jbzl['ORG_TEL']],
      ['董事长', jbzl['CHAIRMAN']],
      ['总经理', jbzl['PRESIDENT']],
      ['董秘', jbzl['SECRETARY']],
      ['法人代表', jbzl['LEGAL_PERSON']],
      ['员工人数', jbzl['EMP_NUM']],
      ['注册资本', jbzl['REG_CAPITAL'] === undefined ? undefined : capitalMoney(jbzl['REG_CAPITAL'])],
    ]),
  });

  sections.push({
    id: 'ipo',
    title: '发行上市',
    kind: 'facts',
    facts: factsOf([
      ['成立日期', day(fxxg['FOUND_DATE'])],
      ['上市日期', day(fxxg['LISTING_DATE'])],
      ['发行价', fxxg['ISSUE_PRICE'] === undefined ? undefined : `${money(fxxg['ISSUE_PRICE'])}元`],
      ['发行数量', cell(fxxg['TOTAL_ISSUE_NUM'])],
      ['发行市盈率', fxxg['AFTER_ISSUE_PE'] === undefined ? undefined : `${num(fxxg['AFTER_ISSUE_PE'])?.toFixed(2)}倍`],
      ['实际募集资金', fxxg['NET_RAISE_FUNDS'] === undefined ? undefined : money(fxxg['NET_RAISE_FUNDS'])],
      ['首日开盘', fxxg['OPEN_PRICE'] === undefined ? undefined : `${money(fxxg['OPEN_PRICE'])}元`],
      ['首日收盘', fxxg['CLOSE_PRICE'] === undefined ? undefined : `${money(fxxg['CLOSE_PRICE'])}元`],
      ['首日最高', fxxg['HIGH_PRICE'] === undefined ? undefined : `${money(fxxg['HIGH_PRICE'])}元`],
      ['首日换手率', fxxg['TURNOVERRATE'] === undefined ? undefined : pct(fxxg['TURNOVERRATE'])],
    ]),
  });

  const sectors = rowsOf(operations?.['ssbk']).slice(0, 12);
  if (sectors.length > 0) {
    sections.push({
      id: 'sectors',
      title: '所属板块',
      kind: 'table',
      columns: ['板块', '排名'],
      rows: sectors.map((row) => [cell(row['BOARD_NAME']), cell(row['BOARD_RANK'])]),
    });
  }

  const themes = rowsOf(operations?.['hxtc']).slice(0, 8);
  if (themes.length > 0) {
    sections.push({
      id: 'themes',
      title: '核心题材',
      kind: 'facts',
      facts: themes.map((row) => ({ label: cell(row['KEYWORD']), value: cell(row['MAINPOINT_CONTENT']) })),
    });
  }

  const finance = rowsOf(operations?.['zyzb']).slice(0, 9);
  if (finance.length > 0) {
    sections.push({
      id: 'financials',
      title: '主要财务指标',
      kind: 'table',
      columns: ['报告期', '营业收入', '营收同比', '归母净利润', '净利同比', '扣非净利', 'EPS', 'ROE', '毛利率', '净利率', '资产负债率', '每股经营现金流'],
      rows: finance.map((row) => [
        cell(row['REPORT_DATE_NAME'] ?? row['REPORT_DATE']),
        money(row['TOTALOPERATEREVE']),
        pct(row['TOTALOPERATEREVETZ']),
        money(row['PARENTNETPROFIT']),
        pct(row['PARENTNETPROFITTZ']),
        money(row['KCFJCXSYJLR']),
        cell(row['EPSJB']),
        pct(row['ROEJQ']),
        pct(row['XSMLL']),
        pct(row['XSJLL']),
        pct(row['ZCFZL']),
        cell(row['MGJYXJJE']),
      ]),
    });
  }

  const forecast = rowsOf(operations?.['yctj_chart']).slice(0, 4);
  if (forecast.length > 0) {
    sections.push({
      id: 'forecast',
      title: '盈利预测',
      kind: 'table',
      columns: ['年度', 'EPS', 'PE', '净利润', '净利润同比'],
      rows: forecast.map((row) => [
        cell(row['YEAR']),
        cell(row['EPS']),
        cell(row['PE']),
        money(row['PARENT_NETPROFIT']),
        pct(row['PARENT_NETPROFIT_RATIO']),
      ]),
    });
  }

  const opinions = rowsOf(operations?.['ybzy']).slice(0, 8);
  if (opinions.length > 0) {
    sections.push({
      id: 'opinions',
      title: '机构观点',
      kind: 'table',
      columns: ['日期', '机构', '评级', '标题'],
      rows: opinions.map((row) => [
        day(row['publish_time']),
        cell(row['source']),
        cell(row['em_rating_name'] ?? row['s_rating_name'] ?? row['rating']),
        cell(row['title']),
      ]),
    });
  }

  const holderRows = rowsOf(shareholders?.['sdltgd']);
  const holderFacts = factsOf([
    ['股东户数', shareholders?.['gdrs'] === undefined ? undefined : cell(rowsOf(shareholders['gdrs'])[0]?.['HOLDER_TOTAL_NUM'])],
    ['户均持股', shareholders?.['gdrs'] === undefined ? undefined : cell(rowsOf(shareholders['gdrs'])[0]?.['AVG_FREE_SHARES'])],
    ['控股股东', shareholders?.['sjkzr'] === undefined ? undefined : cell(rowsOf(shareholders['sjkzr'])[0]?.['HOLDER_NAME'])],
  ]);
  if (holderRows.length > 0 || holderFacts.length > 0) {
    const parts: ProfileSection[] = [];
    if (holderFacts.length > 0) parts.push({ id: 'holders-facts', title: '股东结构', kind: 'facts', facts: holderFacts });
    if (holderRows.length > 0) {
      parts.push({
        id: 'holders',
        title: '十大流通股东',
        kind: 'table',
        columns: ['排名', '名称', '持股数', '占流通股比', '增减'],
        rows: holderRows.slice(0, 10).map((row) => [
          cell(row['HOLDER_RANK']),
          cell(row['HOLDER_NAME']),
          cell(row['HOLD_NUM']),
          pct(row['FREE_HOLDNUM_RATIO']),
          cell(row['HOLD_NUM_CHANGE']),
        ]),
      });
    }
    const merged: ProfileSection = {
      id: 'shareholders',
      title: '股东结构',
      kind: 'table',
      columns: ['项目', '值'],
      rows: [
        ...holderFacts.map((fact) => [fact.label, fact.value] as const),
        ...holderRows.slice(0, 10).map((row) => [
          `${cell(row['HOLDER_RANK'])} ${cell(row['HOLDER_NAME'])}`,
          `${cell(row['HOLD_NUM'])} / ${pct(row['FREE_HOLDNUM_RATIO'])}`,
        ] as const),
      ],
    };
    if (merged.kind === 'table') sections.push(merged);
  }

  const dividends = rowsOf(bonus?.['fhyx']).slice(0, 6);
  if (dividends.length > 0) {
    sections.push({
      id: 'dividends',
      title: '分红送转',
      kind: 'table',
      columns: ['公告日期', '分配方案', '进度', '股权登记日', '除权除息日'],
      rows: dividends.map((row) => [
        day(row['NOTICE_DATE']),
        cell(row['IMPL_PLAN_PROFILE']),
        cell(row['ASSIGN_PROGRESS']),
        day(row['EQUITY_RECORD_DATE']),
        day(row['EX_DIVIDEND_DATE']),
      ]),
    });
  }

  const businessRows = rowsOf(business?.['zygcfx']);
  if (businessRows.length > 0) {
    const latest = businessRows[0]?.['REPORT_DATE'];
    const rows = businessRows
      .filter((row) => row['REPORT_DATE'] === latest)
      .slice(0, 12);
    sections.push({
      id: 'business',
      title: '主营构成',
      kind: 'table',
      columns: ['类型', '项目', '收入', '占比', '毛利率'],
      rows: rows.map((row) => [
        businessType(row['MAINOP_TYPE']),
        cell(row['ITEM_NAME']),
        money(row['MAIN_BUSINESS_INCOME']),
        ratioPct(row['MBI_RATIO']),
        ratioPct(row['GROSS_RPOFIT_RATIO']),
      ]),
    });
  }

  const review = rowsOf(business?.['jyps'])[0]?.['BUSINESS_REVIEW'];
  if (text(review) !== undefined) {
    sections.push({ id: 'review', title: '经营评述', kind: 'text', text: text(review)! });
  }

  const notices = rowsOf(operations?.['zxgg']).slice(0, 5);
  if (notices.length > 0) {
    sections.push({
      id: 'notices',
      title: '最新公告',
      kind: 'table',
      columns: ['日期', '标题'],
      rows: notices.map((row) => [day(row['notice_date']), cell(row['title'])]),
    });
  }

  const profile = text(jbzl['ORG_PROFILE']);
  if (profile !== undefined) {
    sections.push({ id: 'profile', title: '公司简介', kind: 'text', text: profile });
  }

  const scope = text(jbzl['BUSINESS_SCOPE']) ?? text(rowsOf(business?.['zyfw'])[0]?.['BUSINESS_SCOPE']);
  if (scope !== undefined) {
    sections.push({ id: 'scope', title: '经营范围', kind: 'text', text: scope });
  }

  const features = rowsOf(operations?.['tszb']).slice(0, 5);
  if (features.length > 0) {
    sections.push({
      id: 'features',
      title: '特色指标',
      kind: 'table',
      columns: ['指标', '值', '单位', '来源'],
      rows: features.map((row) => [cell(row['INDICATOR_NAME']), cell(row['VALUE']), cell(row['UNIT']), cell(row['SOURCE'])]),
    });
  }

  return sections;
}

/** A 股简况：15 段公司 F10（行为与本文件旧版一致）。 */
async function stockProfile(code: string, query: DetailQuery, ports: DetailPorts): Promise<DetailResult<ProfileDocument>> {
  const marketCode = marketCodeOf(code);
  const warnings: string[] = [];
  const survey = await readF10(`CompanySurvey/PageAjax?code=${marketCode}`, ports, query.locale, warnings, '公司概况');
  if (survey === undefined) {
    return { ok: false, code: 'upstream-error', message: '东财简况读取失败，请重试。', retryable: true };
  }
  if (rowsOf(survey['jbzl']).length === 0) {
    return { ok: false, code: 'upstream-error', message: '东财简况缺少公司概况，可能被风控，请稍后重试。', retryable: true };
  }
  const operations = await readF10(`OperationsRequired/PageAjax?code=${marketCode}`, ports, query.locale, warnings, '财务/公告');
  const shareholders = await readF10(`ShareholderResearch/PageAjax?code=${marketCode}`, ports, query.locale, warnings, '股东');
  const business = await readF10(`BusinessAnalysis/PageAjax?code=${marketCode}`, ports, query.locale, warnings, '主营');
  const bonus = await readF10(`BonusFinancing/PageAjax?code=${marketCode}`, ports, query.locale, warnings, '分红');
  // 四段事件型数据与 F10 并行取：任一段缺席只少一段（记 warnings）。
  const [surveyRows, insiderRows, buybackRows, conceptRows, seatRows, pledgeRows] = await Promise.all([
    readDatacenterRows(ports, 'RPT_ORG_SURVEYNEW', `(SECURITY_CODE="${code}")`, 6,
      'NOTICE_DATE', '-1', warnings, '机构调研'),
    readDatacenterRows(ports, 'RPT_SHARE_HOLDER_INCREASE', `(SECURITY_CODE="${code}")`, 6,
      'NOTICE_DATE', '-1', warnings, '股东增减持'),
    readDatacenterRows(ports, 'RPTA_WEB_GETHGLIST_NEW', `(DIM_SCODE="${code}")`, 4,
      'UPD', '-1', warnings, '股份回购'),
    readHotConcepts(ports, code, warnings),
    readLhbSeats(ports, code, warnings),
    readDatacenterRows(ports, 'RPT_CSDC_LIST', `(SECURITY_CODE="${code}")`, 6,
      'TRADE_DATE', '-1', warnings, '股权质押'),
  ]);
  const jbzl = rowsOf(survey['jbzl'])[0] ?? {};
  const title = text(jbzl['SECURITY_NAME_ABBR']) ?? code;
  const subtitle = [text(jbzl['SECURITY_CODE']), text(jbzl['EM2016'])].filter((one): one is string => one !== undefined).join(' · ');
  return {
    ok: true,
    asOf: ports.now(),
    data: {
      title,
      ...(subtitle === '' ? {} : { subtitle }),
      sections: [
        ...profileSections(survey, operations, shareholders, business, bonus),
        ...researchSections({
          survey: surveyRows,
          insider: insiderRows,
          buyback: buybackRows,
          concepts: conceptRows,
          seats: seatRows,
          pledge: pledgeRows,
        }),
      ],
      ...(warnings.length === 0 ? {} : { warnings }),
    },
  };
}

/** ETF 简况：基金资料，不是公司 F10。 */
async function etfProfile(symbol: EastmoneySymbol, query: DetailQuery, ports: DetailPorts): Promise<DetailResult<ProfileDocument>> {
  const warnings: string[] = [];
  const detail = await readFundRequired('FundDetailInformation', symbol.code, ports, query.locale, warnings, '基金概况');
  if (detail === undefined) {
    return { ok: false, code: 'upstream-error', message: '东财基金资料读取失败，请重试。', retryable: true };
  }
  const fund = recordOf(detail['Datas']);
  if (fund === undefined) {
    return { ok: false, code: 'not-covered', message: '东财没有这只 ETF 的基金资料。' };
  }
  const base = await readFundOptional('FundBaseTypeInformation', symbol.code, ports, query.locale, warnings, '基金净值');
  const nav = recordOf(base?.['Datas']);
  const quote = await readQuoteOptional(symbol, ports, query.locale, warnings, 'ETF 行情');
  const title = text(fund['SHORTNAME']) ?? text(fund['FULLNAME']) ?? symbol.code;
  const subtitle = [
    text(fund['FCODE']) ?? symbol.code,
    text(fund['FTYPE']),
    symbol.market === 1 ? '上交所' : '深交所',
  ].filter((one): one is string => one !== undefined).join(' · ');
  return {
    ok: true,
    asOf: quoteTimeOf(quote?.['f86']) ?? ports.now(),
    data: {
      title,
      subtitle,
      sections: fundSections(fund, nav, quote),
      ...(warnings.length === 0 ? {} : { warnings }),
    },
  };
}

/** 读一份行情快照；`what` 只进错误消息。 */
async function readQuoteData(
  symbol: EastmoneySymbol,
  ports: DetailPorts,
  what: string,
): Promise<DetailResult<Record<string, unknown>>> {
  try {
    const { status, body } = await outbound(ports)(quoteUrl(symbol), { headers: QUOTE_HEADERS });
    if (status === 404) return { ok: false, code: 'not-covered', message: `东财没有这只${what}的行情。` };
    if (status === 429) return { ok: false, code: 'rate-limited', message: '东财限速，请稍后重试。', retryable: true };
    if (status < 200 || status >= 300) {
      return { ok: false, code: 'upstream-error', message: `东财行情返回 HTTP ${status}。`, retryable: true };
    }
    const data = quoteDataOf(body);
    if (data === undefined) return { ok: false, code: 'not-covered', message: `东财没有这只${what}的行情。` };
    return { ok: true, asOf: ports.now(), data };
  } catch (error) {
    return {
      ok: false,
      code: 'upstream-error',
      message: error instanceof Error ? error.message : String(error),
      retryable: true,
    };
  }
}

/** 行情快照 → 一条报价；个股与 ETF 同一份字段，缺一档就不写。 */
function tickerOf(data: Record<string, unknown>, now: number): DetailResult<StreamTicker> {
  const last = num(data['f43']);
  const bid = num(data['f19']);
  const ask = num(data['f39']);
  if (last === undefined && bid === undefined && ask === undefined) {
    return { ok: false, code: 'not-covered', message: '东财没有返回这只标的的行情。' };
  }
  const asOf = quoteTimeOf(data['f86']) ?? now;
  const volume = num(data['f47']);
  return {
    ok: true,
    asOf,
    data: {
      ...(last === undefined ? {} : { last }),
      ...(bid === undefined || bid <= 0 ? {} : { bid }),
      ...(ask === undefined || ask <= 0 ? {} : { ask }),
      ...(num(data['f46']) === undefined ? {} : { open: num(data['f46']) }),
      ...(num(data['f44']) === undefined ? {} : { high: num(data['f44']) }),
      ...(num(data['f45']) === undefined ? {} : { low: num(data['f45']) }),
      ...(num(data['f60']) === undefined ? {} : { prevClose: num(data['f60']) }),
      ...(num(data['f170']) === undefined ? {} : { changePct: num(data['f170']) }),
      ...(volume === undefined ? {} : { baseVolume: volume * ETF_LOT }),
      ...(num(data['f48']) === undefined ? {} : { quoteVolume: num(data['f48']) }),
      timestamp: asOf,
    },
  };
}

/** 东财行情 reader：`orderbook`（只 ETF）与 `ticker`（个股 + ETF）共用。 */
export interface EastmoneyQuoteReader {
  accepts(ref: { venue: string; ticker: string }): boolean;
  depth(query: DetailQuery, ports: DetailPorts): Promise<DetailResult<DepthSnapshot>>;
  ticker(query: DetailQuery, ports: DetailPorts): Promise<DetailResult<StreamTicker>>;
}

export function eastmoneyQuoteReader(): EastmoneyQuoteReader {
  return {
    accepts: ({ venue, ticker }) => eastmoneySymbolOf(venue, ticker) !== undefined,
    async depth(query: DetailQuery, ports: DetailPorts): Promise<DetailResult<DepthSnapshot>> {
      const target = targetOf(query.venue, query.ticker);
      /*
       * 只给 ETF 提供盘口。A 股的五档是腾讯 provider 的职责：本 provider 若也认领，
       * 会变成「同一个 section 两个源」，而东财这一路在部分网络里根本连不上。
       */
      if (target === undefined || target.kind !== 'etf') {
        return { ok: false, code: 'not-covered', message: '东财详情 provider 只给场内 ETF 提供盘口。' };
      }
      const read = await readQuoteData(target.symbol, ports, 'ETF');
      if (!read.ok) return read;
      return depthOf(read.data, ports.now());
    },
    async ticker(query: DetailQuery, ports: DetailPorts): Promise<DetailResult<StreamTicker>> {
      const symbol = eastmoneySymbolOf(query.venue, query.ticker);
      if (symbol === undefined) return { ok: false, code: 'not-covered', message: '东财不提供这只标的的报价。' };
      const read = await readQuoteData(symbol, ports, '标的');
      if (!read.ok) return read;
      return tickerOf(read.data, ports.now());
    },
  };
}

/**
 * 详情场景的平面：代码段归 A 股还是场内 ETF。
 *
 * 详情认的是目标标的（tencent/sse/szse 上的代码），所以平面也只能由 ticker 判，
 * 不能读本 manifest 的 venue 市场。
 * @param ref - 目标标的。
 * @returns `stock:cn` / `etf:cn`；标的形状不认识时 undefined。
 */
export function eastmoneyDetailPlaneOf(ref: { venue: string; symbol: string }): string | undefined {
  const target = targetOf(ref.venue, ref.symbol);
  if (target === undefined) return undefined;
  return target.kind === 'stock' ? 'stock:cn' : 'etf:cn';
}

/** 东财个股新闻 + 公司 F10 + 场内 ETF 基金资料/盘口 provider。 */
export function eastmoneyDetailProvider(): DetailProvider {
  return {
    // 核心投影会按 section 重新命名(`<venue>:<section>`),这里只是直连 provider 的 id。
    id: `${SOURCE_ID}:detail`,
    label: DETAIL_LABEL,
    priority: 100,
    accepts: ({ venue, ticker }) => CN_VENUES.has(venue.toLowerCase()) && targetOf(venue, ticker) !== undefined,
    async profile(query: DetailQuery, ports: DetailPorts): Promise<DetailResult<ProfileDocument>> {
      const target = targetOf(query.venue, query.ticker);
      if (target === undefined) {
        return { ok: false, code: 'not-covered', message: '东财只提供沪深 A 股与场内 ETF 的简况。' };
      }
      return target.kind === 'stock'
        ? stockProfile(target.code, query, ports)
        : etfProfile(target.symbol, query, ports);
    },
    async news(query: DetailQuery, ports: DetailPorts): Promise<DetailResult<NewsFeed>> {
      const target = targetOf(query.venue, query.ticker);
      if (target === undefined) {
        return { ok: false, code: 'not-covered', message: '东财只提供沪深 A 股与场内 ETF 的资讯。' };
      }
      const code = target.kind === 'stock' ? target.code : target.symbol.code;
      const pageSize = Math.max(1, Math.min(20, Math.floor(query.limit ?? 20)));
      const pageIndex = Math.max(1, Number(query.cursor ?? '1') || 1);
      const inner = JSON.stringify({
        uid: '',
        keyword: code,
        type: ['cmsArticleWebOld'],
        client: 'web',
        clientType: 'web',
        clientVersion: 'curr',
        param: {
          cmsArticleWebOld: {
            searchScope: 'default',
            sort: 'default',
            pageIndex,
            pageSize,
            preTag: '',
            postTag: '',
          },
        },
      });
      const url = `${NEWS_URL}?cb=&param=${encodeURIComponent(inner)}`;
      try {
        const { status, body } = await outbound(ports)(url, {
          headers: { 'user-agent': UA, referer: 'https://so.eastmoney.com/' },
        });
        const failed = failureOf(status);
        if (failed !== undefined) return failed;
        const parsed = parseEastmoneyNews(body, ports.now());
        const nextCursor = pageIndex * pageSize < parsed.hitsTotal
          ? String(pageIndex + 1)
          : undefined;
        const newest = parsed.feed.items.length === 0
          ? ports.now()
          : Math.max(...parsed.feed.items.map((item) => item.publishedAt));
        return {
          ok: true,
          data: { items: parsed.feed.items, ...(nextCursor === undefined ? {} : { nextCursor }) },
          asOf: newest,
        };
      } catch (error) {
        return {
          ok: false,
          code: 'upstream-error',
          message: error instanceof Error ? error.message : String(error),
          retryable: true,
        };
      }
    },
  };
}
