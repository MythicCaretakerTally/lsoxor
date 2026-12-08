// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 东财的 `dataset` 面：发现页卡片与行情侧栏的横截面数据。
 *
 * 与 K 线/详情不同，这些数据**没有标的轴也没有周期**，是「某一刻的一张表」——
 * 正好是 `DatasetProvider` 的形状（`(id, params) → JSON`，宿主按 5s 地板轮询，
 * 经同一条 WS 推给页面）。卡片自己解释载荷，核心不认识下面这些字段。
 *
 * 四条约定：
 * 1. **空是空，不是故障**：上游 `data:null` / 空数组返回 `{ rows: [] }`（涨停池
 *    是 `{ count: 0, rows: [] }`），卡片的 `empty` 状态才有意义；
 * 2. **429 是限速，不是普通失败**：折成 `rate-limited`，核心据此把这次读取标成
 *    可重试的限速；混成 `upstream-error` 会让卡片每 5s 重试一次被封的接口；
 * 3. **字段缺了就丢这一行**：四个载荷里的数值字段都是必需的，用 0 顶替会把
 *    「没有这一格」画成「价格是 0」；
 * 4. **一条榜单一次请求**：榜单只取前 `limit` 名，不翻页（卡片读不完更多）。
 *
 * 测试只用 fixture，不碰网络：上游 JSON 由 `EgressPort.fetchJson` 的替身注入。
 *
 * @module dsh-invest-provider-eastmoney/host/datasets
 */

import type {
  DatasetProvider,
  DatasetReadContext,
  EgressPort,
  LocalizedText,
  QuoteBatch,
  QuoteFacet,
  QuoteRow,
  QuoteTarget,
} from 'dsh-invest';
import type { HomeCardRegistration } from 'dsh-invest-home';
import {
  BOARD_MEMBERS_DATASET,
  BREADTH_DATASET,
  DISTRIBUTION_DATASET,
  DISTRIBUTION_MARKET_SIZE,
  DISTRIBUTION_MIN_INTERVAL_MS,
  SIZE_STYLE_DATASET,
  SIZE_INDEX_SPECS,
  ETF_HOLDINGS_DATASET,
  ETF_QUOTES_DATASET,
  ETF_SORTS,
  STOCK_FUND_FLOW_DATASET,
  STOCK_OWNERSHIP_DATASET,
  STOCK_RESEARCH_DATASET,
  ST_RISK_DATASET,
  LOCKUP_DATASET,
  LHB_DATASET,
  MONITOR_DATASET,
  ANOMALY_DATASET,
  IPO_DATASET,
  HOT_RANK_DATASET,
  LIMIT_POOLS_DATASET,
  BOARD_FLOW_DATASET,
  INDUSTRY_RESEARCH_DATASET,
  CONVERTIBLE_BONDS_DATASET,
  CONVERTIBLE_QUOTES_DATASET,
  WORLD_INDICES_DATASET,
  WORLD_INDEX_SPECS,
  LPR_DATASET,
  EARNINGS_FORECAST_DATASET,
  INSTITUTION_SURVEY_DATASET,
  HOLDER_TRADES_DATASET,
  BUYBACK_DATASET,
  PLEDGE_DATASET,
  BOARD_FLOW_PERIODS,
  BOARD_FLOW_TYPES,
  STOCK_SECTORS_DATASET,
  CALENDAR_DATASET,
  CAPITAL_FLOW_DATASET,
  DATASET_CACHE_TTL_MS,
  DATASET_LIMIT_MAX,
  DATASET_LIMIT_MIN,
  DATASET_MIN_INTERVAL_MS,
  DATA_CENTER_CARD,
  DATA_CENTER_PAGE_ID,
  FLASH_DATASET,
  HEADLINES_DATASET,
  HK_MOVERS_DATASET,
  US_MOVERS_DATASET,
  HOT_SECTORS_DATASET,
  HOT_STOCKS_DATASET,
  HOTSPOTS_DATASET,
  HOTSPOT_GROUPS,
  INDEX_CONSTITUENTS_DATASET,
  INDEX_QUOTES_DATASET,
  INDEX_QUOTE_SPECS,
  LIMIT_UP_DATASET,
  MA_DATASET,
  MARGIN_TRADING_DATASET,
  MARGIN_LIMIT_MAX,
  MARGIN_LIMIT_MIN,
  MARGIN_MIN_INTERVAL_MS,
  MOVERS_DATASET,
  MOVER_SECTIONS,
  TRENDS_DATASET,
  TURNOVER_DATASET,
  TURNOVER_DEFAULT_LIMIT,
  TURNOVER_LIMIT_MAX,
  TURNOVER_LIMIT_MIN,
  TURNOVER_MIN_INTERVAL_MS,
  TURNOVER_SECIDS,
  type CalendarPayload,
  type TurnoverPayload,
  type TurnoverPoint,
  type IndexMarketStatus,
  type IndexQuote,
  type IndexQuotesPayload,
  type IndexQuoteId,
  type CalendarRow,
  type CapitalFlowPayload,
  type CapitalFlowRow,
  type EtfQuoteRow,
  type EtfQuotesPayload,
  type LockupPayload,
  type LockupRow,
  type LhbPayload,
  type LhbRow,
  type StRiskPayload,
  type StRiskRow,
  type MonitorPayload,
  type MonitorRow,
  type AnomalyPayload,
  type AnomalyRow,
  type IpoPayload,
  type IpoRow,
  type HotRankPayload,
  type HotRankRow,
  type LimitBrokenRow,
  type LimitDownRow,
  type LimitPoolsPayload,
  type BoardFlowPayload,
  type IndustryResearchPayload,
  type ConvertibleBondRow,
  type ConvertibleBondsPayload,
  type ConvertibleBondStatus,
  type ConvertibleQuotesPayload,
  type WorldIndexQuote,
  type WorldIndicesPayload,
  type WorldIndexId,
  type LprPayload,
  type LprRow,
  type EarningsForecastPayload,
  type EarningsForecastRow,
  type InstitutionSurveyPayload,
  type InstitutionSurveyRow,
  type HolderTradesPayload,
  type HolderTradeRow,
  type PledgePayload,
  type PledgeRow,
  type BuybackPayload,
  type BuybackRow,
  type ChipDistributionPayload,
  CHIP_DISTRIBUTION_DATASET,
  type BoardFlowPeriod,
  type BoardFlowRow,
  type BoardFlowType,
  type YesterdayLimitUpRow,
  type IndexTrend,
  type IndexTrendPoint,
  type HotSectorRow,
  type HotSectorsPayload,
  type OverseasMoverRow,
  type OverseasMoversPayload,
  type HotspotGroup,
  type BoardMembersPayload,
  type HotspotRow,
  type FundFlowPoint,
  type StockFundFlowPayload,
  type BlockTradeRow,
  type EtfHoldingsPayload,
  type DividendRow,
  type DragonTigerRow,
  type HolderRow,
  type MarginRow,
  type OwnershipSection,
  type StockOwnershipPayload,
  type StockResearchPayload,
  type StockSectorsPayload,
  type IndexConstituent,
  type IndexConstituentsPayload,
  type HotspotsPayload,
  type HotStockRow,
  type HotStocksPayload,
  type LimitUpPayload,
  type LimitUpRow,
  type MaPayload,
  type MaRow,
  type MarginTradingPayload,
  type MarginTradingRow,
  type MarketBreadth,
  type DistributionPayload,
  type SizeStylePayload,
  type MoverRow,
  type MoverSection,
  type MoversPayload,
  type NewsItem,
  type NewsPayload,
  type TrendsPayload,
} from '../shared/datasets.ts';
import { CATALOG_HOSTS, CATALOG_UT, instrumentTargetOf, KLINE_BASE, KLINE_UT, venueOfCode } from '../shared/descriptor.ts';
import { SYMBOL_TRENDS_DATASET, type SymbolTrendPayload } from '../shared/trends.ts';
import { classifyFeedError, FeedError } from './errors.ts';
import { EASTMONEY_REFERER, getJson, UA, WSCN_REFERER } from './http.ts';
import { classifyPacing, pacedFetchJson } from './pacing.ts';
import { parseEastmoneyKline } from './facets.ts';
import { marketOfVenue } from './symbol.ts';
import { numberOf, textOf } from './parse.ts';
import { computeChips, type ChipBar } from './chips.ts';
import { fetchSymbolTrend } from './trends.ts';

/** 榜单端点（与 K 线的 `push2his` 不是同一个主机）。 */
const CLIST_PATH = '/api/qt/clist/get';

/** 榜单/成分的另一种端点：`spt=11` 是指数成分。 */
const SLIST_PATH = '/api/qt/slist/get';

/** 涨停池端点（`push2ex`，与 clist 又是不同主机）。 */
const ZT_BASE = 'https://push2ex.eastmoney.com';

/** 研报端点（`reportapi`，与行情/资讯不同主机）。 */
const REPORT_BASE = 'https://reportapi.eastmoney.com';

/** 数据中心（龙虎榜/两融/股东/分红/大宗）。 */
const DATACENTER_BASE = 'https://datacenter-web.eastmoney.com';

/** 天天基金 F10（ETF 持仓）。 */
const FUND_BASE = 'https://fundf10.eastmoney.com';

/** 交易所重点监控名单（东财 App 的静态 JSON，不分页）。 */
const MONITOR_URL = 'https://mobappconfig.securities.eastmoney.com/emcfg/stock_monitor.json';

/** 严重异常波动（异动池）。 */
const ANOMALY_URL = 'https://dycalchis.eastmoney.com/price-anomaly/list';

/**
 * 异动接口的固定公共参数。
 *
 * 缺 `team` 时上游回 `{"result":1001,"msg":"unknow team"}` —— 200 + 业务错误码，
 * 不校验就会把它当成「今天没有异动」。
 */
const ANOMALY_PARAMS = 'team=h5&product=EastMoney&client=WAP&version=9001&name=WAP&user=123';

/** 人气榜（emappdata，POST）。 */
const HOT_RANK_URL = 'https://emappdata.eastmoney.com/stockrank/getAllCurrentList';

/** 人气榜的公开 appId；缺它回 `data: null`。 */
const HOT_RANK_BODY = { appId: 'appId01', globalId: '786e4c21-70dc-435a-93bb-38' } as const;

/** 涨停池的公开令牌；缺它接口回 `data: null`。 */
const ZT_UT = '7eea3edcaed734bea9cbfc24409ed989';

/** 沪深京 A 股（不含 B 股、基金、指数）。 */
const FS_A_SHARES = 'm:0+t:6,m:0+t:80,m:1+t:2,m:1+t:23,m:0+t:81+s:2048';

/** 行业板块。 */
const FS_INDUSTRY = 'm:90+t:2';

/**
 * 场内 ETF：`CATALOG_FS` 里的沪市/深市 ETF 两段。
 *
 * 另外两段（`MK0022` / `MK0024`）是 LOF，不是 ETF；混进来会让「ETF 榜」出现 LOF。
 */
const FS_ETF = 'b:MK0021,b:MK0023';

/**
 * 沪深可转债（`MK0354` 沪、`MK0355` 深）。
 *
 * 与 ETF 的 `fs` 同一条 `clist` 接口；码值由东财行情页的可转债板块给出，首次
 * 实现时需联网复核一次（东财 push2 在本机不可达，未能实测）。
 */
const FS_CONVERTIBLE = 'b:MK0354,b:MK0355';

/** 各 dataset 的缺省行数（与首页 seed 里写的参数一致）。 */
const DEFAULT_STOCKS_LIMIT = 20;
const DEFAULT_SECTORS_LIMIT = 12;
const DEFAULT_LIMIT_UP_LIMIT = 20;
const DEFAULT_ETF_LIMIT = 20;

export type { DatasetFailureCode } from './errors.ts';

/** 6 位股票代码（板块代码是 `BKxxxx`，不走这里）。 */
function tickerOf(value: unknown): string | undefined {
  const text = typeof value === 'number' ? String(value) : textOf(value);
  return text !== undefined && /^\d{6}$/.test(text) ? text : undefined;
}

/**
 * 榜单的行集合。
 *
 * 上游偶尔把 `diff` 给成 `{ "0": {...}, "1": {...} }`；按键序就是排名序。
 * @param value - `data.diff` / `data.pool`。
 * @returns 行对象数组；不是行集合时为 undefined。
 */
function rowsOf(value: unknown): Record<string, unknown>[] | undefined {
  if (Array.isArray(value)) {
    return value.filter((one): one is Record<string, unknown> =>
      typeof one === 'object' && one !== null && !Array.isArray(one));
  }
  if (typeof value === 'object' && value !== null) {
    return Object.values(value).filter((one): one is Record<string, unknown> =>
      typeof one === 'object' && one !== null && !Array.isArray(one));
  }
  return undefined;
}

/**
 * 读 `limit`：夹到 1–100；不是数就退回缺省。
 * @param params - 调用方参数。
 * @param fallback - 缺省行数。
 * @returns 1–100 的整数。
 */
function limitOf(params: DatasetReadContext['params'], fallback: number): number {
  const raw = params['limit'];
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback;
  return Math.min(DATASET_LIMIT_MAX, Math.max(DATASET_LIMIT_MIN, Math.floor(raw)));
}

