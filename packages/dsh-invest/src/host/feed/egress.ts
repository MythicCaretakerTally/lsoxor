// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 出站读取面:按设置选「代理」还是「直连」,并给设置页一个可点的代理测试。
 *
 * 行情、交易所探针、下单、出口 IP 探测都必须经过**同一个**选择函数。分开写会
 * 出现「行情走代理、probe 直连」这种只在受限网络里才暴露的错 —— 用户看到的
 * 是「填了代理还是不成功」。
 *
 * 代理地址非法时回退直连并告警,与 `createFetchJsonForProxy` 的语义一致:静默
 * 直连会让用户以为流量走了代理,静默失败则让整条链路不可用,两者都比一句明确
 * 的告警坏。
 *
 * @module dsh-invest/host/feed/egress
 */

import type { ProxySettings } from '../../shared/settings.ts';
import { createProxyFetch, parseProxyUrl } from './proxy.ts';

/** 出站响应:只保留这条链路需要的部分。 */
export interface EgressResponse {
  readonly ok: boolean;
  readonly status: number;
  text(): Promise<string>;
  json(): Promise<unknown>;
}

/** 出站读取面。 */
export type EgressFetch = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal },
) => Promise<EgressResponse>;

/** 构造参数。 */
export interface EgressOptions {
  /** 直连时用的读取面(测试注入);缺省全局 `fetch`。 */
  readonly fetchImpl?: EgressFetch;
  /** 诊断出口。 */
  readonly warn?: (message: string) => void;
}

/**
 * 按代理设置造一个出站读取面。
 *
 * `proxy.enabled` 为假时**不使用**代理,也不解析 URL —— 一个填错但关着的地址
 * 不该影响任何请求。
 * @param proxy - 设置里的代理。
 * @param options - 注入面。
 * @returns 出站读取面。
 */
export function createEgressFetch(proxy: ProxySettings, options: EgressOptions = {}): EgressFetch {
  const direct: EgressFetch = options.fetchImpl
    ?? ((url, init) => fetch(url, init) as unknown as Promise<EgressResponse>);
  if (!proxy.enabled) return direct;
  const endpoint = parseProxyUrl(proxy.url);
  if (endpoint === undefined) {
    options.warn?.(`[dsh-invest] 代理地址不可用(只支持 http://),已回退直连:${proxy.url}`);
    return direct;
  }
  return createProxyFetch(endpoint) as EgressFetch;
}

/**
 * 代理测试的目标:固定的公开端点,不接受任何入参(SSRF 边界)。
 *
 * 刻意**不是**交易所端点:核心不再知道任何交易所(微内核),而这条测试只回答
 * 「CONNECT → TLS → HTTP 通不通」。两个目标互为备份,一个被墙/被代理拒绝就试下一个。
 */
const PROXY_TEST_TARGETS = [
  'https://www.gstatic.com/generate_204',
  'https://api.github.com/zen',
] as const;

/** 一次代理测试的结论。 */
export interface ProxyTestResult {
  readonly ok: boolean;
  /** 实际请求的 URL;成功时是第一个通的,失败时是最后一个试的。 */
  readonly target: string;
  readonly latencyMs: number;
  readonly status?: number;
  readonly message?: string;
}

/**
 * 用给定代理访问一个固定端点,返回可显示的结论。
 *
 * 测试的是**整条出站链路**(CONNECT → TLS → HTTP 状态),不是「代理端口开着」:
 * 一个开着但不允许 CONNECT 的代理对用户没有任何用。
 * @param proxy - 要测试的代理设置(启用与否都测,便于「先测再启用」)。
 * @param options - 注入面。
 * @returns 结论;不抛错。
 */
export async function testProxyConnection(proxy: ProxySettings, options: EgressOptions = {}): Promise<ProxyTestResult> {
  const started = Date.now();
  const fetchImpl = createEgressFetch({ enabled: true, url: proxy.url }, options);
  let lastMessage = 'proxy test failed';
  let lastTarget: string = PROXY_TEST_TARGETS[0];
  for (const target of PROXY_TEST_TARGETS) {
    lastTarget = target;
    try {
      // 逐跳超时:一个挂住的代理不能把设置页的按钮永远留在「测试中」。
      const response = await fetchImpl(target, { signal: AbortSignal.timeout(6000) });
      const latencyMs = Date.now() - started;
      if (response.ok) return { ok: true, target, latencyMs, status: response.status };
      lastMessage = `HTTP ${String(response.status)}`;
    } catch (error) {
      lastMessage = error instanceof Error ? error.message : String(error);
    }
  }
  return { ok: false, target: lastTarget, latencyMs: Date.now() - started, message: lastMessage };
}
