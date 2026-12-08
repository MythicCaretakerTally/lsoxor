// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 标的详情页的场景声明（应用拥有语义，provider 只自荐）。
 *
 * 这一组场景解决的是**同义源的选源问题**：同一个「某指数的成分股」有 5 家源，
 * 选谁、失败换谁、空态怎么算，全部由核心的场景运行时记账（打分、粘滞、熔断、
 * `unconfigured` 隐藏）。**客户端不再自己排来源顺序** —— 那件事以前写在
 * `use-detail-sources.ts` 里，现在删了。
 *
 * @module dsh-invest-market/shared/instrument-scenes
 */

import type { SceneDeclaration } from 'dsh-invest';
import { scenePath } from './scene-title.ts';

/** 指数成分股。 */
export const SCENE_INDEX_CONSTITUENTS = 'instrument:index-constituents';

/** 场景版本；载荷形状变化时 +1。 */
export const INSTRUMENT_SCENE_VERSION = 1;

/** 个股财务（年报口径的营收/净利/ROE）。 */
export const SCENE_FINANCIALS = 'instrument:financials';

/** 个股分红。 */
export const SCENE_DIVIDEND = 'instrument:dividend';

/** ETF 持仓（A 股 ETF 与美股 ETF 同一槽位）。 */
export const SCENE_ETF_HOLDINGS = 'instrument:etf-holdings';

/** 个股股东户数。 */
export const SCENE_SHAREHOLDER_COUNT = 'instrument:shareholder-count';

/** 个股所属板块。 */
export const SCENE_STOCK_SECTORS = 'instrument:stock-sectors';
/** 个股研报。 */
export const SCENE_STOCK_RESEARCH = 'instrument:stock-research';
/** 个股「资金与股东」五段 bundle。 */
export const SCENE_STOCK_OWNERSHIP = 'instrument:stock-ownership';
/** 个股资金流。 */
export const SCENE_STOCK_FUND_FLOW = 'instrument:stock-fund-flow';
/** 期权链。 */
export const SCENE_OPTION_CHAIN = 'instrument:option-chain';
/** 板块成分。 */
export const SCENE_BOARD_MEMBERS = 'instrument:board-members';
/** 股本变动。 */
export const SCENE_COMPANY_EQUITY = 'instrument:company-equity-change';
/** 个股估值快照。 */
export const SCENE_COMPANY_FUNDAMENTAL = 'instrument:company-fundamental';
/** 指数关联 ETF。 */
export const SCENE_TRACKING_FUND = 'instrument:tracking-fund';
/** 基金资料。 */
export const SCENE_FUND_PROFILE = 'instrument:fund-profile';
/** 基金净值。 */
export const SCENE_FUND_NET_VALUE = 'instrument:fund-net-value';
/** 成分股/持仓可见块的批量报价。 */
export const SCENE_CONSTITUENT_QUOTES = 'instrument:constituent-quotes';

/**
 * 成分股的一行。
 *
 * 故意写成**超集**：东财/新浪给 `market`（东财 `f13`：1=沪、0=深北），
 * 中证/国证给 `exchange`（交易所原文），理杏仁只给代码与名称。三家都能通过同一条
 * 校验，消费方按「有 `exchange` 用它、没有就用 `market`」渲染。
 */
export interface ConstituentRow {
  readonly code: string;
  readonly name: string;
  /** 东财/新浪的 `market`：1 = 沪，0 = 深/北。 */
  readonly market?: number;
  /** 官方来源的交易所原文（`上海证券交易所` / `深圳证券交易所` / `北京证券交易所`）。 */
  readonly exchange?: string;
  /** 权重百分数（`0.498` 表示 0.498%）。 */
  readonly weightPercent?: number;
  /** 纳入日期 `YYYY-MM-DD`。 */
  readonly includedAt?: string;
}

/** `instrument:index-constituents` 的载荷。 */
export interface IndexConstituentsPayload {
  /** 6 位指数代码。 */
  readonly index: string;
  readonly rows: readonly ConstituentRow[];
}

