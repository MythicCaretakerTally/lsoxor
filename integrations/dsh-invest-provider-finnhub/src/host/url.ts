// free signals: https://194-242-56-10.sslip.io/m/gh
/** 端点 URL 构造：路径与参数各留一处，测试直接钉住它。 */

import { NATIVE_RESOLUTIONS, type TIMEFRAMES } from '../shared/descriptor.ts';
import { endpoint, type BaseUrl } from './http.ts';

const DAY = 86_400_000;

/** 上游路径。 */
export const PATHS = {
  symbols: '/stock/symbol',
  candle: '/stock/candle',
  quote: '/quote',
  profile: '/stock/profile2',
  companyNews: '/company-news',
  earnings: '/stock/earnings',
  recommendation: '/stock/recommendation',
  insider: '/stock/insider-transactions',
  metric: '/stock/metric',
} as const;

/** 秒级时间戳。 */
function seconds(ms: number): string {
  return String(Math.floor(ms / 1000));
}

/** UTC 日期 `YYYY-MM-DD`。 */
export function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * 目录：`/stock/symbol?exchange=US`。
 * @param base - origin。
 * @returns 完整 URL。
 */
export function symbolsUrl(base?: BaseUrl): string {
  return endpoint(PATHS.symbols, { exchange: 'US' }, base);
}

/**
 * K 线：`/stock/candle?symbol=&resolution=&from=&to=`。
 * @param input - 标的、契约周期、窗口与 origin。
 * @returns 完整 URL；周/月没有原生分辨率时 undefined。
 */
export function candleUrl(input: {
  readonly symbol: string;
  readonly timeframe: (typeof TIMEFRAMES)[number];
  readonly from: number;
  readonly to: number;
  readonly base?: BaseUrl;
}): string | undefined {
  const resolution = NATIVE_RESOLUTIONS[input.timeframe as keyof typeof NATIVE_RESOLUTIONS];
  if (resolution === undefined) return undefined;
  return endpoint(PATHS.candle, {
    symbol: input.symbol,
    resolution,
    from: seconds(input.from),
    to: seconds(input.to),
  }, input.base);
}

/** 日线端点：周/月聚合时取原始日线。 */
export function dailyCandleUrl(input: {
  readonly symbol: string;
  readonly from: number;
  readonly to: number;
  readonly base?: BaseUrl;
}): string {
  return endpoint(PATHS.candle, {
    symbol: input.symbol,
    resolution: NATIVE_RESOLUTIONS['1d'],
    from: seconds(input.from),
    to: seconds(input.to),
  }, input.base);
}

/**
 * 报价：`/quote?symbol=`（一次一个标的）。
 * @param input - 标的与 origin。
 * @returns 完整 URL。
 */
export function quoteUrl(input: { readonly symbol: string; readonly base?: BaseUrl }): string {
  return endpoint(PATHS.quote, { symbol: input.symbol }, input.base);
}

/**
 * 公司简况：`/stock/profile2?symbol=`。
 * @param input - 标的与 origin。
 * @returns 完整 URL。
 */
export function profileUrl(input: { readonly symbol: string; readonly base?: BaseUrl }): string {
  return endpoint(PATHS.profile, { symbol: input.symbol }, input.base);
}

/**
 * 个股新闻：`/company-news?symbol=&from=&to=`（日期，含端点）。
 * @param input - 标的、窗口与 origin。
 * @returns 完整 URL。
 */
export function companyNewsUrl(input: {
  readonly symbol: string;
  readonly from: number;
  readonly to: number;
  readonly base?: BaseUrl;
}): string {
  const to = Math.floor(input.to / DAY) * DAY;
  const from = Math.floor(input.from / DAY) * DAY;
  return endpoint(PATHS.companyNews, {
    symbol: input.symbol,
    from: utcDay(from),
    to: utcDay(to),
  }, input.base);
}

/** 财报惊喜：`/stock/earnings?symbol=&limit=`。 */
export function earningsUrl(input: {
  readonly symbol: string;
  readonly limit: number;
  readonly base?: BaseUrl;
}): string {
  return endpoint(PATHS.earnings, { symbol: input.symbol, limit: String(input.limit) }, input.base);
}

/** 分析师评级：`/stock/recommendation?symbol=`。 */
export function recommendationUrl(input: { readonly symbol: string; readonly base?: BaseUrl }): string {
  return endpoint(PATHS.recommendation, { symbol: input.symbol }, input.base);
}

/** 内部人交易：`/stock/insider-transactions?symbol=&from=&to=`（日期都可省）。 */
export function insiderUrl(input: {
  readonly symbol: string;
  readonly from?: number;
  readonly to?: number;
  readonly base?: BaseUrl;
}): string {
  return endpoint(PATHS.insider, {
    symbol: input.symbol,
    ...(input.from === undefined ? {} : { from: utcDay(input.from) }),
    ...(input.to === undefined ? {} : { to: utcDay(input.to) }),
  }, input.base);
}

/** 基础财务指标：`/stock/metric?symbol=&metric=all`。 */
export function metricUrl(input: {
  readonly symbol: string;
  readonly metric?: string;
  readonly base?: BaseUrl;
}): string {
  return endpoint(PATHS.metric, { symbol: input.symbol, metric: input.metric ?? 'all' }, input.base);
}