/** 北京时间的今天（`YYYY-MM-DD`）；交易所按这个时区算「今天」。 */
export function shanghaiToday(now: number = Date.now()): string {
  return new Date(now + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/**
 * 标的参数：主名 `ticker`，另收 `symbol` / `code`。
 *
 * 三个名字在调用方那边都见得到（agent 的动作、详情页、卡片），主名只写一个；
 * 别名收进来是因为写错一个字的表现是「订阅了另一份数据」，不是报错。
 * @param params - dataset 参数。
 * @returns 非空代码；都没有时 undefined。
 */
function tickerParamOf(params: DatasetReadContext['params']): string | undefined {
  for (const key of ['ticker', 'symbol', 'code'] as const) {
    const text = textOf(params[key]);
    if (text !== undefined) return text;
  }
  return undefined;
}

/**
 * 读涨停池的 `date`；缺省是北京时间今天。
 * @param params - 调用方参数。
 * @param now - 当前时刻（测试注入）。
 * @returns `YYYY-MM-DD`。
 */
function dateOf(params: DatasetReadContext['params'], now: number): string {
  const raw = params['date'];
  if (raw === undefined) return shanghaiToday(now);
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    throw new FeedError('bad-args', 'date 必须是 YYYY-MM-DD。');
  }
  return raw;
}

/**
 * 哪些失败值得换镜像主机重试。
 *
 * 判据只有一条：**换一台主机拿到的还是不是同一份答案**。
 *
 * - 网络层失败与 5xx：换一台是唯一的办法，也是镜像存在的理由；
 * - 响应结构错误（`getJson` 的「返回的不是 JSON 对象」，没有 `status`；或 2xx 下的
 *   同类错误）：主站经本机代理时会回 **200 + 空/非 JSON body**，这正是线上 A 股的
 *   breadth/movers/capital-flow/hotspots 全红、而 `84.push2` 明明可用的原因。
 *   镜像回的是同一份数据，主站回 200 垃圾时换一台是安全的；
 * - 429 与 4xx：换主机也一样 —— 限速按主机算，参数/接口错误不会因主机而变，
 *   所以这两类必须原样上抛（429 还要保留 `rate-limited` 语义）。
 *
 * 每个镜像仍然最多试一次（调用方按 `CATALOG_HOSTS` 循环）。
 * @param error - `getJson` 抛出的错误。
 * @returns 该不该试下一台主机。
 */
function isMirrorRetryable(error: unknown): boolean {
  if (!(error instanceof FeedError) || error.code !== 'upstream-error') return false;
  if (error.transport) return true;
  // 结构错误没有 status：主站回 200 却不是 JSON 时就是这一支。
  if (error.status === undefined) return true;
  return error.status >= 500 || (error.status >= 200 && error.status < 300);
}

/**
 * 按主机顺序试 `clist`：主站在部分网络下会连接失败，编号镜像回的是同一份数据。
 *
 * 每次读仍然只发一次成功请求；重试只发生在网络层/5xx/响应结构错误，429 与 4xx 不重试。
 * @param port - 出站面。
 * @param query - 不含 `ut` 的查询串。
 * @param what - 诊断用的动作名。
 * @returns 第一份可用的响应体。
 */
async function getClist(
  port: EgressPort,
  query: string,
  what: string,
): Promise<Record<string, unknown>> {
  let lastError: FeedError | undefined;
  for (const host of CATALOG_HOSTS) {
    try {
      return await getJson(port, `${host}${CLIST_PATH}?${query}&ut=${CATALOG_UT}`, what);
    } catch (error) {
      if (!isMirrorRetryable(error)) throw error;
      lastError = error instanceof FeedError ? error : new FeedError('upstream-error', `${what}请求失败。`, { transport: true });
    }
  }
  throw lastError ?? new FeedError('upstream-error', `${what}没有可用主机。`);
}

/** `slist` 的读取（与 `clist` 同源、不同路径）。 */
async function getSlist(
  port: EgressPort,
  query: string,
  what: string,
): Promise<Record<string, unknown>> {
  let lastError: FeedError | undefined;
  for (const host of CATALOG_HOSTS) {
    try {
      return await getJson(port, `${host}${SLIST_PATH}?${query}`, what);
    } catch (error) {
      if (!isMirrorRetryable(error)) throw error;
      lastError = error instanceof FeedError
        ? error
        : new FeedError('upstream-error', `${what}请求失败。`, { transport: true });
    }
  }
  throw lastError ?? new FeedError('upstream-error', `${what}没有可用主机。`);
}

/**
 * 一段数据的抓取结果。
 *
 * `datacenter` 的失败只折成这一段的 error；调用方用 `Promise.all` 并行，单段
 * 失败不会让整个 tab 变成错误页。
 */
async function sectionOf<T>(
  request: Promise<Record<string, unknown>[]>,
  map: (row: Record<string, unknown>) => T | undefined,
): Promise<OwnershipSection<T>> {
  try {
    const raw = await request;
    const rows: T[] = [];
    for (const row of raw) {
      const one = map(row);
      if (one !== undefined) rows.push(one);
    }
    return rows.length === 0
      ? { status: 'empty', rows: [] }
      : { status: 'ready', rows };
  } catch (error) {
    return {
      status: 'error',
      rows: [],
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * 读一份 JSON 数组（监控名单是顶层数组；`getJson` 只收对象）。
 * @param port - 出站面。
 * @param url - 完整 URL。
 * @param what - 诊断用的动作名。
 * @returns 数组元素（非对象元素由调用方跳过）。
 */
async function getJsonArray(port: EgressPort, url: string, what: string): Promise<readonly unknown[]> {
  const body = await requestJson(port, url, { headers: { 'user-agent': UA, referer: EASTMONEY_REFERER } }, what);
  if (!Array.isArray(body)) throw new FeedError('upstream-error', `${what}返回的不是数组。`);
  return body;
}

/** POST 一份 JSON 并读回对象（人气榜只吃 POST）。 */
async function postJson(
  port: EgressPort,
  url: string,
  payload: unknown,
  what: string,
): Promise<Record<string, unknown>> {
  const body = await requestJson(port, url, {
    method: 'POST',
    headers: {
      'user-agent': UA,
      referer: EASTMONEY_REFERER,
      'content-type': 'application/json',
    },
    body: JSON.stringify(payload),
  }, what);
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new FeedError('upstream-error', `${what}返回的不是 JSON 对象。`);
  }
  return body as Record<string, unknown>;
}

/** 一次出站 + 状态码分类；`getJson` / `getJsonArray` / `postJson` 共用。 */
async function requestJson(
  port: EgressPort,
  url: string,
  init: { readonly method?: string; readonly headers?: Readonly<Record<string, string>>; readonly body?: string },
  what: string,
): Promise<unknown> {
  let response: { readonly status: number; readonly body: unknown };
  try {
    response = await pacedFetchJson(port, url, init);
  } catch (error) {
    if (classifyPacing(error) !== undefined) throw error;
    throw new FeedError(
      'upstream-error',
      `${what}被上游拒绝连接（东财行情接口，多为限流/风控，稍后自动重试）：${error instanceof Error ? error.message : String(error)}`,
      { transport: true },
    );
  }
  if (response.status === 429) {
    throw new FeedError('rate-limited', `${what}被上游限速（HTTP 429）。`, { status: response.status });
  }
  if (response.status < 200 || response.status >= 300) {
    throw new FeedError('upstream-error', `${what}返回 HTTP ${response.status}。`, { status: response.status });
  }
  return response.body;
}

/** 东财数据中心的一页：行 + 上游自报总数（卡片要「共 N 条」时用它）。 */
async function datacenterPage(
  port: EgressPort,
  reportName: string,
  filter: string,
  pageSize: number,
  sortColumns: string,
  sortTypes = '-1',
): Promise<{ rows: Record<string, unknown>[]; count?: number }> {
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
  const body = await getJson(
    port,
    `${DATACENTER_BASE}/api/data/v1/get?${query.toString()}`,
    `东财 ${reportName}`,
    'https://data.eastmoney.com/',
  );
  if (body['success'] === false) {
    // 9201 = 「返回数据为空」：这个筛选条件确实没有数据（茅台没有调研、某日没有龙虎榜），
    // 与「报表名/字段改了就报别的码」必须分开 —— 否则界面会把「没有」画成「源坏了」。
    if (body['code'] === 9201) return { rows: [], count: 0 };
    throw new FeedError('upstream-error',
      `东财 ${reportName} 返回失败：${String(body['message'] ?? '')}`);
  }
  const result = body['result'];
  if (result === null || result === undefined) return { rows: [] };
  if (typeof result !== 'object' || Array.isArray(result)) {
    throw new FeedError('upstream-error', `东财 ${reportName} result 不是对象。`);
  }
  const record = result as Record<string, unknown>;
  const data = record['data'];
  const rawCount = record['count'];
  const count = typeof rawCount === 'number' && Number.isFinite(rawCount) && rawCount >= 0
    ? rawCount
    : undefined;
  if (data === null || data === undefined) return { rows: [], ...(count === undefined ? {} : { count }) };
  if (!Array.isArray(data)) {
    throw new FeedError('upstream-error', `东财 ${reportName} data 不是数组。`);
  }
  const rows = data.filter((one): one is Record<string, unknown> =>
    typeof one === 'object' && one !== null && !Array.isArray(one));
  return { rows, ...(count === undefined ? {} : { count }) };
}

/** 东财数据中心查询；空结果返回 []，结构坏抛。 */
async function datacenter(
  port: EgressPort,
  reportName: string,
  filter: string,
  pageSize: number,
  sortColumns: string,
): Promise<Record<string, unknown>[]> {
  return (await datacenterPage(port, reportName, filter, pageSize, sortColumns)).rows;
}

/** 日期：`YYYY-MM-DD 00:00:00` / `YYYY-MM-DD`。 */
function dateTextOf(value: unknown): string | undefined {
  const text = textOf(value);
  return text === undefined ? undefined : text.slice(0, 10);
}

/**
 * 最近一个有龙虎榜的交易日。
 *
 * 榜单按自然日发布，周末/节假日没有；用「按交易日倒序取 1 行」问上游，比本地推算
 * 交易日可靠（本地只有 K 线用的节假日表，不带临时休市）。
 * @param port - 出站面。
 * @returns `YYYY-MM-DD`。
 */
async function latestBillboardDate(port: EgressPort): Promise<string> {
  const { rows } = await datacenterPage(port, 'RPT_DAILYBILLBOARD_DETAILSNEW', '', 1, 'TRADE_DATE', '-1');
  const day = rows[0] === undefined ? undefined : dateTextOf(rows[0]['TRADE_DATE']);
  if (day === undefined) {
    throw new FeedError('upstream-error', '东财龙虎榜没有可用的交易日，接口可能已变。');
  }
  return day;
}

/** 个股 `venue` + 6 位代码 → 东财 secid；只认沪深京股票。 */
function secidOfStock(venue: string, ticker: string): string | undefined {
  /*
   * 交易面的标的可能来自别的 venue（`tencent:600519`、`sse:510050`）。交易所轴
   * 由**东财自己的代码段规则**认（`venueOfCode`），不需要调用方先拼一个
   * `eastmoney.sh.stock` 出来 —— 那是把映射责任推给了没有这份知识的调用方。
   */
  const match = /^(?:sh|sz|bj)?(\d{6})$/i.exec(ticker.trim());
  if (match === null) return undefined;
  const code = match[1]!;
  if (venue.includes('.sz.') || venue.includes('.bj.')) return `0.${code}`;
  if (venue.includes('.sh.')) return `1.${code}`;
  const resolved = venueOfCode(ticker.trim()) ?? venueOfCode(code);
  if (resolved === undefined) return undefined;
  return resolved.includes('.sh.') ? `1.${code}` : `0.${code}`;
}

/**
 * `slist` 的成分行。
 *
 * `data:null` 是「这个代码不被覆盖」，抛 `not-covered`（让多来源回退继续）；
 * 只有 `data.total === 0` 才是合法空表。
 * @param body - 响应根对象。
 * @param what - 诊断名。
 * @returns 成分行。
 */
function parseSlistConstituents(
  body: Record<string, unknown>,
  what: string,
): IndexConstituent[] {
  const data = body['data'];
  if (data === null || data === undefined) {
    throw new FeedError('not-covered', `${what}没有返回成分表（可能不覆盖这个代码）。`);
  }
  if (typeof data !== 'object' || Array.isArray(data)) {
    throw new FeedError('upstream-error', `${what} data 不是对象。`);
  }
  const record = data as Record<string, unknown>;
  const rows = rowsOf(record['diff']);
  if (rows === undefined) {
    throw new FeedError('upstream-error', `${what}缺少 diff 数组。`);
  }
  const out: IndexConstituent[] = [];
  for (const row of rows) {
    const code = tickerOf(row['f12']);
    const name = textOf(row['f14']);
    if (code === undefined || name === undefined) continue;
    const market = numberOf(row['f13']);
    out.push({ code, name, ...(market === 0 || market === 1 ? { market } : {}) });
  }
  return out;
}

/**
 * `data` 字段：缺席/null 是「上游没有这份数据」，不是故障。
 * @param body - 响应根对象。
 * @param what - 诊断用的动作名（不含 URL）。
 * @returns 数据对象；null 表示没有。
 */
function dataOf(body: Record<string, unknown>, what: string): Record<string, unknown> | undefined {
  const data = body['data'];
  if (data === undefined || data === null) return undefined;
  if (typeof data !== 'object' || Array.isArray(data)) {
    throw new FeedError('upstream-error', `${what}的 data 不是对象，接口可能已变。`);
  }
  return data as Record<string, unknown>;
}

/**
 * 榜单行：缺席/null 是空表；不是行集合时抛（结构变了不能假装「今天没有」）。
 * @param data - `data` 对象。
 * @param key - `diff` / `pool`。
 * @param what - 诊断用的动作名。
 * @returns 行对象数组。
 */
function rankRowsOf(
  data: Record<string, unknown> | undefined,
  key: 'diff' | 'pool',
  what: string,
): Record<string, unknown>[] {
  const raw = data?.[key];
  if (raw === undefined || raw === null) {
    /*
     * 上游自报还有行（`tc` / `total` > 0）却找不到行集合：这是结构变了，不是
     * 「今天没有」。返回空表会让卡片永远停在 empty，比报错更难诊断。
     */
    const claimed = countOf(data, 0);
    if (claimed > 0) {
      throw new FeedError('upstream-error', `${what}声称有 ${claimed} 行，但没有 ${key}，接口可能已变。`);
    }
    return [];
  }
  const rows = rowsOf(raw);
  if (rows === undefined) {
    throw new FeedError('upstream-error', `${what}的 ${key} 不是行集合，接口可能已变。`);
  }
  return rows;
}

/** 把 clist 的行映射成热门股票载荷；缺任一必需字段的行丢掉。 */
function parseHotStocks(body: Record<string, unknown>): HotStocksPayload {
  const rows: HotStockRow[] = [];
  for (const row of rankRowsOf(dataOf(body, '东财涨幅榜'), 'diff', '东财涨幅榜')) {
    const ticker = tickerOf(row['f12']);
    const name = textOf(row['f14']);
    const price = numberOf(row['f2']);
    const changePct = numberOf(row['f3']);
    const turnover = numberOf(row['f6']);
    if (ticker === undefined || name === undefined) continue;
    if (price === undefined || changePct === undefined || turnover === undefined) continue;
    rows.push({ ticker, target: instrumentTargetOf(ticker), name, price, changePct, turnover });
  }
  return { rows };
}

/** 把 clist 的板块行映射成热门板块载荷；`leader` 可缺。 */
function parseHotSectors(body: Record<string, unknown>): HotSectorsPayload {
  const rows: HotSectorRow[] = [];
  for (const row of rankRowsOf(dataOf(body, '东财行业板块'), 'diff', '东财行业板块')) {
    const code = textOf(row['f12']);
    const name = textOf(row['f14']);
    const changePct = numberOf(row['f3']);
    if (code === undefined || name === undefined || changePct === undefined) continue;
    const leader = textOf(row['f128']);
    const inflow = numberOf(row['f62']);
    rows.push({
      code,
      ...(/^BK\d{4}$/i.test(code) ? { target: { venue: 'eastmoney.board', ticker: code.toUpperCase() } } : {}),
      name,
      changePct,
      ...(leader === undefined ? {} : { leader }),
      ...(inflow === undefined ? {} : { inflow }),
    });
  }
  return { rows };
}

/**
 * 涨停池的封板时间：上游给的是「时分的整数」（`92500`），不是时间戳。
 * @param value - `fbt` / `lbt`。
 * @returns `HH:MM:SS`；给不出时 undefined。
 */
function sealTimeOf(value: unknown): string | undefined {
  const number = numberOf(value);
  if (number === undefined || !Number.isInteger(number) || number < 0) return undefined;
  const text = String(number).padStart(6, '0');
  return `${text.slice(0, 2)}:${text.slice(2, 4)}:${text.slice(4, 6)}`;
}

/** 把涨停池的行映射成载荷；价格上游是「元×1000」，涨跌幅已是百分数。 */
function parseLimitUp(body: Record<string, unknown>): LimitUpPayload {
  const data = dataOf(body, '东财涨停池');
  const rows: LimitUpRow[] = [];
  for (const row of rankRowsOf(data, 'pool', '东财涨停池')) {
    const ticker = tickerOf(row['c']);
    const name = textOf(row['n']);
    const scaled = numberOf(row['p']);
    const changePct = numberOf(row['zdp']);
    if (ticker === undefined || name === undefined) continue;
    if (scaled === undefined || changePct === undefined) continue;
    // 连板数：`lbc` 是「连续几板」；只有 `zttj` 时退到它的 `ct`（N 天 M 板里的 M）。
    const tally = row['zttj'];
    const tallyBoards = typeof tally === 'object' && tally !== null
      ? numberOf((tally as Record<string, unknown>)['ct'])
      : undefined;
    const streak = numberOf(row['lbc']) ?? tallyBoards;
    // 首次封板时间；老数据里偶尔只有最后封板时间，那就退到 lbt。
    const time = sealTimeOf(row['fbt']) ?? sealTimeOf(row['lbt']);
    // 东财把行业板块名同时当作「涨停原因」；两个字段的值因此相同，语义不同。
    const industry = textOf(row['hybk']);
    rows.push({
      ticker,
      target: instrumentTargetOf(ticker),
      name,
      price: scaled / 1000,
      changePct,
      ...(streak === undefined ? {} : { streak }),
      ...(time === undefined ? {} : { time }),
      ...(industry === undefined ? {} : { reason: industry, industry }),
    });
  }
  return { count: countOf(data, rows.length), rows };
}

/**
 * 涨停池总数。
 *
 * `data.tc` 是东财自己的「池里一共多少只」（`pool` 只是本次 `pagesize` 那一段）；
 * 缺它时才退回 `data.total`（clist 口径），再不行才是返回行数。
 * @param data - `data` 对象。
 * @param fallback - 返回行数。
 * @returns 非负整数。
 */
function countOf(data: Record<string, unknown> | undefined, fallback: number): number {
  if (data === undefined) return fallback;
  for (const key of ['tc', 'total'] as const) {
    const total = numberOf(data[key]);
    if (total !== undefined && Number.isInteger(total) && total >= 0) return total;
  }
  return fallback;
}


/** 涨跌家数端点（`ulist`，与 `clist` 同主机）。 */
const ULIST_PATH = '/api/qt/ulist.np/get';

/** 概念板块。 */
const FS_CONCEPT = 'm:90+t:3';

/** 资讯端点（与行情主机不同）。 */
const NEWS_BASE = 'https://newsapi.eastmoney.com';

/** 各榜单的缺省行数/上限（侧栏与卡片读得完的量级）。 */
const DEFAULT_MOVERS_LIMIT = 5;
const MOVERS_LIMIT_MAX = 20;
const DEFAULT_HOTSPOTS_LIMIT = 5;
const HOTSPOTS_LIMIT_MAX = 20;
const DEFAULT_CAPITAL_FLOW_LIMIT = 20;
const DEFAULT_CALENDAR_LIMIT = 20;
const DEFAULT_HEADLINES_LIMIT = 10;
const HEADLINES_LIMIT_MAX = 20;
const DEFAULT_FLASH_LIMIT = 30;
const FLASH_LIMIT_MAX = 100;

/** 既有实现的轮询节奏：涨跌家数/排行 30s，板块热点/资讯/日历 60s。 */
const MOVERS_MIN_INTERVAL_MS = 30_000;
const HOTSPOTS_MIN_INTERVAL_MS = 60_000;
const NEWS_MIN_INTERVAL_MS = 60_000;

/**
 * 财经日历的轮询节奏。上游是第三方公开接口、没有配额承诺，日历一天只变几次，
 * 5s 轮询纯属浪费；60s 与板块热点/资讯同一档，也高于核心的 5s 地板。
 */
const CALENDAR_MIN_INTERVAL_MS = 60_000;

/** 非负整数（涨跌家数）。 */
function nonNegativeInteger(value: unknown): number | undefined {
  const numeric = numberOf(value);
  return numeric !== undefined && Number.isInteger(numeric) && numeric >= 0 ? numeric : undefined;
}

/**
 * 按主机顺序试 `ulist`；与 `getClist` 同一条退避纪律。
 * @param port - 出站面。
 * @param query - 不含 `ut` 的查询串。
 * @param what - 诊断用的动作名。
 * @returns 第一份可用的响应体。
 */
async function getUlist(
  port: EgressPort,
  query: string,
  what: string,
): Promise<Record<string, unknown>> {
  let lastError: FeedError | undefined;
  for (const host of CATALOG_HOSTS) {
    try {
      return await getJson(port, `${host}${ULIST_PATH}?${query}&ut=${CATALOG_UT}`, what);
    } catch (error) {
      if (!isMirrorRetryable(error)) throw error;
      lastError = error instanceof FeedError ? error : new FeedError('upstream-error', `${what}请求失败。`, { transport: true });
    }
  }
  throw lastError ?? new FeedError('upstream-error', `${what}没有可用主机。`);
}

/**
 * 读一份文本响应（资讯端点回的是 `var ajaxResult={…}`，不是 JSON 对象）。
 * @param port - 出站面。
 * @param url - 完整 URL。
 * @param what - 诊断用的动作名。
 * @returns 响应文本。
 */
async function getText(
  port: EgressPort,
  url: string,
  what: string,
  referer: string = 'https://finance.eastmoney.com/',
): Promise<string> {
  let response: { readonly status: number; readonly body: unknown };
  try {
    response = await pacedFetchJson(port, url, {
      headers: { 'user-agent': UA, referer },
    });
  } catch (error) {
    if (classifyPacing(error) !== undefined) throw error;
    throw new FeedError(
      'upstream-error',
      `${what}被上游拒绝连接（东财行情接口，多为限流/风控，稍后自动重试）：${error instanceof Error ? error.message : String(error)}`,
      { transport: true },
    );
  }
  if (response.status === 429) {
    throw new FeedError('rate-limited', `${what}被上游限速（HTTP 429）。`, { status: response.status });
  }
  if (response.status < 200 || response.status >= 300) {
    throw new FeedError('upstream-error', `${what}返回 HTTP ${response.status}。`, { status: response.status });
  }
  if (typeof response.body !== 'string') {
    throw new FeedError('upstream-error', `${what}返回的不是文本。`);
  }
  return response.body;
}

/**
 * 解 `var ajaxResult={…}`。
 *
 * 截取第一个 `{` 到最后一个 `}`：前端还会在末尾追加分号；按 JSON.parse 整段会红。
 * @param text - 上游文本。
 * @param what - 诊断用的动作名。
 * @returns 根对象。
 */
function parseAjaxResult(text: string, what: string): Record<string, unknown> {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) {
    throw new FeedError('upstream-error', `${what}响应里没有 JSON 对象，接口可能已变。`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new FeedError('upstream-error', `${what}响应不是合法 JSON，接口可能已变。`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new FeedError('upstream-error', `${what}响应不是 JSON 对象。`);
  }
  return parsed as Record<string, unknown>;
}

/**
 * 财经日历上游：华尔街见闻的公开宏观日历。
 *
 * `eastmoney:calendar` 是首页 seed 的卡片 id（卡片由本包交付），不是上游主机；
 * 数据本身来自华尔街见闻的 `macrodatas`。东财自己的「财经日历」页只有会议/事件名，
 * 没有公布值/预期/重要度，满足不了卡片契约。
 *
 * 这是一个**第三方公开接口**：没有 SLA、没有配额承诺，使用前请自行确认服务条款；
 * 卡片与详情底部都标注数据来源（不是东财）。上游目前也只有一个公开主机，
 * `calendarHosts` 只是把「可重试的失败（网络/5xx/响应结构错误）才换下一台」的降级接缝
 * 留给以后加镜像。
 */
const CALENDAR_BASE = 'https://api-one-wscn.awtmt.com';

/** 宏观日历路径。 */
const CALENDAR_PATH = '/apiv1/finance/macrodatas';

/**
 * 主机候选；主站在前、镜像在后。
 *
 * 上游今天只有一个公开主机，生产没有第二台可退 —— 这是**已知的单点**，不是假装的
 * 双活。循环保留是因为降级接缝已由测试（注入镜像）钉住，以后加镜像只补数组。
 */
const CALENDAR_HOSTS = [CALENDAR_BASE] as const;

/**
 * 日历窗口：北京时间今天起 7 天（含今天）。上游单次最多允许一周。
 *
 * 窗口从今天 00:00 而不是「现在」开始：全天事件（会议/央行讲话）上游就是当天
 * 00:00 的戳，从「现在」开始取会把它们漏掉。返回前再按当前时刻过滤掉已发布的条目。
 */
const CALENDAR_WINDOW_DAYS = 7;

/**
 * unix 秒 → 北京时间日期与时刻。
 * @param seconds - 上游 `public_date`（秒，> 0）。
 * @returns `date`（`YYYY-MM-DD`）、`time`（`HH:MM`）与是否全天（北京时间 00:00）。
 */
function shanghaiStamp(seconds: number): { readonly date: string; readonly time: string; readonly allDay: boolean } {
  const iso = new Date(seconds * 1000 + 8 * 60 * 60 * 1000).toISOString();
  const time = iso.slice(11, 16);
  return { date: iso.slice(0, 10), time, allDay: time === '00:00' };
}

/**
 * 上游重要度：1–4 的整数；上游偶发字符串（`"2"`），用 `numberOf` 收成数字。
 * @param value - `importance`。
 * @returns 合法值；否则 undefined。
 */
function importanceOf(value: unknown): 1 | 2 | 3 | 4 | undefined {
  const numeric = numberOf(value);
  if (numeric === undefined || !Number.isInteger(numeric)) return undefined;
  if (numeric < 1 || numeric > 4) return undefined;
  return numeric as 1 | 2 | 3 | 4;
}

/**
 * 日历里的展示值：字符串原样（去空白），数字转成字符串，其余（空串/null）当缺失。
 *
 * 上游把单位放在独立的 `unit` 里（`%`、`亿日元`、`万人`），这里直接拼在值后面：
 * 卡片画的就是「预期 13.5%」，而不是一个不知道单位的「13.5」。空单位不拼。
 * @param value - `actual` / `forecast` / `previous`。
 * @param unit - 上游 `unit`。
 * @returns 展示文本；缺失时 undefined。
 */
function calendarValueOf(value: unknown, unit: string | undefined): string | undefined {
  const text = typeof value === 'number' && Number.isFinite(value) ? String(value) : textOf(value);
  if (text === undefined) return undefined;
  return unit === undefined ? text : `${text}${unit}`;
}

/**
 * 按主机顺序读宏观日历；与 `getClist` 同一条退避纪律。
 * @param port - 出站面。
 * @param hosts - 主机候选。
 * @param begin - 窗口起点（unix 秒）。
 * @param end - 窗口终点（unix 秒）。
 * @param what - 诊断用的动作名。
 * @returns 第一份可用的响应体。
 */
async function getCalendar(
  port: EgressPort,
  hosts: readonly string[],
  begin: number,
  end: number,
  what: string,
): Promise<Record<string, unknown>> {
  const query = `start=${begin}&end=${end}`;
  let lastError: FeedError | undefined;
  for (const host of hosts) {
    try {
      return await getJson(port, `${host}${CALENDAR_PATH}?${query}`, what, WSCN_REFERER);
    } catch (error) {
      if (!isMirrorRetryable(error)) throw error;
      lastError = error instanceof FeedError
        ? error
        : new FeedError('upstream-error', `${what}请求失败。`, { transport: true });
    }
  }
  throw lastError ?? new FeedError('upstream-error', `${what}没有可用主机。`);
}

/**
 * 把 `items` 映射成日历载荷：坏行丢掉（缺发布时间/标题、重要度越界、窗口外、已发布、
 * 重复 id），按发布时间升序，再按 `limit` 截断。
 *
 * 「已发布」的判据是 `public_date < now`；**全天事件**（北京时间 00:00）例外：它在
 * 当天结束前都算未发布，否则今天 00:00 的会议一过零点就被当成已发布删掉。全天事件
 * 不输出 `time`（见 `CalendarRow`）。
 *
 * `items: null` 是「上游明确没有条目」→ 空表；**缺 `items` 键**才是结构变了 → 错误。
 * 空数组同样是空表。`public_date` 为 0/负数不是可排序的时间（上游正常值都是真实秒），
 * 按坏行丢掉，而不是当成 1970 年掉进「窗口外」。
 * @param body - 响应根对象。
 * @param firstDate - 窗口第一天（`YYYY-MM-DD`，北京时间）。
 * @param lastDate - 窗口最后一天（`YYYY-MM-DD`，北京时间）。
 * @param limit - 最多返回多少行（已夹到 1–100）。
 * @param now - 当前时刻（毫秒）。
 * @returns 稳定载荷。
 */
function parseCalendar(
  body: Record<string, unknown>,
  firstDate: string,
  lastDate: string,
  limit: number,
  now: number,
): CalendarPayload {
  const code = numberOf(body['code']);
  if (code !== 20000) {
    throw new FeedError('upstream-error', `华尔街见闻宏观日历返回 code=${String(body['code'])}，接口可能已变。`);
  }
  const data = body['data'];
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new FeedError('upstream-error', '华尔街见闻宏观日历缺少 data，接口可能已变。');
  }
  const dataRecord = data as Record<string, unknown>;
  if (!('items' in dataRecord)) {
    throw new FeedError('upstream-error', '华尔街见闻宏观日历缺少 items，接口可能已变。');
  }
  const items = dataRecord['items'];
  if (items === null) return { rows: [] };
  if (!Array.isArray(items)) {
    throw new FeedError('upstream-error', '华尔街见闻宏观日历的 items 不是数组，接口可能已变。');
  }

  const nowSeconds = now / 1000;
  const today = shanghaiToday(now);
  const seen = new Set<number>();
  const rows: Array<CalendarRow & { readonly sort: number }> = [];
  for (const raw of items) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue;
    const item = raw as Record<string, unknown>;
    const stamp = numberOf(item['public_date']);
    const event = textOf(item['title']);
    if (stamp === undefined || stamp <= 0 || event === undefined) continue;
    const when = shanghaiStamp(stamp);
    if (when.date < firstDate || when.date > lastDate) continue;
    // 已发布的不返回；全天事件按「日期 >= 今天」保留（00:00 只是日期标记，不是发布时刻）。
    const upcoming = when.allDay ? when.date >= today : stamp >= nowSeconds;
    if (!upcoming) continue;
    // `importance` 是可选字段；给了就必须在 1–4，越界的行整行丢掉。
    const rawImportance = item['importance'];
    const importance = importanceOf(rawImportance);
    if (rawImportance !== undefined && rawImportance !== null && importance === undefined) continue;
    const id = numberOf(item['id']);
    if (id !== undefined) {
      if (seen.has(id)) continue;
      seen.add(id);
    }
    const country = textOf(item['country']);
    const uri = textOf(item['uri']);
    const foresight = textOf(item['foresight']);
    const unit = textOf(item['unit']);
    const previous = calendarValueOf(item['previous'], unit);
    const forecast = calendarValueOf(item['forecast'], unit);
    const actual = calendarValueOf(item['actual'], unit);
    rows.push({
      sort: stamp,
      date: when.date,
      ...(when.allDay ? {} : { time: when.time }),
      event,
      ...(importance === undefined ? {} : { importance }),
      ...(country === undefined ? {} : { country }),
      ...(previous === undefined ? {} : { previous }),
      ...(forecast === undefined ? {} : { forecast }),
      ...(actual === undefined ? {} : { actual }),
      ...(uri === undefined || !/^https?:\/\//.test(uri) ? {} : { url: uri }),
      ...(foresight === undefined ? {} : { foresight }),
    });
  }
  rows.sort((left, right) => left.sort - right.sort);
  return {
    rows: rows.slice(0, limit).map(({ sort: _sort, ...row }) => row),
  };
}

/**
 * 并购重组上游：东财数据中心的 `RPTA_WEB_BGCZMX`（`data.eastmoney.com/bgcz` 的列表页）。
 *
 * 它与 `clist` 榜单不同：这是**事件流**，按披露日期降序，一页就是「最近的 N 条」。
 * `datacenter-web.eastmoney.com` 是页面用的主机，`datacenter.eastmoney.com` 是同一套
 * API 的旧域名 —— 只当镜像用，网络/5xx/响应结构错误才换，429 与 4xx 不换（换主机也一样）。
 */
const DATACENTER_PATH = '/api/data/v1/get';

/** 并购重组列表的报表名（页面 `default.js` 里写死的值）。 */
const MA_REPORT = 'RPTA_WEB_BGCZMX';

/** 报表的公开令牌（页面 `default.js` 里写死）；与 `clist` 的 `ut` 不是同一个。 */
const MA_TOKEN = '894050c76af8597a853f5b408b759f5d';

/** 主机候选：主站在前，旧域名在后。 */
const MA_HOSTS = [
  'https://datacenter-web.eastmoney.com',
  'https://datacenter.eastmoney.com',
] as const;

/** 并购重组缺省行数；首页 seed 的 `{ limit: 20 }` 与它一致。 */
const DEFAULT_MA_LIMIT = 20;

/**
 * 并购重组的轮询节奏。披露事件一天只变几次，5s 轮询纯属浪费，也更容易触发东财风控；
 * 60s 与日历/资讯同一档，高于核心的 5s 地板。
 */
const MA_MIN_INTERVAL_MS = 60_000;

/**
 * 披露日期：上游是 `YYYY-MM-DD 00:00:00`，只取日期部分。
 * @param value - `SCGGRQ` / `ANNOUNDATE`。
 * @returns `YYYY-MM-DD`；不是合法日期时 undefined。
 */
function maDateOf(value: unknown): string | undefined {
  const text = textOf(value);
  if (text === undefined) return undefined;
  const date = text.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : undefined;
}

/**
 * 金额（人民币元）。
 *
 * `JYJE` 的单位是**万元**：页面 `bgcz/default.js` 的 `fieldfmt(value, { zoom: 4 })`
 * 就是乘 10^4（表头写「交易金额(元)」）。所以这里乘成元再写进 `amount`，卡的亿/万
 * 缩写与详情才和页面一致；直接透传会把每笔金额少算一万倍。
 *
 * 载荷没有币种字段，所以**只有人民币交易**才输出 `amount`：港元/美元的数字标成「元」
 * 就是假数。上游的币种列本身可能为空（国内交易常省略），此时按人民币处理。
 * 0 / 负数不是一桩已披露的交易，按缺失处理。
 * @param row - 一行报表。
 * @returns 元；外币、0 或缺失时 undefined。
 */
function maAmountOf(row: Record<string, unknown>): number | undefined {
  const code = (textOf(row['TJEBZH']) ?? '').toUpperCase();
  const name = textOf(row['BZNAME']);
  const isCny = code === 'CNY' || name === '人民币' || (code === '' && name === undefined);
  if (!isCny) return undefined;
  const amount = numberOf(row['JYJE']);
  return amount !== undefined && amount > 0 ? amount * 10_000 : undefined;
}

/**
 * 按主机顺序读并购重组的一页；与 `getCalendar` 同一条退避纪律。
 * @param port - 出站面。
 * @param hosts - 主机候选。
 * @param limit - 页大小（已夹到 1–100）。
 * @param what - 诊断用的动作名。
 * @returns 第一份可用的响应体。
 */
async function getMa(
  port: EgressPort,
  hosts: readonly string[],
  limit: number,
  what: string,
): Promise<Record<string, unknown>> {
  const query = `reportName=${MA_REPORT}&columns=ALL&source=WEB&token=${MA_TOKEN}`
    + `&pageNumber=1&pageSize=${limit}&sortColumns=SCGGRQ&sortTypes=-1`;
  let lastError: FeedError | undefined;
  for (const host of hosts) {
    try {
      return await getJson(port, `${host}${DATACENTER_PATH}?${query}`, what);
    } catch (error) {
      if (!isMirrorRetryable(error)) throw error;
      lastError = error instanceof FeedError
        ? error
        : new FeedError('upstream-error', `${what}请求失败。`, { transport: true });
    }
  }
  throw lastError ?? new FeedError('upstream-error', `${what}没有可用主机。`);
}

/**
 * 把并购重组报表映射成载荷：按披露日期降序（上游排序），坏行丢掉。
 *
 * 「空」与「结构变了」分开：`result.data: null` / `[]` 是空表；缺 `result`、
 * `data` 不是数组、或 `count > 0` 却没有 `data`，都是结构错误 —— 返回空表会让卡片
 * 永远停在 empty，比报错更难诊断。`success:false` / `code != 0` 同样是错误。
 *
 * 坏行的判据：缺披露日期（`SCGGRQ`，可退到 `ANNOUNDATE`）、缺交易标的或缺失最新
 * 进展。可选列（代码/买方/金额）缺失就不出现，不用 0 或空串顶替。
 * @param body - 响应根对象。
 * @param limit - 最多返回多少行（已夹到 1–100）。
 * @returns 稳定载荷。
 */
function parseMa(body: Record<string, unknown>, limit: number): MaPayload {
  if (body['success'] === false) {
    throw new FeedError('upstream-error', '东财并购重组返回 success:false，接口可能已变。');
  }
  const status = numberOf(body['code']);
  if (status !== undefined && status !== 0) {
    throw new FeedError('upstream-error', `东财并购重组返回 code=${status}，接口可能已变。`);
  }
  const result = body['result'];
  if (result === undefined || result === null) {
    throw new FeedError('upstream-error', '东财并购重组缺少 result，接口可能已变。');
  }
  if (typeof result !== 'object' || Array.isArray(result)) {
    throw new FeedError('upstream-error', '东财并购重组的 result 不是对象，接口可能已变。');
  }
  const record = result as Record<string, unknown>;
  if (!('data' in record)) {
    const claimed = numberOf(record['count']);
    if (claimed !== undefined && claimed > 0) {
      throw new FeedError('upstream-error', `东财并购重组声称有 ${claimed} 条，但没有 data，接口可能已变。`);
    }
    return { rows: [] };
  }
  const raw = record['data'];
  if (raw === null) return { rows: [] };
  if (!Array.isArray(raw)) {
    throw new FeedError('upstream-error', '东财并购重组的 data 不是数组，接口可能已变。');
  }

  const rows: MaRow[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) continue;
    const row = item as Record<string, unknown>;
    const date = maDateOf(row['SCGGRQ']) ?? maDateOf(row['ANNOUNDATE']);
    const name = textOf(row['H_COMNAME']);
    const progress = textOf(row['JD']);
    if (date === undefined || name === undefined || progress === undefined) continue;
    const code = tickerOf(row['SCODE']);
    const listedName = textOf(row['SNAME']);
    const acquirer = textOf(row['S_COMNAME']);
    const amount = maAmountOf(row);
    rows.push({
      date,
      name,
      progress,
      ...(code === undefined ? {} : { code }),
      ...(listedName === undefined ? {} : { listedName }),
      ...(acquirer === undefined ? {} : { acquirer }),
      ...(amount === undefined ? {} : { amount }),
    });
  }
  return { rows: rows.slice(0, limit) };
}

/** 把 `ulist` 的 `diff` 映射成涨跌家数；两个指数缺一个就报结构错误。 */
function parseBreadth(body: Record<string, unknown>): MarketBreadth {
  const expected = new Set(['000001', '399001']);
  const seen = new Set<string>();
  let rising = 0;
  let falling = 0;
  let flat = 0;
  for (const row of rankRowsOf(dataOf(body, '东财涨跌家数'), 'diff', '东财涨跌家数')) {
    const code = textOf(row['f12']);
    if (code === undefined || !expected.has(code) || seen.has(code)) continue;
    const rowRising = nonNegativeInteger(row['f104']);
    const rowFalling = nonNegativeInteger(row['f105']);
    const rowFlat = nonNegativeInteger(row['f106']);
    if (rowRising === undefined || rowFalling === undefined || rowFlat === undefined) continue;
    seen.add(code);
    rising += rowRising;
    falling += rowFalling;
    flat += rowFlat;
  }
  if (seen.size !== expected.size) {
    throw new FeedError('upstream-error', '东财涨跌家数缺少沪深指数的行，接口可能已变。');
  }
  return { rising, falling, flat };
}

/**
 * 分布分档 id，顺序与 `dsh-invest-market` 的 `DISTRIBUTION_BUCKET_IDS` 一致。
 *
 * 这里只保留 id 与边界：provider 负责把涨跌幅折成分档，应用负责画标签。运行期
 * 不能从行情页包导入（那是 devDependency），所以清单抄一份，边界由本包的用例钉住。
 */
const DISTRIBUTION_BUCKET_IDS = [
  'down9', 'down7', 'down5', 'down3', 'down1', 'down0',
  'flat',
  'up0', 'up1', 'up3', 'up5', 'up7', 'up9',
] as const;

type DistributionBucketId = (typeof DISTRIBUTION_BUCKET_IDS)[number];

/** 一个涨跌幅落在哪一档（左开右闭，首档含下边界、末档含上边界）。 */
function bucketOf(changePct: number): DistributionBucketId {
  if (changePct < 0) {
    if (changePct <= -9) return 'down9';
    if (changePct <= -7) return 'down7';
    if (changePct <= -5) return 'down5';
    if (changePct <= -3) return 'down3';
    if (changePct <= -1) return 'down1';
    return 'down0';
  }
  if (changePct === 0) return 'flat';
  if (changePct <= 1) return 'up0';
  if (changePct <= 3) return 'up1';
  if (changePct <= 5) return 'up3';
  if (changePct <= 7) return 'up5';
  if (changePct <= 9) return 'up7';
  return 'up9';
}

/**
 * 全市场涨跌幅 → 分档载荷。
 * @param changes - 每只标的的涨跌幅（百分数）；停牌等非有限数已由调用方剔掉。
 * @returns 载荷。
 */
export function distributionOf(changes: readonly number[]): DistributionPayload {
  const counts = new Map<DistributionBucketId, number>(
    DISTRIBUTION_BUCKET_IDS.map((id) => [id, 0]),
  );
  let rising = 0;
  let falling = 0;
  let flat = 0;
  for (const changePct of changes) {
    const id = bucketOf(changePct);
    counts.set(id, (counts.get(id) ?? 0) + 1);
    if (changePct > 0) rising += 1;
    else if (changePct < 0) falling += 1;
    else flat += 1;
  }
  return {
    total: changes.length,
    rising,
    falling,
    flat,
    buckets: DISTRIBUTION_BUCKET_IDS.map((id) => ({ id, count: counts.get(id) ?? 0 })),
  };
}

/** 把 `clist` 的 `f3` 列折成分布；没有涨跌幅的行（停牌）不计。 */
function parseDistribution(body: Record<string, unknown>): DistributionPayload {
  const data = dataOf(body, '东财涨跌分布');
  const rows = rankRowsOf(data, 'diff', '东财涨跌分布');
  /*
   * 单页取全市场的前提是上游真的按 `pz` 回全部行：返回行数少于自报总数就是被截断，
   * 这时分档只覆盖前 N 只，宁可报错也不画错数。
   */
  const total = numberOf(data?.['total']);
  if (total !== undefined && rows.length < total) {
    throw new FeedError(
      'upstream-error',
      `东财涨跌分布只返回 ${rows.length}/${String(total)} 行，接口可能限制了单页大小。`,
    );
  }
  const changes: number[] = [];
  for (const row of rows) {
    const changePct = numberOf(row['f3']);
    if (changePct !== undefined) changes.push(changePct);
  }
  return distributionOf(changes);
}

/** 把 `ulist` 的规模指数行折成大小盘对比；缺的档进 `unavailable`。 */
function parseSizeStyle(body: Record<string, unknown>): SizeStylePayload {
  const rows = rankRowsOf(dataOf(body, '东财规模指数'), 'diff', '东财规模指数');
  const byTicker = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    const code = textOf(row['f12']);
    if (code !== undefined && !byTicker.has(code)) byTicker.set(code, row);
  }
  const quotes: SizeStylePayload['quotes'][number][] = [];
  const unavailable: SizeStylePayload['unavailable'][number][] = [];
  for (const spec of SIZE_INDEX_SPECS) {
    const row = byTicker.get(spec.ticker);
    const price = numberOf(row?.['f2']);
    const changePct = numberOf(row?.['f3']);
    if (price === undefined || changePct === undefined) {
      unavailable.push(spec.id);
      continue;
    }
    quotes.push({ id: spec.id, ticker: spec.ticker, price, changePct });
  }
  if (quotes.length === 0) {
    throw new FeedError('upstream-error', '东财规模指数没有一行能解析，接口可能已变。');
  }
  return { quotes, unavailable };
}

/** 上海墙钟：日期（YYYY-MM-DD）、当日分钟数、星期缩写。 */
function shanghaiClock(now: number): { date: string; minutes: number; weekday: string } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    weekday: 'short',
  }).formatToParts(new Date(now));
  const get = (type: string): string => parts.find((part) => part.type === type)?.value ?? '';
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    minutes: Number(get('hour')) * 60 + Number(get('minute')),
    weekday: get('weekday'),
  };
}

