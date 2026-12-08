// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/** 基金、指数与债券 dataset。 */

import type { JsonDatasetSpec } from './factory.ts';
import { DatasetError, dateParam, limitParam, optionalSymbolParam, symbolParam, textParam } from './factory.ts';
import { numberOf, recordOf } from '../parse.ts';
import { finnhubSymbolOf, indexSymbolOf } from '../symbol.ts';

function skipParam(params: Readonly<Record<string, unknown>>): number {
  const raw = params['skip'];
  if (raw === undefined) return 0;
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0) {
    throw new DatasetError('bad-args', 'skip 必须是非负整数');
  }
  return raw;
}

/** ETF / 基金：`ticker` 或 `isin` 至少给一个。 */
function listingKey(params: Readonly<Record<string, unknown>>): Readonly<Record<string, string>> {
  const isin = textParam(params, 'isin', { maxLength: 16 });
  const rawTicker = textParam(params, 'ticker', { maxLength: 24 });
  const ticker = rawTicker === undefined ? undefined : finnhubSymbolOf(rawTicker);
  if (ticker === undefined && isin === undefined) {
    throw new DatasetError('bad-args', 'ticker 与 isin 至少给一个');
  }
  return {
    ...(ticker === undefined ? {} : { symbol: ticker }),
    ...(isin === undefined ? {} : { isin: isin.toUpperCase() }),
  };
}

function fundSpec(id: string, path: string, zh: string, en: string, skip = false): JsonDatasetSpec {
  return {
    id,
    title: { zh, en },
    path,
    params: {
      ticker: { type: 'string', description: 'ETF / 基金代码' },
      isin: { type: 'string', description: 'ISIN' },
      ...(skip ? { skip: { type: 'integer', minimum: 0, description: '跳过多少条' } } : {}),
    },
    query: (params) => ({
      ...listingKey(params),
      ...(skip ? { skip: String(skipParam(params)) } : {}),
    }),
    ...(skip
      ? {
        take: (body: unknown) => {
          const record = recordOf(body) ?? {};
          const holdings = Array.isArray(record['holdings']) ? record['holdings'].slice(0, 500) : [];
          return { ...record, holdings };
        },
      }
      : {}),
  };
}

const indexConstituents: JsonDatasetSpec = {
  id: 'finnhub:index-constituents',
  title: { zh: '指数成分', en: 'Index constituents' },
  path: '/index/constituents',
  params: { ticker: { type: 'string', description: '指数代码，例如 ^GSPC' } },
  query: (params) => ({
    symbol: optionalSymbolParam(params, 'stock', indexSymbolOf)
      ?? (() => { throw new DatasetError('bad-args', 'ticker 必填，例如 ^GSPC'); })(),
  }),
};

const bondProfile: JsonDatasetSpec = {
  id: 'finnhub:bond-profile',
  title: { zh: '债券档案', en: 'Bond profile' },
  path: '/bond/profile',
  params: {
    isin: { type: 'string', description: 'ISIN' },
    cusip: { type: 'string', description: 'CUSIP' },
    figi: { type: 'string', description: 'FIGI' },
  },
  query: (params) => {
    const isin = textParam(params, 'isin', { maxLength: 16 });
    const cusip = textParam(params, 'cusip', { maxLength: 16 });
    const figi = textParam(params, 'figi', { maxLength: 16 });
    if (isin === undefined && cusip === undefined && figi === undefined) {
      throw new DatasetError('bad-args', 'isin / cusip / figi 至少给一个');
    }
    return {
      ...(isin === undefined ? {} : { isin: isin.toUpperCase() }),
      ...(cusip === undefined ? {} : { cusip: cusip.toUpperCase() }),
      ...(figi === undefined ? {} : { figi: figi.toUpperCase() }),
    };
  },
};

