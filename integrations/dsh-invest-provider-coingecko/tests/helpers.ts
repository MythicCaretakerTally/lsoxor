// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 测试共用件:一个能记录请求的出站替身。
 *
 * 用例断言的是「发出的 URL 与头部」,而不是「调用了某个函数」—— 本包的关键约定
 * (Key 只在头里、搜索与资料两跳、缓存不重复打上游)全都体现在请求上。
 *
 * @module tests/helpers
 */

import type { DetailFetchJson, DetailPorts } from 'dsh-invest';
import type { CoingeckoAuth } from '../src/host/auth.ts';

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
  readonly http: DetailFetchJson;
  readonly calls: RecordedRequest[];
}

/**
 * 造一个出站替身。
 * @param handler - 按 URL/头部给回包;也可以抛错来模拟网络异常。
 * @returns 出站面与该次运行的请求记录。
 */
export function fakeHttp(
  handler: (url: string, headers: Record<string, string>) => FakeResponse,
): FakeHttp {
  const calls: RecordedRequest[] = [];
  const http: DetailFetchJson = async (url, init) => {
    const headers = init?.headers ?? {};
    calls.push({ url, headers });
    const response = handler(url, headers);
    return { status: response.status, body: response.body };
  };
  return { http, calls };
}

/**
 * 造一个可变时钟的端口组。
 * @param http - 出站替身。
 * @param now - 时钟读取器(测试可以推进它)。
 * @returns 端口组。
 */
export function portsOf(http: DetailFetchJson, now: () => number): DetailPorts {
  return { fetchJson: http, now, warn: () => { /* 测试不关心诊断输出 */ } };
}

/** 一个固定 Key 的凭据解析器。 */
export function fixedAuth(key: string | undefined): CoingeckoAuth {
  return { resolve: async () => key, refName: () => 'COINGECKO_API_KEY' };
}