/**
 * 交易状态：用**行情时间的交易日**与上海墙钟判断。
 *
 * 与腾讯快照同一个口径：只认工作日与 09:15/09:30/11:30/13:00/15:00 五条边界，
 * 节假日靠「最新交易日期不是今天」折成 closed。它是换源后的兜底，不维护日历。
 */
function indexMarketStatus(now: number, quotes: readonly IndexQuote[]): IndexMarketStatus {
  const latest = quotes
    .map((quote) => quote.marketTime)
    .filter((time) => time !== '')
    .sort()
    .at(-1);
  const clock = shanghaiClock(now);
  if (latest === undefined || !latest.startsWith(clock.date)) return 'closed';
  if (clock.weekday === 'Sat' || clock.weekday === 'Sun') return 'closed';
  const minutes = clock.minutes;
  if (minutes >= 555 && minutes < 570) return 'auction';
  if (minutes >= 570 && minutes < 690) return 'trading';
  if (minutes >= 690 && minutes < 780) return 'break';
  if (minutes >= 780 && minutes < 900) return 'trading';
  if (minutes < 555) return 'preopen';
  return 'closed';
}

/** `f124`（epoch 秒）→ 北京时间 `YYYY-MM-DD HH:MM:SS`；缺失时给空串。 */
function indexMarketTime(value: unknown): string {
  const seconds = numberOf(value);
  if (seconds === undefined || seconds <= 0) return '';
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(seconds * 1_000)).replace('T', ' ');
}

/** `ulist` 的四个指数行 → 场景契约载荷；缺行只记 unavailable。 */
function parseIndexQuotes(body: Record<string, unknown>, now: number): IndexQuotesPayload {
  const rows = rankRowsOf(dataOf(body, '东财指数快照'), 'diff', '东财指数快照');
  const byCode = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    const code = textOf(row['f12']);
    if (code !== undefined && !byCode.has(code)) byCode.set(code, row);
  }
  const quotes: IndexQuote[] = [];
  const unavailable: IndexQuoteId[] = [];
  for (const spec of INDEX_QUOTE_SPECS) {
    const row = byCode.get(spec.ticker);
    const price = numberOf(row?.['f2']);
    const changePct = numberOf(row?.['f3']);
    const change = numberOf(row?.['f4']);
    const previousClose = numberOf(row?.['f18']);
    const open = numberOf(row?.['f17']);
    const high = numberOf(row?.['f15']);
    const low = numberOf(row?.['f16']);
    if (
      price === undefined || changePct === undefined || change === undefined
      || previousClose === undefined || open === undefined || high === undefined || low === undefined
    ) {
      unavailable.push(spec.id);
      continue;
    }
    quotes.push({
      id: spec.id,
      ticker: spec.ticker,
      price,
      previousClose,
      open,
      high,
      low,
      change,
      changePct,
      amount: numberOf(row?.['f6']) ?? 0,
      marketTime: indexMarketTime(row?.['f124']),
    });
  }
  if (quotes.length === 0) {
    throw new FeedError('upstream-error', '东财指数快照没有一行能解析，接口可能已变。');
  }
  return { marketStatus: indexMarketStatus(now, quotes), quotes, unavailable };
}

/** 把 `clist` 的行映射成个股排行；名称/价格/涨跌幅必需，净流入可缺。 */
function parseMoverRows(body: Record<string, unknown>, what: string): MoverRow[] {
  const rows: MoverRow[] = [];
  for (const row of rankRowsOf(dataOf(body, what), 'diff', what)) {
    const ticker = tickerOf(row['f12']);
    const name = textOf(row['f14']);
    const price = numberOf(row['f2']);
    const changePct = numberOf(row['f3']);
    if (ticker === undefined || name === undefined) continue;
    if (price === undefined || changePct === undefined) continue;
    const netInflow = numberOf(row['f62']);
    rows.push({
      ticker,
      name,
      price,
      changePct,
      ...(netInflow === undefined ? {} : { netInflow }),
    });
  }
  return rows;
}

/** 把 `clist` 的行映射成主力资金榜；价格/涨跌/净额/净占比必需，缺一行丢一行。 */
function parseCapitalFlow(body: Record<string, unknown>): CapitalFlowPayload {
  const rows: CapitalFlowRow[] = [];
  for (const row of rankRowsOf(dataOf(body, '东财主力资金榜'), 'diff', '东财主力资金榜')) {
    const ticker = tickerOf(row['f12']);
    const name = textOf(row['f14']);
    const price = numberOf(row['f2']);
    const changePct = numberOf(row['f3']);
    const mainNet = numberOf(row['f62']);
    const mainPct = numberOf(row['f184']);
    if (ticker === undefined || name === undefined) continue;
    if (price === undefined || changePct === undefined) continue;
    if (mainNet === undefined || mainPct === undefined) continue;
    rows.push({ ticker, target: instrumentTargetOf(ticker), name, price, changePct, mainNet, mainPct });
  }
  return { rows };
}

/**
 * ETF 榜单的轮询节奏：榜单不是逐笔，20s 已经够新，也离东财的风控更远。
 * 缓存与轮询同档，同一秒里多张卡只打一次上游。
 */
const ETF_MIN_INTERVAL_MS = 20_000;

/** 载荷上限：100 行 × 十来个数值字段，256 KiB 有富余；超了说明上游换了形状。 */
const ETF_QUOTES_MAX_BYTES = 256 * 1024;

/** 全球指数的轮询节奏；九格不是逐笔，10s 与新浪的快照同档。 */
const WORLD_INDICES_MIN_INTERVAL_MS = 10_000;

/** 全球指数载荷上限；九行只有几 KB。 */
const WORLD_INDICES_MAX_BYTES = 64 * 1024;

/**
 * 把 `clist` 的 ETF 行映射成行情榜载荷。
 *
 * 行过滤按「这一行画得出来」定：6 位代码、名称、有限的价格与涨跌幅。可选格
 * （成交额/成交量/市场/开高低）缺就不出现，不用 0 顶替。
 *
 * `change` 有两个来源：优先用昨收（`f18`）算 `price - prevClose`（浮点减法会留下
 * `0.049999…`，按 4 位小数收一下）；没有昨收才退到上游的涨跌额（`f4`）。两者都没有
 * 就**不输出** —— 载荷里它是可选的（见 `EtfQuoteRow.change`）。
 *
 * 与别的榜单不同，这里要求 `diff` 是**数组**：`clist` 的 ETF 榜没出现过按键序对象，
 * 把对象也收下会让「结构变了」变成一张看起来正常的表。
 * @param body - 响应根对象。
 * @returns 稳定载荷。
 */
function parseRankQuoteRows(body: Record<string, unknown>, what: string): EtfQuoteRow[] {
  const rc = numberOf(body['rc']);
  if (rc !== 0) {
    throw new FeedError('upstream-error', `${what}返回 rc=${String(body['rc'])}，接口可能已变。`);
  }
  const data = dataOf(body, what);
  const raw = data?.['diff'];
  if (raw === undefined || raw === null) {
    // 上游自报还有行却给不出行集合：结构变了，不是「今天没有」。
    const claimed = countOf(data, 0);
    if (claimed > 0) {
      throw new FeedError('upstream-error', `${what}声称有 ${claimed} 行，但没有 diff，接口可能已变。`);
    }
    return [];
  }
  if (!Array.isArray(raw)) {
    throw new FeedError('upstream-error', `${what}的 diff 不是数组，接口可能已变。`);
  }

  const rows: EtfQuoteRow[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) continue;
    const row = item as Record<string, unknown>;
    const code = tickerOf(row['f12']);
    const name = textOf(row['f14']);
    const price = numberOf(row['f2']);
    const changePct = numberOf(row['f3']);
    if (code === undefined || name === undefined) continue;
    if (price === undefined || changePct === undefined) continue;
    const previousClose = numberOf(row['f18']);
    const quotedChange = numberOf(row['f4']);
    const change = previousClose !== undefined && previousClose > 0
      ? Number((price - previousClose).toFixed(4))
      : quotedChange;
    const amount = numberOf(row['f6']);
    const volume = numberOf(row['f5']);
    const market = numberOf(row['f13']);
    const open = numberOf(row['f17']);
    const high = numberOf(row['f15']);
    const low = numberOf(row['f16']);
    rows.push({
      code,
      name,
      price,
      changePct,
      ...(change === undefined ? {} : { change }),
      ...(amount === undefined ? {} : { amount }),
      ...(volume === undefined ? {} : { volume }),
      ...(market === 0 || market === 1 ? { market } : {}),
      ...(open === undefined ? {} : { open }),
      ...(high === undefined ? {} : { high }),
      ...(low === undefined ? {} : { low }),
    });
  }
  return rows;
}

/** 东财 ETF 榜单。 */
function parseEtfQuotes(body: Record<string, unknown>): EtfQuotesPayload {
  return { rows: parseRankQuoteRows(body, '东财 ETF 榜单') };
}

/** 东财可转债榜单。 */
function parseConvertibleQuotes(body: Record<string, unknown>): ConvertibleQuotesPayload {
  return { rows: parseRankQuoteRows(body, '东财可转债榜单') };
}

/** 全球指数九格；缺格只记 unavailable。 */
function parseWorldIndices(body: Record<string, unknown>): WorldIndicesPayload {
  const rows = rankRowsOf(dataOf(body, '东财全球指数'), 'diff', '东财全球指数');
  const byCode = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    const code = textOf(row['f12'])?.toUpperCase();
    if (code !== undefined && !byCode.has(code)) byCode.set(code, row);
  }
  const quotes: WorldIndexQuote[] = [];
  const unavailable: WorldIndexId[] = [];
  for (const spec of WORLD_INDEX_SPECS) {
    const row = byCode.get(spec.code);
    const price = numberOf(row?.['f2']);
    const changePct = numberOf(row?.['f3']);
    const change = numberOf(row?.['f4']);
    if (price === undefined || changePct === undefined || change === undefined) {
      unavailable.push(spec.id);
      continue;
    }
    const marketTime = indexMarketTime(row?.['f124']);
    quotes.push({
      id: spec.id,
      price,
      change,
      changePct,
      previousClose: numberOf(row?.['f18']) ?? null,
      open: numberOf(row?.['f17']) ?? null,
      high: numberOf(row?.['f15']) ?? null,
      low: numberOf(row?.['f16']) ?? null,
      ...(marketTime === '' ? {} : { marketTime }),
    });
  }
  if (quotes.length === 0) {
    throw new FeedError('upstream-error', '东财全球指数没有一格能解析，接口可能已变。');
  }
  return { quotes, unavailable };
}

/** 个股排行的查询串。 */
function moverQuery(sort: string, order: 'asc' | 'desc', limit: number): string {
  return `pn=1&pz=${limit}&po=${order === 'desc' ? 1 : 0}&np=1&fltt=2&invt=2&fid=${sort}`
    + `&fs=${FS_A_SHARES}&fields=f2,f3,f12,f14,f62`;
}

/** 港股涨跌榜的市场过滤。 */
const FS_HK = 'm:116';

/** 美股涨跌榜的市场过滤（纳斯达克 / 纽交所 / 美交所）。 */
const FS_US = 'm:105,m:106,m:107';

/** 涨跌榜的缺省行数。 */
const DEFAULT_OVERSEAS_MOVERS_LIMIT = 10;
const OVERSEAS_MOVERS_LIMIT_MAX = 50;

/** 海外市场代码：港股 5 位数字、美股字母（可带点）。 */
const OVERSEAS_CODE = /^(\d{5}|[A-Z][A-Z.]{0,7})$/;

/** 解析一张海外涨跌榜。 */
function parseOverseasMoverRows(body: Record<string, unknown>, what: string): OverseasMoverRow[] {
  const rows: OverseasMoverRow[] = [];
  for (const row of rankRowsOf(dataOf(body, what), 'diff', what)) {
    const rawCode = textOf(row['f12']);
    const code = rawCode === undefined ? undefined : rawCode.trim().toUpperCase();
    const name = textOf(row['f14']);
    const price = numberOf(row['f2']);
    const changePct = numberOf(row['f3']);
    const market = numberOf(row['f13']);
    if (code === undefined || !OVERSEAS_CODE.test(code)) continue;
    if (name === undefined || price === undefined || changePct === undefined) continue;
    rows.push({
      code,
      name,
      price,
      changePct,
      ...(market === undefined ? {} : { market }),
    });
  }
  return rows;
}

/** 一张海外涨跌榜的查询串。 */
function overseasMoverQuery(fs: string, order: 'asc' | 'desc', limit: number): string {
  return `pn=1&pz=${limit}&po=${order === 'desc' ? 1 : 0}&np=1&fltt=2&invt=2&fid=f3`
    + `&fs=${fs}&fields=f2,f3,f12,f13,f14`;
}

/** 造一个海外涨跌榜 dataset（港股 / 美股共用同一套请求与解析）。 */
function overseasMovers(
  id: string,
  fs: string,
  title: { readonly zh: string; readonly en: string },
  description: { readonly zh: string; readonly en: string },
): DatasetProvider {
  return {
    ...baseOf(id, title, description),
    minIntervalMs: MOVERS_MIN_INTERVAL_MS,
    cacheTtlMs: MOVERS_MIN_INTERVAL_MS,
    params: { limit: { type: 'number', description: `1–${OVERSEAS_MOVERS_LIMIT_MAX}，缺省 ${DEFAULT_OVERSEAS_MOVERS_LIMIT}` } },
    async read(ctx) {
      const limit = Math.min(OVERSEAS_MOVERS_LIMIT_MAX, limitOf(ctx.params, DEFAULT_OVERSEAS_MOVERS_LIMIT));
      const settled = await Promise.allSettled([
        getClist(ctx.port, overseasMoverQuery(fs, 'desc', limit), `${title.zh}涨幅`),
        getClist(ctx.port, overseasMoverQuery(fs, 'asc', limit), `${title.zh}跌幅`),
      ]);
      const gainers = settled[0].status === 'fulfilled' ? parseOverseasMoverRows(settled[0].value, title.zh) : [];
      const losers = settled[1].status === 'fulfilled' ? parseOverseasMoverRows(settled[1].value, title.zh) : [];
      const unavailable: Array<'gainers' | 'losers'> = [];
      if (settled[0].status === 'rejected') unavailable.push('gainers');
      if (settled[1].status === 'rejected') unavailable.push('losers');
      if (unavailable.length === 2) {
        const first = settled.find((one) => one.status === 'rejected');
        throw first?.status === 'rejected' ? first.reason : new FeedError('upstream-error', `${title.zh}全部失败。`);
      }
      return { gainers, losers, unavailable } satisfies OverseasMoversPayload;
    },
  };
}

/** 板块热点的查询串。 */
function hotspotQuery(fs: string, limit: number): string {
  // `+` 在 query 里是空格；`%2B` 才是板块过滤器要的字面加号
  // （`searchParams.set` 同样会编码）。
  return `pn=1&pz=${limit}&po=1&np=1&fltt=2&invt=2&fid=f3`
    + `&fs=${encodeURIComponent(fs)}&fields=f2,f3,f12,f14`;
}

/** 把 `clist` 的板块行映射成热点；代码/名称/涨跌幅必需。 */
function parseHotspotRows(body: Record<string, unknown>, what: string): HotspotRow[] {
  const rows: HotspotRow[] = [];
  for (const row of rankRowsOf(dataOf(body, what), 'diff', what)) {
    const code = textOf(row['f12']);
    const name = textOf(row['f14']);
    const changePct = numberOf(row['f3']);
    if (code === undefined || name === undefined || changePct === undefined) continue;
    const price = numberOf(row['f2']);
    rows.push({ code, name, changePct, ...(price === undefined ? {} : { price }) });
  }
  return rows;
}

/** 资讯 URL：`column` 101 是要闻，102 是 7×24。 */
function newsUrl(column: 101 | 102, limit: number): string {
  return `${NEWS_BASE}/kuaixun/v1/getlist_${column}_ajaxResult_${limit}_1_.html`;
}

/** 把 `LivesList` 映射成资讯条目；缺 id/title/time 的行跳过。 */
function parseNews(body: Record<string, unknown>, limit: number, what: string): NewsPayload {
  const list = body['LivesList'];
  if (!Array.isArray(list)) {
    throw new FeedError('upstream-error', `${what}缺少 LivesList，接口可能已变。`);
  }
  const items: NewsItem[] = [];
  for (const raw of list) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue;
    const row = raw as Record<string, unknown>;
    const id = textOf(row['id']) ?? textOf(row['newsid']);
    const title = textOf(row['title']);
    const time = textOf(row['showtime']);
    if (id === undefined || title === undefined || time === undefined) continue;
    const summary = textOf(row['digest']) ?? textOf(row['simdigest']) ?? '';
    const url = textOf(row['url_unique']);
    items.push({
      id,
      title,
      time,
      summary,
      ...(url !== undefined && /^https?:\/\//.test(url) ? { url } : {}),
    });
    if (items.length >= limit) break;
  }
  return { items };
}


/** 4 个 A 股指数的东财 secid。 */
const INDEX_SECIDS = [
  { id: 'sse', secid: '1.000001' },
  { id: 'szse', secid: '0.399001' },
  { id: 'chinext', secid: '0.399006' },
  { id: 'star50', secid: '1.000680' },
] as const;

/** 分时的轮询节奏；沿用既有节奏 30s。 */
const TRENDS_MIN_INTERVAL_MS = 30_000;

/** 分时 URL。 */
function trendsUrl(secid: string): string {
  return `${KLINE_BASE}/api/qt/stock/trends2/get?secid=${secid}`
    + '&fields1=f1,f2,f3,f4,f5,f6,f7,f8,f9,f10,f11,f12,f13'
    + '&fields2=f51,f52,f53,f54,f55,f56,f57,f58&ndays=1&iscr=0'
    + `&ut=${KLINE_UT}`;
}

/**
 * 解析一个指数的分时。
 *
 * 列序是 `time, open, close, high, low, volume, amount, average`；第 3 列才是
 * 最新价，第 8 列是均价。**不要**用 `amount/volume` 自己算均价：指数的成交量额
 * 是成分股汇总，算出来不是图上的那条黄线（既有实现同样直接用 `f58`）。
 * @param body - `trends2` 响应。
 * @param id - 指数 id。
 * @returns 分时；`preClose` 或 `trends` 缺失/全坏时 undefined。
 */
function parseTrends(body: Record<string, unknown>, id: string): IndexTrend | undefined {
  const data = dataOf(body, `东财${id}分时`);
  if (data === undefined) return undefined;
  const previousClose = numberOf(data['preClose']);
  if (previousClose === undefined || previousClose <= 0) return undefined;
  const raw = data['trends'];
  if (!Array.isArray(raw)) return undefined;
  const points: IndexTrendPoint[] = [];
  for (const row of raw) {
    if (typeof row !== 'string') continue;
    const fields = row.split(',');
    const time = textOf(fields[0]);
    const price = numberOf(fields[2]);
    const averagePrice = numberOf(fields[7]);
    if (time === undefined || price === undefined || averagePrice === undefined) continue;
    if (price <= 0 || averagePrice <= 0) continue;
    points.push({ time, price, averagePrice });
  }
  if (points.length === 0) return undefined;
  return { id, previousClose, points };
}


/** 所有 provider 的共同声明。 */
function baseOf(
  id: string,
  title: LocalizedText,
  description: LocalizedText,
): Pick<DatasetProvider, 'id' | 'title' | 'description' | 'minIntervalMs' | 'cacheTtlMs' | 'classifyError'> {
  return {
    id,
    title,
    description,
    minIntervalMs: DATASET_MIN_INTERVAL_MS,
    cacheTtlMs: DATASET_CACHE_TTL_MS,
    classifyError: classifyFeedError,
  };
}

/** `limit` 参数的统一校验（成交额趋势）。 */
function turnoverLimitOf(params: DatasetReadContext['params']): number {
  const raw = params['limit'];
  if (raw === undefined) return TURNOVER_DEFAULT_LIMIT;
  if (typeof raw !== 'number' || !Number.isFinite(raw)
    || raw < TURNOVER_LIMIT_MIN || raw > TURNOVER_LIMIT_MAX) {
    throw new FeedError('bad-args', `limit 必须是 ${TURNOVER_LIMIT_MIN}–${TURNOVER_LIMIT_MAX} 的整数。`);
  }
  return Math.floor(raw);
}

/** epoch 毫秒 → 上海日期 `YYYY-MM-DD`（与东财日线的交易日一致）。 */
function shanghaiDateOf(ms: number): string {
  return new Date(ms + 8 * 3_600_000).toISOString().slice(0, 10);
}

/** 一个指数的日成交额序列；日期升序。 */
async function readTurnoverSeries(
  port: DatasetReadContext['port'],
  secid: string,
  count: number,
  label: string,
): Promise<readonly TurnoverPoint[]> {
  const params = new URLSearchParams({
    secid,
    ut: KLINE_UT,
    fields1: 'f1,f2,f3,f4,f5,f6',
    fields2: 'f51,f52,f53,f54,f55,f56,f57',
    klt: '101',
    fqt: '0',
    beg: '0',
    end: '20500101',
    lmt: String(count),
  });
  const response = await pacedFetchJson(port, `${KLINE_BASE}/api/qt/stock/kline/get?${params.toString()}`);
  if (response.status < 200 || response.status >= 300) {
    throw new FeedError('upstream-error', `东财${label}日线返回 HTTP ${response.status}。`);
  }
  const points: TurnoverPoint[] = [];
  for (const bar of parseEastmoneyKline(response.body)) {
    if (bar.quoteVolume === undefined) continue;
    points.push({ date: shanghaiDateOf(bar.time), amount: Math.round(bar.quoteVolume) });
  }
  if (points.length === 0) {
    throw new FeedError('upstream-error', `东财${label}日线没有成交额。`);
  }
  return points;
}

/** 两市成交额趋势：两个指数按交易日取交集后相加。 */
function turnoverProvider(): DatasetProvider {
  return {
    ...baseOf(
      TURNOVER_DATASET,
      { zh: '成交趋势', en: 'Turnover trend' },
      { zh: '近 N 个交易日两市成交额（沪 + 深，按日合计，单位元）', en: 'Daily Shanghai + Shenzhen turnover for the last N trading days (yuan)' },
    ),
    minIntervalMs: TURNOVER_MIN_INTERVAL_MS,
    cacheTtlMs: TURNOVER_MIN_INTERVAL_MS,
    params: {
      limit: { type: 'number', description: `${TURNOVER_LIMIT_MIN}–${TURNOVER_LIMIT_MAX}，缺省 ${TURNOVER_DEFAULT_LIMIT}` },
    },
    async read(ctx) {
      const limit = turnoverLimitOf(ctx.params);
      const count = Math.min(TURNOVER_LIMIT_MAX + 5, limit + 5);
      const series = await Promise.all(TURNOVER_SECIDS.map(async (one) => (
        readTurnoverSeries(ctx.port, one.secid, count, one.label)
      )));
      const maps = series.map((points) => new Map(points.map((one) => [one.date, one.amount])));
      const first = maps[0];
      if (first === undefined) throw new FeedError('upstream-error', '东财成交额没有可用的交易日。');
      const dates = [...first.keys()]
        .filter((date) => maps.every((map) => map.has(date)))
        .sort()
        .slice(-limit);
      if (dates.length === 0) throw new FeedError('upstream-error', '东财两市成交额没有共同交易日。');
      return {
        points: dates.map((date) => ({
          date,
          amount: maps.reduce((total, map) => total + (map.get(date) ?? 0), 0),
        })),
      } satisfies TurnoverPayload;
    },
  };
}

/** 两融 `limit` 校验。 */
function marginLimitOf(params: DatasetReadContext['params']): number {
  const raw = params['limit'];
  if (raw === undefined) return 50;
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < MARGIN_LIMIT_MIN || raw > MARGIN_LIMIT_MAX) {
    throw new FeedError('bad-args', `limit 必须是 ${MARGIN_LIMIT_MIN}–${MARGIN_LIMIT_MAX} 的整数。`);
  }
  return raw;
}

