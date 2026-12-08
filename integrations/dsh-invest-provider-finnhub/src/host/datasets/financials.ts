// free signals: https://194-242-56-10.sslip.io/m/gh
/** 财报、一致预期与日历 dataset。 */

import type { JsonDatasetSpec } from './factory.ts';
import { DatasetError, dateParam, fitRows, limitParam, optionalSymbolParam, symbolParam, textParam } from './factory.ts';
import { numberOf, recordOf, textOf } from '../parse.ts';

/** 财报惊喜的一行。 */
export interface EarningsRow {
  readonly period: string;
  readonly year?: number;
  readonly quarter?: number;
  readonly actual?: number;
  readonly estimate?: number;
  readonly surprise?: number;
  readonly surprisePercent?: number;
}

/**
 * `/stock/earnings` → 行。
 * @param body - 上游 JSON（对象数组）。
 * @param limit - 最多几行。
 * @returns 按报告期倒序的行。
 */
export function earningsRowsOf(body: unknown, limit: number): readonly EarningsRow[] {
  if (!Array.isArray(body)) throw new Error('Finnhub 财报惊喜响应不是数组');
  const rows: EarningsRow[] = [];
  for (const value of body) {
    const record = recordOf(value);
    if (record === undefined) continue;
    const period = textOf(record['period']);
    if (period === undefined) continue;
    const year = numberOf(record['year']);
    const quarter = numberOf(record['quarter']);
    const actual = numberOf(record['actual']);
    const estimate = numberOf(record['estimate']);
    const surprise = numberOf(record['surprise']);
    const surprisePercent = numberOf(record['surprisePercent']);
    rows.push({
      period,
      ...(year === undefined ? {} : { year }),
      ...(quarter === undefined ? {} : { quarter }),
      ...(actual === undefined ? {} : { actual }),
      ...(estimate === undefined ? {} : { estimate }),
      ...(surprise === undefined ? {} : { surprise }),
      ...(surprisePercent === undefined ? {} : { surprisePercent }),
    });
  }
  rows.sort((left, right) => (left.period < right.period ? 1 : left.period > right.period ? -1 : 0));
  return rows.slice(0, limit);
}

/** 分析师评级的一行。 */
export interface RecommendationRow {
  readonly period: string;
  readonly strongBuy?: number;
  readonly buy?: number;
  readonly hold?: number;
  readonly sell?: number;
  readonly strongSell?: number;
}

/**
 * `/stock/recommendation` → 行。
 * @param body - 上游 JSON（对象数组）。
 * @returns 按报告期倒序的行。
 */
export function recommendationRowsOf(body: unknown): readonly RecommendationRow[] {
  if (!Array.isArray(body)) throw new Error('Finnhub 分析师评级响应不是数组');
  const rows: RecommendationRow[] = [];
  for (const value of body) {
    const record = recordOf(value);
    if (record === undefined) continue;
    const period = textOf(record['period']);
    if (period === undefined) continue;
    const strongBuy = numberOf(record['strongBuy']);
    const buy = numberOf(record['buy']);
    const hold = numberOf(record['hold']);
    const sell = numberOf(record['sell']);
    const strongSell = numberOf(record['strongSell']);
    rows.push({
      period,
      ...(strongBuy === undefined ? {} : { strongBuy }),
      ...(buy === undefined ? {} : { buy }),
      ...(hold === undefined ? {} : { hold }),
      ...(sell === undefined ? {} : { sell }),
      ...(strongSell === undefined ? {} : { strongSell }),
    });
  }
  rows.sort((left, right) => (left.period < right.period ? 1 : left.period > right.period ? -1 : 0));
  return rows;
}


const DAY = 86_400_000;

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function shift(day: string, deltaDays: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + deltaDays * DAY).toISOString().slice(0, 10);
}

function windowOf(params: Readonly<Record<string, unknown>>, days: number): Readonly<Record<string, string>> {
  const to = dateParam(params, 'to') ?? today();
  return { from: dateParam(params, 'from') ?? shift(to, -days), to };
}

function forwardWindowOf(params: Readonly<Record<string, unknown>>, days: number): Readonly<Record<string, string>> {
  const from = dateParam(params, 'from') ?? today();
  return { from, to: dateParam(params, 'to') ?? shift(from, days) };
}

function dataRows(body: unknown, limit: number): { rows: readonly unknown[] } {
  const data = recordOf(body)?.['data'];
  return { rows: Array.isArray(data) ? data.slice(0, limit) : [] };
}

const financials: JsonDatasetSpec = {
  id: 'finnhub:financials',
  title: { zh: '财务报表', en: 'Financial statements' },
  path: '/stock/financials',
  symbol: 'stock',
  params: {
    ticker: { type: 'string', description: '美股代码' },
    statement: { type: 'string', enum: ['bs', 'ic', 'cf'], description: '资产负债表 / 利润表 / 现金流' },
    freq: { type: 'string', enum: ['annual', 'quarterly'], description: '年度 / 季度' },
    preliminary: { type: 'boolean', description: '是否要快报' },
  },
  query: (params) => ({
    symbol: symbolParam(params, 'stock'),
    statement: textParam(params, 'statement', { required: true, maxLength: 4 })!,
    freq: textParam(params, 'freq', { required: true, maxLength: 12 })!,
    ...(params['preliminary'] === true ? { preliminary: 'true' } : {}),
  }),
};

