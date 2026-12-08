/** 微观结构与技术指标 dataset。 */

import type { JsonDatasetSpec } from './factory.ts';
import { dateParam, daySeconds, fitRows, limitParam, symbolParam, textParam } from './factory.ts';
import { recordOf } from '../parse.ts';

function skipParam(params: Readonly<Record<string, unknown>>): number {
  const raw = params['skip'];
  if (raw === undefined) return 0;
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0) {
    throw new Error('skip 必须是非负整数');
  }
  return raw;
}

function tickRows(body: unknown): { rows: readonly unknown[] } {
  const data = recordOf(body)?.['data'];
  return { rows: fitRows(Array.isArray(data) ? data : []) };
}

function tickQuery(params: Readonly<Record<string, unknown>>): Readonly<Record<string, string>> {
  return {
    symbol: symbolParam(params, 'stock'),
    date: dateParam(params, 'date', { required: true })!,
    limit: String(limitParam(params, 1000, 5000)),
    skip: String(skipParam(params)),
  };
}

const bidAsk: JsonDatasetSpec = {
  id: 'finnhub:bid-ask',
  title: { zh: '最新买卖价', en: 'Last bid/ask' },
  path: '/stock/bidask',
  symbol: 'stock',
  params: { ticker: { type: 'string', description: '美股代码' } },
  query: (params) => ({ symbol: symbolParam(params, 'stock') }),
};

const ticks: JsonDatasetSpec = {
  id: 'finnhub:ticks',
  title: { zh: '逐笔成交', en: 'Tick data' },
  path: '/stock/tick',
  symbol: 'stock',
  params: {
    ticker: { type: 'string', description: '美股代码' },
    date: { type: 'string', description: '交易日 YYYY-MM-DD' },
    limit: { type: 'integer', minimum: 1, maximum: 5000, description: '最多几条，缺省 1000' },
    skip: { type: 'integer', minimum: 0, description: '跳过多少条' },
  },
  query: tickQuery,
  take: (body) => tickRows(body),
};

const bbo: JsonDatasetSpec = {
  id: 'finnhub:bbo',
  title: { zh: '历史 NBBO', en: 'Historical NBBO' },
  path: '/stock/bbo',
  symbol: 'stock',
  params: {
    ticker: { type: 'string', description: '美股代码' },
    date: { type: 'string', description: '交易日 YYYY-MM-DD' },
    limit: { type: 'integer', minimum: 1, maximum: 5000, description: '最多几条，缺省 1000' },
    skip: { type: 'integer', minimum: 0, description: '跳过多少条' },
  },
  query: tickQuery,
  take: (body) => tickRows(body),
};

function scanSpec(id: string, path: string, zh: string, en: string): JsonDatasetSpec {
  return {
    id,
    title: { zh, en },
    path,
    symbol: 'stock',
    params: {
      ticker: { type: 'string', description: '美股代码' },
      resolution: { type: 'string', description: '周期，例如 D 或 60' },
    },
    query: (params) => ({
      symbol: symbolParam(params, 'stock'),
      resolution: textParam(params, 'resolution', { required: true, maxLength: 8 })!,
    }),
  };
}

const indicatorSeries: JsonDatasetSpec = {
  id: 'finnhub:indicator-series',
  title: { zh: '技术指标序列', en: 'Technical indicator series' },
  path: '/indicator',
  symbol: 'stock',
  params: {
    ticker: { type: 'string', description: '美股代码' },
    resolution: { type: 'string', description: '周期，例如 D 或 60' },
    from: { type: 'string', description: '起始日期 YYYY-MM-DD' },
    to: { type: 'string', description: '结束日期 YYYY-MM-DD' },
    indicator: { type: 'string', description: '指标名，例如 rsi' },
    indicator_fields: { type: 'string', description: '指标字段，逗号分隔' },
  },
  query: (params) => ({
    symbol: symbolParam(params, 'stock'),
    resolution: textParam(params, 'resolution', { required: true, maxLength: 8 })!,
    from: daySeconds(dateParam(params, 'from', { required: true })!),
    to: daySeconds(dateParam(params, 'to', { required: true })!),
    indicator: textParam(params, 'indicator', { required: true, maxLength: 32 })!,
    ...(textParam(params, 'indicator_fields', { maxLength: 128 }) === undefined
      ? {}
      : { indicator_fields: textParam(params, 'indicator_fields', { maxLength: 128 })! }),
  }),
};

/** 微观结构与技术指标的端点声明。 */
export function microstructureDatasets(): readonly JsonDatasetSpec[] {
  return [
    bidAsk,
    ticks,
    bbo,
    scanSpec('finnhub:patterns', '/scan/pattern', '形态识别', 'Pattern recognition'),
    scanSpec('finnhub:support-resistance', '/scan/support-resistance', '支撑阻力', 'Support and resistance'),
    scanSpec('finnhub:technical-indicators', '/scan/technical-indicator', '技术指标汇总', 'Aggregate indicators'),
    indicatorSeries,
  ];
}
