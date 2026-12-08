// free signals: https://194-242-56-10.sslip.io/m/gh
/** 股东、内部人与披露 dataset。 */

import type { JsonDatasetSpec } from './factory.ts';
import { DatasetError, dateParam, fitRows, limitParam, optionalSymbolParam, symbolParam, textParam } from './factory.ts';
import { numberOf, recordOf, textOf } from '../parse.ts';

/** 内部人交易的一行。 */
export interface InsiderRow {
  readonly name: string;
  readonly transactionDate?: string;
  readonly filingDate?: string;
  readonly transactionCode?: string;
  readonly share?: number;
  readonly change?: number;
  readonly transactionPrice?: number;
}

/**
 * `/stock/insider-transactions` → 行。
 * @param body - 上游 JSON（`{ data: [...] }`）。
 * @param limit - 最多几行。
 * @returns 按交易日期倒序的行。
 */
export function insiderRowsOf(body: unknown, limit: number): readonly InsiderRow[] {
  const data = recordOf(body)?.['data'];
  if (!Array.isArray(data)) throw new Error('Finnhub 内部人交易响应缺 data 数组');
  const rows: InsiderRow[] = [];
  for (const value of data) {
    const record = recordOf(value);
    if (record === undefined) continue;
    const name = textOf(record['name']);
    if (name === undefined) continue;
    const transactionDate = textOf(record['transactionDate']);
    const filingDate = textOf(record['filingDate']);
    const transactionCode = textOf(record['transactionCode']);
    const share = numberOf(record['share']);
    const change = numberOf(record['change']);
    const transactionPrice = numberOf(record['transactionPrice']);
    rows.push({
      name,
      ...(transactionDate === undefined ? {} : { transactionDate }),
      ...(filingDate === undefined ? {} : { filingDate }),
      ...(transactionCode === undefined ? {} : { transactionCode }),
      ...(share === undefined ? {} : { share }),
      ...(change === undefined ? {} : { change }),
      ...(transactionPrice === undefined ? {} : { transactionPrice }),
    });
  }
  rows.sort((left, right) => ((left.transactionDate ?? '') < (right.transactionDate ?? '') ? 1 : -1));
  return rows.slice(0, limit);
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

function rangeOf(params: Readonly<Record<string, unknown>>): Readonly<Record<string, string>> {
  return {
    from: dateParam(params, 'from', { required: true })!,
    to: dateParam(params, 'to', { required: true })!,
  };
}

const insiderSentiment: JsonDatasetSpec = {
  id: 'finnhub:insider-sentiment',
  title: { zh: '内部人情绪', en: 'Insider sentiment' },
  path: '/stock/insider-sentiment',
  symbol: 'stock',
  params: {
    ticker: { type: 'string', description: '美股代码' },
    from: { type: 'string', description: '起始日期 YYYY-MM-DD' },
    to: { type: 'string', description: '结束日期 YYYY-MM-DD' },
  },
  query: (params) => ({ symbol: symbolParam(params, 'stock'), ...rangeOf(params) }),
};

const ownership: JsonDatasetSpec = {
  id: 'finnhub:ownership',
  title: { zh: '股东', en: 'Ownership' },
  path: '/stock/ownership',
  symbol: 'stock',
  params: {
    ticker: { type: 'string', description: '美股代码' },
    limit: { type: 'integer', minimum: 1, maximum: 100, description: '最多几条，缺省 100' },
  },
  query: (params) => ({ symbol: symbolParam(params, 'stock'), limit: String(limitParam(params, 100, 100)) }),
};

const fundOwnership: JsonDatasetSpec = {
  id: 'finnhub:fund-ownership',
  title: { zh: '基金持股', en: 'Fund ownership' },
  path: '/stock/fund-ownership',
  symbol: 'stock',
  params: {
    ticker: { type: 'string', description: '美股代码' },
    limit: { type: 'integer', minimum: 1, maximum: 100, description: '最多几条，缺省 100' },
  },
  query: (params) => ({ symbol: symbolParam(params, 'stock'), limit: String(limitParam(params, 100, 100)) }),
};

const institutionProfile: JsonDatasetSpec = {
  id: 'finnhub:institution-profile',
  title: { zh: '机构档案', en: 'Institution profile' },
  path: '/institutional/profile',
  params: { cik: { type: 'string', description: 'SEC CIK' } },
  query: (params) => ({ cik: textParam(params, 'cik', { required: true, maxLength: 16 })! }),
};

const institutionPortfolio: JsonDatasetSpec = {
  id: 'finnhub:institution-portfolio',
  title: { zh: '机构持仓', en: 'Institution portfolio' },
  path: '/institutional/portfolio',
  params: {
    cik: { type: 'string', description: 'SEC CIK' },
    from: { type: 'string', description: '起始日期 YYYY-MM-DD' },
    to: { type: 'string', description: '结束日期 YYYY-MM-DD' },
  },
  query: (params) => ({ cik: textParam(params, 'cik', { required: true, maxLength: 16 })!, ...rangeOf(params) }),
};

const institutionalOwnership: JsonDatasetSpec = {
  id: 'finnhub:institutional-ownership',
  title: { zh: '机构持股变动', en: 'Institutional ownership' },
  path: '/institutional/ownership',
  params: {
    ticker: { type: 'string', description: '美股代码' },
    cusip: { type: 'string', description: 'CUSIP' },
    from: { type: 'string', description: '起始日期 YYYY-MM-DD' },
    to: { type: 'string', description: '结束日期 YYYY-MM-DD' },
  },
  query: (params) => ({
    symbol: symbolParam(params, 'stock'),
    cusip: textParam(params, 'cusip', { required: true, maxLength: 16 })!,
    ...rangeOf(params),
  }),
};

const filings: JsonDatasetSpec = {
  id: 'finnhub:filings',
  title: { zh: 'SEC 公告', en: 'SEC filings' },
  path: '/stock/filings',
  params: {
    ticker: { type: 'string', description: '美股代码' },
    cik: { type: 'string', description: 'SEC CIK，与 ticker 二选一' },
    accessNumber: { type: 'string', description: '公告 accession number' },
    form: { type: 'string', description: '表单类型，例如 10-K' },
    from: { type: 'string', description: '起始日期，缺省 1 年前' },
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
      ...(textParam(params, 'form', { maxLength: 16 }) === undefined
        ? {}
        : { form: textParam(params, 'form', { maxLength: 16 })! }),
      ...windowOf(params, 365),
    };
  },
  take: (body, params) => ({ rows: fitRows((Array.isArray(body) ? body : []).slice(0, limitParam(params, 250, 250))) }),
};