/** 最近一个有数据的融资融券交易日。 */
async function latestMarginDate(port: EgressPort): Promise<string> {
  const { rows } = await datacenterPage(port, 'RPTA_WEB_RZRQ_GGMX', '', 1, 'DATE', '-1');
  const day = rows[0] === undefined ? undefined : dateTextOf(rows[0]['DATE']);
  if (day === undefined) throw new FeedError('upstream-error', '东财两融没有可用的交易日。');
  return day;
}

/** 沪深全市场两融：按融资余额降序取前 N 只。 */
function marginTradingProvider(): DatasetProvider {
  return {
    ...baseOf(
      MARGIN_TRADING_DATASET,
      { zh: '两融明细', en: 'Margin trading' },
      { zh: '沪深全市场融资融券余额（按融资余额降序）', en: 'Mainland margin balances ranked by financing balance' },
    ),
    minIntervalMs: MARGIN_MIN_INTERVAL_MS,
    cacheTtlMs: MARGIN_MIN_INTERVAL_MS,
    params: { limit: { type: 'number', description: `${MARGIN_LIMIT_MIN}–${MARGIN_LIMIT_MAX}，缺省 50` } },
    async read(ctx) {
      const limit = marginLimitOf(ctx.params);
      const day = await latestMarginDate(ctx.port);
      const { rows } = await datacenterPage(
        ctx.port,
        'RPTA_WEB_RZRQ_GGMX',
        `(DATE='${day}')`,
        Math.max(1, limit),
        'RZYE',
        '-1',
      );
      const parsed: MarginTradingRow[] = [];
      for (const row of rows) {
        const ticker = textOf(row['SCODE']);
        const name = textOf(row['SECNAME']);
        const balance = numberOf(row['RZYE']);
        if (ticker === undefined || !/^\d{6}$/u.test(ticker) || name === undefined || balance === undefined) continue;
        const buy = numberOf(row['RZMRE']);
        const short = numberOf(row['RQYE']);
        parsed.push({
          ticker,
          name,
          marginBalance: balance,
          ...(buy === undefined ? {} : { marginBuy: buy }),
          ...(short === undefined ? {} : { shortBalance: short }),
        });
      }
      if (parsed.length === 0) {
        throw new FeedError('upstream-error', '东财两融没有一行能解析，报表可能已变。');
      }
      return { date: day, rows: parsed } satisfies MarginTradingPayload;
    },
  };
}

/** 沪深「风险警示板」：ST / *ST 全部在这一板里。 */
const FS_RISK_WARNING = 'm:0+f:4,m:1+f:4';

/** 北交所全表：东财的风险警示板过滤不含北交所，只能拉全表按名称筛。 */
const FS_BJ_ALL = 'm:0+t:81+s:2048';

/** 缺省解禁窗口（天）。 */
const DEFAULT_LOCKUP_DAYS = 90;

/** 解禁窗口上限（天）：再远就不叫「近期解禁」了。 */
const LOCKUP_DAYS_MAX = 365;

/**
 * 风险警示板的行数上限。
 *
 * 沪深京 ST 历史峰值也就四百来只；一旦返回上千行，只可能是 `f:4` 过滤被上游忽略、
 * 整张 A 股表原样返回了 —— 那种时候画出的是「所有股票」，比报错更危险。
 */
const MAX_RISK_BOARD_ROWS = 900;

/** 缺省行数（三张名单型 dataset 共用）。 */
const DEFAULT_LIST_LIMIT = 50;

/**
 * 是不是 A 股个股代码。
 *
 * 龙虎榜与北交所全表里混着可转债（`11x`/`12x`）、B 股（`200`/`900`）与场内基金
 * （`15x`/`16x`/`5xx`）；把它们当个股画出来，点进去是没有 K 线的标的。
 * @param code - 6 位代码。
 * @returns 是沪深京个股时为 true。
 */
function isAshareTicker(code: string): boolean {
  return /^\d{6}$/.test(code) && (code.startsWith('92') || /^[03468]/.test(code));
}

/** `YYYY-MM-DD` 加天数（UTC 运算，不碰本地时区）。 */
/** 可选的 `YYYY-MM-DD` 参数；给了但不是日期就报 bad-args。 */
function dateParamOf(params: DatasetReadContext['params'], key: string): string | undefined {
  const raw = params[key];
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    throw new FeedError('bad-args', `${key} 必须是 YYYY-MM-DD。`);
  }
  return raw;
}

function addDays(day: string, days: number): string {
  const at = Date.parse(`${day}T00:00:00Z`);
  return new Date(at + days * 86_400_000).toISOString().slice(0, 10);
}

/** 解析风险警示板 + 北交所全表（只留名称带 ST 的）。 */
function parseStRisk(
  shsz: readonly Record<string, unknown>[],
  bj: readonly Record<string, unknown>[],
  limit: number,
): StRiskPayload {
  // 两张表都不该为空：空了只能是接口变了，不是「今天没有 ST」。
  if (shsz.length === 0) throw new FeedError('upstream-error', '东财风险警示板返回 0 行，接口可能已变。');
  if (bj.length === 0) throw new FeedError('upstream-error', '东财北交所全表返回 0 行，接口可能已变。');
  if (shsz.length > MAX_RISK_BOARD_ROWS) {
    throw new FeedError('upstream-error',
      `东财风险警示板返回 ${shsz.length} 行，超过 ${MAX_RISK_BOARD_ROWS}，过滤条件可能已失效。`);
  }
  const rows: StRiskRow[] = [];
  const seen = new Set<string>();
  for (const row of shsz) {
    const ticker = tickerOf(row['f12']);
    const name = textOf(row['f14']);
    if (ticker === undefined || name === undefined || seen.has(ticker)) continue;
    seen.add(ticker);
    const price = numberOf(row['f2']);
    const changePct = numberOf(row['f3']);
    rows.push({
      ticker,
      name,
      market: row['f13'] === 1 ? 'sh' : 'sz',
      ...(price === undefined ? {} : { price }),
      ...(changePct === undefined ? {} : { changePct }),
    });
  }
  for (const row of bj) {
    const ticker = tickerOf(row['f12']);
    const name = textOf(row['f14']);
    if (ticker === undefined || name === undefined || seen.has(ticker)) continue;
    if (!name.toUpperCase().includes('ST')) continue;
    seen.add(ticker);
    const price = numberOf(row['f2']);
    const changePct = numberOf(row['f3']);
    rows.push({
      ticker,
      name,
      market: 'bj',
      ...(price === undefined ? {} : { price }),
      ...(changePct === undefined ? {} : { changePct }),
    });
  }
  rows.sort((left, right) => (right.changePct ?? -Infinity) - (left.changePct ?? -Infinity)
    || left.ticker.localeCompare(right.ticker));
  return { count: rows.length, rows: rows.slice(0, limit) };
}

/** 解析解禁日历（万股 → 股、万元 → 元、小数 → 百分数）。 */
function parseLockup(
  raw: readonly Record<string, unknown>[],
  from: string,
  to: string,
  limit: number,
): LockupPayload {
  const rows: LockupRow[] = [];
  for (const row of raw) {
    const ticker = tickerOf(row['SECURITY_CODE']);
    const name = textOf(row['SECURITY_NAME_ABBR']);
    const day = dateTextOf(row['FREE_DATE']);
    if (ticker === undefined || name === undefined || day === undefined) continue;
    if (day < from || day > to) continue;
    const type = textOf(row['FREE_SHARES_TYPE']);
    const shares = numberOf(row['FREE_SHARES']);
    const ableShares = numberOf(row['ABLE_FREE_SHARES']);
    // FREE_RATIO 是「占流通股比」，TOTAL_RATIO 才是「占总股本比」（同一行实测差 3 倍以上：
    // 301353 的 2.11 对 0.68）。用前者会把 67% 画成 211%。
    const ratio = numberOf(row['TOTAL_RATIO']);
    const marketCap = numberOf(row['LIFT_MARKET_CAP']);
    rows.push({
      ticker,
      name,
      date: day,
      ...(type === undefined ? {} : { type }),
      ...(shares === undefined ? {} : { shares: shares * 1e4 }),
      ...(ableShares === undefined ? {} : { ableShares: ableShares * 1e4 }),
      // 0.1592 * 100 = 15.920000000000002：占比给两位小数就够了，提前收掉浮点尾巴
      ...(ratio === undefined ? {} : { ratioPct: Math.round(ratio * 10_000) / 100 }),
      // 万元 → 元（202732493.60999998 这种尾巴一并收掉）
      ...(marketCap === undefined ? {} : { marketCap: Math.round(marketCap * 1e4) }),
    });
  }
  rows.sort((left, right) => left.date.localeCompare(right.date) || left.ticker.localeCompare(right.ticker));
  return { from, to, count: rows.length, rows: rows.slice(0, limit) };
}