/** `instrument:etf-holdings` 的载荷。 */
export interface EtfHoldingsPayload {
  /** ETF 代码；有的上游不重复给。 */
  readonly ticker?: string;
  /** 持仓截止日。 */
  readonly asOf?: string;
  readonly rows: readonly ConstituentRow[];
}

/** 股东户数的一行。 */
export interface ShareholderCountRow {
  /** 公告日或报告期，`YYYY-MM-DD`。 */
  readonly date: string;
  /** 股东户数。 */
  readonly holderNum: number;
  /** 环比变化百分数；上游没有时省略。 */
  readonly changeRatio?: number;
}

/** `instrument:shareholder-count` 的载荷。 */
export interface ShareholderCountPayload {
  /** 6 位 A 股代码。 */
  readonly ticker: string;
  readonly rows: readonly ShareholderCountRow[];
}

/** 校验一行成分/持仓。 */
function validateConstituentRow(row: unknown): true | string {
  if (typeof row !== 'object' || row === null || Array.isArray(row)) return 'rows 的元素不是对象';
  const one = row as Record<string, unknown>;
  if (typeof one['code'] !== 'string' || one['code'].trim() === '') return 'row.code 不是字符串';
  if (typeof one['name'] !== 'string' || one['name'].trim() === '') return 'row.name 不是字符串';
  if (one['market'] !== undefined && (typeof one['market'] !== 'number' || !Number.isFinite(one['market']))) {
    return 'row.market 不是有限数';
  }
  if (one['exchange'] !== undefined && typeof one['exchange'] !== 'string') return 'row.exchange 不是字符串';
  if (one['weightPercent'] !== undefined
    && (typeof one['weightPercent'] !== 'number' || !Number.isFinite(one['weightPercent']))) {
    return 'row.weightPercent 不是有限数';
  }
  if (one['includedAt'] !== undefined && typeof one['includedAt'] !== 'string') return 'row.includedAt 不是字符串';
  return true;
}

/** 校验：`index` 非空；`rows` 每行有 code/name，可选字段有值时类型正确。 */
export function validateIndexConstituents(data: unknown): true | string {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return '载荷不是对象';
  const payload = data as Record<string, unknown>;
  if (typeof payload['index'] !== 'string' || payload['index'].trim() === '') return 'index 不是字符串';
  if (!Array.isArray(payload['rows'])) return 'rows 不是数组';
  for (const row of payload['rows']) {
    const verdict = validateConstituentRow(row);
    if (verdict !== true) return verdict;
  }
  return true;
}

/** 校验 ETF 持仓：`rows` 每行有 code/name；可选字段有值时类型正确。 */
export function validateEtfHoldings(data: unknown): true | string {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return '载荷不是对象';
  const payload = data as Record<string, unknown>;
  if (payload['ticker'] !== undefined && typeof payload['ticker'] !== 'string') return 'ticker 不是字符串';
  if (payload['asOf'] !== undefined && typeof payload['asOf'] !== 'string') return 'asOf 不是字符串';
  if (!Array.isArray(payload['rows'])) return 'rows 不是数组';
  for (const row of payload['rows']) {
    const verdict = validateConstituentRow(row);
    if (verdict !== true) return verdict;
  }
  return true;
}

/** 校验股东户数：`ticker` 非空、每行有 date 与有限数的 holderNum。 */
export function validateShareholderCount(data: unknown): true | string {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return '载荷不是对象';
  const payload = data as Record<string, unknown>;
  if (typeof payload['ticker'] !== 'string' || payload['ticker'].trim() === '') return 'ticker 不是字符串';
  if (!Array.isArray(payload['rows'])) return 'rows 不是数组';
  for (const row of payload['rows']) {
    if (typeof row !== 'object' || row === null || Array.isArray(row)) return 'rows 的元素不是对象';
    const one = row as Record<string, unknown>;
    if (typeof one['date'] !== 'string' || one['date'].trim() === '') return 'row.date 不是字符串';
    if (typeof one['holderNum'] !== 'number' || !Number.isFinite(one['holderNum'])) {
      return 'row.holderNum 不是有限数';
    }
    if (one['changeRatio'] !== undefined
      && (typeof one['changeRatio'] !== 'number' || !Number.isFinite(one['changeRatio']))) {
      return 'row.changeRatio 不是有限数';
    }
  }
  return true;
}