const bondPrice: JsonDatasetSpec = {
  id: 'finnhub:bond-price',
  title: { zh: '债券价格', en: 'Bond prices' },
  path: '/bond/price',
  params: {
    isin: { type: 'string', description: 'ISIN' },
    from: { type: 'string', description: '起始日期 YYYY-MM-DD' },
    to: { type: 'string', description: '结束日期 YYYY-MM-DD' },
  },
  query: (params) => ({
    isin: textParam(params, 'isin', { required: true, maxLength: 16 })!.toUpperCase(),
    from: dateParam(params, 'from', { required: true })!,
    to: dateParam(params, 'to', { required: true })!,
  }),
  take: (body) => {
    const record = recordOf(body);
    const closes = record?.['c'];
    const times = record?.['t'];
    if (!Array.isArray(closes) || !Array.isArray(times)) return { rows: [] };
    const rows = [];
    for (let index = 0; index < Math.min(closes.length, times.length); index += 1) {
      const close = numberOf(closes[index]);
      const time = numberOf(times[index]);
      if (close === undefined || time === undefined) continue;
      rows.push({ time, close });
    }
    return { rows };
  },
};

const bondTicks: JsonDatasetSpec = {
  id: 'finnhub:bond-ticks',
  title: { zh: '债券逐笔', en: 'Bond ticks' },
  path: '/bond/tick',
  params: {
    isin: { type: 'string', description: 'ISIN' },
    date: { type: 'string', description: '交易日 YYYY-MM-DD' },
    exchange: { type: 'string', description: '交易所，缺省 OTC' },
    limit: { type: 'integer', minimum: 1, maximum: 5000, description: '最多几条，缺省 1000' },
    skip: { type: 'integer', minimum: 0, description: '跳过多少条' },
  },
  query: (params) => ({
    isin: textParam(params, 'isin', { required: true, maxLength: 16 })!.toUpperCase(),
    date: dateParam(params, 'date', { required: true })!,
    exchange: textParam(params, 'exchange', { maxLength: 16 }) ?? 'OTC',
    limit: String(limitParam(params, 1000, 5000)),
    skip: String(skipParam(params)),
  }),
  take: (body) => {
    const data = recordOf(body)?.['data'];
    return { rows: Array.isArray(data) ? data : [] };
  },
};

const yieldCurve: JsonDatasetSpec = {
  id: 'finnhub:yield-curve',
  title: { zh: '债券收益率曲线', en: 'Bond yield curve' },
  path: '/bond/yield-curve',
  params: { code: { type: 'string', description: '曲线代码，例如 US' } },
  query: (params) => ({ code: textParam(params, 'code', { required: true, maxLength: 16 })! }),
};

/** 基金、指数与债券的端点声明。 */
export function fundsDatasets(): readonly JsonDatasetSpec[] {
  return [
    indexConstituents,
    fundSpec('finnhub:etf-profile', '/etf/profile', 'ETF 档案', 'ETF profile'),
    fundSpec('finnhub:etf-holdings', '/etf/holdings', 'ETF 持仓', 'ETF holdings', true),
    fundSpec('finnhub:etf-sector', '/etf/sector', 'ETF 行业暴露', 'ETF sector exposure'),
    fundSpec('finnhub:etf-country', '/etf/country', 'ETF 国家暴露', 'ETF country exposure'),
    fundSpec('finnhub:etf-allocation', '/etf/allocation', 'ETF 资产配置', 'ETF allocation'),
    fundSpec('finnhub:fund-profile', '/mutual-fund/profile', '基金档案', 'Fund profile'),
    fundSpec('finnhub:fund-holdings', '/mutual-fund/holdings', '基金持仓', 'Fund holdings', true),
    fundSpec('finnhub:fund-sector', '/mutual-fund/sector', '基金行业暴露', 'Fund sector exposure'),
    fundSpec('finnhub:fund-country', '/mutual-fund/country', '基金国家暴露', 'Fund country exposure'),
    {
      ...fundSpec('finnhub:fund-eet', '/mutual-fund/eet', '基金 EET', 'Fund EET'),
      query: (params) => ({ isin: textParam(params, 'isin', { required: true, maxLength: 16 })!.toUpperCase() }),
    },
    {
      ...fundSpec('finnhub:fund-eet-pai', '/mutual-fund/eet-pai', '基金 EET PAI', 'Fund EET PAI'),
      query: (params) => ({ isin: textParam(params, 'isin', { required: true, maxLength: 16 })!.toUpperCase() }),
    },
    bondProfile,
    bondPrice,
    bondTicks,
    yieldCurve,
  ];
}
