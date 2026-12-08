// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * FMP 的请求 URL。
 *
 * **Key 不进 URL**:FMP 同时支持 `apikey` 头,而 URL 会进代理日志、错误消息与
 * 「最近请求」这类诊断 —— 用头就把 Key 从这些地方拿掉了。
 *
 * `from`/`to` 是 `YYYY-MM-DD`;日线按 UTC 日界给,盘中端点只按日裁(它的粒度是
 * 分钟,多给一天由调用方再按窗口裁)。
 *
 * @module dsh-invest-provider-fmp/host/url
 */

import {
  API_BASE,
  EOD_PATH,
  INTRADAY_PATH,
  NEWS_PATH,
  PROFILE_PATH,
} from '../shared/descriptor.ts';
import { utcDateOf } from './parse.ts';

/**
 * 日线 EOD 的 URL。
 * @param symbol - 已归一化的 FMP symbol。
 * @param from - 区间起点(epoch 毫秒)。
 * @param to - 区间终点(epoch 毫秒)。
 * @param base - 端点 origin(测试可换)。
 * @returns 完整 URL(不含 Key)。
 */
export function eodUrl(symbol: string, from: number, to: number, base: string = API_BASE): string {
  const params = new URLSearchParams({
    symbol,
    from: utcDateOf(from),
    to: utcDateOf(to),
  });
  return `${base}${EOD_PATH}?${params.toString()}`;
}

/**
 * 盘中 K 线的 URL。
 * @param segment - 上游的周期段(`1min` / `1hour` / `4hour` …)。
 * @param symbol - 已归一化的 FMP symbol。
 * @param from - 区间起点(epoch 毫秒)。
 * @param to - 区间终点(epoch 毫秒)。
 * @param base - 端点 origin(测试可换)。
 * @returns 完整 URL(不含 Key)。
 */
export function intradayUrl(
  segment: string,
  symbol: string,
  from: number,
  to: number,
  base: string = API_BASE,
): string {
  const params = new URLSearchParams({
    symbol,
    from: utcDateOf(from),
    to: utcDateOf(to),
  });
  return `${base}${INTRADAY_PATH}/${segment}?${params.toString()}`;
}

/**
 * 一个不带查询串的目录/榜单 URL。
 * @param path - 以 `/` 开头的路径。
 * @param base - 端点 origin。
 * @returns 完整 URL。
 */
export function listUrl(path: string, base: string = API_BASE): string {
  return `${base}${path}`;
}

/**
 * 公司资料的 URL。
 * @param symbol - 已归一化的 FMP symbol。
 * @param base - 端点 origin(测试可换)。
 * @returns 完整 URL(不含 Key)。
 */
export function profileUrl(symbol: string, base: string = API_BASE): string {
  return `${base}${PROFILE_PATH}?${new URLSearchParams({ symbol }).toString()}`;
}

/**
 * 个股新闻的 URL。
 *
 * `page` 从 0 起、`limit` 是每页条数 —— 两个参数都由调用方从详情契约的
 * `cursor` / `limit` 折出来,URL 只负责把它们写成上游认的名字。
 * @param symbol - 已归一化的 FMP symbol。
 * @param page - 页码(0 起)。
 * @param limit - 每页条数。
 * @param base - 端点 origin(测试可换)。
 * @returns 完整 URL(不含 Key)。
 */
export function newsUrl(symbol: string, page: number, limit: number, base: string = API_BASE): string {
  const params = new URLSearchParams({
    symbols: symbol,
    page: String(page),
    limit: String(limit),
  });
  return `${base}${NEWS_PATH}?${params.toString()}`;
}
