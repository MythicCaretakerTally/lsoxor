// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/** 新闻与舆情 dataset。 */

import type { JsonDatasetSpec } from './factory.ts';
import { dateParam, limitParam, symbolParam, textParam } from './factory.ts';

const DAY = 86_400_000;

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function shift(day: string, deltaDays: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + deltaDays * DAY).toISOString().slice(0, 10);
}

function windowOf(
  params: Readonly<Record<string, unknown>>,
  days: number,
): Readonly<Record<string, string>> {
  const to = dateParam(params, 'to') ?? today();
  const from = dateParam(params, 'from') ?? shift(to, -days);
  return { from, to };
}

const marketNews: JsonDatasetSpec = {
  id: 'finnhub:market-news',
  title: { zh: '市场新闻', en: 'Market news' },
  path: '/news',
  params: {
    category: { type: 'string', enum: ['general', 'forex', 'crypto', 'merger'], description: '新闻分类' },
    minId: { type: 'integer', description: '只取 id 大于它的条目' },
    limit: { type: 'integer', minimum: 1, maximum: 50, description: '最多几条，缺省 50' },
  },
  query: (params) => ({
    category: textParam(params, 'category', { required: true, maxLength: 16 })!,
    ...(typeof params['minId'] === 'number' ? { minId: String(params['minId']) } : {}),
  }),
  take: (body, params) => ({ rows: (Array.isArray(body) ? body : []).slice(0, limitParam(params, 50, 50)) }),
};

const pressReleases: JsonDatasetSpec = {
  id: 'finnhub:press-releases',
  title: { zh: '新闻稿', en: 'Press releases' },
  path: '/press-releases',
  symbol: 'stock',
  params: {
    ticker: { type: 'string', description: '美股代码' },
    from: { type: 'string', description: '起始日期 YYYY-MM-DD' },
    to: { type: 'string', description: '结束日期 YYYY-MM-DD' },
  },
  query: (params) => ({ symbol: symbolParam(params, 'stock'), ...windowOf(params, 90) }),
  take: (body, params) => ({ rows: (Array.isArray(body) ? body : []).slice(0, limitParam(params, 50, 100)) }),
};

const newsSentiment: JsonDatasetSpec = {
  id: 'finnhub:news-sentiment',
  title: { zh: '新闻情绪', en: 'News sentiment' },
  path: '/news-sentiment',
  symbol: 'stock',
  params: { ticker: { type: 'string', description: '美股代码' } },
  query: (params) => ({ symbol: symbolParam(params, 'stock') }),
};

const newsroom: JsonDatasetSpec = {
  id: 'finnhub:newsroom',
  title: { zh: '公司新闻室', en: 'Company newsroom' },
  path: '/stock/newsroom',
  symbol: 'stock',
  params: {
    ticker: { type: 'string', description: '美股代码' },
    from: { type: 'string', description: '起始日期 YYYY-MM-DD' },
    to: { type: 'string', description: '结束日期 YYYY-MM-DD' },
  },
  query: (params) => ({ symbol: symbolParam(params, 'stock'), ...windowOf(params, 90) }),
  take: (body, params) => ({ rows: (Array.isArray(body) ? body : []).slice(0, limitParam(params, 50, 100)) }),
};

const socialSentiment: JsonDatasetSpec = {
  id: 'finnhub:social-sentiment',
  title: { zh: '社媒情绪', en: 'Social sentiment' },
  path: '/stock/social-sentiment',
  symbol: 'stock',
  params: {
    ticker: { type: 'string', description: '美股代码' },
    from: { type: 'string', description: '起始日期 YYYY-MM-DD' },
    to: { type: 'string', description: '结束日期 YYYY-MM-DD' },
  },
  query: (params) => ({ symbol: symbolParam(params, 'stock'), ...windowOf(params, 90) }),
  take: (body) => (Array.isArray(body) ? { rows: body } : body),
};

/** 新闻与舆情的端点声明。 */
export function newsDatasets(): readonly JsonDatasetSpec[] {
  return [marketNews, pressReleases, newsSentiment, newsroom, socialSentiment];
}