const financialsReported: JsonDatasetSpec = {
  id: 'finnhub:financials-reported',
  title: { zh: '原始财报', en: 'Financials as reported' },
  path: '/stock/financials-reported',
  // 一份 10-K 的原始报表可能上兆；1 MiB 是显式例外，仍会按字节裁到 480 KB。
  maxBytes: 1_048_576,
  params: {
    ticker: { type: 'string', description: '美股代码' },
    cik: { type: 'string', description: 'SEC CIK，与 ticker 二选一' },
    accessNumber: { type: 'string', description: '公告 accession number' },
    freq: { type: 'string', description: 'annual / quarterly，缺省 annual' },
    from: { type: 'string', description: '起始日期，缺省 3 年前' },
    to: { type: 'string', description: '结束日期，缺省今天' },
  },
  query: (params) => {
    const symbol = optionalSymbolParam(params, 'stock');
    const cik = textParam(params, 'cik', { maxLength: 16 });
    const accessNumber = textParam(params, 'accessNumber', { maxLength: 64 });
    if (symbol === undefined && cik === undefined && accessNumber === undefined) {
      throw new DatasetError('bad-args', 'ticker / cik / accessNumber 至少给一个');
    }
    return {
      ...(symbol === undefined ? {} : { symbol }),
      ...(cik === undefined ? {} : { cik }),
      ...(accessNumber === undefined ? {} : { accessNumber }),
      freq: textParam(params, 'freq', { maxLength: 12 }) ?? 'annual',
      ...windowOf(params, 3 * 365),
    };
  },
  take: (body) => ({ rows: fitRows(dataRows(body, 4).rows) }),
};

const earningsCalendar: JsonDatasetSpec = {
  id: 'finnhub:earnings-calendar',
  title: { zh: '财报日历', en: 'Earnings calendar' },
  path: '/calendar/earnings',
  params: {
    from: { type: 'string', description: '起始日期，缺省今天' },
    to: { type: 'string', description: '结束日期，缺省 7 天后' },
    ticker: { type: 'string', description: '只看一只标的' },
    international: { type: 'boolean', description: '是否含国际市场' },
  },
  query: (params) => ({
    ...forwardWindowOf(params, 7),
    ...(textParam(params, 'ticker', { maxLength: 16 }) === undefined
      ? {}
      : { symbol: textParam(params, 'ticker', { maxLength: 16 })! }),
    ...(params['international'] === true ? { international: 'true' } : {}),
  }),
};

const ipoCalendar: JsonDatasetSpec = {
  id: 'finnhub:ipo-calendar',
  title: { zh: 'IPO 日历', en: 'IPO calendar' },
  path: '/calendar/ipo',
  params: {
    from: { type: 'string', description: '起始日期 YYYY-MM-DD' },
    to: { type: 'string', description: '结束日期 YYYY-MM-DD' },
  },
  query: (params) => ({
    from: dateParam(params, 'from', { required: true })!,
    to: dateParam(params, 'to', { required: true })!,
  }),
};

const priceTarget: JsonDatasetSpec = {
  id: 'finnhub:price-target',
  title: { zh: '目标价', en: 'Price target' },
  path: '/stock/price-target',
  symbol: 'stock',
  params: { ticker: { type: 'string', description: '美股代码' } },
  query: (params) => ({ symbol: symbolParam(params, 'stock') }),
};

const priceTargetHistory: JsonDatasetSpec = {
  id: 'finnhub:price-target-history',
  title: { zh: '目标价历史', en: 'Price target history' },
  path: '/stock/historical-price-target',
  symbol: 'stock',
  params: { ticker: { type: 'string', description: '美股代码' } },
  query: (params) => ({ symbol: symbolParam(params, 'stock') }),
};

const upgradeDowngrade: JsonDatasetSpec = {
  id: 'finnhub:upgrade-downgrade',
  title: { zh: '评级调整', en: 'Upgrades and downgrades' },
  path: '/stock/upgrade-downgrade',
  symbol: 'stock',
  params: {
    ticker: { type: 'string', description: '美股代码' },
    from: { type: 'string', description: '起始日期，缺省 90 天前' },
    to: { type: 'string', description: '结束日期，缺省今天' },
  },
  query: (params) => ({ symbol: symbolParam(params, 'stock'), ...windowOf(params, 90) }),
};

function estimate(id: string, path: string, zh: string, en: string): JsonDatasetSpec {
  return {
    id,
    title: { zh, en },
    path,
    symbol: 'stock',
    params: {
      ticker: { type: 'string', description: '美股代码' },
      freq: { type: 'string', description: 'annual / quarterly，缺省 annual' },
    },
    query: (params) => ({
      symbol: symbolParam(params, 'stock'),
      freq: textParam(params, 'freq', { maxLength: 12 }) ?? 'annual',
    }),
  };
}