function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function optionalNumber(record: Record<string, unknown>, key: string): true | string {
  const value = record[key];
  return value === undefined || isNumber(value) ? true : `row.${key} 不是有限数`;
}

/** 代码/名称两列的行。 */
function labelledRows(rows: unknown): true | string {
  if (!Array.isArray(rows)) return 'rows 不是数组';
  for (const row of rows) {
    if (!isRecord(row)) return 'rows 的元素不是对象';
    if (!isText(row['code'])) return 'row.code 不是字符串';
    if (!isText(row['name'])) return 'row.name 不是字符串';
  }
  return true;
}

/** `instrument:stock-sectors`。 */
export function validateStockSectors(data: unknown): true | string {
  if (!isRecord(data)) return '载荷不是对象';
  if (!isText(data['venue'])) return 'venue 不是字符串';
  if (!isText(data['ticker'])) return 'ticker 不是字符串';
  return labelledRows(data['sectors']);
}

/** `instrument:stock-research`。 */
export function validateStockResearch(data: unknown): true | string {
  if (!isRecord(data)) return '载荷不是对象';
  if (!isText(data['venue'])) return 'venue 不是字符串';
  if (!isText(data['ticker'])) return 'ticker 不是字符串';
  if (!isNumber(data['hits'])) return 'hits 不是有限数';
  if (!Array.isArray(data['items'])) return 'items 不是数组';
  for (const item of data['items']) {
    if (!isRecord(item)) return 'items 的元素不是对象';
    if (!isText(item['id'])) return 'item.id 不是字符串';
    if (!isText(item['title'])) return 'item.title 不是字符串';
    if (!isText(item['org'])) return 'item.org 不是字符串';
    if (!isText(item['publishedAt'])) return 'item.publishedAt 不是字符串';
  }
  return true;
}

/** `instrument:stock-ownership`：五段 bundle，每段是 {status, rows}。 */
export function validateStockOwnership(data: unknown): true | string {
  if (!isRecord(data)) return '载荷不是对象';
  if (!isText(data['venue'])) return 'venue 不是字符串';
  if (!isText(data['ticker'])) return 'ticker 不是字符串';
  if (!isRecord(data['sections'])) return 'sections 不是对象';
  for (const [name, section] of Object.entries(data['sections'])) {
    if (!isRecord(section)) return `sections.${name} 不是对象`;
    if (section['status'] !== 'ready' && section['status'] !== 'empty' && section['status'] !== 'error') {
      return `sections.${name}.status 不是 ready/empty/error`;
    }
    if (!Array.isArray(section['rows'])) return `sections.${name}.rows 不是数组`;
  }
  return true;
}

/** `instrument:stock-fund-flow`。 */
export function validateStockFundFlow(data: unknown): true | string {
  if (!isRecord(data)) return '载荷不是对象';
  if (!isText(data['venue'])) return 'venue 不是字符串';
  if (!isText(data['ticker'])) return 'ticker 不是字符串';
  if (!Array.isArray(data['points'])) return 'points 不是数组';
  for (const point of data['points']) {
    if (!isRecord(point)) return 'points 的元素不是对象';
    if (!isText(point['date'])) return 'point.date 不是字符串';
    if (!isNumber(point['mainNet'])) return 'point.mainNet 不是有限数';
    if (!isNumber(point['mainPct'])) return 'point.mainPct 不是有限数';
  }
  return true;
}

/** `instrument:option-chain`。 */
export function validateOptionChain(data: unknown): true | string {
  if (!isRecord(data)) return '载荷不是对象';
  if (!isText(data['underlying'])) return 'underlying 不是字符串';
  if (!isText(data['month'])) return 'month 不是字符串';
  if (!Array.isArray(data['months'])) return 'months 不是数组';
  if (!Array.isArray(data['rows'])) return 'rows 不是数组';
  for (const row of data['rows']) {
    if (!isRecord(row)) return 'rows 的元素不是对象';
    for (const key of ['code', 'name', 'month'] as const) {
      if (!isText(row[key])) return `row.${key} 不是字符串`;
    }
    if (row['type'] !== 'call' && row['type'] !== 'put') return 'row.type 不是 call/put';
    if (!isNumber(row['strike'])) return 'row.strike 不是有限数';
  }
  return true;
}

