// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/** 宏观与另类数据 dataset。 */

import type { JsonDatasetSpec } from './factory.ts';
import { dateParam, symbolParam, textParam } from './factory.ts';
import { recordOf } from '../parse.ts';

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

function dataRows(body: unknown): { rows: readonly unknown[] } {
  const data = recordOf(body)?.['data'];
  return { rows: Array.isArray(data) ? data : [] };
}

function companyWindow(id: string, path: string, zh: string, en: string): JsonDatasetSpec {
  return {
    id,
    title: { zh, en },
    path,
    symbol: 'stock',
    params: {
      ticker: { type: 'string', description: '美股代码' },
      from: { type: 'string', description: '起始日期，缺省 1 年前' },
      to: { type: 'string', description: '结束日期，缺省今天' },
    },
    query: (params) => ({ symbol: symbolParam(params, 'stock'), ...windowOf(params, 365) }),
    take: (body) => dataRows(body),
  };
}

const countries: JsonDatasetSpec = {
  id: 'finnhub:countries',
  title: { zh: '国家元数据', en: 'Country metadata' },
  path: '/country',
};

const economicSeries: JsonDatasetSpec = {
  id: 'finnhub:economic-series',
  title: { zh: '经济序列', en: 'Economic series' },
  path: '/economic',
  params: { code: { type: 'string', description: '经济代码，例如 CPI' } },
  query: (params) => ({ code: textParam(params, 'code', { required: true, maxLength: 32 })! }),
};

const economicCodes: JsonDatasetSpec = {
  id: 'finnhub:economic-codes',
  title: { zh: '经济代码表', en: 'Economic codes' },
  path: '/economic/code',
};

const economicCalendar: JsonDatasetSpec = {
  id: 'finnhub:economic-calendar',
  title: { zh: '经济日历', en: 'Economic calendar' },
  path: '/calendar/economic',
  params: {
    from: { type: 'string', description: '起始日期，缺省 30 天前' },
    to: { type: 'string', description: '结束日期，缺省今天' },
  },
  query: (params) => windowOf(params, 30),
};

const covidUs: JsonDatasetSpec = {
  id: 'finnhub:covid-us',
  title: { zh: '美国 COVID-19', en: 'US COVID-19' },
  path: '/covid19/us',
};

const fdaCalendar: JsonDatasetSpec = {
  id: 'finnhub:fda-calendar',
  title: { zh: 'FDA 会议日历', en: 'FDA committee calendar' },
  path: '/fda-advisory-committee-calendar',
};

const patents = companyWindow('finnhub:patents', '/stock/uspto-patent', 'USPTO 专利', 'USPTO patents');
const visaApplications = companyWindow('finnhub:visa-applications', '/stock/visa-application', 'H1-B 签证申请', 'H1-B visa applications');
const lobbying = companyWindow('finnhub:lobbying', '/stock/lobbying', '游说披露', 'Senate lobbying');
const usaSpending = companyWindow('finnhub:usa-spending', '/stock/usa-spending', '美国政府合同', 'USA spending');
const congressionalTrading = companyWindow('finnhub:congressional-trading', '/stock/congressional-trading', '国会议员交易', 'Congressional trading');

/** 宏观与另类数据的端点声明。 */
export function macroDatasets(): readonly JsonDatasetSpec[] {
  return [
    countries,
    economicSeries,
    economicCodes,
    economicCalendar,
    covidUs,
    fdaCalendar,
    patents,
    visaApplications,
    lobbying,
    usaSpending,
    congressionalTrading,
  ];
}
