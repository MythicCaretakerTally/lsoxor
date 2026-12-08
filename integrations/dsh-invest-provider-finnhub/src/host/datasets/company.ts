// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/** 公司档案与基本面 dataset。 */

import type { JsonDatasetSpec } from './factory.ts';
import { DatasetError, dateParam, optionalSymbolParam, symbolParam, textParam } from './factory.ts';
import { numberOf, recordOf, textOf } from '../parse.ts';

/**
 * `/stock/metric?metric=all` → 扁平指标表。
 * @param body - 上游 JSON（`{ metric: {...} }`）。
 * @returns 只保留有限数字与非空字符串的指标。
 */
export function metricFieldsOf(body: unknown): {
  readonly metricType?: string;
  readonly metrics: Readonly<Record<string, number | string>>;
} {
  const record = recordOf(body);
  const metric = record === undefined ? undefined : recordOf(record['metric']);
  if (metric === undefined) throw new Error('Finnhub 基础财务指标响应缺 metric 对象');
  const metrics: Record<string, number | string> = {};
  for (const [key, value] of Object.entries(metric)) {
    if (typeof value === 'number' && Number.isFinite(value)) {
      metrics[key] = value;
      continue;
    }
    const text = textOf(value);
    if (text !== undefined) metrics[key] = text;
  }
  const metricType = textOf(record?.['metricType']);
  return { ...(metricType === undefined ? {} : { metricType }), metrics };
}

/** 指标端点；既有 id 与载荷形状保持不变。 */
const companyMetrics: JsonDatasetSpec = {
  id: 'finnhub:company-metrics',
  title: { zh: '基础财务指标', en: 'Basic financial metrics' },
  description: {
    zh: 'Finnhub 的估值、利润率、52 周高低等基础指标（metric=all）。',
    en: 'Finnhub valuation, margin and 52-week metrics (metric=all).',
  },
  path: '/stock/metric',
  symbol: 'stock',
  params: { ticker: { type: 'string', description: '美股代码，如 AAPL' } },
  query: (params) => ({ symbol: symbolParam(params, 'stock'), metric: 'all' }),
  take: (body) => metricFieldsOf(body),
};


/** `{ data: [...] }` → rows。 */
function dataRows(body: unknown): { rows: readonly unknown[] } {
  const data = recordOf(body)?.['data'];
  return { rows: Array.isArray(data) ? data : [] };
}

/** 必填日期窗口。 */
function rangeOf(params: Readonly<Record<string, unknown>>): Readonly<Record<string, string>> {
  return {
    from: dateParam(params, 'from', { required: true })!,
    to: dateParam(params, 'to', { required: true })!,
  };
}

const executives: JsonDatasetSpec = {
  id: 'finnhub:executives',
  title: { zh: '高管', en: 'Executives' },
  path: '/stock/executive',
  symbol: 'stock',
  params: { ticker: { type: 'string', description: '美股代码' } },
  query: (params) => ({ symbol: symbolParam(params, 'stock') }),
};

const peers: JsonDatasetSpec = {
  id: 'finnhub:peers',
  title: { zh: '同行', en: 'Peers' },
  path: '/stock/peers',
  symbol: 'stock',
  params: {
    ticker: { type: 'string', description: '美股代码' },
    grouping: { type: 'string', description: '分组方式，例如 industry' },
  },
  query: (params) => ({
    symbol: symbolParam(params, 'stock'),
    ...(textParam(params, 'grouping', { maxLength: 24 }) === undefined
      ? {}
      : { grouping: textParam(params, 'grouping', { maxLength: 24 })! }),
  }),
};

const priceMetrics: JsonDatasetSpec = {
  id: 'finnhub:price-metrics',
  title: { zh: '价格指标', en: 'Price metrics' },
  path: '/stock/price-metric',
  symbol: 'stock',
  params: { ticker: { type: 'string', description: '美股代码' } },
  query: (params) => ({ symbol: symbolParam(params, 'stock') }),
};

const frequency = (params: Readonly<Record<string, unknown>>): string =>
  textParam(params, 'freq', { maxLength: 8 }) ?? 'annual';

const similarityIndex: JsonDatasetSpec = {
  id: 'finnhub:similarity-index',
  title: { zh: '相似度指数', en: 'Similarity index' },
  path: '/stock/similarity-index',
  params: {
    ticker: { type: 'string', description: '美股代码' },
    cik: { type: 'string', description: 'SEC CIK' },
    freq: { type: 'string', description: 'annual / quarterly' },
  },
  query: (params) => {
    const symbol = optionalSymbolParam(params, 'stock');
    const cik = textParam(params, 'cik', { maxLength: 16 });
    if (symbol === undefined && cik === undefined) {
      throw new DatasetError('bad-args', 'ticker 与 cik 至少给一个');
    }
    return {
      ...(symbol === undefined ? {} : { symbol }),
      ...(cik === undefined ? {} : { cik }),
      freq: frequency(params),
    };
  },
};

const revenueBreakdown: JsonDatasetSpec = {
  id: 'finnhub:revenue-breakdown',
  title: { zh: '营收拆分', en: 'Revenue breakdown' },
  path: '/stock/revenue-breakdown',
  params: {
    ticker: { type: 'string', description: '美股代码' },
    cik: { type: 'string', description: 'SEC CIK' },
  },
  query: (params) => {
    const symbol = optionalSymbolParam(params, 'stock');
    const cik = textParam(params, 'cik', { maxLength: 16 });
    if (symbol === undefined && cik === undefined) {
      throw new DatasetError('bad-args', 'ticker 与 cik 至少给一个');
    }
    return {
      ...(symbol === undefined ? {} : { symbol }),
      ...(cik === undefined ? {} : { cik }),
    };
  },
};

