// free signals: https://194-242-56-10.sslip.io/m/gh
/** 行情与标的 dataset：搜索、市场状态/假期、代码变更、外汇/加密目录。 */

import type { JsonDatasetSpec } from './factory.ts';
import { dateParam, limitParam, textParam } from './factory.ts';
import { exchangesOf, symbolRowsOf } from '../forex.ts';
import { cryptoSymbolOf, forexSymbolOf } from '../symbol.ts';

const symbolSearch: JsonDatasetSpec = {
  id: 'finnhub:symbol-search',
  title: { zh: '代码搜索', en: 'Symbol search' },
  description: {
    zh: '按代码、公司名或 ISIN 搜索 Finnhub 支持的标的。',
    en: 'Search Finnhub symbols by ticker, company name or ISIN.',
  },
  path: '/search',
  params: {
    q: { type: 'string', description: '搜索词，例如 apple 或 AAPL' },
    exchange: { type: 'string', description: '交易所过滤，例如 US' },
    limit: { type: 'integer', minimum: 1, maximum: 50, description: '最多几条，缺省 20' },
  },
  query: (params) => ({
    q: textParam(params, 'q', { required: true, maxLength: 100 })!,
    ...(textParam(params, 'exchange', { maxLength: 16 }) === undefined
      ? {}
      : { exchange: textParam(params, 'exchange', { maxLength: 16 })! }),
  }),
  take: (body, params) => ({
    rows: (Array.isArray(body) ? body : []).slice(0, limitParam(params, 20, 50)),
  }),
};

const marketStatus: JsonDatasetSpec = {
  id: 'finnhub:market-status',
  title: { zh: '市场状态', en: 'Market status' },
  path: '/stock/market-status',
  params: { exchange: { type: 'string', description: '交易所代码，缺省 US' } },
  query: (params) => ({ exchange: textParam(params, 'exchange', { maxLength: 16 }) ?? 'US' }),
};

const marketHoliday: JsonDatasetSpec = {
  id: 'finnhub:market-holiday',
  title: { zh: '市场假期', en: 'Market holidays' },
  path: '/stock/market-holiday',
  params: { exchange: { type: 'string', description: '交易所代码，缺省 US' } },
  query: (params) => ({ exchange: textParam(params, 'exchange', { maxLength: 16 }) ?? 'US' }),
};

const dateWindow = (params: Readonly<Record<string, unknown>>): Readonly<Record<string, string>> => ({
  from: dateParam(params, 'from', { required: true })!,
  to: dateParam(params, 'to', { required: true })!,
});

const symbolChanges: JsonDatasetSpec = {
  id: 'finnhub:symbol-changes',
  title: { zh: '代码变更', en: 'Symbol changes' },
  path: '/ca/symbol-change',
  params: {
    from: { type: 'string', description: '起始日期 YYYY-MM-DD' },
    to: { type: 'string', description: '结束日期 YYYY-MM-DD' },
  },
  query: dateWindow,
};

const isinChanges: JsonDatasetSpec = {
  id: 'finnhub:isin-changes',
  title: { zh: 'ISIN 变更', en: 'ISIN changes' },
  path: '/ca/isin-change',
  params: {
    from: { type: 'string', description: '起始日期 YYYY-MM-DD' },
    to: { type: 'string', description: '结束日期 YYYY-MM-DD' },
  },
  query: dateWindow,
};

const forexExchanges: JsonDatasetSpec = {
  id: 'finnhub:forex-exchanges',
  title: { zh: '外汇交易所', en: 'Forex exchanges' },
  path: '/forex/exchange',
  take: (body) => ({ rows: exchangesOf(body) }),
};

const exchangeOf = (params: Readonly<Record<string, unknown>>): string =>
  textParam(params, 'exchange', { required: true, maxLength: 16 })!.toUpperCase();

const forexSymbols: JsonDatasetSpec = {
  id: 'finnhub:forex-symbols',
  title: { zh: '外汇标的', en: 'Forex symbols' },
  path: '/forex/symbol',
  params: { exchange: { type: 'string', description: '交易所代码，例如 OANDA' } },
  query: (params) => ({ exchange: exchangeOf(params) }),
  take: (body, params) => {
    const exchange = exchangeOf(params);
    const normalize = (raw: string): string | undefined =>
      forexSymbolOf(raw.includes(':') ? raw : `${exchange}:${raw}`);
    return { exchange, rows: symbolRowsOf(body, normalize) };
  },
};

const forexRates: JsonDatasetSpec = {
  id: 'finnhub:forex-rates',
  title: { zh: '外汇汇率', en: 'Forex rates' },
  path: '/forex/rates',
  params: {
    base: { type: 'string', description: '基准货币，缺省 USD' },
    date: { type: 'string', description: '日期 YYYY-MM-DD' },
  },
  query: (params) => ({
    ...(textParam(params, 'base', { maxLength: 8 }) === undefined
      ? {}
      : { base: textParam(params, 'base', { maxLength: 8 })! }),
    ...(dateParam(params, 'date') === undefined ? {} : { date: dateParam(params, 'date')! }),
  }),
};

const cryptoExchanges: JsonDatasetSpec = {
  id: 'finnhub:crypto-exchanges',
  title: { zh: '加密交易所', en: 'Crypto exchanges' },
  path: '/crypto/exchange',
  take: (body) => ({ rows: exchangesOf(body) }),
};

const cryptoSymbols: JsonDatasetSpec = {
  id: 'finnhub:crypto-symbols',
  title: { zh: '加密标的', en: 'Crypto symbols' },
  path: '/crypto/symbol',
  params: { exchange: { type: 'string', description: '交易所代码，例如 BINANCE' } },
  query: (params) => ({ exchange: exchangeOf(params) }),
  take: (body, params) => {
    const exchange = exchangeOf(params);
    const normalize = (raw: string): string | undefined =>
      cryptoSymbolOf(raw.includes(':') ? raw : `${exchange}:${raw}`);
    return { exchange, rows: symbolRowsOf(body, normalize).map((row) => ({ ...row, type: 'crypto' })) };
  },
};

/** 行情与标的的端点声明。 */
export function marketDatasets(): readonly JsonDatasetSpec[] {
  return [
    symbolSearch,
    marketStatus,
    marketHoliday,
    symbolChanges,
    isinChanges,
    forexExchanges,
    forexSymbols,
    forexRates,
    cryptoExchanges,
    cryptoSymbols,
  ];
}