/** 解析全市场龙虎榜；一只票多个上榜原因各留一行。 */
function parseLhb(
  raw: readonly Record<string, unknown>[],
  date: string,
  limit: number,
): LhbPayload {
  const rows: LhbRow[] = [];
  const seen = new Set<string>();
  for (const row of raw) {
    const ticker = tickerOf(row['SECURITY_CODE']);
    const name = textOf(row['SECURITY_NAME_ABBR']);
    const reason = textOf(row['EXPLANATION']);
    const netBuy = numberOf(row['BILLBOARD_NET_AMT']);
    if (ticker === undefined || name === undefined || reason === undefined || netBuy === undefined) continue;
    if (!isAshareTicker(ticker)) continue;
    const key = `${ticker}\u0000${reason}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const buy = numberOf(row['BILLBOARD_BUY_AMT']);
    const sell = numberOf(row['BILLBOARD_SELL_AMT']);
    const close = numberOf(row['CLOSE_PRICE']);
    const changePct = numberOf(row['CHANGE_RATE']);
    const turnover = numberOf(row['TURNOVERRATE']);
    rows.push({
      ticker,
      name,
      reason,
      netBuy,
      ...(buy === undefined ? {} : { buy }),
      ...(sell === undefined ? {} : { sell }),
      ...(close === undefined ? {} : { close }),
      ...(changePct === undefined ? {} : { changePct }),
      ...(turnover === undefined ? {} : { turnover }),
    });
  }
  return { date, count: rows.length, rows: rows.slice(0, limit) };
}

/** 监控名单的市场号：`1` 沪、`0` 深、`B` 北交所；认不出给 `other`，不猜。 */
function monitorMarketOf(value: unknown): MonitorRow['market'] {
  const text = String(value ?? '').trim().toUpperCase();
  if (text === '1') return 'sh';
  if (text === '0') return 'sz';
  if (text === 'B') return 'bj';
  return 'other';
}

/** 解析重点监控名单；`activeOnly` 只留窗口尚未结束的（含未开始）。 */
function parseMonitor(
  raw: readonly unknown[],
  today: string,
  activeOnly: boolean,
  limit: number,
): MonitorPayload {
  const rows: MonitorRow[] = [];
  for (const item of raw) {
    const row = recordOf(item);
    if (row === undefined) continue;
    const ticker = tickerOf(row['STKCODE']);
    const name = textOf(row['STKNAME']);
    const from = dateTextOf(row['VALIDATESTARTDATE']);
    const to = dateTextOf(row['VALIDATEENDDATE']);
    if (ticker === undefined || name === undefined || from === undefined || to === undefined) continue;
    // 名单会提前发布下一周的窗口（上游今天给的是下周一起算的 5 天），所以判据是
    // 「还没结束」而不是「今天落在窗口里」—— 后者在周末会把整张名单滤空。
    if (activeOnly && to < today) continue;
    rows.push({ ticker, name, market: monitorMarketOf(row['MARKET']), from, to });
  }
  if (raw.length > 0 && rows.length === 0) {
    throw new FeedError('upstream-error', `东财监控名单 ${raw.length} 行没有一行能解析，格式可能已变。`);
  }
  rows.sort((left, right) => left.to.localeCompare(right.to) || left.ticker.localeCompare(right.ticker));
  return { count: rows.length, rows: rows.slice(0, limit) };
}

/**
 * 异动规则码的文字说明。
 *
 * 只收「次数类」的 1/2/3/8：这几条的阈值与板块无关。4–7 是「累计偏离值」档，
 * 科创板（上游 `s=5`）用的是更严的阈值，但上游不把「用了哪一档」写进响应 ——
 * 硬贴一段阈值文字会把 -60% 的档说成 -50%，所以那几档只给代码与实测偏离值。
 */
const ANOMALY_RULE_TEXT: Readonly<Record<number, string>> = {
  1: '主板连续 10 个交易日内 4 次同向异常波动',
  2: '创业板连续 10 个交易日内 3 次同向异常波动',
  3: '科创板连续 10 个交易日内 3 次同向异常波动',
  8: '北交所连续 10 个交易日内 3 次同向异常波动',
};

/** 异动记录的交易所：代码号段优先（北交所与深市在上游同为 `m=0`）。 */
function anomalyMarketOf(ticker: string, market: unknown): AnomalyRow['market'] {
  if (ticker.startsWith('92') || /^[48]/.test(ticker)) return 'bj';
  return market === 1 ? 'sh' : 'sz';
}

/** 解析异动池；`result !== 0`（如缺 team 的 `unknow team`）直接抛。 */
function parseAnomaly(body: Record<string, unknown>, limit: number): AnomalyPayload {
  if (body['result'] !== 0) {
    throw new FeedError('upstream-error',
      `东财异动接口拒绝：result=${String(body['result'])} msg=${String(body['msg'] ?? '')}`);
  }
  const rawDate = typeof body['date'] === 'number' ? String(body['date']) : textOf(body['date']);
  if (rawDate === undefined || !/^\d{8}$/.test(rawDate)) {
    throw new FeedError('upstream-error', '东财异动接口没有返回统计日，格式可能已变。');
  }
  const date = `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}`;
  // 直接校验 `data`：包成 `{diff: data}` 再走 `rankRowsOf` 时，`data: {}` 会被当成
  // 空字典放过，形状变了却报「今天没有异动」。
  const raw = body['data'];
  if (!Array.isArray(raw)) {
    throw new FeedError('upstream-error', '东财异动池的 data 不是数组，接口可能已变。');
  }
  const rows: AnomalyRow[] = [];
  for (const item of rowsOf(raw) ?? []) {
    const ticker = tickerOf(item['c']);
    const name = textOf(item['n']);
    if (ticker === undefined || name === undefined) continue;
    const ruleCode = numberOf(item['e']);
    const board = numberOf(item['s']);
    const changePct = numberOf(item['a']);
    const deviation = numberOf(item['x']);
    const days = numberOf(item['d']);
    rows.push({
      ticker,
      name,
      market: anomalyMarketOf(ticker, item['m']),
      ...(changePct === undefined ? {} : { changePct }),
      ...(deviation === undefined ? {} : { deviation }),
      ...(days === undefined ? {} : { days }),
      ...(ruleCode === undefined ? {} : { ruleCode }),
      ...(ruleCode === undefined || ANOMALY_RULE_TEXT[ruleCode] === undefined
        ? {}
        : { ruleText: ANOMALY_RULE_TEXT[ruleCode] }),
      ...(board === undefined ? {} : { board }),
    });
  }
  return { date, count: rows.length, rows: rows.slice(0, limit) };
}

/** 解析新股日历；发行价 0 / 缺省不写（定价前上游给 0 或 null）。 */
function parseIpo(raw: readonly Record<string, unknown>[], from: string, limit: number): IpoPayload {
  const rows: IpoRow[] = [];
  for (const row of raw) {
    const ticker = tickerOf(row['SECURITY_CODE']);
    const name = textOf(row['SECURITY_NAME']);
    const applyDate = dateTextOf(row['APPLY_DATE']);
    if (ticker === undefined || name === undefined || applyDate === undefined) continue;
    if (applyDate < from) continue;
    const board = textOf(row['MARKET']) ?? textOf(row['MARKET_TYPE_NEW']);
    const ballotDate = dateTextOf(row['BALLOT_NUM_DATE']);
    const listingDate = dateTextOf(row['LISTING_DATE']);
    const issuePrice = numberOf(row['ISSUE_PRICE']);
    const winRate = numberOf(row['ONLINE_ISSUE_LWR']);
    const firstDay = numberOf(row['LD_CLOSE_CHANGE']);
    rows.push({
      ticker,
      name,
      ...(board === undefined ? {} : { board }),
      applyDate,
      ...(ballotDate === undefined ? {} : { ballotDate }),
      ...(listingDate === undefined ? {} : { listingDate }),
      ...(issuePrice === undefined || issuePrice <= 0 ? {} : { issuePrice }),
      ...(winRate === undefined ? {} : { winRatePct: winRate }),
      ...(firstDay === undefined ? {} : { firstDayChangePct: firstDay }),
    });
  }
  rows.sort((left, right) => left.applyDate.localeCompare(right.applyDate)
    || left.ticker.localeCompare(right.ticker));
  return { from, count: rows.length, rows: rows.slice(0, limit) };
}

/** 人气榜里的 `SH600519` → `600519`（只认带前缀的 6 位码）。 */
function hotRankTickerOf(value: unknown): string | undefined {
  const text = textOf(value);
  const match = text === undefined ? null : /^(?:SH|SZ|BJ)(\d{6})$/.exec(text.toUpperCase());
  return match?.[1];
}

/**
 * 人气榜的名称与价格：一次 `ulist.np` 补全。
 *
 * 人气榜本身只给代码与名次。补全失败（`push2` 被风控）时返回空表 —— 排名仍然是
 * 真实的，卡片只用不到名称，不该因此整张榜失败。
 * @param port - 出站面。
 * @param rows - 人气榜原始行。
 * @returns 代码 → 名称/价格/涨跌幅。
 */
async function hotRankNames(
  port: EgressPort,
  rows: readonly Record<string, unknown>[],
): Promise<ReadonlyMap<string, { name?: string; price?: number; changePct?: number }>> {
  const codes = rows.map((row) => hotRankTickerOf(row['sc']))
    .filter((code): code is string => code !== undefined);
  const empty = new Map<string, { name?: string; price?: number; changePct?: number }>();
  if (codes.length === 0) return empty;
  const secids = codes.map((ticker) => {
    const market = ticker.startsWith('92') || /^[48]/.test(ticker) ? 0 : /^[569]/.test(ticker) ? 1 : 0;
    return `${String(market)}.${ticker}`;
  });
  try {
    const body = await getUlist(port, `fltt=2&invt=2&fields=f12,f14,f2,f3&secids=${secids.join(',')}`, '东财人气榜补全');
    const map = new Map<string, { name?: string; price?: number; changePct?: number }>();
    for (const row of rankRowsOf(dataOf(body, '东财人气榜补全'), 'diff', '东财人气榜补全')) {
      const ticker = tickerOf(row['f12']);
      if (ticker === undefined) continue;
      const name = textOf(row['f14']);
      const price = numberOf(row['f2']);
      const changePct = numberOf(row['f3']);
      map.set(ticker, {
        ...(name === undefined ? {} : { name }),
        ...(price === undefined ? {} : { price }),
        ...(changePct === undefined ? {} : { changePct }),
      });
    }
    return map.size > 0 ? map : empty;
  } catch {
    return empty;
  }
}

/** 解析人气榜；名称/价格由调用方补全，补不上不影响排名。 */
function parseHotRank(
  rows: readonly Record<string, unknown>[],
  names: ReadonlyMap<string, { name?: string; price?: number; changePct?: number }>,
): HotRankPayload {
  const out: HotRankRow[] = [];
  for (const row of rows) {
    const ticker = hotRankTickerOf(row['sc']);
    const rank = numberOf(row['rk']);
    if (ticker === undefined || rank === undefined) continue;
    const rankChange = numberOf(row['hisRc']);
    const meta = names.get(ticker);
    out.push({
      ticker,
      rank,
      ...(rankChange === undefined ? {} : { rankChange }),
      ...(meta?.name === undefined ? {} : { name: meta.name }),
      ...(meta?.price === undefined ? {} : { price: meta.price }),
      ...(meta?.changePct === undefined ? {} : { changePct: meta.changePct }),
    });
  }
  out.sort((left, right) => left.rank - right.rank);
  return { count: out.length, rows: out, enriched: out.every((one) => one.name !== undefined) };
}

/** 四池一页的上限：一次就取全，`limit` 只截返回行数（计数要用全量算）。 */
const POOL_PAGE_SIZE = 10_000;

/** 缺省的每池行数。 */
const DEFAULT_POOL_LIMIT = 30;

/** 四池的端点（上游四个接口只差端点与排序）。 */
type PoolKind = 'getTopicZTPool' | 'getTopicZBPool' | 'getTopicDTPool' | 'getYesterdayZTPool';

/** 请求一个池；空池是合法结果（当天没有跌停）。 */
async function limitPoolOf(
  port: EgressPort,
  kind: PoolKind,
  sort: string,
  day: string,
  what: string,
): Promise<Record<string, unknown> | undefined> {
  const url = `${ZT_BASE}/${kind}?ut=${ZT_UT}&dpt=wz.ztzt&Pageindex=0`
    + `&pagesize=${String(POOL_PAGE_SIZE)}&sort=${sort}&date=${day}`;
  const body = await getJson(port, url, what);
  return dataOf(body, what);
}

/**
 * 当日涨跌幅上限（百分数，留 0.5 的容差）。
 *
 * 顺序不能反：创业板/科创板的 ST 仍是 20%，先按代码段判再按名称判 ST。
 * @param ticker - 6 位代码。
 * @param name - 证券简称。
 * @returns 判定晋级用的阈值。
 */
function limitPctOf(ticker: string, name: string): number {
  if (/^(300|301|688|689)/.test(ticker)) return 19.5;
  if (ticker.startsWith('92') || /^[48]/.test(ticker)) return 29.5;
  if (name.toUpperCase().includes('ST')) return 4.8;
  return 9.5;
}

/** 炸板池行。 */
function brokenRowOf(row: Record<string, unknown>): LimitBrokenRow | undefined {
  const ticker = tickerOf(row['c']);
  const name = textOf(row['n']);
  const scaled = numberOf(row['p']);
  const limitScaled = numberOf(row['ztp']);
  const changePct = numberOf(row['zdp']);
  if (ticker === undefined || name === undefined) return undefined;
  if (scaled === undefined || limitScaled === undefined || changePct === undefined) return undefined;
  const turnover = numberOf(row['hs']);
  const firstSeal = sealTimeOf(row['fbt']);
  const breakTimes = numberOf(row['zbc']);
  const amplitude = numberOf(row['zf']);
  const industry = textOf(row['hybk']);
  return {
    ticker,
    name,
    price: scaled / 1000,
    limitPrice: limitScaled / 1000,
    changePct,
    ...(turnover === undefined ? {} : { turnover }),
    ...(firstSeal === undefined ? {} : { firstSeal }),
    ...(breakTimes === undefined ? {} : { breakTimes }),
    ...(amplitude === undefined ? {} : { amplitude }),
    ...(industry === undefined ? {} : { industry }),
  };
}

/** 跌停池行。 */
function limitDownRowOf(row: Record<string, unknown>): LimitDownRow | undefined {
  const ticker = tickerOf(row['c']);
  const name = textOf(row['n']);
  const scaled = numberOf(row['p']);
  const changePct = numberOf(row['zdp']);
  if (ticker === undefined || name === undefined) return undefined;
  if (scaled === undefined || changePct === undefined) return undefined;
  const turnover = numberOf(row['hs']);
  const sealFund = numberOf(row['fund']);
  const lastSeal = sealTimeOf(row['lbt']);
  const days = numberOf(row['days']);
  const openTimes = numberOf(row['oc']);
  const industry = textOf(row['hybk']);
  return {
    ticker,
    name,
    price: scaled / 1000,
    changePct,
    ...(turnover === undefined ? {} : { turnover }),
    ...(sealFund === undefined ? {} : { sealFund }),
    ...(lastSeal === undefined ? {} : { lastSeal }),
    ...(days === undefined ? {} : { days }),
    ...(openTimes === undefined ? {} : { openTimes }),
    ...(industry === undefined ? {} : { industry }),
  };
}

/** 昨日涨停池行；`promoted` 按板块上限判「今天还是涨停」。 */
function yesterdayRowOf(row: Record<string, unknown>): YesterdayLimitUpRow | undefined {
  const ticker = tickerOf(row['c']);
  const name = textOf(row['n']);
  const scaled = numberOf(row['p']);
  const changePct = numberOf(row['zdp']);
  if (ticker === undefined || name === undefined) return undefined;
  if (scaled === undefined || changePct === undefined) return undefined;
  const yesterdaySeal = sealTimeOf(row['yfbt']);
  const yesterdayStreak = numberOf(row['ylbc']);
  const industry = textOf(row['hybk']);
  return {
    ticker,
    name,
    price: scaled / 1000,
    changePct,
    ...(yesterdaySeal === undefined ? {} : { yesterdaySeal }),
    ...(yesterdayStreak === undefined ? {} : { yesterdayStreak }),
    promoted: changePct >= limitPctOf(ticker, name),
    ...(industry === undefined ? {} : { industry }),
  };
}

/** 连板梯队：板数 → 家数（1 板即首板）。 */
function ladderOf(rows: readonly LimitUpRow[]): Record<string, number> {
  const ladder: Record<string, number> = {};
  for (const row of rows) {
    const key = String(row.streak === undefined || row.streak < 1 ? 1 : row.streak);
    ladder[key] = (ladder[key] ?? 0) + 1;
  }
  return ladder;
}

/** 把一个已经是百分数的值收成两位小数。 */
function pctOf2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** 昨日涨停的今日表现汇总：平均、中位数与涨跌平家数（按全部行）。 */
function yesterdayReviewOf(rows: readonly YesterdayLimitUpRow[]): {
  readonly avgChangePct?: number;
  readonly medianChangePct?: number;
  readonly up: number;
  readonly down: number;
  readonly flat: number;
} {
  let up = 0;
  let down = 0;
  let flat = 0;
  let sum = 0;
  for (const row of rows) {
    sum += row.changePct;
    if (row.changePct > 0) up += 1;
    else if (row.changePct < 0) down += 1;
    else flat += 1;
  }
  if (rows.length === 0) return { up, down, flat };
  const sorted = rows.map((row) => row.changePct).sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 1
    ? sorted[middle]!
    : (sorted[middle - 1]! + sorted[middle]!) / 2;
  return {
    avgChangePct: pctOf2(sum / rows.length),
    medianChangePct: pctOf2(median),
    up,
    down,
    flat,
  };
}

/** 把四池装配成一份载荷；行按 `limit` 截断，计数与派生指标用全量。 */
function assembleLimitPools(input: {
  readonly date: string;
  readonly limitUp: readonly LimitUpRow[];
  readonly limitUpCount: number;
  readonly broken: readonly LimitBrokenRow[];
  readonly brokenCount: number;
  readonly limitDown: readonly LimitDownRow[];
  readonly limitDownCount: number;
  readonly yesterday: readonly YesterdayLimitUpRow[];
  readonly yesterdayCount: number;
  readonly limit: number;
}): LimitPoolsPayload {
  const promoted = input.yesterday.filter((one) => one.promoted).length;
  const review = yesterdayReviewOf(input.yesterday);
  const ladder = ladderOf(input.limitUp);
  const streaks = Object.keys(ladder).map(Number);
  const both = input.limitUpCount + input.brokenCount;
  return {
    date: input.date,
    limitUp: { count: input.limitUpCount, rows: input.limitUp.slice(0, input.limit) },
    broken: { count: input.brokenCount, rows: input.broken.slice(0, input.limit) },
    limitDown: { count: input.limitDownCount, rows: input.limitDown.slice(0, input.limit) },
    yesterday: {
      count: input.yesterdayCount,
      promoted,
      ...(review.avgChangePct === undefined ? {} : { avgChangePct: review.avgChangePct }),
      ...(review.medianChangePct === undefined ? {} : { medianChangePct: review.medianChangePct }),
      up: review.up,
      down: review.down,
      flat: review.flat,
      rows: input.yesterday.slice(0, input.limit),
    },
    sentiment: {
      ...(both === 0 ? {} : { breakRatePct: pctOf2(input.brokenCount / both * 100) }),
      maxStreak: streaks.length === 0 ? 0 : Math.max(...streaks),
      ladder,
      ...(input.yesterdayCount === 0
        ? {}
        : { promotionPct: pctOf2(promoted / input.yesterdayCount * 100) }),
    },
  };
}

/** 板块口径 → clist 的 `fs`。 */
const BOARD_FLOW_FS: Readonly<Record<BoardFlowType, string>> = {
  industry: 'm:90+t:2',
  concept: 'm:90+t:3',
  region: 'm:90+t:1',
};

/**
 * 周期 → 排序字段、主力净额、主力净占比、涨跌幅、领涨股。
 *
 * 10 日没有领涨股字段（上游不给），所以那一格是 `undefined`。
 */
const BOARD_FLOW_FIELDS: Readonly<Record<BoardFlowPeriod, {
  readonly sort: string;
  readonly main: string;
  readonly pct: string;
  readonly change: string;
  readonly leader?: string;
}>> = {
  today: { sort: 'f62', main: 'f62', pct: 'f184', change: 'f3', leader: 'f128' },
  '5d': { sort: 'f164', main: 'f164', pct: 'f165', change: 'f109', leader: 'f257' },
  '10d': { sort: 'f174', main: 'f174', pct: 'f175', change: 'f160' },
};

/** 解析板块资金流行；`today` 额外带四档。 */
function parseBoardFlow(
  body: Record<string, unknown>,
  boardType: BoardFlowType,
  period: BoardFlowPeriod,
  what: string,
): BoardFlowPayload {
  const spec = BOARD_FLOW_FIELDS[period];
  const rows: BoardFlowRow[] = [];
  for (const row of rankRowsOf(dataOf(body, what), 'diff', what)) {
    const code = textOf(row['f12']);
    const name = textOf(row['f14']);
    if (code === undefined || name === undefined) continue;
    const changePct = numberOf(row[spec.change]);
    const mainNet = numberOf(row[spec.main]);
    const mainPct = numberOf(row[spec.pct]);
    const leader = spec.leader === undefined ? undefined : textOf(row[spec.leader]);
    const tiers = period === 'today'
      ? {
          ...(numberOf(row['f66']) === undefined ? {} : { superLarge: numberOf(row['f66']) }),
          ...(numberOf(row['f72']) === undefined ? {} : { large: numberOf(row['f72']) }),
          ...(numberOf(row['f78']) === undefined ? {} : { medium: numberOf(row['f78']) }),
          ...(numberOf(row['f84']) === undefined ? {} : { small: numberOf(row['f84']) }),
        }
      : undefined;
    rows.push({
      code,
      name,
      ...(changePct === undefined ? {} : { changePct }),
      ...(mainNet === undefined ? {} : { mainNet }),
      ...(mainPct === undefined ? {} : { mainPct }),
      ...(leader === undefined ? {} : { leader }),
      ...(tiers === undefined || Object.keys(tiers).length === 0 ? {} : { tiers }),
    });
  }
  return { boardType, period, rows };
}

/** 可转债单页上限：过滤掉已摘牌后仍够 `limit`，一次拿完不再翻页。 */
const CONVERTIBLE_PAGE_SIZE = 500;

/** 可转债的行情列（数据中心按 `quoteColumns` 现算，不需要 push2）。 */
const CONVERTIBLE_QUOTES = 'f2~01~CONVERT_STOCK_CODE~CONVERT_STOCK_PRICE,'
  + 'f235~10~SECURITY_CODE~TRANSFER_PRICE,'
  + 'f236~10~SECURITY_CODE~TRANSFER_VALUE,'
  + 'f2~10~SECURITY_CODE~CURRENT_BOND_PRICE,'
  + 'f237~10~SECURITY_CODE~TRANSFER_PREMIUM_RATIO';

/**
 * 可转债状态。
 *
 * 东财在赎回/到期公告后就提前填上摘牌日，摘牌日之前仍在交易；上市日同理可能提前
 * 填上，上市日之前算 `upcoming`。退市板块（`STAS00`）的转债两个日期都不填，按已
 * 摘牌处理。市场号认不出时不猜。
 * @param row - 上游行。
 * @param today - 北京时间今天。
 * @returns 状态。
 */
function convertibleStatusOf(row: Record<string, unknown>, today: string): ConvertibleBondStatus {
  const listing = dateTextOf(row['LISTING_DATE']);
  const delist = dateTextOf(row['DELIST_DATE']);
  const market = textOf(row['TRADE_MARKET']);
  const apply = dateTextOf(row['PUBLIC_START_DATE']);
  if ((delist !== undefined && delist <= today) || market === 'STAS00') return 'delisted';
  if (market !== 'CNSESH' && market !== 'CNSESZ') return 'unknown';
  if (listing !== undefined && listing <= today) return 'listed';
  if (listing !== undefined || apply !== undefined) return 'upcoming';
  return 'unknown';
}

/** 解析可转债行。 */
function parseConvertibleBonds(
  raw: readonly Record<string, unknown>[],
  today: string,
  includeDelisted: boolean,
  limit: number,
): ConvertibleBondsPayload {
  const rows: ConvertibleBondRow[] = [];
  for (const row of raw) {
    const code = tickerOf(row['SECURITY_CODE']);
    const name = textOf(row['SECURITY_NAME_ABBR']);
    if (code === undefined || name === undefined) continue;
    const status = convertibleStatusOf(row, today);
    if (status === 'delisted' && !includeDelisted) continue;
    const stockCode = tickerOf(row['CONVERT_STOCK_CODE']);
    const rating = textOf(row['RATING']);
    const sizeYi = numberOf(row['ACTUAL_ISSUE_SCALE']);
    const applyDate = dateTextOf(row['PUBLIC_START_DATE']);
    const listingDate = dateTextOf(row['LISTING_DATE']);
    const delistDate = dateTextOf(row['DELIST_DATE']);
    const expireDate = dateTextOf(row['EXPIRE_DATE']);
    const convertStart = dateTextOf(row['TRANSFER_START_DATE']);
    const initialConvertPrice = numberOf(row['INITIAL_TRANSFER_PRICE']);
    const convertPrice = numberOf(row['TRANSFER_PRICE']);
    const bondPrice = numberOf(row['CURRENT_BOND_PRICE']);
    const stockPrice = numberOf(row['CONVERT_STOCK_PRICE']);
    const convertValue = numberOf(row['TRANSFER_VALUE']);
    const premiumPct = numberOf(row['TRANSFER_PREMIUM_RATIO']);
    rows.push({
      code,
      name,
      status,
      ...(stockCode === undefined ? {} : { stockCode }),
      ...(rating === undefined ? {} : { rating }),
      ...(sizeYi === undefined ? {} : { sizeYi }),
      ...(applyDate === undefined ? {} : { applyDate }),
      ...(listingDate === undefined ? {} : { listingDate }),
      ...(delistDate === undefined ? {} : { delistDate }),
      ...(expireDate === undefined ? {} : { expireDate }),
      ...(convertStart === undefined ? {} : { convertStart }),
      ...(initialConvertPrice === undefined ? {} : { initialConvertPrice }),
      ...(convertPrice === undefined ? {} : { convertPrice }),
      ...(bondPrice === undefined ? {} : { bondPrice }),
      ...(stockPrice === undefined ? {} : { stockPrice }),
      ...(convertValue === undefined ? {} : { convertValue }),
      ...(premiumPct === undefined ? {} : { premiumPct }),
    });
  }
  return { count: rows.length, rows: rows.slice(0, limit) };
}

/** LPR 分页上限：1578 行总共 4 页，给 20 页是格式变化时的止损。 */
const LPR_MAX_PAGES = 20;

/** LPR 单页行数。 */
const LPR_PAGE_SIZE = 500;

/** LPR 一次最多返回多少期：全历史 1500 多期，给 2000 就够。 */
const LPR_LIMIT_MAX = 2000;

/**
 * 翻完一个数据中心的报表。
 *
 * 只给「全历史」这种必须完整的读用：中途失败直接抛，不把半份历史当全历史。
 * @param port - 出站面。
 * @param reportName - 报表名。
 * @param columns - 需要的列。
 * @param sortColumns - 排序列。
 * @param sortTypes - 排序方向。
 * @param what - 诊断名。
 * @returns 全部行。
 */
async function datacenterAllRows(
  port: EgressPort,
  reportName: string,
  columns: string,
  sortColumns: string,
  sortTypes: string,
  what: string,
): Promise<readonly Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  for (let page = 1; page <= LPR_MAX_PAGES; page += 1) {
    const query = new URLSearchParams({
      reportName,
      columns,
      pageNumber: String(page),
      pageSize: String(LPR_PAGE_SIZE),
      sortColumns,
      sortTypes,
      source: 'WEB',
      client: 'WEB',
    });
    const body = await getJson(
      port,
      `${DATACENTER_BASE}/api/data/v1/get?${query.toString()}`,
      what,
      'https://data.eastmoney.com/',
    );
    if (body['success'] === false) {
      if (body['code'] === 9201) return rows;
      throw new FeedError('upstream-error', `${what}返回失败。`);
    }
    const result = recordOf(body['result']);
    const data = result?.['data'];
    if (!Array.isArray(data)) {
      throw new FeedError('upstream-error', `${what}缺少 data 数组，接口可能已变。`);
    }
    for (const raw of data) {
      const row = recordOf(raw);
      if (row !== undefined) rows.push(row);
    }
    const pages = numberOf(result?.['pages']) ?? 1;
    if (page >= pages) return rows;
  }
  throw new FeedError('upstream-error', `${what}超过 ${String(LPR_MAX_PAGES)} 页仍未取完，接口可能已变。`);
}

/** 解析 LPR 行；旧机制的「贷款基准利率」行 LPR1Y 为空，按上游约定剔除。 */
function parseLpr(
  raw: readonly Record<string, unknown>[],
  from: string | undefined,
  limit: number,
): LprPayload {
  const rows: LprRow[] = [];
  for (const row of raw) {
    const date = dateTextOf(row['TRADE_DATE']);
    const lpr1y = numberOf(row['LPR1Y']);
    if (date === undefined || lpr1y === undefined) continue;
    if (from !== undefined && date < from) continue;
    const lpr5y = numberOf(row['LPR5Y']);
    rows.push({ date, lpr1y, ...(lpr5y === undefined ? {} : { lpr5y }) });
  }
  rows.sort((left, right) => right.date.localeCompare(left.date));
  return { count: rows.length, rows: rows.slice(0, limit) };
}

/** 造 dataset 的可注入面（测试用；生产缺省值）。 */
export interface DatasetOptions {
  /** 当前毫秒；涨停池的缺省 `date` 与日历的窗口起点用它算北京时间今天。 */
  readonly now?: () => number;
  /**
   * 宏观日历的主机候选（主站在前、镜像在后）。
   *
   * 上游今天只有一个公开主机；保留这个注入口是为了让「可重试的失败才换主机、429/4xx 不换」
   * 这条纪律可测，而不是为测试在产物里留一条假镜像。
   */
  readonly calendarHosts?: readonly string[];
  /**
   * 并购重组的主机候选（主站在前、镜像在后）。
   *
   * 生产有 `datacenter-web` 与旧域名 `datacenter` 两台；注入口让测试用假主机钉住
   * 「可重试的失败才换、429/4xx 不换」这条纪律，不必真的打上游。
   */
  readonly maHosts?: readonly string[];
}

/** 回购进度码 → 用户能读的进度名；上游另有两个未公开码，认不出时只留原码。 */
const BUYBACK_PROGRESS: Readonly<Record<string, string>> = {
  '001': '董事会预案',
  '002': '股东大会通过',
  '003': '股东大会否决',
  '004': '实施中',
  '005': '停止实施',
  '006': '完成实施',
};

/**
 * 业绩预告。
 *
 * 一次预告按指标拆成多行（净利润 / 扣非 / 营收），所以同一只票会出现多次 ——
 * 合并成一行会让「净利润」被「营收」覆盖。金额单位元、变动单位百分数，
 * 缺的字段留 undefined，界面上才不会把「没披露」画成 0。
 */
function parseEarningsForecast(
  raw: readonly Record<string, unknown>[],
  limit: number,
): EarningsForecastPayload {
  const rows: EarningsForecastRow[] = [];
  for (const row of raw) {
    const ticker = tickerOf(row['SECURITY_CODE']);
    const name = textOf(row['SECURITY_NAME_ABBR']);
    if (ticker === undefined || name === undefined) continue;
    const noticeDate = dateTextOf(row['NOTICE_DATE']);
    const reportDate = dateTextOf(row['REPORT_DATE']);
    const indicator = textOf(row['PREDICT_FINANCE']);
    const forecastType = textOf(row['PREDICT_TYPE']);
    const amountLower = numberOf(row['PREDICT_AMT_LOWER']);
    const amountUpper = numberOf(row['PREDICT_AMT_UPPER']);
    const changePctLower = numberOf(row['ADD_AMP_LOWER']);
    const changePctUpper = numberOf(row['ADD_AMP_UPPER']);
    const priorYearAmount = numberOf(row['PREYEAR_SAME_PERIOD']);
    const reason = textOf(row['CHANGE_REASON_EXPLAIN']);
    rows.push({
      ticker,
      name,
      ...(noticeDate === undefined ? {} : { noticeDate }),
      ...(reportDate === undefined ? {} : { reportDate }),
      ...(indicator === undefined ? {} : { indicator }),
      ...(forecastType === undefined ? {} : { forecastType }),
      ...(amountLower === undefined ? {} : { amountLower }),
      ...(amountUpper === undefined ? {} : { amountUpper }),
      ...(changePctLower === undefined ? {} : { changePctLower }),
      ...(changePctUpper === undefined ? {} : { changePctUpper }),
      ...(priorYearAmount === undefined ? {} : { priorYearAmount }),
      ...(reason === undefined ? {} : { reason }),
    });
  }
  rows.sort((left, right) => (right.noticeDate ?? '').localeCompare(left.noticeDate ?? '')
    || left.ticker.localeCompare(right.ticker));
  return { count: rows.length, rows: rows.slice(0, limit) };
}

/** 机构调研。汇总口径（`NUMBERNEW=1`）也带机构名，所以两种口径共用同一个解析。 */
function parseInstitutionSurvey(
  raw: readonly Record<string, unknown>[],
  limit: number,
): InstitutionSurveyPayload {
  const rows: InstitutionSurveyRow[] = [];
  for (const row of raw) {
    const ticker = tickerOf(row['SECURITY_CODE']);
    const name = textOf(row['SECURITY_NAME_ABBR']);
    if (ticker === undefined || name === undefined) continue;
    const noticeDate = dateTextOf(row['NOTICE_DATE']);
    const surveyStart = dateTextOf(row['RECEIVE_START_DATE']);
    const surveyEnd = dateTextOf(row['RECEIVE_END_DATE']);
    const orgCount = numberOf(row['SUM']);
    const way = textOf(row['RECEIVE_WAY_EXPLAIN']);
    const place = textOf(row['RECEIVE_PLACE']);
    const receptionist = textOf(row['RECEPTIONIST']);
    const orgName = textOf(row['RECEIVE_OBJECT']);
    const orgType = textOf(row['ORG_TYPE']);
    const investigators = textOf(row['INVESTIGATORS']);
    rows.push({
      ticker,
      name,
      ...(noticeDate === undefined ? {} : { noticeDate }),
      ...(surveyStart === undefined ? {} : { surveyStart }),
      ...(surveyEnd === undefined ? {} : { surveyEnd }),
      ...(orgCount === undefined ? {} : { orgCount }),
      ...(way === undefined ? {} : { way }),
      ...(place === undefined ? {} : { place }),
      ...(receptionist === undefined ? {} : { receptionist }),
      ...(orgName === undefined ? {} : { orgName }),
      ...(orgType === undefined ? {} : { orgType }),
      ...(investigators === undefined ? {} : { investigators }),
    });
  }
  rows.sort((left, right) => (right.noticeDate ?? '').localeCompare(left.noticeDate ?? '')
    || left.ticker.localeCompare(right.ticker));
  return { count: rows.length, rows: rows.slice(0, limit) };
}

/**
 * 股东增减持。
 *
 * 股数用带符号的 `CHANGE_NUM_SYMBOL`（减持为负）；`AFTER_CHANGE_RATE` 名字像「变动后」，
 * 实测是**本次变动占总股本**（与变动股数 ÷ 总股本对得上）。
 */
function parseHolderTrades(
  raw: readonly Record<string, unknown>[],
  limit: number,
): HolderTradesPayload {
  const rows: HolderTradeRow[] = [];
  for (const row of raw) {
    const ticker = tickerOf(row['SECURITY_CODE']);
    const name = textOf(row['SECURITY_NAME_ABBR']);
    const holder = textOf(row['HOLDER_NAME']);
    if (ticker === undefined || name === undefined || holder === undefined) continue;
    const direction = textOf(row['DIRECTION']);
    const changeShares10k = numberOf(row['CHANGE_NUM_SYMBOL']);
    const changePctTotal = numberOf(row['AFTER_CHANGE_RATE']);
    const changePctFloat = numberOf(row['CHANGE_FREE_RATIO']);
    const afterShares10k = numberOf(row['AFTER_HOLDER_NUM']);
    const afterPctTotal = numberOf(row['HOLD_RATIO']);
    const avgPrice = numberOf(row['TRADE_AVERAGE_PRICE']);
    const channel = textOf(row['MARKET']);
    const startDate = dateTextOf(row['START_DATE']);
    const endDate = dateTextOf(row['END_DATE']);
    const noticeDate = dateTextOf(row['NOTICE_DATE']);
    rows.push({
      ticker,
      name,
      holder,
      ...(direction === undefined ? {} : { direction }),
      ...(changeShares10k === undefined ? {} : { changeShares10k }),
      ...(changePctTotal === undefined ? {} : { changePctTotal }),
      ...(changePctFloat === undefined ? {} : { changePctFloat }),
      ...(afterShares10k === undefined ? {} : { afterShares10k }),
      ...(afterPctTotal === undefined ? {} : { afterPctTotal }),
      ...(avgPrice === undefined ? {} : { avgPrice }),
      ...(channel === undefined ? {} : { channel }),
      ...(startDate === undefined ? {} : { startDate }),
      ...(endDate === undefined ? {} : { endDate }),
      ...(noticeDate === undefined ? {} : { noticeDate }),
    });
  }
  rows.sort((left, right) => (right.noticeDate ?? '').localeCompare(left.noticeDate ?? '')
    || left.ticker.localeCompare(right.ticker));
  return { count: rows.length, rows: rows.slice(0, limit) };
}

/** 股票回购方案与进度。 */
function parseBuybacks(
  raw: readonly Record<string, unknown>[],
  limit: number,
): BuybackPayload {
  const rows: BuybackRow[] = [];
  for (const row of raw) {
    const ticker = tickerOf(row['DIM_SCODE']);
    const name = textOf(row['SECURITYSHORTNAME']);
    if (ticker === undefined || name === undefined) continue;
    const progressCode = textOf(row['REPURPROGRESS']);
    const planStart = dateTextOf(row['REPURSTARTDATE']);
    const planEnd = dateTextOf(row['REPURENDDATE']);
    const priceCap = numberOf(row['REPURPRICECAP']);
    const sharesLower = numberOf(row['REPURNUMLOWER']);
    const sharesUpper = numberOf(row['REPURNUMCAP']);
    const amountLower = numberOf(row['REPURAMOUNTLOWER']);
    const amountUpper = numberOf(row['REPURAMOUNTLIMIT']);
    const doneShares = numberOf(row['REPURNUM']);
    const doneAmount = numberOf(row['REPURAMOUNT']);
    const latestNotice = dateTextOf(row['UPDATEDATE']);
    const objective = textOf(row['REPUROBJECTIVE']);
    const progress = progressCode === undefined ? undefined : BUYBACK_PROGRESS[progressCode];
    rows.push({
      ticker,
      name,
      ...(progress === undefined ? {} : { progress }),
      ...(progressCode === undefined ? {} : { progressCode }),
      ...(planStart === undefined ? {} : { planStart }),
      ...(planEnd === undefined ? {} : { planEnd }),
      ...(priceCap === undefined ? {} : { priceCap }),
      ...(sharesLower === undefined ? {} : { sharesLower }),
      ...(sharesUpper === undefined ? {} : { sharesUpper }),
      ...(amountLower === undefined ? {} : { amountLower }),
      ...(amountUpper === undefined ? {} : { amountUpper }),
      ...(doneShares === undefined ? {} : { doneShares }),
      ...(doneAmount === undefined ? {} : { doneAmount }),
      ...(latestNotice === undefined ? {} : { latestNotice }),
      ...(objective === undefined ? {} : { objective }),
    });
  }
  rows.sort((left, right) => (right.latestNotice ?? '').localeCompare(left.latestNotice ?? '')
    || left.ticker.localeCompare(right.ticker));
  return { count: rows.length, rows: rows.slice(0, limit) };
}

/**
 * 东财的横截面 dataset：首页六张数据卡（另有一张无 dataset 的数据中心入口卡；
 * 财经日历数据来源华尔街见闻）+ 行情侧栏/9 工具用的
 * 涨跌家数、个股排行、板块热点、主力资金与资讯，以及行情页 ETF 分类的 ETF 行情榜。
 *
 * 载荷形状见 `shared/datasets.ts`：卡片只认那几种形状，核心不认识字段。
 * @param options - 时钟与主机（测试注入）。
 * @returns 二十一个 read-only provider（注册顺序无含义）。
 */
/** 中国结算股权质押周度统计（东财转口）。 */
const PLEDGE_REPORT = 'RPT_CSDC_LIST';

/** 质押数据按周发布，6 小时够用；同一周里多次读只打一次上游。 */
const PLEDGE_MIN_INTERVAL_MS = 6 * 60 * 60 * 1000;

/** 北交所不在中国结算的质押统计里。 */
function isBeijingTicker(ticker: string): boolean {
  return ticker.startsWith('92') || /^[48]/u.test(ticker);
}

/**
 * 解析质押行。
 *
 * 「无限售 + 限售 = 合计」是上游自报的三个数，对不上说明列名或口径变了 —— 这种
 * 表拿去算质押比例会静默错，所以直接抛。容差按 0.1%，避免上游各自的四舍五入。
 * @param rows - 上游行。
 * @param limit - 最多几行。
 * @param expectedDate - 读全市场时的统计日；每行都必须落在这一天。
 * @returns 载荷行。
 */
function parsePledge(
  rows: readonly Record<string, unknown>[],
  limit: number,
  expectedDate?: string,
): PledgeRow[] {
  const out: PledgeRow[] = [];
  for (const row of rows) {
    const date = dateTextOf(row['TRADE_DATE']);
    if (date === undefined || !/^\d{4}-\d{2}-\d{2}$/u.test(date)) {
      throw new FeedError('upstream-error', '东财质押行缺统计日，接口可能已变。');
    }
    if (expectedDate !== undefined && date !== expectedDate) {
      throw new FeedError('upstream-error', `东财质押请求 ${expectedDate} 却返回了 ${date}。`);
    }
    const ticker = textOf(row['SECURITY_CODE']);
    if (ticker === undefined || !/^\d{6}$/u.test(ticker)) {
      throw new FeedError('upstream-error', '东财质押行缺 6 位代码，接口可能已变。');
    }
    const name = textOf(row['SECURITY_NAME_ABBR']);
    if (name === undefined) {
      throw new FeedError('upstream-error', `东财质押 ${ticker} 没有名称。`);
    }
    const total = numberOf(row['REPURCHASE_BALANCE']);
    const free = numberOf(row['REPURCHASE_UNLIMITED_BALANCE']);
    const locked = numberOf(row['REPURCHASE_LIMITED_BALANCE']);
    if (total !== undefined && free !== undefined && locked !== undefined && total > 0
      && Math.abs(free + locked - total) > Math.max(1, total * 0.001)) {
      throw new FeedError('upstream-error', `东财质押 ${ticker} 的无限售 + 限售 ≠ 合计。`);
    }
    const industry = textOf(row['INDUSTRY']);
    const ratio = numberOf(row['PLEDGE_RATIO']);
    const marketCap = numberOf(row['PLEDGE_MARKET_CAP']);
    const dealCount = numberOf(row['PLEDGE_DEAL_NUM']);
    out.push({
      date,
      ticker,
      name,
      ...(industry === undefined ? {} : { industry }),
      ...(ratio === undefined ? {} : { pledgeRatioPct: ratio }),
      ...(total === undefined ? {} : { pledgedShares10k: total }),
      ...(marketCap === undefined ? {} : { pledgedMarketCap10k: marketCap }),
      ...(dealCount === undefined ? {} : { dealCount }),
      ...(free === undefined ? {} : { unrestrictedShares10k: free }),
      ...(locked === undefined ? {} : { restrictedShares10k: locked }),
    });
    if (out.length >= limit) break;
  }
  return out;
}

export function eastmoneyDatasetProviders(options: DatasetOptions = {}): readonly DatasetProvider[] {
  const now = options.now ?? Date.now;

  const hotStocks: DatasetProvider = {
    ...baseOf(
      HOT_STOCKS_DATASET,
      { zh: '热门股票', en: 'Hot stocks' },
      { zh: '沪深京 A 股涨幅榜', en: 'Top gainers across mainland A-shares' },
    ),
    params: { limit: { type: 'number', description: `1–${DATASET_LIMIT_MAX}，缺省 ${DEFAULT_STOCKS_LIMIT}` } },
    async read(ctx) {
      const limit = limitOf(ctx.params, DEFAULT_STOCKS_LIMIT);
      const query = `pn=1&pz=${limit}&po=1&np=1&fltt=2&invt=2&fid=f3`
        + `&fs=${FS_A_SHARES}&fields=f2,f3,f6,f12,f14`;
      const body = await getClist(ctx.port, query, '东财涨幅榜');
      return parseHotStocks(body);
    },
  };

  const hotSectors: DatasetProvider = {
    ...baseOf(
  HOT_SECTORS_DATASET,
      { zh: '热门板块', en: 'Hot sectors' },
      { zh: '行业板块涨跌与领涨股', en: 'Industry sector moves and their leaders' },
    ),
    params: { limit: { type: 'number', description: `1–${DATASET_LIMIT_MAX}，缺省 ${DEFAULT_SECTORS_LIMIT}` } },
    async read(ctx) {
      const limit = limitOf(ctx.params, DEFAULT_SECTORS_LIMIT);
      const query = `pn=1&pz=${limit}&po=1&np=1&fltt=2&invt=2&fid=f3`
        + `&fs=${FS_INDUSTRY}&fields=f3,f12,f14,f62,f128`;
      const body = await getClist(ctx.port, query, '东财行业板块');
      return parseHotSectors(body);
    },
  };

  const limitUp: DatasetProvider = {
    ...baseOf(
      LIMIT_UP_DATASET,
      { zh: '涨停聚焦', en: 'Limit-up focus' },
      { zh: '当日涨停池与连板数', en: 'Limit-up pool with streaks' },
    ),
    params: {
      limit: { type: 'number', description: `1–${DATASET_LIMIT_MAX}，缺省 ${DEFAULT_LIMIT_UP_LIMIT}` },
      date: { type: 'string', description: '交易日 YYYY-MM-DD，缺省北京时间今天' },
    },
    async read(ctx) {
      const limit = limitOf(ctx.params, DEFAULT_LIMIT_UP_LIMIT);
      const date = dateOf(ctx.params, now());
      const url = `${ZT_BASE}/getTopicZTPool?ut=${ZT_UT}&dpt=wz.ztzt&Pageindex=0`
        + `&pagesize=${limit}&sort=fbt:asc&date=${date.replaceAll('-', '')}`;
      const body = await getJson(ctx.port, url, '东财涨停池');
      return parseLimitUp(body);
    },
  };


  const breadth: DatasetProvider = {
    ...baseOf(
      BREADTH_DATASET,
      { zh: '涨跌家数', en: 'Market breadth' },
      { zh: '沪深两市上涨/下跌/平盘家数', en: 'Rising / falling / flat counts across Shanghai and Shenzhen' },
    ),
    minIntervalMs: MOVERS_MIN_INTERVAL_MS,
    cacheTtlMs: MOVERS_MIN_INTERVAL_MS,
    async read(ctx) {
      const query = 'fltt=2&invt=2&secids=1.000001,0.399001&fields=f12,f104,f105,f106';
      const body = await getUlist(ctx.port, query, '东财涨跌家数');
      return parseBreadth(body);
    },
  };

  const distribution: DatasetProvider = {
    ...baseOf(
      DISTRIBUTION_DATASET,
      { zh: '全市场涨跌分布', en: 'Advance/decline distribution' },
      {
        zh: '沪深京 A 股按涨跌幅分档的家数（13 档，含涨跌平三面）',
        en: 'A-share counts by daily change bucket across Shanghai, Shenzhen and Beijing',
      },
    ),
    minIntervalMs: DISTRIBUTION_MIN_INTERVAL_MS,
    cacheTtlMs: DISTRIBUTION_MIN_INTERVAL_MS,
    async read(ctx) {
      const query = `pn=1&pz=${DISTRIBUTION_MARKET_SIZE}&po=1&np=1&fltt=2&invt=2&fid=f3`
        + '&fs=m:0+t:6,m:0+t:80,m:1+t:2,m:1+t:23,m:0+t:81+s:2048&fields=f3';
      return parseDistribution(await getClist(ctx.port, query, '东财涨跌分布'));
    },
  };

  const sizeStyle: DatasetProvider = {
    ...baseOf(
      SIZE_STYLE_DATASET,
      { zh: '大小盘对比', en: 'Large vs small caps' },
      {
        zh: '沪深300 / 中证500 / 中证1000 / 国证2000 的同刻涨跌幅',
        en: 'Same-moment change for CSI 300, CSI 500, CSI 1000 and CNI 2000',
      },
    ),
    async read(ctx) {
      const query = `fltt=2&invt=2&secids=${SIZE_INDEX_SPECS.map((spec) => spec.secid).join(',')}`
        + '&fields=f2,f3,f12,f14';
      return parseSizeStyle(await getUlist(ctx.port, query, '东财规模指数'));
    },
  };

  const indexQuotes: DatasetProvider = {
    ...baseOf(
      INDEX_QUOTES_DATASET,
      { zh: 'A 股指数快照', en: 'A-share index snapshot' },
      { zh: '上证/深证/创业板/科创 50 最新快照', en: 'Latest snapshots for the four main A-share indices' },
    ),
    async read(ctx) {
      const query = `fltt=2&invt=2&secids=${INDEX_QUOTE_SPECS.map((spec) => spec.secid).join(',')}`
        + '&fields=f2,f3,f4,f6,f12,f15,f16,f17,f18,f124';
      const body = await getUlist(ctx.port, query, '东财指数快照');
      return parseIndexQuotes(body, now());
    },
  };

  const movers: DatasetProvider = {
    ...baseOf(
      MOVERS_DATASET,
      { zh: '个股排行', en: 'Stock movers' },
      { zh: '涨幅/跌幅/净流入/净流出四张榜', en: 'Gainers, losers, net inflow and net outflow' },
    ),
    minIntervalMs: MOVERS_MIN_INTERVAL_MS,
    cacheTtlMs: MOVERS_MIN_INTERVAL_MS,
    params: { limit: { type: 'number', description: `1–${MOVERS_LIMIT_MAX}，缺省 ${DEFAULT_MOVERS_LIMIT}` } },
    async read(ctx) {
      const limit = Math.min(MOVERS_LIMIT_MAX, limitOf(ctx.params, DEFAULT_MOVERS_LIMIT));
      const specs = [
        { id: 'gainers', sort: 'f3', order: 'desc' },
        { id: 'losers', sort: 'f3', order: 'asc' },
        { id: 'netInflow', sort: 'f62', order: 'desc' },
        { id: 'netOutflow', sort: 'f62', order: 'asc' },
      ] as const satisfies readonly { readonly id: MoverSection; readonly sort: string; readonly order: 'asc' | 'desc' }[];
      const settled = await Promise.allSettled(specs.map(async (spec) => ({
        id: spec.id,
        rows: parseMoverRows(
          await getClist(ctx.port, moverQuery(spec.sort, spec.order, limit), `东财${spec.id}`),
          `东财${spec.id}`,
        ),
      })));
      const lists: Record<MoverSection, MoverRow[]> = {
        gainers: [], losers: [], netInflow: [], netOutflow: [],
      };
      const unavailable: MoverSection[] = [];
      for (const [index, result] of settled.entries()) {
        const spec = specs[index]!;
        if (result.status === 'fulfilled') {
          lists[spec.id] = result.value.rows;
        } else {
          unavailable.push(spec.id);
        }
      }
      if (unavailable.length === specs.length) {
        const first = settled.find((one) => one.status === 'rejected');
        throw first?.status === 'rejected'
          ? first.reason
          : new FeedError('upstream-error', '东财个股排行全部失败。');
      }
      return { ...lists, unavailable } satisfies MoversPayload;
    },
  };

  const hotspots: DatasetProvider = {
    ...baseOf(
      HOTSPOTS_DATASET,
      { zh: '板块热点', en: 'Sector hotspots' },
      { zh: '行业/概念板块涨幅榜', en: 'Top industry and concept sectors by change' },
    ),
    minIntervalMs: HOTSPOTS_MIN_INTERVAL_MS,
    cacheTtlMs: HOTSPOTS_MIN_INTERVAL_MS,
    params: { limit: { type: 'number', description: `1–${HOTSPOTS_LIMIT_MAX}，缺省 ${DEFAULT_HOTSPOTS_LIMIT}` } },
    async read(ctx) {
      const limit = Math.min(HOTSPOTS_LIMIT_MAX, limitOf(ctx.params, DEFAULT_HOTSPOTS_LIMIT));
      const specs = [
        { id: 'industry', fs: FS_INDUSTRY },
        { id: 'concept', fs: FS_CONCEPT },
      ] as const satisfies readonly { readonly id: HotspotGroup; readonly fs: string }[];
      const settled = await Promise.allSettled(specs.map(async (spec) => ({
        id: spec.id,
        rows: parseHotspotRows(
          await getClist(ctx.port, hotspotQuery(spec.fs, limit), `东财${spec.id}板块`),
          `东财${spec.id}板块`,
        ),
      })));
      const groups: Record<HotspotGroup, HotspotRow[]> = { industry: [], concept: [] };
      const unavailable: HotspotGroup[] = [];
      for (const [index, result] of settled.entries()) {
        const spec = specs[index]!;
        if (result.status === 'fulfilled') {
          groups[spec.id] = result.value.rows;
        } else {
          unavailable.push(spec.id);
        }
      }
      if (unavailable.length === specs.length) {
        const first = settled.find((one) => one.status === 'rejected');
        throw first?.status === 'rejected'
          ? first.reason
          : new FeedError('upstream-error', '东财板块热点全部失败。');
      }
      return { ...groups, unavailable } satisfies HotspotsPayload;
    },
  };

  const capitalFlow: DatasetProvider = {
    ...baseOf(
      CAPITAL_FLOW_DATASET,
      { zh: '主力资金', en: 'Main funds' },
      { zh: '主力资金净流入榜', en: 'Main-fund net inflow ranking' },
    ),
    params: { limit: { type: 'number', description: `1–${DATASET_LIMIT_MAX}，缺省 ${DEFAULT_CAPITAL_FLOW_LIMIT}` } },
    async read(ctx) {
      const limit = limitOf(ctx.params, DEFAULT_CAPITAL_FLOW_LIMIT);
      // `fid=f62` + `po=1`：按主力净流入降序；`f184` 是净占比，卡片要它显示强度。
      const query = `pn=1&pz=${limit}&po=1&np=1&fltt=2&invt=2&fid=f62`
        + `&fs=${FS_A_SHARES}&fields=f12,f14,f2,f3,f62,f184`;
      const body = await getClist(ctx.port, query, '东财主力资金榜');
      return parseCapitalFlow(body);
    },
  };

  const calendar: DatasetProvider = {
    ...baseOf(
      CALENDAR_DATASET,
      { zh: '财经日历', en: 'Financial calendar' },
      {
        zh: '重要财经事件与数据发布（公布值/预期/前值，数据来源华尔街见闻）',
        en: 'Key events and data releases with actual, forecast and previous (source: Wallstreetcn)',
      },
    ),
    minIntervalMs: CALENDAR_MIN_INTERVAL_MS,
    cacheTtlMs: CALENDAR_MIN_INTERVAL_MS,
    params: { limit: { type: 'number', description: `1–${DATASET_LIMIT_MAX}，缺省 ${DEFAULT_CALENDAR_LIMIT}` } },
    async read(ctx) {
      const limit = limitOf(ctx.params, DEFAULT_CALENDAR_LIMIT);
      const nowMs = now();
      const firstDate = shanghaiToday(nowMs);
      const begin = Date.parse(`${firstDate}T00:00:00+08:00`) / 1000;
      const end = begin + CALENDAR_WINDOW_DAYS * 86400 - 1;
      const body = await getCalendar(
        ctx.port,
        options.calendarHosts ?? CALENDAR_HOSTS,
        begin,
        end,
        '华尔街见闻宏观日历',
      );
      const lastDate = shanghaiStamp(end).date;
      return parseCalendar(body, firstDate, lastDate, limit, nowMs);
    },
  };

  const ma: DatasetProvider = {
    ...baseOf(
      MA_DATASET,
      { zh: '并购重组', en: 'M&A and restructuring' },
      { zh: '并购重组事件与最新进展（标的/买方/金额）', en: 'Merger and restructuring events with target, buyer and amount' },
    ),
    minIntervalMs: MA_MIN_INTERVAL_MS,
    cacheTtlMs: MA_MIN_INTERVAL_MS,
    params: { limit: { type: 'number', description: `1–${DATASET_LIMIT_MAX}，缺省 ${DEFAULT_MA_LIMIT}` } },
    async read(ctx) {
      const limit = limitOf(ctx.params, DEFAULT_MA_LIMIT);
      const body = await getMa(ctx.port, options.maHosts ?? MA_HOSTS, limit, '东财并购重组');
      return parseMa(body, limit);
    },
  };

  const newsOf = (id: string, column: 101 | 102, fallbackLimit: number, max: number, title: { zh: string; en: string }, description: { zh: string; en: string }): DatasetProvider => ({
    ...baseOf(id, title, description),
    minIntervalMs: NEWS_MIN_INTERVAL_MS,
    cacheTtlMs: NEWS_MIN_INTERVAL_MS,
    params: { limit: { type: 'number', description: `1–${max}，缺省 ${fallbackLimit}` } },
    async read(ctx) {
      const limit = Math.min(max, limitOf(ctx.params, fallbackLimit));
      const what = column === 101 ? '东财要闻' : '东财快讯';
      const text = await getText(ctx.port, newsUrl(column, limit), what);
      const body = parseAjaxResult(text, what);
      return parseNews(body, limit, what);
    },
  });

  const headlines = newsOf(
    HEADLINES_DATASET, 101, DEFAULT_HEADLINES_LIMIT, HEADLINES_LIMIT_MAX,
    { zh: '要闻头条', en: 'Top headlines' },
    { zh: '精选财经要闻标题与摘要（东财）', en: 'Curated finance headlines and summaries (Eastmoney)' },
  );

  const flash = newsOf(
    FLASH_DATASET, 102, DEFAULT_FLASH_LIMIT, FLASH_LIMIT_MAX,
    { zh: '7×24 快讯', en: 'Live news wire' },
    { zh: '7×24 实时快讯（东财）', en: '7×24 live news wire (Eastmoney)' },
  );


  const trends: DatasetProvider = {
    ...baseOf(
      TRENDS_DATASET,
      { zh: '指数分时', en: 'Index intraday' },
      { zh: '上证/深成/创业板/科创综指的分时与均价', en: 'Intraday price and average for SSE, SZSE, ChiNext and STAR indices' },
    ),
    minIntervalMs: TRENDS_MIN_INTERVAL_MS,
    cacheTtlMs: TRENDS_MIN_INTERVAL_MS,
    async read(ctx) {
      const settled = await Promise.allSettled(INDEX_SECIDS.map(async (index) => ({
        id: index.id,
        trend: parseTrends(await getJson(ctx.port, trendsUrl(index.secid), `东财${index.id}分时`), index.id),
      })));
      const series: IndexTrend[] = [];
      const unavailable: string[] = [];
      for (const [index, result] of settled.entries()) {
        const spec = INDEX_SECIDS[index]!;
        if (result.status === 'fulfilled' && result.value.trend !== undefined) {
          series.push(result.value.trend);
        } else {
          unavailable.push(spec.id);
        }
      }
      if (series.length === 0) {
        const first = settled.find((one) => one.status === 'rejected');
        throw first?.status === 'rejected'
          ? first.reason
          : new FeedError('upstream-error', '东财指数分时全部失败。');
      }
      return { series, unavailable } satisfies TrendsPayload;
    },
  };

  /*
   * 单标的分时：详情页的「分时」tab 读它。与上面那份指数分时是同一个上游端点，
   * 但身份不同 —— 参数是代码，所以每次换标的都是另一次读取。
   */
  const symbolTrends: DatasetProvider = {
    ...baseOf(
      SYMBOL_TRENDS_DATASET,
      { zh: '个股分时', en: 'Symbol intraday' },
      {
        zh: '个股/ETF 当天的分时与均价（A 股、港股、美股）',
        en: 'Intraday price and average for one stock/ETF today (CN, HK, US)',
      },
    ),
    minIntervalMs: TRENDS_MIN_INTERVAL_MS,
    cacheTtlMs: TRENDS_MIN_INTERVAL_MS,
    params: { ticker: { type: 'string', description: '600519 / hk00700 / AAPL' } },
    async read(ctx) {
      const raw = tickerParamOf(ctx.params);
      if (raw === undefined) {
        throw new FeedError('bad-args', '需要 ticker（A 股 6 位 / 港股 5 位 / 美股代码）。');
      }
      return await fetchSymbolTrend(ctx.port, raw) satisfies SymbolTrendPayload;
    },
  };

  /*
   * 指数成分股：一份「某一刻的名单」，不是行情序列。它没有自己的轮询节奏 ——
   * 成分表按季度调整，60s 的下限 + 10min 的缓存已经足够，别把它塞进行情轮询。
   */
  const indexConstituents: DatasetProvider = {
    ...baseOf(
      INDEX_CONSTITUENTS_DATASET,
      { zh: '指数成分股', en: 'Index constituents' },
      { zh: '按 6 位指数代码取最新成分名单', en: 'Latest constituent list for a 6-digit index code' },
    ),
    minIntervalMs: 60_000,
    cacheTtlMs: 600_000,
    params: {
      index: { type: 'string', description: '6 位指数代码，如 000300' },
    },
    async read(ctx) {
      const raw = ctx.params['index'];
      const index = typeof raw === 'string' ? raw.trim() : '';
      if (!/^\d{6}$/.test(index)) {
        throw new FeedError('bad-args', 'index 必须是 6 位指数代码（如 000300）。');
      }
      /*
       * `slist` 的 `spt=11` 就是指数成分（`clist` 的 `fs=b:<code>` 在很多网络会被
       * WAF 直接断连）。`secid` 的第一段是市场：沪深指数 1，深证/国证指数 0。
       */
      const secid = `${/^(399|899)/.test(index) ? '0' : '1'}.${index}`;
      const query = `fltt=2&invt=2&secid=${secid}&spt=11&pi=0&pz=6000&po=1`
        + `&fields=f12,f13,f14`;
      const body = await getSlist(ctx.port, query, '东财指数成分股');
      return {
        index,
        rows: parseSlistConstituents(body, '东财指数成分股'),
      } satisfies IndexConstituentsPayload;
    },
  };

  const etfHoldings: DatasetProvider = {
    ...baseOf(
      ETF_HOLDINGS_DATASET,
      { zh: 'ETF 持仓', en: 'ETF holdings' },
      { zh: '天天基金 F10 的股票投资明细（A 股 ETF）', en: 'Fund F10 stock holdings (A-share ETFs)' },
    ),
    minIntervalMs: 60_000,
    cacheTtlMs: 21_600_000,
    params: {
      venue: { type: 'string', description: 'eastmoney.sh.etf / eastmoney.sz.etf 等' },
      ticker: { type: 'string', description: '6 位 ETF 代码' },
    },
    async read(ctx) {
      const venue = typeof ctx.params['venue'] === 'string' ? ctx.params['venue'].trim().toLowerCase() : '';
      const ticker = typeof ctx.params['ticker'] === 'string' ? ctx.params['ticker'].trim() : '';
      if (!/^\d{6}$/.test(ticker)) {
        throw new FeedError('bad-args', 'ticker 必须是 6 位 ETF 代码。');
      }
      const query = new URLSearchParams({ type: 'jjcc', code: ticker, topline: '10', year: '', month: '' });
      const text = await getText(
        ctx.port,
        `${FUND_BASE}/FundArchivesDatas.aspx?${query.toString()}`,
        '天天基金持仓',
        'https://fundf10.eastmoney.com/',
      );
      const content = /content:"([\s\S]*?)",arryear:/.exec(text)?.[1];
      if (content === undefined) {
        throw new FeedError('upstream-error', '天天基金持仓结构变了（找不到 content）。');
      }
      const html = content.replace(/\\"/g, '"').replace(/\\\//g, '/');
      const rows: IndexConstituent[] = [];
      for (const row of html.matchAll(/<tr>([\s\S]*?)<\/tr>/g)) {
        const cells = [...(row[1] ?? '').matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)]
          .map((one) => (one[1] ?? '').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim());
        const code = cells[1];
        const name = cells[2];
        if (code === undefined || name === undefined || !/^\d{6}$/.test(code) || name === '') continue;
        const weight = [...cells].reverse()
          .map((one) => /^(\d+(?:\.\d+)?)%$/.exec(one))
          .find((one) => one !== null);
        rows.push({
          code,
          name,
          ...(weight === null || weight === undefined ? {} : { weightPercent: Number(weight[1]) }),
        });
      }
      const asOf = /截止至：<font[^>]*>(\d{4}-\d{2}-\d{2})<\/font>/.exec(html)?.[1];
      return { venue, ticker, ...(asOf === undefined ? {} : { asOf }), rows } satisfies EtfHoldingsPayload;
    },
  };

  const stockOwnership: DatasetProvider = {
    ...baseOf(
      STOCK_OWNERSHIP_DATASET,
      { zh: '资金与股东', en: 'Ownership & flows' },
      { zh: '龙虎榜/两融/股东户数/分红/大宗（单段失败不影响其它段）', en: 'Dragon-tiger, margin, holders, dividends, block trades' },
    ),
    minIntervalMs: 60_000,
    cacheTtlMs: 900_000,
    params: {
      venue: { type: 'string', description: '任意 A 股 venue（tencent / sse / eastmoney.sh.stock …）' },
      ticker: { type: 'string', description: '6 位股票代码' },
    },
    async read(ctx) {
      const venue = typeof ctx.params['venue'] === 'string' ? ctx.params['venue'].trim().toLowerCase() : '';
      const ticker = typeof ctx.params['ticker'] === 'string' ? ctx.params['ticker'].trim() : '';
      if (secidOfStock(venue, ticker) === undefined) {
        throw new FeedError('bad-args', 'venue/ticker 不是可识别的沪深个股。');
      }
      const [dragonTiger, margin, holders, dividends, blockTrades] = await Promise.all([
        sectionOf<DragonTigerRow>(
          datacenter(ctx.port, 'RPT_DAILYBILLBOARD_DETAILSNEW', `(SECURITY_CODE="${ticker}")`, 20, 'TRADE_DATE'),
          (row) => {
            const date = dateTextOf(row['TRADE_DATE']);
            const netBuy = numberOf(row['BILLBOARD_NET_AMT']);
            if (date === undefined || netBuy === undefined) return undefined;
            return {
              date,
              reason: textOf(row['EXPLANATION']) ?? '',
              netBuy,
              ...(numberOf(row['TURNOVERRATE']) === undefined ? {} : { turnover: numberOf(row['TURNOVERRATE']) }),
            };
          },
        ),
        sectionOf<MarginRow>(
          datacenter(ctx.port, 'RPTA_WEB_RZRQ_GGMX', `(SCODE="${ticker}")`, 20, 'DATE'),
          (row) => {
            const date = dateTextOf(row['DATE']);
            if (date === undefined) return undefined;
            return {
              date,
              ...(numberOf(row['RZYE']) === undefined ? {} : { financingBalance: numberOf(row['RZYE']) }),
              ...(numberOf(row['RQYE']) === undefined ? {} : { securitiesBalance: numberOf(row['RQYE']) }),
              ...(numberOf(row['RZRQYE']) === undefined ? {} : { totalBalance: numberOf(row['RZRQYE']) }),
            };
          },
        ),
        sectionOf<HolderRow>(
          datacenter(ctx.port, 'RPT_HOLDERNUMLATEST', `(SECURITY_CODE="${ticker}")`, 10, 'END_DATE'),
          (row) => {
            const date = dateTextOf(row['END_DATE']);
            const holderNum = numberOf(row['HOLDER_NUM']);
            if (date === undefined || holderNum === undefined) return undefined;
            return {
              date,
              holderNum,
              ...(numberOf(row['HOLDER_NUM_RATIO']) === undefined ? {} : { changeRatio: numberOf(row['HOLDER_NUM_RATIO']) }),
              ...(numberOf(row['AVG_FREE_SHARES']) === undefined ? {} : { avgShares: numberOf(row['AVG_FREE_SHARES']) }),
            };
          },
        ),
        sectionOf<DividendRow>(
          datacenter(ctx.port, 'RPT_SHAREBONUS_DET', `(SECURITY_CODE="${ticker}")`, 10, 'EX_DIVIDEND_DATE'),
          (row) => {
            const date = dateTextOf(row['EX_DIVIDEND_DATE']);
            if (date === undefined) return undefined;
            return {
              date,
              ...(numberOf(row['PRETAX_BONUS_RMB']) === undefined ? {} : { bonusRmb: numberOf(row['PRETAX_BONUS_RMB']) }),
              ...(numberOf(row['TRANSFER_RATIO']) === undefined ? {} : { transferRatio: numberOf(row['TRANSFER_RATIO']) }),
              ...(numberOf(row['BONUS_RATIO']) === undefined ? {} : { bonusRatio: numberOf(row['BONUS_RATIO']) }),
              ...(textOf(row['ASSIGN_PROGRESS']) === undefined ? {} : { plan: textOf(row['ASSIGN_PROGRESS']) }),
            };
          },
        ),
        sectionOf<BlockTradeRow>(
          datacenter(ctx.port, 'RPT_DATA_BLOCKTRADE', `(SECURITY_CODE="${ticker}")`, 10, 'TRADE_DATE'),
          (row) => {
            const date = dateTextOf(row['TRADE_DATE']);
            if (date === undefined) return undefined;
            const price = numberOf(row['DEAL_PRICE']);
            const close = numberOf(row['CLOSE_PRICE']);
            return {
              date,
              ...(price === undefined ? {} : { price }),
              ...(price === undefined || close === undefined || close === 0
                ? {}
                : { premiumPct: Number((((price / close) - 1) * 100).toFixed(2)) }),
              ...(numberOf(row['DEAL_VOLUME']) === undefined ? {} : { volume: numberOf(row['DEAL_VOLUME']) }),
              ...(numberOf(row['DEAL_AMT']) === undefined ? {} : { amount: numberOf(row['DEAL_AMT']) }),
              ...(textOf(row['BUYER_NAME']) === undefined ? {} : { buyer: textOf(row['BUYER_NAME']) }),
              ...(textOf(row['SELLER_NAME']) === undefined ? {} : { seller: textOf(row['SELLER_NAME']) }),
            };
          },
        ),
      ]);
      return { venue, ticker, sections: { dragonTiger, margin, holders, dividends, blockTrades } } satisfies StockOwnershipPayload;
    },
  };

  const stockResearch: DatasetProvider = {
    ...baseOf(
      STOCK_RESEARCH_DATASET,
      { zh: '研报', en: 'Research' },
      { zh: '东财个股研报（标题/机构/评级/日期）', en: 'Eastmoney stock research (title, broker, rating, date)' },
    ),
    minIntervalMs: 60_000,
    cacheTtlMs: 900_000,
    params: {
      venue: { type: 'string', description: '任意 A 股 venue（tencent / sse / eastmoney.sh.stock …）' },
      ticker: { type: 'string', description: '6 位股票代码' },
      limit: { type: 'number', description: '最多条数，默认 20，上限 50' },
    },
    async read(ctx) {
      const venue = typeof ctx.params['venue'] === 'string' ? ctx.params['venue'].trim().toLowerCase() : '';
      const ticker = typeof ctx.params['ticker'] === 'string' ? ctx.params['ticker'].trim() : '';
      if (secidOfStock(venue, ticker) === undefined) {
        throw new FeedError('bad-args', 'venue/ticker 不是可识别的沪深个股。');
      }
      const rawLimit = ctx.params['limit'];
      const limit = typeof rawLimit === 'number' && Number.isFinite(rawLimit)
        ? Math.min(50, Math.max(1, Math.round(rawLimit)))
        : 20;
      const today = new Date().toISOString().slice(0, 10);
      const query = new URLSearchParams({
        qType: '0',
        code: ticker,
        pageSize: String(limit),
        pageNo: '1',
        beginTime: '2000-01-01',
        endTime: today,
      });
      const body = await getJson(
        ctx.port,
        `${REPORT_BASE}/report/list?${query.toString()}`,
        '东财研报',
        'https://data.eastmoney.com/',
      );
      const data = body['data'];
      if (data === null || data === undefined) {
        throw new FeedError('not-covered', '东财没有返回这只股票的研报。');
      }
      // 这个端点把数组直接放在 `data` 下（与其它 `data.diff` 的形状不同）。
      const record = Array.isArray(data) ? undefined : data as Record<string, unknown>;
      const list = Array.isArray(data) ? data : record?.['data'];
      if (!Array.isArray(list)) {
        throw new FeedError('upstream-error', '东财研报缺少 data 数组。');
      }
      const items: Array<{ id: string; title: string; org: string; publishedAt: string; rating?: string; url?: string }> = [];
      for (const raw of list) {
        if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue;
        const row = raw as Record<string, unknown>;
        const id = textOf(row['infoCode']);
        const title = textOf(row['title']);
        const org = textOf(row['orgSName']) ?? textOf(row['orgName']);
        const publishedAt = textOf(row['publishDate'])?.slice(0, 10);
        if (id === undefined || title === undefined || org === undefined || publishedAt === undefined) continue;
        const rating = textOf(row['emRatingName']);
        const epsThisYear = numberOf(row['predictThisYearEps']);
        const epsNextYear = numberOf(row['predictNextYearEps']);
        const epsNextTwoYears = numberOf(row['predictNextTwoYearEps']);
        items.push({
          id,
          title,
          org,
          publishedAt,
          ...(rating === undefined ? {} : { rating }),
          ...(epsThisYear === undefined ? {} : { epsThisYear }),
          ...(epsNextYear === undefined ? {} : { epsNextYear }),
          ...(epsNextTwoYears === undefined ? {} : { epsNextTwoYears }),
          url: `https://data.eastmoney.com/report/zw_stock.jshtml?infocode=${encodeURIComponent(id)}`,
        });
      }
      const hits = numberOf(record?.['hits'] ?? body['hits']) ?? items.length;
      return { venue, ticker, hits, items } satisfies StockResearchPayload;
    },
  };

  const stockFundFlow: DatasetProvider = {
    ...baseOf(
      STOCK_FUND_FLOW_DATASET,
      { zh: '资金流', en: 'Fund flow' },
      { zh: '个股日频主力/超大单/大单/中单/小单净流入', en: 'Daily main/super/large/medium/small net flow' },
    ),
    minIntervalMs: 60_000,
    cacheTtlMs: 300_000,
    params: {
      venue: { type: 'string', description: '任意 A 股 venue（tencent / sse / eastmoney.sh.stock …）' },
      ticker: { type: 'string', description: '6 位股票代码' },
      days: { type: 'number', description: '最近 N 个交易日，默认 20，上限 120' },
    },
    async read(ctx) {
      const venue = typeof ctx.params['venue'] === 'string' ? ctx.params['venue'].trim().toLowerCase() : '';
      const ticker = typeof ctx.params['ticker'] === 'string' ? ctx.params['ticker'].trim() : '';
      const secid = secidOfStock(venue, ticker);
      if (secid === undefined) {
        throw new FeedError('bad-args', 'venue/ticker 不是可识别的沪深个股。');
      }
      const rawDays = ctx.params['days'];
      const days = typeof rawDays === 'number' && Number.isFinite(rawDays)
        ? Math.min(120, Math.max(5, Math.round(rawDays)))
        : 20;
      const query = `lmt=${days}&klt=101&secid=${secid}`
        + '&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61,f62,f63';
      const body = await getJson(
        ctx.port,
        `${KLINE_BASE}/api/qt/stock/fflow/daykline/get?${query}`,
        '东财资金流',
      );
      const data = body['data'];
      if (data === null || data === undefined) {
        throw new FeedError('not-covered', '东财没有返回这只股票的资金流。');
      }
      if (typeof data !== 'object' || Array.isArray(data)) {
        throw new FeedError('upstream-error', '东财资金流 data 不是对象。');
      }
      const klines = (data as Record<string, unknown>)['klines'];
      if (!Array.isArray(klines)) {
        throw new FeedError('upstream-error', '东财资金流缺少 klines 数组。');
      }
      const points: FundFlowPoint[] = [];
      for (const raw of klines) {
        if (typeof raw !== 'string') continue;
        const parts = raw.split(',');
        const date = textOf(parts[0]);
        const mainNet = numberOf(parts[1]);
        const mainPct = numberOf(parts[6]);
        if (date === undefined || mainNet === undefined || mainPct === undefined) continue;
        const smallNet = numberOf(parts[2]);
        const mediumNet = numberOf(parts[3]);
        const largeNet = numberOf(parts[4]);
        const superLargeNet = numberOf(parts[5]);
        points.push({
          date,
          mainNet,
          mainPct,
          ...(smallNet === undefined ? {} : { smallNet }),
          ...(mediumNet === undefined ? {} : { mediumNet }),
          ...(largeNet === undefined ? {} : { largeNet }),
          ...(superLargeNet === undefined ? {} : { superLargeNet }),
        });
      }
      return {
        venue,
        ticker,
        ...(points.length === 0 ? {} : { summary: points[points.length - 1]! }),
        points,
      } satisfies StockFundFlowPayload;
    },
  };

  const stockSectors: DatasetProvider = {
    ...baseOf(
      STOCK_SECTORS_DATASET,
      { zh: '所属板块', en: 'Sectors' },
      { zh: '个股所属行业/概念板块', en: 'Industry/concept sectors of a stock' },
    ),
    minIntervalMs: 60_000,
    cacheTtlMs: 300_000,
    params: {
      venue: { type: 'string', description: '任意 A 股 venue（tencent / sse / eastmoney.sh.stock …）' },
      ticker: { type: 'string', description: '6 位股票代码' },
    },
    async read(ctx) {
      const venue = typeof ctx.params['venue'] === 'string' ? ctx.params['venue'].trim().toLowerCase() : '';
      const ticker = typeof ctx.params['ticker'] === 'string' ? ctx.params['ticker'].trim() : '';
      const secid = secidOfStock(venue, ticker);
      if (secid === undefined) {
        throw new FeedError('bad-args', 'venue/ticker 不是可识别的沪深个股。');
      }
      // spt=3 是「所属板块」；板块行同样在 diff 里，板块代码是 BK 开头。
      const query = `fltt=2&invt=2&secid=${secid}&spt=3&pi=0&pz=100&po=1`
        + `&fields=f12,f14,f2,f3`;
      const body = await getSlist(ctx.port, query, '东财所属板块');
      const data = body['data'];
      if (data === null || data === undefined) {
        throw new FeedError('not-covered', '东财没有返回这只股票的所属板块。');
      }
      if (typeof data !== 'object' || Array.isArray(data)) {
        throw new FeedError('upstream-error', '东财所属板块 data 不是对象。');
      }
      const rows = rowsOf((data as Record<string, unknown>)['diff']);
      if (rows === undefined) {
        throw new FeedError('upstream-error', '东财所属板块缺少 diff 数组。');
      }
      const sectors: Array<{ code: string; name: string; price?: number; changePct?: number }> = [];
      for (const row of rows) {
        const code = textOf(row['f12'])?.toUpperCase();
        const name = textOf(row['f14']);
        if (code === undefined || name === undefined || !/^BK\d{4}$/.test(code)) continue;
        const price = numberOf(row['f2']);
        const changePct = numberOf(row['f3']);
        sectors.push({
          code,
          name,
          ...(price === undefined ? {} : { price }),
          ...(changePct === undefined ? {} : { changePct }),
        });
      }
      return { venue, ticker, sectors } satisfies StockSectorsPayload;
    },
  };

  const boardMembers: DatasetProvider = {
    ...baseOf(
      BOARD_MEMBERS_DATASET,
      { zh: '板块成员', en: 'Board members' },
      { zh: '按 BK 板块代码取成员名单', en: 'Member list for a BK board code' },
    ),
    minIntervalMs: 60_000,
    cacheTtlMs: 600_000,
    params: {
      board: { type: 'string', description: 'BK 开头的板块代码，如 BK0475' },
    },
    async read(ctx) {
      const raw = ctx.params['board'];
      const board = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
      if (!/^BK\d{4}$/.test(board)) {
        throw new FeedError('bad-args', 'board 必须是 BK 开头的板块代码（如 BK0475）。');
      }
      // 东财的板块 secid 固定是 90.<BK>；`spt=11` 是成员表。
      const query = `fltt=2&invt=2&secid=90.${board}&spt=11&pi=0&pz=6000&po=1`
        + `&fields=f12,f13,f14`;
      const body = await getSlist(ctx.port, query, '东财板块成员');
      return {
        board,
        rows: parseSlistConstituents(body, '东财板块成员'),
      } satisfies BoardMembersPayload;
    },
  };