const revenueKpi: JsonDatasetSpec = {
  id: 'finnhub:revenue-kpi',
  title: { zh: '营收与 KPI', en: 'Revenue and KPI' },
  path: '/stock/revenue-breakdown2',
  symbol: 'stock',
  params: { ticker: { type: 'string', description: '美股代码' } },
  query: (params) => ({ symbol: symbolParam(params, 'stock') }),
};

const esg: JsonDatasetSpec = {
  id: 'finnhub:esg',
  title: { zh: 'ESG 评分', en: 'ESG scores' },
  path: '/stock/esg',
  symbol: 'stock',
  params: { ticker: { type: 'string', description: '美股代码' } },
  query: (params) => ({ symbol: symbolParam(params, 'stock') }),
};

const esgHistory: JsonDatasetSpec = {
  id: 'finnhub:esg-history',
  title: { zh: 'ESG 历史', en: 'ESG history' },
  path: '/stock/historical-esg',
  symbol: 'stock',
  params: { ticker: { type: 'string', description: '美股代码' } },
  query: (params) => ({ symbol: symbolParam(params, 'stock') }),
};

const earningsQuality: JsonDatasetSpec = {
  id: 'finnhub:earnings-quality',
  title: { zh: '盈利质量', en: 'Earnings quality' },
  path: '/stock/earnings-quality-score',
  symbol: 'stock',
  params: {
    ticker: { type: 'string', description: '美股代码' },
    freq: { type: 'string', description: 'annual / quarterly，缺省 annual' },
  },
  query: (params) => ({ symbol: symbolParam(params, 'stock'), freq: frequency(params) }),
};

const supplyChain: JsonDatasetSpec = {
  id: 'finnhub:supply-chain',
  title: { zh: '供应链', en: 'Supply chain' },
  path: '/stock/supply-chain',
  symbol: 'stock',
  params: { ticker: { type: 'string', description: '美股代码' } },
  query: (params) => ({ symbol: symbolParam(params, 'stock') }),
};

const investmentTheme: JsonDatasetSpec = {
  id: 'finnhub:investment-theme',
  title: { zh: '投资主题', en: 'Investment theme' },
  path: '/stock/investment-theme',
  params: { theme: { type: 'string', description: '主题名，例如 ai' } },
  query: (params) => ({ theme: textParam(params, 'theme', { required: true, maxLength: 64 })! }),
};

const sectorMetrics: JsonDatasetSpec = {
  id: 'finnhub:sector-metrics',
  title: { zh: '板块指标', en: 'Sector metrics' },
  path: '/sector/metrics',
  params: { region: { type: 'string', description: '地区，例如 us' } },
  query: (params) => ({ region: textParam(params, 'region', { required: true, maxLength: 16 })! }),
};

const marketCapHistory: JsonDatasetSpec = {
  id: 'finnhub:market-cap-history',
  title: { zh: '历史市值', en: 'Market cap history' },
  path: '/stock/historical-market-cap',
  symbol: 'stock',
  params: {
    ticker: { type: 'string', description: '美股代码' },
    from: { type: 'string', description: '起始日期 YYYY-MM-DD' },
    to: { type: 'string', description: '结束日期 YYYY-MM-DD' },
  },
  query: (params) => ({ symbol: symbolParam(params, 'stock'), ...rangeOf(params) }),
  take: (body) => dataRows(body),
};

const employeeHistory: JsonDatasetSpec = {
  id: 'finnhub:employee-history',
  title: { zh: '员工数历史', en: 'Employee history' },
  path: '/stock/historical-employee-count',
  symbol: 'stock',
  params: {
    ticker: { type: 'string', description: '美股代码' },
    from: { type: 'string', description: '起始日期 YYYY-MM-DD' },
    to: { type: 'string', description: '结束日期 YYYY-MM-DD' },
  },
  query: (params) => ({ symbol: symbolParam(params, 'stock'), ...rangeOf(params) }),
  take: (body) => dataRows(body),
};

const bankBranches: JsonDatasetSpec = {
  id: 'finnhub:bank-branches',
  title: { zh: '银行网点', en: 'Bank branches' },
  path: '/bank-branch',
  symbol: 'stock',
  params: { ticker: { type: 'string', description: '银行代码' } },
  query: (params) => ({ symbol: symbolParam(params, 'stock') }),
};

const airlinePriceIndex: JsonDatasetSpec = {
  id: 'finnhub:airline-price-index',
  title: { zh: '航空票价指数', en: 'Airline price index' },
  path: '/airline/price-index',
  params: {
    airline: { type: 'string', description: '航空公司代码' },
    from: { type: 'string', description: '起始日期 YYYY-MM-DD' },
    to: { type: 'string', description: '结束日期 YYYY-MM-DD' },
  },
  query: (params) => ({
    airline: textParam(params, 'airline', { required: true, maxLength: 16 })!,
    ...rangeOf(params),
  }),
  take: (body) => dataRows(body),
};

export function companyDatasets(): readonly JsonDatasetSpec[] {
  return [
    companyMetrics,
    executives,
    peers,
    priceMetrics,
    similarityIndex,
    revenueBreakdown,
    revenueKpi,
    esg,
    esgHistory,
    earningsQuality,
    supplyChain,
    investmentTheme,
    sectorMetrics,
    marketCapHistory,
    employeeHistory,
    bankBranches,
    airlinePriceIndex,
  ];
}

export { numberOf };