const filingSentiment: JsonDatasetSpec = {
  id: 'finnhub:filing-sentiment',
  title: { zh: '公告情绪', en: 'Filing sentiment' },
  path: '/stock/filings-sentiment',
  params: { accessNumber: { type: 'string', description: '公告的 accession number' } },
  query: (params) => ({ accessNumber: textParam(params, 'accessNumber', { required: true, maxLength: 64 })! }),
};

const internationalFilings: JsonDatasetSpec = {
  id: 'finnhub:international-filings',
  title: { zh: '国际公告', en: 'International filings' },
  path: '/stock/international-filings',
  params: {
    ticker: { type: 'string', description: '美股代码' },
    country: { type: 'string', description: '国家代码' },
    from: { type: 'string', description: '起始日期，缺省 1 年前' },
    to: { type: 'string', description: '结束日期，缺省今天' },
  },
  query: (params) => {
    const symbol = optionalSymbolParam(params, 'stock');
    const country = textParam(params, 'country', { maxLength: 8 });
    if (symbol === undefined && country === undefined) {
      throw new DatasetError('bad-args', 'ticker 与 country 至少给一个');
    }
    return {
      ...(symbol === undefined ? {} : { symbol }),
      ...(country === undefined ? {} : { country }),
      ...windowOf(params, 365),
    };
  },
};