/** 榜单的 limit / sort 校验（ETF 与可转债共用）。 */
function rankParamsOf(params: DatasetReadContext['params']): { limit: number; sort: string } {
  const rawLimit = params['limit'];
  if (rawLimit !== undefined && (typeof rawLimit !== 'number' || !Number.isFinite(rawLimit))) {
    throw new FeedError('bad-args', 'limit 必须是 1–100 的数字。');
  }
  const rawSort = params['sort'];
  if (rawSort !== undefined && !ETF_SORTS.includes(rawSort as never)) {
    throw new FeedError('bad-args', 'sort 必须是 amount / gainers / losers。');
  }
  return { limit: limitOf(params, DEFAULT_ETF_LIMIT), sort: (rawSort ?? 'amount') as string };
}

/** 榜单查询串：成交额用 f6 降序，涨跌用 f3，跌幅把 po 反过来。 */
function rankQuery(limit: number, sort: string, fs: string): string {
  const fid = sort === 'amount' ? 'f6' : 'f3';
  const po = sort === 'losers' ? '0' : '1';
  return `pn=1&pz=${limit}&po=${po}&np=1&fltt=2&invt=2&fid=${fid}`
    + `&fs=${fs}&fields=f2,f3,f4,f5,f6,f12,f13,f14,f15,f16,f17,f18`;
}

  const etfQuotes: DatasetProvider = {
    ...baseOf(
      ETF_QUOTES_DATASET,
      { zh: 'ETF 行情', en: 'ETF quotes' },
      { zh: '活跃场内 ETF（成交额 / 涨幅 / 跌幅三种榜单）', en: 'Active exchange-traded funds by turnover, gainers or losers' },
    ),
    minIntervalMs: ETF_MIN_INTERVAL_MS,
    cacheTtlMs: ETF_MIN_INTERVAL_MS,
    maxBytes: ETF_QUOTES_MAX_BYTES,
    params: {
      limit: { type: 'number', description: `1–${DATASET_LIMIT_MAX}，缺省 ${DEFAULT_ETF_LIMIT}` },
      sort: { type: 'string', description: 'amount / gainers / losers，缺省 amount' },
    },
    async read(ctx) {
      const { limit, sort } = rankParamsOf(ctx.params);
      const body = await getClist(ctx.port, rankQuery(limit, sort, FS_ETF), '东财 ETF 榜单');
      return parseEtfQuotes(body);
    },
  };

  const convertibleQuotes: DatasetProvider = {
    ...baseOf(
      CONVERTIBLE_QUOTES_DATASET,
      { zh: '可转债行情', en: 'Convertible bond quotes' },
      { zh: '活跃可转债（成交额 / 涨幅 / 跌幅三种榜单）', en: 'Active convertible bonds by turnover, gainers or losers' },
    ),
    minIntervalMs: ETF_MIN_INTERVAL_MS,
    cacheTtlMs: ETF_MIN_INTERVAL_MS,
    maxBytes: ETF_QUOTES_MAX_BYTES,
    params: {
      limit: { type: 'number', description: `1–${DATASET_LIMIT_MAX}，缺省 ${DEFAULT_ETF_LIMIT}` },
      sort: { type: 'string', description: 'amount / gainers / losers，缺省 amount' },
    },
    async read(ctx) {
      const { limit, sort } = rankParamsOf(ctx.params);
      const body = await getClist(ctx.port, rankQuery(limit, sort, FS_CONVERTIBLE), '东财可转债榜单');
      return parseConvertibleQuotes(body);
    },
  };

  const worldIndices: DatasetProvider = {
    ...baseOf(
      WORLD_INDICES_DATASET,
      { zh: '全球指数', en: 'World indices' },
      { zh: '九个全球指数的快照（恒生 / 国企 / 日经 / 富时 / DAX / CAC / 道指 / 纳指 / 标普）', en: 'Snapshot of nine world indices' },
    ),
    minIntervalMs: WORLD_INDICES_MIN_INTERVAL_MS,
    cacheTtlMs: WORLD_INDICES_MIN_INTERVAL_MS,
    maxBytes: WORLD_INDICES_MAX_BYTES,
    // 一行一个 `100.<CODE>`；`ulist` 一次就能取完九格。
    async read(ctx) {
      const query = `fltt=2&invt=2&secids=${WORLD_INDEX_SPECS.map((spec) => spec.secid).join(',')}`
        + '&fields=f2,f3,f4,f12,f13,f15,f16,f17,f18,f124';
      const body = await getUlist(ctx.port, query, '东财全球指数');
      return parseWorldIndices(body);
    },
  };

  const hkMovers = overseasMovers(
    HK_MOVERS_DATASET,
    FS_HK,
    { zh: '港股涨跌榜', en: 'HK movers' },
    { zh: '港股的涨幅 / 跌幅榜（东财）', en: 'Hong Kong gainers and losers (Eastmoney)' },
  );
  const usMovers = overseasMovers(
    US_MOVERS_DATASET,
    FS_US,
    { zh: '美股涨跌榜', en: 'US movers' },
    { zh: '美股的涨幅 / 跌幅榜（东财）', en: 'US gainers and losers (Eastmoney)' },
  );

  const stRisk: DatasetProvider = {
    ...baseOf(
      ST_RISK_DATASET,
      { zh: '风险警示', en: 'Risk warnings' },
      { zh: '沪深京 ST / *ST 名单（名称、最新价、涨跌幅）', en: 'ST / *ST names across mainland exchanges' },
    ),
    minIntervalMs: 300_000,
    cacheTtlMs: 300_000,
    params: { limit: { type: 'number', description: `1–${DATASET_LIMIT_MAX}，缺省 ${DEFAULT_LIST_LIMIT}` } },
    async read(ctx) {
      const limit = limitOf(ctx.params, DEFAULT_LIST_LIMIT);
      // 风险警示板与北交所全表都在 clist 上，一次读两个主机请求，按同一份配额排队。
      const fields = 'f2,f3,f12,f13,f14';
      const shszQuery = `pn=1&pz=500&po=1&np=1&fltt=2&invt=2&fid=f12&fs=${FS_RISK_WARNING}&fields=${fields}`;
      const bjQuery = `pn=1&pz=500&po=1&np=1&fltt=2&invt=2&fid=f12&fs=${FS_BJ_ALL}&fields=${fields}`;
      const [shsz, bj] = await Promise.all([
        getClist(ctx.port, shszQuery, '东财风险警示板'),
        getClist(ctx.port, bjQuery, '东财北交所全表'),
      ]);
      // 风险警示板不是榜单：`diff` 缺席且 `total` 为 0 才算空（那时才是真的没有 ST）。
      return parseStRisk(
        rankRowsOf(dataOf(shsz, '东财风险警示板'), 'diff', '东财风险警示板'),
        rankRowsOf(dataOf(bj, '东财北交所全表'), 'diff', '东财北交所全表'),
        limit,
      );
    },
  };

  const lockup: DatasetProvider = {
    ...baseOf(
      LOCKUP_DATASET,
      { zh: '解禁日历', en: 'Lock-up calendar' },
      { zh: '未来窗口内的限售解禁批次（东财，按解禁日升序）', en: 'Upcoming share lock-up expiries, earliest first' },
    ),
    minIntervalMs: 600_000,
    cacheTtlMs: 600_000,
    params: {
      days: { type: 'number', description: `1–${LOCKUP_DAYS_MAX}，缺省 ${DEFAULT_LOCKUP_DAYS}` },
      limit: { type: 'number', description: `1–${DATASET_LIMIT_MAX}，缺省 ${DEFAULT_LIST_LIMIT}` },
    },
    async read(ctx) {
      const rawDays = ctx.params['days'];
      const days = rawDays === undefined
        ? DEFAULT_LOCKUP_DAYS
        : typeof rawDays === 'number' && Number.isInteger(rawDays) && rawDays >= 1 && rawDays <= LOCKUP_DAYS_MAX
          ? rawDays
          : undefined;
      if (days === undefined) {
        throw new FeedError('bad-args', `days 必须是 1–${LOCKUP_DAYS_MAX} 的整数。`);
      }
      const limit = limitOf(ctx.params, DEFAULT_LIST_LIMIT);
      const today = shanghaiToday(now());
      const to = addDays(today, days);
      const { rows } = await datacenterPage(
        ctx.port,
        'RPT_LIFT_STAGE',
        `(FREE_DATE>='${today}')(FREE_DATE<='${to}')`,
        500,
        'FREE_DATE',
        '1',
      );
      return parseLockup(rows, today, to, limit);
    },
  };

  const lhb: DatasetProvider = {
    ...baseOf(
      LHB_DATASET,
      { zh: '全市场龙虎榜', en: 'Market-wide dragon-tiger list' },
      { zh: '某个交易日的全部 A 股上榜记录（按净买入额降序）', en: 'Every A-share billboard entry for one session, by net buying' },
    ),
    minIntervalMs: 300_000,
    cacheTtlMs: 300_000,
    params: {
      date: { type: 'string', description: '交易日 YYYY-MM-DD，缺省最近一个交易日' },
      limit: { type: 'number', description: `1–${DATASET_LIMIT_MAX}，缺省 ${DEFAULT_LIST_LIMIT}` },
    },
    async read(ctx) {
      const rawDate = ctx.params['date'];
      if (rawDate !== undefined
        && (typeof rawDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(rawDate))) {
        throw new FeedError('bad-args', 'date 必须是 YYYY-MM-DD。');
      }
      const limit = limitOf(ctx.params, DEFAULT_LIST_LIMIT);
      const date = rawDate ?? await latestBillboardDate(ctx.port);
      const { rows } = await datacenterPage(
        ctx.port,
        'RPT_DAILYBILLBOARD_DETAILSNEW',
        `(TRADE_DATE='${date}')`,
        500,
        'BILLBOARD_NET_AMT',
        '-1',
      );
      return parseLhb(rows, date, limit);
    },
  };

  const monitor: DatasetProvider = {
    ...baseOf(
      MONITOR_DATASET,
      { zh: '重点监控', en: 'Exchange watch list' },
      { zh: '交易所重点监控 / 风险警示名单与生效窗口', en: 'Exchange watch list with its effective window' },
    ),
    minIntervalMs: 600_000,
    cacheTtlMs: 600_000,
    params: {
      limit: { type: 'number', description: `1–${DATASET_LIMIT_MAX}，缺省 ${DEFAULT_LIST_LIMIT}` },
      all: { type: 'boolean', description: 'true 时连已过期的一起返回；缺省只留窗口内的' },
    },
    async read(ctx) {
      const limit = limitOf(ctx.params, DEFAULT_LIST_LIMIT);
      const all = ctx.params['all'] === true;
      const raw = await getJsonArray(ctx.port, MONITOR_URL, '东财监控名单');
      return parseMonitor(raw, shanghaiToday(now()), !all, limit);
    },
  };

  const anomaly: DatasetProvider = {
    ...baseOf(
      ANOMALY_DATASET,
      { zh: '严重异常波动', en: 'Price anomalies' },
      { zh: '交易所「严重异常波动」口径的异动明细', en: 'Exchange-defined severe price anomalies' },
    ),
    minIntervalMs: 300_000,
    cacheTtlMs: 300_000,
    params: { limit: { type: 'number', description: `1–${DATASET_LIMIT_MAX}，缺省 ${DEFAULT_LIST_LIMIT}` } },
    async read(ctx) {
      const limit = limitOf(ctx.params, DEFAULT_LIST_LIMIT);
      const url = `${ANOMALY_URL}?${ANOMALY_PARAMS}&pageSize=${limit}&pageNo=1`;
      const body = await getJson(ctx.port, url, '东财异动池', 'https://vipmoney.eastmoney.com/');
      return parseAnomaly(body, limit);
    },
  };

  const ipo: DatasetProvider = {
    ...baseOf(
      IPO_DATASET,
      { zh: '新股申购', en: 'IPO calendar' },
      { zh: '按申购日升序的新股排期与中签率', en: 'Upcoming IPOs by application date' },
    ),
    minIntervalMs: 600_000,
    cacheTtlMs: 600_000,
    params: {
      limit: { type: 'number', description: `1–${DATASET_LIMIT_MAX}，缺省 ${DEFAULT_LIST_LIMIT}` },
      from: { type: 'string', description: '申购日下限 YYYY-MM-DD，缺省北京时间今天' },
    },
    async read(ctx) {
      const rawFrom = ctx.params['from'];
      if (rawFrom !== undefined && (typeof rawFrom !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(rawFrom))) {
        throw new FeedError('bad-args', 'from 必须是 YYYY-MM-DD。');
      }
      const limit = limitOf(ctx.params, DEFAULT_LIST_LIMIT);
      // 缺省窗口往回看一周：周末/空档期没有待申购时，卡片还能显示最近几批与其中签率。
      const from = rawFrom ?? addDays(shanghaiToday(now()), -7);
      const { rows } = await datacenterPage(
        ctx.port,
        'RPTA_APP_IPOAPPLY',
        `(APPLY_DATE>='${from}')`,
        200,
        'APPLY_DATE,SECURITY_CODE',
        '1,1',
      );
      return parseIpo(rows, from, limit);
    },
  };

  const hotRank: DatasetProvider = {
    ...baseOf(
      HOT_RANK_DATASET,
      { zh: '人气榜', en: 'Popularity rank' },
      { zh: '东财人气排名与名次变化（名称/价格二次补全）', en: 'Eastmoney popularity ranking with rank changes' },
    ),
    minIntervalMs: 60_000,
    cacheTtlMs: 60_000,
    params: { limit: { type: 'number', description: `1–${DATASET_LIMIT_MAX}，缺省 ${DEFAULT_LIST_LIMIT}` } },
    async read(ctx) {
      const limit = limitOf(ctx.params, DEFAULT_LIST_LIMIT);
      const body = await postJson(ctx.port, HOT_RANK_URL, {
        ...HOT_RANK_BODY,
        marketType: '',
        pageNo: 1,
        pageSize: limit,
      }, '东财人气榜');
      if (body['code'] !== undefined && body['code'] !== 0) {
        throw new FeedError('upstream-error', `东财人气榜返回错误码 ${String(body['code'])}。`);
      }
      const rows = rowsOf(body['data']);
      if (rows === undefined) {
        throw new FeedError('upstream-error', '东财人气榜的 data 不是行集合，接口可能已变。');
      }
      return parseHotRank(rows, await hotRankNames(ctx.port, rows));
    },
  };

  const limitPools: DatasetProvider = {
    ...baseOf(
      LIMIT_POOLS_DATASET,
      { zh: '涨停四池', en: 'Limit-up pools' },
      {
        zh: '涨停 / 炸板 / 跌停 / 昨日涨停 + 炸板率与晋级率',
        en: 'Limit-up, opened, limit-down and yesterday pools with break and promotion rates',
      },
    ),
    minIntervalMs: 60_000,
    cacheTtlMs: 60_000,
    params: {
      limit: { type: 'number', description: `每池行数 1–${DATASET_LIMIT_MAX}，缺省 ${DEFAULT_POOL_LIMIT}` },
      date: { type: 'string', description: '交易日 YYYY-MM-DD，缺省北京时间今天' },
    },
    async read(ctx) {
      const limit = limitOf(ctx.params, DEFAULT_POOL_LIMIT);
      const date = dateOf(ctx.params, now());
      const compact = date.replaceAll('-', '');
      const [up, broken, down, yesterday] = await Promise.all([
        limitPoolOf(ctx.port, 'getTopicZTPool', 'fbt:asc', compact, '东财涨停池'),
        limitPoolOf(ctx.port, 'getTopicZBPool', 'fbt:asc', compact, '东财炸板池'),
        limitPoolOf(ctx.port, 'getTopicDTPool', 'fund:asc', compact, '东财跌停池'),
        limitPoolOf(ctx.port, 'getYesterdayZTPool', 'zs:desc', compact, '东财昨日涨停池'),
      ]);
      // 涨停池沿用已有解析（`p` 是元×1000、`zttj` 退到连板数）。
      const upPayload = parseLimitUp({ data: up });
      const brokenRows = rankRowsOf(broken, 'pool', '东财炸板池')
        .map(brokenRowOf)
        .filter((one): one is LimitBrokenRow => one !== undefined);
      const downRows = rankRowsOf(down, 'pool', '东财跌停池')
        .map(limitDownRowOf)
        .filter((one): one is LimitDownRow => one !== undefined);
      const yesterdayRows = rankRowsOf(yesterday, 'pool', '东财昨日涨停池')
        .map(yesterdayRowOf)
        .filter((one): one is YesterdayLimitUpRow => one !== undefined);
      return assembleLimitPools({
        date,
        limitUp: upPayload.rows,
        limitUpCount: upPayload.count,
        broken: brokenRows,
        brokenCount: countOf(broken, brokenRows.length),
        limitDown: downRows,
        limitDownCount: countOf(down, downRows.length),
        yesterday: yesterdayRows,
        yesterdayCount: countOf(yesterday, yesterdayRows.length),
        limit,
      });
    },
  };

  const boardFlow: DatasetProvider = {
    ...baseOf(
      BOARD_FLOW_DATASET,
      { zh: '板块资金流', en: 'Board fund flow' },
      {
        zh: '行业 / 概念 / 地域 × 今日 / 5 日 / 10 日的主力净额与四档',
        en: 'Industry, concept and region net inflows for today, 5d and 10d',
      },
    ),
    params: {
      boardType: { type: 'string', description: 'industry / concept / region，缺省 industry' },
      period: { type: 'string', description: 'today / 5d / 10d，缺省 today' },
      limit: { type: 'number', description: `1–${DATASET_LIMIT_MAX}，缺省 ${DEFAULT_SECTORS_LIMIT}` },
    },
    async read(ctx) {
      const rawType = ctx.params['boardType'];
      if (rawType !== undefined && !BOARD_FLOW_TYPES.includes(rawType as never)) {
        throw new FeedError('bad-args', 'boardType 必须是 industry / concept / region。');
      }
      const rawPeriod = ctx.params['period'];
      if (rawPeriod !== undefined && !BOARD_FLOW_PERIODS.includes(rawPeriod as never)) {
        throw new FeedError('bad-args', 'period 必须是 today / 5d / 10d。');
      }
      const boardType = (rawType ?? 'industry') as BoardFlowType;
      const period = (rawPeriod ?? 'today') as BoardFlowPeriod;
      const limit = limitOf(ctx.params, DEFAULT_SECTORS_LIMIT);
      const spec = BOARD_FLOW_FIELDS[period];
      // 四档只在今日这一档请求：5 日/10 日上游没有分单口径。
      const tierFields = period === 'today' ? ',f66,f72,f78,f84' : '';
      const fields = `f3,f12,f14,${spec.main},${spec.pct}${spec.leader === undefined ? '' : `,${spec.leader}`}${tierFields}`;
      const query = `pn=1&pz=${limit}&po=1&np=1&fltt=2&invt=2&fid=${spec.sort}`
        + `&fs=${BOARD_FLOW_FS[boardType]}&fields=${fields}`;
      const body = await getClist(ctx.port, query, '东财板块资金流');
      return parseBoardFlow(body, boardType, period, '东财板块资金流');
    },
  };

  const industryResearch: DatasetProvider = {
    ...baseOf(
      INDUSTRY_RESEARCH_DATASET,
      { zh: '行业研报', en: 'Industry research' },
      { zh: '东财行业研报（行业 / 机构 / 评级 / 日期 / PDF）', en: 'Eastmoney industry research with ratings and PDF links' },
    ),
    minIntervalMs: 60_000,
    cacheTtlMs: 900_000,
    params: {
      industry: { type: 'string', description: "东财行业码（如 474）或 '*' 全行业，缺省 '*'" },
      limit: { type: 'number', description: '最多条数，缺省 20，上限 50' },
    },
    async read(ctx) {
      const rawIndustry = ctx.params['industry'];
      const industry = typeof rawIndustry === 'string' && rawIndustry.trim() !== ''
        ? rawIndustry.trim()
        : '*';
      const rawLimit = ctx.params['limit'];
      const limit = typeof rawLimit === 'number' && Number.isFinite(rawLimit)
        ? Math.min(50, Math.max(1, Math.round(rawLimit)))
        : 20;
      const query = new URLSearchParams({
        qType: '1',
        industryCode: industry,
        pageSize: String(limit),
        pageNo: '1',
        beginTime: '2000-01-01',
        endTime: shanghaiToday(now()),
        industry: '*',
        rating: '*',
        ratingChange: '*',
      });
      const body = await getJson(
        ctx.port,
        `${REPORT_BASE}/report/list?${query.toString()}`,
        '东财行业研报',
        'https://data.eastmoney.com/',
      );
      const list = body['data'];
      if (list === null || list === undefined) {
        // 行业码写错与「这个行业确实没有研报」上游分不出来：都按空表给，hits 为 0。
        return { industry, hits: 0, items: [] } satisfies IndustryResearchPayload;
      }
      if (!Array.isArray(list)) {
        throw new FeedError('upstream-error', '东财行业研报 data 不是数组，接口可能已变。');
      }
      const items: IndustryResearchPayload['items'][number][] = [];
      for (const raw of list) {
        if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue;
        const row = raw as Record<string, unknown>;
        const id = textOf(row['infoCode']);
        const title = textOf(row['title']);
        const org = textOf(row['orgSName']) ?? textOf(row['orgName']);
        const publishedAt = textOf(row['publishDate'])?.slice(0, 10);
        if (id === undefined || title === undefined || org === undefined || publishedAt === undefined) continue;
        const industryName = textOf(row['industryName']);
        const rating = textOf(row['emRatingName']);
        const pages = numberOf(row['attachPages']);
        items.push({
          id,
          title,
          org,
          publishedAt,
          ...(industryName === undefined ? {} : { industryName }),
          ...(rating === undefined ? {} : { rating }),
          ...(pages === undefined ? {} : { pages }),
          url: `https://pdf.dfcfw.com/pdf/H3_${encodeURIComponent(id)}_1.pdf`,
        });
      }
      const hits = numberOf(body['hits']) ?? items.length;
      return { industry, hits, items } satisfies IndustryResearchPayload;
    },
  };

  const convertibleBonds: DatasetProvider = {
    ...baseOf(
      CONVERTIBLE_BONDS_DATASET,
      { zh: '可转债', en: 'Convertible bonds' },
      {
        zh: '可转债条款与行情（转股价/转股价值/溢价率/评级/规模）',
        en: 'Convertible bond terms and quotes (conversion price, value, premium, rating, size)',
      },
    ),
    minIntervalMs: 120_000,
    cacheTtlMs: 600_000,
    params: {
      includeDelisted: { type: 'boolean', description: 'true 时连已摘牌的一起返回；缺省只留在市与待上市' },
      limit: { type: 'number', description: `1–${DATASET_LIMIT_MAX}，缺省 ${DEFAULT_LIST_LIMIT}` },
    },
    async read(ctx) {
      const limit = limitOf(ctx.params, DEFAULT_LIST_LIMIT);
      const includeDelisted = ctx.params['includeDelisted'] === true;
      const query = new URLSearchParams({
        reportName: 'RPT_BOND_CB_LIST',
        columns: 'ALL',
        pageNumber: '1',
        pageSize: String(CONVERTIBLE_PAGE_SIZE),
        sortColumns: 'PUBLIC_START_DATE,SECURITY_CODE',
        sortTypes: '-1,1',
        source: 'WEB',
        client: 'WEB',
        quoteType: '0',
        quoteColumns: CONVERTIBLE_QUOTES,
      });
      const body = await getJson(
        ctx.port,
        `${DATACENTER_BASE}/api/data/v1/get?${query.toString()}`,
        '东财可转债',
        'https://data.eastmoney.com/',
      );
      if (body['success'] === false) {
        throw new FeedError('upstream-error', '东财可转债列表返回失败。');
      }
      const result = recordOf(body['result']);
      const raw = result?.['data'];
      if (!Array.isArray(raw)) {
        throw new FeedError('upstream-error', '东财可转债列表缺少 data 数组，接口可能已变。');
      }
      return parseConvertibleBonds(
        raw.filter((one): one is Record<string, unknown> =>
          typeof one === 'object' && one !== null && !Array.isArray(one)),
        shanghaiToday(now()),
        includeDelisted,
        limit,
      );
    },
  };

  const lpr: DatasetProvider = {
    ...baseOf(
      LPR_DATASET,
      { zh: 'LPR', en: 'Loan prime rate' },
      { zh: '贷款市场报价利率全历史（1 年 / 5 年）', en: 'Full history of the 1y and 5y loan prime rates' },
    ),
    minIntervalMs: 3_600_000,
    cacheTtlMs: 3_600_000,
    params: {
      from: { type: 'string', description: '起始日 YYYY-MM-DD，缺省全历史' },
      limit: { type: 'number', description: `返回条数 1–${LPR_LIMIT_MAX}，缺省 60` },
    },
    async read(ctx) {
      const rawFrom = ctx.params['from'];
      if (rawFrom !== undefined && (typeof rawFrom !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(rawFrom))) {
        throw new FeedError('bad-args', 'from 必须是 YYYY-MM-DD。');
      }
      const rawLimit = ctx.params['limit'];
      const limit = typeof rawLimit === 'number' && Number.isFinite(rawLimit)
        ? Math.min(LPR_LIMIT_MAX, Math.max(1, Math.round(rawLimit)))
        : 60;
      const rows = await datacenterAllRows(
        ctx.port,
        'RPTA_WEB_RATE',
        'TRADE_DATE,LPR1Y,LPR5Y',
        'TRADE_DATE',
        '-1',
        '东财 LPR',
      );
      return parseLpr(rows, rawFrom, limit);
    },
  };

  const earningsForecast: DatasetProvider = {
    ...baseOf(
      EARNINGS_FORECAST_DATASET,
      { zh: '业绩预告', en: 'Earnings forecasts' },
      {
        zh: '按公告日倒序的业绩预告（净利润 / 扣非 / 营收分各自一行）',
        en: 'Pre-announcements by notice date, one row per indicator',
      },
    ),
    minIntervalMs: 600_000,
    cacheTtlMs: 600_000,
    params: {
      limit: { type: 'number', description: `1–${DATASET_LIMIT_MAX}，缺省 ${DEFAULT_LIST_LIMIT}` },
      reportDate: { type: 'string', description: '报告期 YYYY-MM-DD，如 2026-09-30；缺省最近公告' },
    },
    async read(ctx) {
      const rawReport = ctx.params['reportDate'];
      if (rawReport !== undefined && (typeof rawReport !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(rawReport))) {
        throw new FeedError('bad-args', 'reportDate 必须是 YYYY-MM-DD。');
      }
      const limit = limitOf(ctx.params, DEFAULT_LIST_LIMIT);
      const filter = rawReport === undefined ? '' : `(REPORT_DATE='${rawReport}')`;
      const { rows } = await datacenterPage(
        ctx.port,
        'RPT_PUBLIC_OP_NEWPREDICT',
        filter,
        500,
        'NOTICE_DATE,SECURITY_CODE,REPORT_DATE,PREDICT_FINANCE_CODE',
        '-1,1,-1,1',
      );
      return parseEarningsForecast(rows, limit);
    },
  };

  const institutionSurvey: DatasetProvider = {
    ...baseOf(
      INSTITUTION_SURVEY_DATASET,
      { zh: '机构调研', en: 'Institution surveys' },
      { zh: '按公告日倒序的机构调研记录（含参与机构与接待方式）', en: 'Survey records with participating institutions' },
    ),
    minIntervalMs: 600_000,
    cacheTtlMs: 600_000,
    params: {
      limit: { type: 'number', description: `1–${DATASET_LIMIT_MAX}，缺省 ${DEFAULT_LIST_LIMIT}` },
      ticker: { type: 'string', description: '只取这一只（6 位代码）' },
      from: { type: 'string', description: '公告日下限 YYYY-MM-DD' },
      to: { type: 'string', description: '公告日上限 YYYY-MM-DD' },
    },
    async read(ctx) {
      const ticker = typeof ctx.params['ticker'] === 'string' ? ctx.params['ticker'].trim() : '';
      if (ticker !== '' && !/^\d{6}$/.test(ticker)) throw new FeedError('bad-args', 'ticker 必须是 6 位代码。');
      const limit = limitOf(ctx.params, DEFAULT_LIST_LIMIT);
      const from = dateParamOf(ctx.params, 'from');
      const to = dateParamOf(ctx.params, 'to');
      if (from !== undefined && to !== undefined && from > to) {
        throw new FeedError('bad-args', 'from 不能晚于 to。');
      }
      const filter = `(IS_SOURCE="1")(NUMBERNEW="1")`
        + (ticker === '' ? '' : `(SECURITY_CODE="${ticker}")`)
        + (from === undefined ? '' : `(NOTICE_DATE>='${from}')`)
        + (to === undefined ? '' : `(NOTICE_DATE<='${to}')`);
      const { rows } = await datacenterPage(
        ctx.port,
        'RPT_ORG_SURVEYNEW',
        filter,
        500,
        'NOTICE_DATE,SECURITY_CODE,RECEIVE_START_DATE',
        '-1,1,-1',
      );
      return parseInstitutionSurvey(rows, limit);
    },
  };

  const holderTrades: DatasetProvider = {
    ...baseOf(
      HOLDER_TRADES_DATASET,
      { zh: '股东增减持', en: 'Holder trades' },
      { zh: '重要股东二级市场 / 大宗 / 协议转让的增减持公告', en: 'Insider trades filed by major holders' },
    ),
    minIntervalMs: 600_000,
    cacheTtlMs: 600_000,
    params: {
      limit: { type: 'number', description: `1–${DATASET_LIMIT_MAX}，缺省 ${DEFAULT_LIST_LIMIT}` },
      ticker: { type: 'string', description: '只取这一只（6 位代码）' },
      direction: { type: 'string', description: '增持 / 减持' },
      from: { type: 'string', description: '公告日下限 YYYY-MM-DD' },
      to: { type: 'string', description: '公告日上限 YYYY-MM-DD' },
    },
    async read(ctx) {
      const ticker = typeof ctx.params['ticker'] === 'string' ? ctx.params['ticker'].trim() : '';
      if (ticker !== '' && !/^\d{6}$/.test(ticker)) throw new FeedError('bad-args', 'ticker 必须是 6 位代码。');
      const direction = ctx.params['direction'];
      if (direction !== undefined && direction !== '增持' && direction !== '减持') {
        throw new FeedError('bad-args', 'direction 只能是 增持 / 减持。');
      }
      const limit = limitOf(ctx.params, DEFAULT_LIST_LIMIT);
      const from = dateParamOf(ctx.params, 'from');
      const to = dateParamOf(ctx.params, 'to');
      if (from !== undefined && to !== undefined && from > to) {
        throw new FeedError('bad-args', 'from 不能晚于 to。');
      }
      const filter = (ticker === '' ? '' : `(SECURITY_CODE="${ticker}")`)
        + (direction === undefined ? '' : `(DIRECTION="${direction}")`)
        + (from === undefined ? '' : `(NOTICE_DATE>='${from}')`)
        + (to === undefined ? '' : `(NOTICE_DATE<='${to}')`);
      const { rows } = await datacenterPage(
        ctx.port,
        'RPT_SHARE_HOLDER_INCREASE',
        filter,
        500,
        'NOTICE_DATE,SECURITY_CODE,HOLDER_NAME',
        '-1,1,1',
      );
      return parseHolderTrades(rows, limit);
    },
  };

  const buyback: DatasetProvider = {
    ...baseOf(
      BUYBACK_DATASET,
      { zh: '股票回购', en: 'Share buybacks' },
      { zh: '回购方案与进度（拟回购区间 / 已回购 / 价格上限）', en: 'Buyback plans with progress and executed amounts' },
    ),
    minIntervalMs: 600_000,
    cacheTtlMs: 600_000,
    params: {
      limit: { type: 'number', description: `1–${DATASET_LIMIT_MAX}，缺省 ${DEFAULT_LIST_LIMIT}` },
      ticker: { type: 'string', description: '只取这一只（6 位代码）' },
      progress: { type: 'string', description: '董事会预案 / 股东大会通过 / 股东大会否决 / 实施中 / 停止实施 / 完成实施' },
    },
    async read(ctx) {
      const ticker = typeof ctx.params['ticker'] === 'string' ? ctx.params['ticker'].trim() : '';
      if (ticker !== '' && !/^\d{6}$/.test(ticker)) throw new FeedError('bad-args', 'ticker 必须是 6 位代码。');
      const rawProgress = ctx.params['progress'];
      let progressCode: string | undefined;
      if (rawProgress !== undefined) {
        const found = Object.entries(BUYBACK_PROGRESS).find(([, label]) => label === rawProgress);
        if (found === undefined) {
          throw new FeedError('bad-args', 'progress 不在已知进度里。');
        }
        progressCode = found[0];
      }
      const limit = limitOf(ctx.params, DEFAULT_LIST_LIMIT);
      const filter = (ticker === '' ? '' : `(DIM_SCODE="${ticker}")`)
        + (progressCode === undefined ? '' : `(REPURPROGRESS="${progressCode}")`);
      const { rows } = await datacenterPage(
        ctx.port,
        'RPTA_WEB_GETHGLIST_NEW',
        filter,
        500,
        'UPD,DIM_SCODE',
        '-1,1',
      );
      return parseBuybacks(rows, limit);
    },
  };

  const chipDistribution: DatasetProvider = {
    ...baseOf(
      CHIP_DISTRIBUTION_DATASET,
      { zh: '筹码分布', en: 'Chip distribution' },
      {
        zh: '按换手率递推出的获利比例 / 平均成本 / 90-70 成本区间 / 筹码峰',
        en: 'Profit ratio, average cost, 90/70 cost bands and the chip peak from turnover decay',
      },
    ),
    minIntervalMs: 600_000,
    cacheTtlMs: 600_000,
    params: {
      venue: { type: 'string', description: '任意 A 股 venue（tencent / sse / eastmoney.sh.stock …）' },
      ticker: { type: 'string', description: '6 位股票代码' },
      window: { type: 'number', description: '回看的交易日数 60–500，缺省 250' },
    },
    async read(ctx) {
      const venue = typeof ctx.params['venue'] === 'string' ? ctx.params['venue'].trim().toLowerCase() : '';
      const ticker = typeof ctx.params['ticker'] === 'string' ? ctx.params['ticker'].trim() : '';
      const secid = secidOfStock(venue, ticker);
      if (secid === undefined) {
        throw new FeedError('bad-args', 'venue/ticker 不是可识别的沪深京个股。');
      }
      const rawWindow = ctx.params['window'];
      const days = typeof rawWindow === 'number' && Number.isFinite(rawWindow)
        ? Math.min(500, Math.max(60, Math.round(rawWindow)))
        : 250;
      const query = new URLSearchParams({
        secid,
        ut: KLINE_UT,
        klt: '101',
        fqt: '1',
        end: '20500101',
        lmt: String(days),
        fields1: 'f1,f2,f3,f4,f5,f6',
        fields2: 'f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61',
      });
      const body = await getJson(
        ctx.port,
        `${KLINE_BASE}/api/qt/stock/kline/get?${query.toString()}`,
        '东财日线（筹码）',
        EASTMONEY_REFERER,
      );
      const data = body['data'];
      if (data === null || data === undefined) {
        throw new FeedError('not-covered', '东财没有返回这只票的日线。');
      }
      const klines = (data as Record<string, unknown>)['klines'];
      if (!Array.isArray(klines)) {
        throw new FeedError('upstream-error', '东财日线的 klines 不是数组。');
      }
      const bars: ChipBar[] = [];
      for (const raw of klines) {
        if (typeof raw !== 'string') continue;
        const cells = raw.split(',');
        if (cells.length < 11) throw new FeedError('upstream-error', '东财日线列数不足 11，接口可能已变。');
        const date = cells[0] ?? '';
        const high = Number(cells[3]);
        const low = Number(cells[4]);
        const close = Number(cells[2]);
        const turnover = Number(cells[10]);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || [high, low, close, turnover].some((one) => !Number.isFinite(one))) {
          throw new FeedError('upstream-error', '东财日线里有认不出的数值，接口可能已变。');
        }
        bars.push({ date, high, low, close, turnover });
      }
      if (bars.length === 0) throw new FeedError('not-covered', '东财日线为空。');
      const chips = computeChips(bars);
      return {
        venue,
        ticker,
        from: bars[0]!.date,
        to: bars[bars.length - 1]!.date,
        days: bars.length,
        ...chips,
      } satisfies ChipDistributionPayload;
    },
  };

  const pledge: DatasetProvider = {
    ...baseOf(
      PLEDGE_DATASET,
      { zh: '股权质押', en: 'Equity pledge' },
      {
        zh: '中国结算周度质押统计（经东财转口）：质押比例 / 质押股数 / 市值；全市场按比例降序取前 N',
        en: 'CSDC weekly pledge statistics (via Eastmoney): ratio, pledged shares and market cap; market view sorted by ratio',
      },
    ),
    minIntervalMs: PLEDGE_MIN_INTERVAL_MS,
    cacheTtlMs: PLEDGE_MIN_INTERVAL_MS,
    params: {
      limit: { type: 'number', description: `1–${DATASET_LIMIT_MAX}，缺省 ${DEFAULT_LIST_LIMIT}` },
      ticker: { type: 'string', description: '只看这一只（6 位代码）的历次统计' },
      date: { type: 'string', description: '统计日 YYYY-MM-DD（按周发布，通常周五）；缺省最近一期全市场' },
    },
    async read(ctx) {
      const ticker = tickerParamOf(ctx.params);
      if (ticker !== undefined && !/^\d{6}$/u.test(ticker)) {
        throw new FeedError('bad-args', 'ticker 必须是 6 位代码。');
      }
      const requestedDate = dateParamOf(ctx.params, 'date');
      if (ticker !== undefined && requestedDate !== undefined) {
        throw new FeedError('bad-args', 'ticker 与 date 只能给一个：前者读该股历次，后者读该日全市场。');
      }
      // 中国结算只覆盖沪深；北交所代码是合法的，只是这个源没有它。
      if (ticker !== undefined && isBeijingTicker(ticker)) {
        throw new FeedError('not-covered', '中国结算质押统计只有沪深，没有北交所。');
      }
      const limit = limitOf(ctx.params, DEFAULT_LIST_LIMIT);

      if (ticker !== undefined) {
        const { rows } = await datacenterPage(
          ctx.port, PLEDGE_REPORT, `(SECURITY_CODE="${ticker}")`, 500, 'TRADE_DATE', '-1',
        );
        return { ticker, rows: parsePledge(rows, limit) } satisfies PledgePayload;
      }

      let day = requestedDate;
      if (day === undefined) {
        const latest = await datacenterPage(ctx.port, PLEDGE_REPORT, '', 1, 'TRADE_DATE', '-1');
        const first = latest.rows[0];
        day = first === undefined ? undefined : dateTextOf(first['TRADE_DATE']);
        if (day === undefined) {
          throw new FeedError('upstream-error', '东财质押没有可用的统计日，接口可能已变。');
        }
      }
      const { rows } = await datacenterPage(
        ctx.port,
        PLEDGE_REPORT,
        `(TRADE_DATE='${day}')`,
        500,
        // 按比例排序会并列，必须带代码才唯一，否则翻页口径不稳。
        'PLEDGE_RATIO,SECURITY_CODE',
        '-1,1',
      );
      if (rows.length === 0) {
        throw new FeedError('not-covered', `${day} 不是中国结算质押统计日（按周发布，通常周五）。`);
      }
      return { date: day, rows: parsePledge(rows, limit, day) } satisfies PledgePayload;
    },
  };

  return [
    hotStocks, hotSectors, limitUp, breadth, distribution, sizeStyle, indexQuotes, movers, hotspots,
    capitalFlow, marginTradingProvider(), calendar, ma, headlines, flash, trends, symbolTrends, indexConstituents,
    boardMembers, stockSectors, stockFundFlow, stockResearch, stockOwnership, etfHoldings,
    etfQuotes, convertibleQuotes, worldIndices, turnoverProvider(), hkMovers, usMovers, stRisk, lockup, lhb,
    monitor, anomaly, ipo, hotRank, limitPools, boardFlow, industryResearch, convertibleBonds, lpr,
    earningsForecast, institutionSurvey, holderTrades, buyback, chipDistribution, pledge,
  ];
}