/** `instrument:board-members`。 */
export function validateBoardMembers(data: unknown): true | string {
  if (!isRecord(data)) return '载荷不是对象';
  if (!isText(data['board'])) return 'board 不是字符串';
  return labelledRows(data['rows']);
}

/** `instrument:company-equity-change`。 */
export function validateCompanyEquity(data: unknown): true | string {
  if (!isRecord(data)) return '载荷不是对象';
  if (data['market'] !== 'cn' && data['market'] !== 'hk' && data['market'] !== 'us') {
    return 'market 不是 cn/hk/us';
  }
  if (!isText(data['ticker'])) return 'ticker 不是字符串';
  if (!Array.isArray(data['rows'])) return 'rows 不是数组';
  for (const row of data['rows']) {
    if (!isRecord(row)) return 'rows 的元素不是对象';
    if (!isText(row['date'])) return 'row.date 不是字符串';
    for (const key of ['totalShares', 'floatSharesA', 'restrictedSharesA'] as const) {
      const problem = optionalNumber(row, key);
      if (problem !== true) return problem;
    }
  }
  return true;
}

/** `instrument:company-fundamental`。 */
export function validateCompanyFundamental(data: unknown): true | string {
  if (!isRecord(data)) return '载荷不是对象';
  if (!isText(data['ticker'])) return 'ticker 不是字符串';
  for (const key of ['peTtm', 'peTtmPercentile10y', 'pb', 'pbPercentile10y', 'psTtm',
    'dividendYieldPercent', 'dividendYieldPercentile10y', 'marketCap', 'price'] as const) {
    const problem = optionalNumber(data, key);
    if (problem !== true) return problem;
  }
  return true;
}

/** `instrument:tracking-fund`。 */
export function validateTrackingFund(data: unknown): true | string {
  if (!isRecord(data)) return '载荷不是对象';
  if (!isText(data['index'])) return 'index 不是字符串';
  return labelledRows(data['rows']);
}

/** `instrument:fund-profile`。 */
export function validateFundProfile(data: unknown): true | string {
  if (!isRecord(data)) return '载荷不是对象';
  if (!isText(data['ticker'])) return 'ticker 不是字符串';
  for (const key of ['name', 'shortName', 'fundType', 'exchange', 'inceptionDate', 'delistedDate'] as const) {
    const value = data[key];
    if (value !== undefined && typeof value !== 'string') return `${key} 不是字符串`;
  }
  return true;
}

/** `instrument:fund-net-value`。 */
export function validateFundNetValue(data: unknown): true | string {
  if (!isRecord(data)) return '载荷不是对象';
  if (!isText(data['ticker'])) return 'ticker 不是字符串';
  if (!Array.isArray(data['rows'])) return 'rows 不是数组';
  for (const row of data['rows']) {
    if (!isRecord(row)) return 'rows 的元素不是对象';
    if (!isText(row['date'])) return 'row.date 不是字符串';
    if (!isNumber(row['netValue'])) return 'row.netValue 不是有限数';
  }
  return true;
}

/** `instrument:constituent-quotes`：一批标的报价。 */
export function validateConstituentQuotes(data: unknown): true | string {
  if (!isRecord(data)) return '载荷不是对象';
  if (!Array.isArray(data['quotes'])) return 'quotes 不是数组';
  for (const quote of data['quotes']) {
    if (!isRecord(quote)) return 'quotes 的元素不是对象';
    if (!isText(quote['symbol'])) return 'quote.symbol 不是字符串';
    if (!isNumber(quote['price'])) return 'quote.price 不是有限数';
  }
  if (!Array.isArray(data['unavailable'])) return 'unavailable 不是数组';
  return true;
}

/**
 * 详情页的场景声明。
 *
 * `order` 是先验顺序（原主源在前）：东财覆盖面最广，中证/国证是官方文件但只认自己的
 * 指数号段，新浪做兜底，理杏仁需要 Token。
 */
