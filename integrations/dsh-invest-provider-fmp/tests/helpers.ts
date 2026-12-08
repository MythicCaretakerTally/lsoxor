// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 测试共用件:一个能记录请求的出站替身。
 *
 * 用例断言的是「发出的 URL 与头部」,而不是「调用了某个函数」—— FMP 的关键约定
 * (Key 只在头里、日期是 UTC 日界、周期映射到哪条路径)全都体现在请求上。
 *
 * @module tests/helpers
 */

import type { FetchJson } from 'dsh-invest';

/** 一次被记录的请求。 */
export interface RecordedRequest {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
}

/** 替身的回包。 */
export interface FakeResponse {
  readonly status: number;
  readonly body: unknown;
}

/** 记录 + 可编程回包的出站面。 */
export interface FakeHttp {
  readonly http: FetchJson;
  readonly calls: RecordedRequest[];
}

/**
 * 造一个出站替身。
 * @param handler - 按 URL/头部给回包。
 * @returns 出站面与该次运行的请求记录。
 */
export function fakeHttp(
  handler: (url: string, headers: Record<string, string>) => FakeResponse,
): FakeHttp {
  const calls: RecordedRequest[] = [];
  const http: FetchJson = async (url, init) => {
    const headers = init?.headers ?? {};
    calls.push({ url, headers });
    const response = handler(url, headers);
    return { status: response.status, body: response.body };
  };
  return { http, calls };
}

/** 一日的 EOD 行(FMP 的实际字段形状)。 */
export function eodRow(date: string, close: number, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    symbol: 'AAPL',
    date,
    open: close - 1,
    high: close + 2,
    low: close - 2,
    close,
    volume: 1_000,
    change: 0,
    changePercent: 0,
    vwap: close,
    ...extra,
  };
}

/** 一行的盘中行(注意 low 在 high 之前,与 FMP 的响应一致)。 */
export function intradayRow(date: string, close: number, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    date,
    open: close - 1,
    low: close - 2,
    high: close + 2,
    close,
    volume: 100,
    ...extra,
  };
}

/** 活跃榜的一行。 */
export function activeRow(symbol: string, name = `${symbol} Inc.`): Record<string, unknown> {
  return { symbol, price: 100, name, change: 1, changesPercentage: 1, exchange: 'NASDAQ' };
}

/** 一个永远不用解析凭据的固定 Key。 */
export function fixedAuth(key = 'test-key'): { resolve: () => Promise<string>; refName: () => string } {
  return { resolve: async () => key, refName: () => 'TEST_KEY' };
}