/**
 * 首页卡片的宿主元数据。
 *
 * 名字/说明/跨度与首页 seed（`dsh-invest-home` 的期望目录）一致：注册只补 seed 没有
 * 的东西（`target`），不一致会让默认布局里的卡与注册后的卡看起来是两张。
 * @returns 卡片的 `HomeCardRegistration`。
 */
export function eastmoneyCardRegistrations(): readonly HomeCardRegistration[] {
  return [
    {
      local: 'ma',
      name: { zh: '并购重组', en: 'M&A and restructuring' },
      description: { zh: '并购重组事件与进展', en: 'Merger and restructuring events' },
      defaultSpan: 2,
      dataset: { id: MA_DATASET, params: { limit: DEFAULT_MA_LIMIT } },
      target: { kind: 'detail' },
    },
    {
      local: 'data-center',
      name: { zh: '数据中心', en: 'Data center' },
      description: { zh: '公告、研报与数据入口', en: 'Filings, research and data entry points' },
      defaultSpan: 1,
      // 静态入口：没有 dataset，发现页不订阅数据；整卡切到行情页。
      target: { kind: 'page', pageId: DATA_CENTER_PAGE_ID },
    },
    {
      local: 'st-risk',
      name: { zh: '风险警示', en: 'Risk warnings' },
      description: { zh: '沪深京 ST / *ST 名单与当日表现', en: 'ST / *ST names and today\'s moves' },
      defaultSpan: 1,
      dataset: { id: ST_RISK_DATASET },
      target: { kind: 'detail' },
    },
    {
      local: 'lockup',
      name: { zh: '解禁日历', en: 'Lock-up calendar' },
      description: { zh: '未来 90 天的限售解禁批次', en: 'Share lock-up expiries over the next 90 days' },
      defaultSpan: 1,
      dataset: { id: LOCKUP_DATASET, params: { days: 90 } },
      target: { kind: 'detail' },
    },
    {
      local: 'lhb',
      name: { zh: '全市场龙虎榜', en: 'Dragon-tiger list' },
      description: { zh: '最近一个交易日的全部 A 股上榜记录', en: 'Every A-share billboard entry for the latest session' },
      defaultSpan: 1,
      dataset: { id: LHB_DATASET },
      target: { kind: 'detail' },
    },
    {
      local: 'monitor',
      name: { zh: '重点监控', en: 'Exchange watch list' },
      description: { zh: '交易所重点监控名单与生效窗口', en: 'Exchange watch list with its effective window' },
      defaultSpan: 1,
      dataset: { id: MONITOR_DATASET },
      target: { kind: 'detail' },
    },
    {
      local: 'anomaly',
      name: { zh: '严重异动', en: 'Price anomalies' },
      description: { zh: '交易所口径的严重异常波动名单', en: 'Exchange-defined severe price anomalies' },
      defaultSpan: 1,
      dataset: { id: ANOMALY_DATASET },
      target: { kind: 'detail' },
    },
    {
      local: 'ipo-calendar',
      name: { zh: '新股申购', en: 'IPO calendar' },
      description: { zh: '按申购日排列的新股与中签率', en: 'Upcoming IPOs with allotment rates' },
      defaultSpan: 1,
      dataset: { id: IPO_DATASET },
      target: { kind: 'detail' },
    },
  ];
}


