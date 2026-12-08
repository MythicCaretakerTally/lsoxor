// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * K 线主机的主/备回退。
 *
 * 腾讯的 WAF 会在 `ifzq.gtimg.cn` 与 `web.ifzq.gtimg.cn` 之间来回切,同一份请求
 * 在一边回 501、另一边 200。把「能用哪台」记在进程里:命中过 WAF 的那台只会在
 * 下一次被主动试探之前让位,而不是每个请求都先吃一次 501。
 *
 * 只对**入口/WAF 类**响应换主机(403/412/501)与网络错误;429 是限速、4xx 是
 * 参数错误 —— 换一台只会把同一个错误打两遍。
 *
 * @module dsh-invest-provider-tencent-finance/host/kline-hosts
 */

import { DAILY_BASE_URL, DAILY_FALLBACK_URL, KLINE_GATEWAY_URL } from '../shared/descriptor.ts';

/** 生产主机;其它(测试/镜像)不参与回退。第三台是网页代理网关。 */
const PRODUCTION_HOSTS: readonly string[] = [DAILY_BASE_URL, DAILY_FALLBACK_URL, KLINE_GATEWAY_URL];

/** 入口/WAF 挡住的响应码。 */
const HOST_BLOCKED = new Set([403, 412, 501]);

/** 端点族 → 最近一次成功的主机。 */
const preferred = new Map<string, string>();

/** 一次出站读取(与核心 `FetchJson` 的最小交集)。 */
export type KlineHttp = (url: string) => Promise<{ status: number; body: unknown }>;

/** 回退结果。 */
export interface HostedResponse {
  readonly status: number;
  readonly body: unknown;
}

/** 测试之间清掉主机偏好。 */
export function resetKlineHostsForTests(): void {
  preferred.clear();
}

/**
 * 这组候选主机:记住的那台在前,其余按声明顺序兜底。自定义 base 只有一个。
 * @param base - 调用方声明的首选 origin。
 * @param family - 端点族(`daily` / `minute`),各自记偏好。
 * @returns 依次尝试的主机。
 */
function candidatesOf(base: string, family: string): readonly string[] {
  if (!PRODUCTION_HOSTS.includes(base)) return [base];
  const rest = PRODUCTION_HOSTS.filter((host) => host !== base);
  const remembered = preferred.get(family);
  return remembered === undefined || remembered === base
    ? [base, ...rest]
    : [remembered, base, ...rest.filter((host) => host !== remembered)];
}

/**
 * 读一次上游;入口/WAF 挡住或网络失败时换主机重试。
 * @param http - 核心出站面。
 * @param base - 首选 origin。
 * @param family - 端点族(用于记住哪台可用)。
 * @param urlOf - 用某个 origin 构造 URL。
 * @returns 最后一个响应(可能仍是失败状态,由调用方折成错误)。
 */
export async function fetchWithHostFallback(
  http: KlineHttp,
  base: string,
  family: string,
  urlOf: (host: string) => string,
): Promise<HostedResponse> {
  const hosts = candidatesOf(base, family);
  let lastBlocked: HostedResponse | undefined;
  let lastError: unknown;
  for (let index = 0; index < hosts.length; index += 1) {
    const host = hosts[index]!;
    try {
      const response = await http(urlOf(host));
      if (response.status >= 200 && response.status < 300) {
        preferred.set(family, host);
        return response;
      }
      lastBlocked = response;
      const canRetry = HOST_BLOCKED.has(response.status) && index < hosts.length - 1;
      if (!canRetry) return response;
    } catch (error) {
      lastError = error;
      // 网络错误也值得换一台(分钟端点在备用主机上会 301 到一台 TLS 握手失败的主机)。
      if (index === hosts.length - 1) throw error;
    }
  }
  if (lastBlocked !== undefined) return lastBlocked;
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}