export const INSTRUMENT_SCENES: readonly SceneDeclaration[] = [
  {
    id: SCENE_INDEX_CONSTITUENTS,
    version: INSTRUMENT_SCENE_VERSION,
    title: scenePath('index', { zh: '指数成分股', en: 'Index constituents' }),
    validate: validateIndexConstituents,
    order: [
      'eastmoney:index-constituents',
      'cnindex:csi-constituents',
      'cnindex:cni-constituents',
      'sina:index-constituents',
      'lixinger:index-constituents',
    ],
  },
  {
    id: SCENE_FINANCIALS,
    version: INSTRUMENT_SCENE_VERSION,
    title: scenePath('index', { zh: '个股财务', en: 'Company financials' }),
    validate: validateFinancials,
    // 理杏仁的字段最全（ROE/扣非），TuShare 是免费兜底；两家都只覆盖 A 股。
    order: ['lixinger:company-financials', 'tushare:financials'],
  },
  {
    id: SCENE_DIVIDEND,
    version: INSTRUMENT_SCENE_VERSION,
    title: scenePath('index', { zh: '个股分红', en: 'Company dividends' }),
    validate: validateDividend,
    order: ['lixinger:company-dividend', 'tushare:dividend'],
  },
  {
    id: SCENE_ETF_HOLDINGS,
    version: INSTRUMENT_SCENE_VERSION,
    title: scenePath('etf', { zh: 'ETF 持仓', en: 'ETF holdings' }),
    validate: validateEtfHoldings,
    // 东财覆盖 A 股；美股由 FMP / Finnhub 按市场自荐。
    order: ['eastmoney:etf-holdings', 'fmp:etf-holdings', 'finnhub:etf-holdings'],
  },
  {
    id: SCENE_SHAREHOLDER_COUNT,
    version: INSTRUMENT_SCENE_VERSION,
    title: scenePath('index', { zh: '股东户数', en: 'Shareholder count' }),
    validate: validateShareholderCount,
    // 东财的「资金与股东」bundle 里带着这段；TuShare 是需要 Token 的第二源。
    order: ['eastmoney:stock-ownership', 'tushare:holder-number'],
  },
  {
    id: SCENE_STOCK_SECTORS,
    version: INSTRUMENT_SCENE_VERSION,
    title: scenePath('index', { zh: '个股所属板块', en: 'Stock sectors' }),
    validate: validateStockSectors,
  },
  {
    id: SCENE_STOCK_RESEARCH,
    version: INSTRUMENT_SCENE_VERSION,
    title: scenePath('index', { zh: '个股研报', en: 'Stock research' }),
    validate: validateStockResearch,
  },
  {
    id: SCENE_STOCK_OWNERSHIP,
    version: INSTRUMENT_SCENE_VERSION,
    title: scenePath('index', { zh: '资金与股东', en: 'Ownership' }),
    validate: validateStockOwnership,
    budgetMs: 8_000,
  },
  {
    id: SCENE_STOCK_FUND_FLOW,
    version: INSTRUMENT_SCENE_VERSION,
    title: scenePath('index', { zh: '个股资金流', en: 'Stock fund flow' }),
    validate: validateStockFundFlow,
  },
  {
    id: SCENE_OPTION_CHAIN,
    version: INSTRUMENT_SCENE_VERSION,
    title: scenePath('index', { zh: '期权链', en: 'Option chain' }),
    validate: validateOptionChain,
  },
  {
    id: SCENE_BOARD_MEMBERS,
    version: INSTRUMENT_SCENE_VERSION,
    title: scenePath('index', { zh: '板块成分', en: 'Board members' }),
    validate: validateBoardMembers,
  },
  {
    id: SCENE_COMPANY_EQUITY,
    version: INSTRUMENT_SCENE_VERSION,
    title: scenePath('index', { zh: '股本变动', en: 'Equity changes' }),
    validate: validateCompanyEquity,
  },
  {
    id: SCENE_COMPANY_FUNDAMENTAL,
    version: INSTRUMENT_SCENE_VERSION,
    title: scenePath('index', { zh: '个股估值', en: 'Company valuation' }),
    validate: validateCompanyFundamental,
  },
  {
    id: SCENE_TRACKING_FUND,
    version: INSTRUMENT_SCENE_VERSION,
    title: scenePath('index', { zh: '关联 ETF', en: 'Tracking funds' }),
    validate: validateTrackingFund,
  },
  {
    id: SCENE_FUND_PROFILE,
    version: INSTRUMENT_SCENE_VERSION,
    title: scenePath('etf', { zh: '基金资料', en: 'Fund profile' }),
    validate: validateFundProfile,
  },
  {
    id: SCENE_FUND_NET_VALUE,
    version: INSTRUMENT_SCENE_VERSION,
    title: scenePath('etf', { zh: '基金净值', en: 'Fund net value' }),
    validate: validateFundNetValue,
  },
  {
    id: SCENE_CONSTITUENT_QUOTES,
    version: INSTRUMENT_SCENE_VERSION,
    title: scenePath('index', { zh: '成分股报价', en: 'Constituent quotes' }),
    validate: validateConstituentQuotes,
    budgetMs: 5_000,
  },
];