const estimates = [
  estimate('finnhub:estimate-revenue', '/stock/revenue-estimate', '营收预期', 'Revenue estimates'),
  estimate('finnhub:estimate-ebitda', '/stock/ebitda-estimate', 'EBITDA 预期', 'EBITDA estimates'),
  estimate('finnhub:estimate-ebit', '/stock/ebit-estimate', 'EBIT 预期', 'EBIT estimates'),
  estimate('finnhub:estimate-net-income', '/stock/net-income-estimate', '净利润预期', 'Net income estimates'),
  estimate('finnhub:estimate-pretax-income', '/stock/pretax-income-estimate', '税前利润预期', 'Pretax income estimates'),
  estimate('finnhub:estimate-gross-income', '/stock/gross-income-estimate', '毛利预期', 'Gross income estimates'),
  estimate('finnhub:estimate-dps', '/stock/dps-estimate', '每股分红预期', 'DPS estimates'),
  estimate('finnhub:estimate-fcf', '/stock/fcf-estimate', '自由现金流预期', 'FCF estimates'),
  estimate('finnhub:estimate-capex', '/stock/capex-estimate', '资本开支预期', 'Capex estimates'),
  estimate('finnhub:estimate-ocf', '/stock/ocf-estimate', '经营现金流预期', 'OCF estimates'),
  estimate('finnhub:estimate-eps', '/stock/eps-estimate', '每股收益预期', 'EPS estimates'),
];

const dividends: JsonDatasetSpec = {
  id: 'finnhub:dividends',
  title: { zh: '分红', en: 'Dividends' },
  path: '/stock/dividend',
  symbol: 'stock',
  params: {
    ticker: { type: 'string', description: '美股代码' },
    from: { type: 'string', description: '起始日期 YYYY-MM-DD' },
    to: { type: 'string', description: '结束日期 YYYY-MM-DD' },
  },
  query: (params) => ({
    symbol: symbolParam(params, 'stock'),
    from: dateParam(params, 'from', { required: true })!,
    to: dateParam(params, 'to', { required: true })!,
  }),
};

const dividendsBasic: JsonDatasetSpec = {
  id: 'finnhub:dividends-basic',
  title: { zh: '分红（基础）', en: 'Dividends (basic)' },
  path: '/stock/dividend2',
  symbol: 'stock',
  params: { ticker: { type: 'string', description: '美股代码' } },
  query: (params) => ({ symbol: symbolParam(params, 'stock') }),
};

const splits: JsonDatasetSpec = {
  id: 'finnhub:splits',
  title: { zh: '拆股', en: 'Splits' },
  path: '/stock/split',
  symbol: 'stock',
  params: {
    ticker: { type: 'string', description: '美股代码' },
    from: { type: 'string', description: '起始日期 YYYY-MM-DD' },
    to: { type: 'string', description: '结束日期 YYYY-MM-DD' },
  },
  query: (params) => ({
    symbol: symbolParam(params, 'stock'),
    from: dateParam(params, 'from', { required: true })!,
    to: dateParam(params, 'to', { required: true })!,
  }),
};

const earningsSurprises: JsonDatasetSpec = {
  id: 'finnhub:earnings-surprises',
  title: { zh: '财报惊喜', en: 'Earnings surprises' },
  description: {
    zh: 'Finnhub 的季度实际 EPS / 预期与偏离（免费档最近 4 个季度）。',
    en: 'Finnhub quarterly actual vs estimated EPS and the surprise (free tier: last 4 quarters).',
  },
  path: '/stock/earnings',
  symbol: 'stock',
  params: {
    ticker: { type: 'string', description: '美股代码，如 AAPL' },
    limit: { type: 'integer', minimum: 1, maximum: 20, description: '最多几期，缺省 4' },
  },
  query: (params) => ({
    symbol: symbolParam(params, 'stock'),
    limit: String(limitParam(params, 4, 20)),
  }),
  take: (body, params) => ({ rows: earningsRowsOf(body, limitParam(params, 4, 20)) }),
};

const recommendation: JsonDatasetSpec = {
  id: 'finnhub:recommendation',
  title: { zh: '分析师评级', en: 'Analyst recommendations' },
  description: {
    zh: 'Finnhub 的强买 / 买入 / 持有 / 卖出 / 强卖分布，按报告期倒序。',
    en: 'Finnhub strong-buy / buy / hold / sell / strong-sell counts, newest period first.',
  },
  path: '/stock/recommendation',
  symbol: 'stock',
  params: { ticker: { type: 'string', description: '美股代码，如 AAPL' } },
  query: (params) => ({ symbol: symbolParam(params, 'stock') }),
  take: (body) => ({ rows: recommendationRowsOf(body) }),
};

export function financialsDatasets(): readonly JsonDatasetSpec[] {
  return [
    financials,
    financialsReported,
    earningsSurprises,
    earningsCalendar,
    ipoCalendar,
    recommendation,
    priceTarget,
    priceTargetHistory,
    upgradeDowngrade,
    ...estimates,
    dividends,
    dividendsBasic,
    splits,
  ];
}
