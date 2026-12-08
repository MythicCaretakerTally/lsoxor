/**
 * 东财的出站请求形状：UA、来源页与「按状态码折成分类失败」。
 *
 * 单独成模块是因为 `datasets.ts` 与 `trends.ts` 都要用，而 `trends.ts` 不能反向
 * import `datasets.ts`（那里要靠它注册 dataset）。
 *
 * @module dsh-invest-provider-eastmoney/host/http
 */

import type { EgressPort } from 'dsh-invest';
import { FeedError } from './errors.ts';
import { classifyPacing, pacedFetchJson } from './pacing.ts';

/** 出站 UA。东财对无 UA 的请求会给风控，带上更稳。 */
export const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36';

/** 东财端点用的来源页；华尔街见闻的请求不能把它带过去。 */
export const EASTMONEY_REFERER = 'https://quote.eastmoney.com/';

/** 华尔街见闻宏观日历的来源页。 */
export const WSCN_REFERER = 'https://wallstreetcn.com/';

/**
 * 读一个 JSON 对象；非 2xx / 非对象折成分类失败。
 *
 * 429 单独折成 `rate-limited`：混进 `upstream-error` 会让调用方每 5s 重试一次
 * 已被限速的接口。
 * @param port - 出站端口。
 * @param url - 完整 URL。
 * @param what - 错误消息里的主语（`东财指数分时` 这类）。
 * @param referer - 来源页；缺省东财报价页。
 * @returns JSON 对象。
 */
export async function getJson(
  port: EgressPort,
  url: string,
  what: string,
  referer: string = EASTMONEY_REFERER,
): Promise<Record<string, unknown>> {
  let response: { readonly status: number; readonly body: unknown };
  try {
    response = await pacedFetchJson(port, url, {
      headers: { 'user-agent': UA, referer },
    });
  } catch (error) {
    // 退避期的拒绝原样上抛：包成 upstream-error 会让界面绕过冷却一直重试。
    if (classifyPacing(error) !== undefined) throw error;
    throw new FeedError(
      'upstream-error',
      `${what}被上游拒绝连接（东财行情接口，多为限流/风控，稍后自动重试）：${error instanceof Error ? error.message : String(error)}`,
      { transport: true },
    );
  }
  if (response.status === 429) {
    throw new FeedError('rate-limited', `${what}被上游限速（HTTP 429）。`, { status: response.status });
  }
  // 403 不是「参数错」：东财越线后就是用 403 把 IP 关在门外，与 429 同一类。
  // 折成 `rate-limited` 才能让界面说「稍后重试」，而且不触发换镜像主机（同一张 IP）。
  if (response.status === 403) {
    throw new FeedError(
      'rate-limited',
      `${what}被上游拒绝（HTTP 403，多为风控/限流），稍后自动重试。`,
      { status: response.status },
    );
  }
  if (response.status < 200 || response.status >= 300) {
    throw new FeedError('upstream-error', `${what}返回 HTTP ${response.status}。`, { status: response.status });
  }
  if (typeof response.body !== 'object' || response.body === null || Array.isArray(response.body)) {
    throw new FeedError('upstream-error', `${what}返回的不是 JSON 对象。`);
  }
  return response.body as Record<string, unknown>;
}