const globalFilingsSearch: JsonDatasetSpec = {
  id: 'finnhub:global-filings-search',
  title: { zh: '全球公告搜索', en: 'Global filings search' },
  path: '/global-filings/search',
  method: 'POST',
  params: {
    query: { type: 'string', description: '搜索词' },
    page: { type: 'string', description: '页码，缺省 1' },
    from: { type: 'string', description: '起始日期 YYYY-MM-DD' },
    to: { type: 'string', description: '结束日期 YYYY-MM-DD' },
  },
  body: (params) => ({
    query: textParam(params, 'query', { required: true, maxLength: 200 })!,
    ...(textParam(params, 'page', { maxLength: 8 }) === undefined
      ? {}
      : { page: textParam(params, 'page', { maxLength: 8 })! }),
    ...(dateParam(params, 'from') === undefined ? {} : { fromDate: dateParam(params, 'from')! }),
    ...(dateParam(params, 'to') === undefined ? {} : { toDate: dateParam(params, 'to')! }),
  }),
  take: (body) => {
    const filings = recordOf(body)?.['filings'];
    return { rows: Array.isArray(filings) ? filings.slice(0, 50) : [] };
  },
};

const globalFilingsSearchInFiling: JsonDatasetSpec = {
  id: 'finnhub:global-filings-search-in-filing',
  title: { zh: '公告内搜索', en: 'Search in filing' },
  path: '/global-filings/search-in-filing',
  method: 'POST',
  params: {
    query: { type: 'string', description: '搜索词' },
    filingId: { type: 'string', description: '公告 id' },
  },
  body: (params) => ({
    query: textParam(params, 'query', { required: true, maxLength: 200 })!,
    filingId: textParam(params, 'filingId', { required: true, maxLength: 64 })!,
  }),
};

const globalFilingsFilter: JsonDatasetSpec = {
  id: 'finnhub:global-filings-filter',
  title: { zh: '公告筛选值', en: 'Global filings filter' },
  path: '/global-filings/filter',
  params: {
    field: { type: 'string', description: '筛选字段，例如 sources' },
    source: { type: 'string', description: '数据源' },
  },
  query: (params) => ({
    field: textParam(params, 'field', { required: true, maxLength: 32 })!,
    ...(textParam(params, 'source', { maxLength: 32 }) === undefined
      ? {}
      : { source: textParam(params, 'source', { maxLength: 32 })! }),
  }),
};

const insiderTransactions: JsonDatasetSpec = {
  id: 'finnhub:insider-transactions',
  title: { zh: '内部人交易', en: 'Insider transactions' },
  description: {
    zh: 'Finnhub 的内部人买卖披露（Form 3/4/5），按交易日期倒序。',
    en: 'Finnhub insider filings (Form 3/4/5), newest transaction first.',
  },
  path: '/stock/insider-transactions',
  symbol: 'stock',
  params: {
    ticker: { type: 'string', description: '美股代码，如 AAPL' },
    limit: { type: 'integer', minimum: 1, maximum: 100, description: '最多几条，缺省 100' },
  },
  query: (params) => ({ symbol: symbolParam(params, 'stock') }),
  take: (body, params) => ({ rows: insiderRowsOf(body, limitParam(params, 100, 100)) }),
};

export function ownershipDatasets(): readonly JsonDatasetSpec[] {
  return [
    insiderTransactions,
    insiderSentiment,
    ownership,
    fundOwnership,
    institutionProfile,
    institutionPortfolio,
    institutionalOwnership,
    filings,
    filingSentiment,
    internationalFilings,
    globalFilingsSearch,
    globalFilingsSearchInFiling,
    globalFilingsFilter,
  ];
}
