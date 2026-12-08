// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/** 公告、电话会与 AI dataset。 */

import type { JsonDatasetSpec } from './factory.ts';
import { dateParam, symbolParam, textParam } from './factory.ts';

const LARGE = 1_048_576;

const transcriptList: JsonDatasetSpec = {
  id: 'finnhub:transcript-list',
  title: { zh: '电话会列表', en: 'Transcript list' },
  path: '/stock/transcripts/list',
  symbol: 'stock',
  params: { ticker: { type: 'string', description: '美股代码' } },
  query: (params) => ({ symbol: symbolParam(params, 'stock') }),
};

const transcript: JsonDatasetSpec = {
  id: 'finnhub:transcript',
  title: { zh: '电话会全文', en: 'Transcript' },
  path: '/stock/transcripts',
  maxBytes: LARGE,
  params: { id: { type: 'string', description: '电话会 id（列表里的 id）' } },
  query: (params) => ({ id: textParam(params, 'id', { required: true, maxLength: 64 })! }),
};

const earningsCallLive: JsonDatasetSpec = {
  id: 'finnhub:earnings-call-live',
  title: { zh: '电话会直播', en: 'Earnings call live' },
  path: '/stock/earnings-call-live',
  params: {
    from: { type: 'string', description: '起始日期 YYYY-MM-DD' },
    to: { type: 'string', description: '结束日期 YYYY-MM-DD' },
    ticker: { type: 'string', description: '美股代码' },
  },
  query: (params) => ({
    ...(dateParam(params, 'from') === undefined ? {} : { from: dateParam(params, 'from')! }),
    ...(dateParam(params, 'to') === undefined ? {} : { to: dateParam(params, 'to')! }),
    ...(textParam(params, 'ticker', { maxLength: 16 }) === undefined
      ? {}
      : { symbol: textParam(params, 'ticker', { maxLength: 16 })! }),
  }),
};

const presentations: JsonDatasetSpec = {
  id: 'finnhub:presentations',
  title: { zh: '公司演示材料', en: 'Company presentations' },
  path: '/stock/presentation',
  symbol: 'stock',
  params: { ticker: { type: 'string', description: '美股代码' } },
  query: (params) => ({ symbol: symbolParam(params, 'stock') }),
};

const aiChat: JsonDatasetSpec = {
  id: 'finnhub:ai-chat',
  title: { zh: 'AI Copilot', en: 'AI Copilot' },
  path: '/ai-chat',
  method: 'POST',
  maxBytes: LARGE,
  params: { query: { type: 'string', description: '问题' } },
  body: (params) => ({
    messages: [{ role: 'user', content: textParam(params, 'query', { required: true, maxLength: 2000 })! }],
  }),
};

/** 公告、电话会与 AI 的端点声明。 */
export function filingsDatasets(): readonly JsonDatasetSpec[] {
  return [transcriptList, transcript, earningsCallLive, presentations, aiChat];
}