/** 对象但不是数组。 */
function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** 东财批量报价切面：`ulist.np/get` 一次取一页 secid。 */
export function createEastmoneyQuoteFacet(): QuoteFacet {
  return {
    caps: {
      batch: 100,
      fields: ['open', 'high', 'low', 'turnover', 'vr', 'pe', 'pb', 'market-cap', 'float-market-cap'],
    },
    async quote(quoteTargets, port, options): Promise<QuoteBatch> {
      const requested = new Set(options?.fields ?? []);
      const extras: ReadonlyArray<readonly [string, string]> = [
        ['volume', 'f5'], ['turnover', 'f8'], ['pe', 'f9'], ['vr', 'f10'],
        ['high', 'f15'], ['low', 'f16'], ['open', 'f17'], ['market-cap', 'f20'],
        ['float-market-cap', 'f21'], ['pb', 'f23'],
      ];
      const extraCodes = extras.filter(([field]) => requested.has(field)).map(([, code]) => code);
      const targets: Array<{ readonly target: QuoteTarget; readonly secid: string; readonly code: string }> = [];
      const missing: QuoteTarget[] = [];
      for (const quoteTarget of quoteTargets) {
        const raw = quoteTarget.ticker.trim().toLowerCase();
        const code = /^(?:sh|sz|bj)?(\d{6})$/.exec(raw)?.[1];
        if (code === undefined) {
          missing.push(quoteTarget);
          continue;
        }
        /*
         * 沪/深由 venue 的声明表给出（`marketOfVenue`）；声明表里没有才看 ticker
         * 前缀与代码段 —— 从 venue id 里切 `.sh` 是把命名空间当身份。
         */
        const market = marketOfVenue(quoteTarget.venue)
          ?? ((raw.startsWith('sh') || /^[569]/.test(code)) ? 1 : 0);
        targets.push({ target: quoteTarget, secid: `${market}.${code}`, code });
      }
      if (targets.length === 0) return { rows: [], asOf: Date.now(), missing };
      const fields = ['f2', 'f3', 'f4', 'f6', 'f12', 'f13', 'f18', ...extraCodes].join(',');
      const query = `fltt=2&invt=2&fields=${fields}&secids=${targets.map((one) => one.secid).join(',')}`;
      let response: { readonly status: number; readonly body: unknown };
      try {
        response = await pacedFetchJson(port, `https://push2.eastmoney.com/api/qt/ulist.np/get?${query}`, {
          headers: { referer: 'https://quote.eastmoney.com/' },
        });
      } catch (error) {
        if (classifyPacing(error) !== undefined) throw error;
        throw Object.assign(new Error(`东财批量报价请求失败:${error instanceof Error ? error.message : String(error)}`), { code: 'upstream-error' });
      }
      if (response.status === 429) throw Object.assign(new Error('东财批量报价被限速'), { code: 'rate-limited' });
      if (response.status < 200 || response.status >= 300) {
        throw Object.assign(new Error(`东财批量报价 HTTP ${response.status}`), { code: 'upstream-error' });
      }
      const body = recordOf(response.body);
      const data = recordOf(body?.['data']);
      const diff = data?.['diff'];
      const rows: QuoteRow[] = [];
      const byCode = new Map<string, Record<string, unknown>>();
      if (Array.isArray(diff)) {
        for (const raw of diff) {
          const row = recordOf(raw);
          if (row === undefined) continue;
          const code = String(row['f12'] ?? '');
          if (code !== '') byCode.set(code, row);
        }
      }
      for (const target of targets) {
        const row = byCode.get(target.code);
        const price = numberOf(row?.['f2']);
        if (row === undefined || price === undefined || price <= 0) {
          missing.push(target.target);
          continue;
        }
        const prevClose = numberOf(row['f18']);
        const pct = numberOf(row['f3']);
        const chg = numberOf(row['f4']);
        const amount = numberOf(row['f6']);
        const volume = requested.has('volume') ? numberOf(row['f5']) : undefined;
        const cells: Record<string, number> = {};
        for (const [field, code] of extras) {
          if (field === 'volume' || !requested.has(field)) continue;
          const value = numberOf(row[code]);
          if (value !== undefined) cells[field] = value;
        }
        rows.push({
          ...target.target,
          price,
          ...(prevClose === undefined ? {} : { prevClose }),
          ...(pct === undefined ? {} : { pct }),
          ...(chg === undefined ? {} : { chg }),
          ...(amount === undefined ? {} : { amount }),
          ...(volume === undefined ? {} : { volume }),
          ...(Object.keys(cells).length === 0 ? {} : { cells }),
          timestamp: Date.now(),
        });
      }
      return { rows, asOf: Date.now(), ...(missing.length === 0 ? {} : { missing }) };
    },
  };
}