/** 一个报告期。 */
export interface FinancialPeriod {
  /** 报告期（`2026-09-30`）。 */
  readonly period: string;
  readonly revenue?: number;
  readonly netProfit?: number;
  readonly roePercent?: number;
  readonly eps?: number;
}

/** `instrument:financials` 的载荷。 */
export interface FinancialsPayload {
  /** 6 位代码。 */
  readonly ticker: string;
  readonly rows: readonly FinancialPeriod[];
}

/** 一次分红。 */
export interface DividendRow {
  /** 除权除息日；没有时退回报告期。 */
  readonly date: string;
  readonly exDate?: string;
  /** 每股股息（元）。 */
  readonly dividendPerShare?: number;
  /** 分红总额（元）。 */
  readonly dividendAmount?: number;
  /** 港股/部分 A 股的原始说明。 */
  readonly content?: string;
}

/** `instrument:dividend` 的载荷。 */
export interface DividendPayload {
  readonly ticker: string;
  readonly rows: readonly DividendRow[];
}

/** 校验财务：`ticker` 非空、`rows` 每行有 period，可选数值有值必须是有限数。 */
export function validateFinancials(data: unknown): true | string {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return '载荷不是对象';
  const payload = data as Record<string, unknown>;
  if (typeof payload['ticker'] !== 'string' || payload['ticker'].trim() === '') return 'ticker 不是字符串';
  if (!Array.isArray(payload['rows'])) return 'rows 不是数组';
  for (const row of payload['rows']) {
    if (typeof row !== 'object' || row === null || Array.isArray(row)) return 'rows 的元素不是对象';
    const one = row as Record<string, unknown>;
    if (typeof one['period'] !== 'string' || one['period'].trim() === '') return 'row.period 不是字符串';
    for (const field of ['revenue', 'netProfit', 'roePercent', 'eps'] as const) {
      const value = one[field];
      if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value))) {
        return `row.${field} 不是有限数`;
      }
    }
  }
  return true;
}

/** 校验分红：`ticker` 非空、`rows` 每行有 date，可选数值有值必须是有限数。 */
export function validateDividend(data: unknown): true | string {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return '载荷不是对象';
  const payload = data as Record<string, unknown>;
  if (typeof payload['ticker'] !== 'string' || payload['ticker'].trim() === '') return 'ticker 不是字符串';
  if (!Array.isArray(payload['rows'])) return 'rows 不是数组';
  for (const row of payload['rows']) {
    if (typeof row !== 'object' || row === null || Array.isArray(row)) return 'rows 的元素不是对象';
    const one = row as Record<string, unknown>;
    if (typeof one['date'] !== 'string' || one['date'].trim() === '') return 'row.date 不是字符串';
    if (one['exDate'] !== undefined && typeof one['exDate'] !== 'string') return 'row.exDate 不是字符串';
    if (one['content'] !== undefined && typeof one['content'] !== 'string') return 'row.content 不是字符串';
    for (const field of ['dividendPerShare', 'dividendAmount'] as const) {
      const value = one[field];
      if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value))) {
        return `row.${field} 不是有限数`;
      }
    }
  }
  return true;
}
