// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 出口 IP 探测。
 *
 * 单独一个文件，是因为它有两个消费者：`GET /trading/egress-ip`（设置弹窗里
 * 「复制 IP 填进交易所白名单」）与 `network.egress_ip` 动作。agent 建 live 账户时
 * 也需要这个地址 —— 它不能像人一样打开弹窗去抄。
 *
 * ## 为什么按族分开探
 *
 * 只问一个「我的 IP」服务，等于让**那个服务**决定你看到 IPv4 还是 IPv6：双栈主机
 * （很常见，尤其挂了本地代理之后）第一次取到的可能是 `2401:...`，而交易所的白名单
 * 多半只收 IPv4。这里改成向只解析 A 的端点与只解析 AAAA 的端点各问一次：
 * 两边都拿到就都交给调用方，由人按交易所的要求填；只有一族能出网时也如实只说那一族。
 *
 * 探测地址**写死**，不接受任何入参：这是一个「让服务器替用户访问任意 URL」的接口，
 * 一旦参数化，它就变成 SSRF 的原语。
 *
 * @module dsh-invest/host/trading/egress
 */

import type { EgressFetch } from '../feed/egress.ts';

/** 判断一个字符串像不像 IPv4。 */
export function isIpv4(value: string): boolean {
  return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(value) && value.split('.').every((part) => Number(part) <= 255);
}

/** 判断一个字符串像不像 IPv6(只做界面需要的形状判断,不是完整的地址校验)。 */
export function isIpv6(value: string): boolean {
  return /^[0-9a-f:]+$/i.test(value) && value.includes(':');
}

/** 判断一个字符串像不像公网 IP。 */
export function isIp(value: string): boolean {
  return isIpv4(value) || isIpv6(value);
}

/** 一族出口地址与它来自哪个源。 */
interface FamilyAddress {
  readonly ip: string;
  readonly source: string;
}

/**
 * 只解析 A 的端点。`api.ipify.org` 没有 AAAA 记录；第二个是它的备份。
 */
const IPV4_SOURCES = ['https://api.ipify.org?format=json', 'https://ipv4.icanhazip.com'] as const;

/**
 * 只解析 AAAA 的端点。`ipv6.icanhazip.com` 没有 A 记录；`api64.ipify.org` 是双栈,
 * 只有在真的从 IPv6 出去时才会返回 IPv6 —— 所以用它做备份时必须再验一次族。
 */
const IPV6_SOURCES = ['https://ipv6.icanhazip.com', 'https://api64.ipify.org?format=json'] as const;

/**
 * 两族都探不到时的兜底:双栈回显。返回值按形状判族,不按端点猜。
 */
const FALLBACK_SOURCE = 'https://ifconfig.me/ip';

/** 一次探测的结果。 */
export interface EgressProbe {
  /** 主地址:优先 IPv4;只有 IPv6 时就是 IPv6。旧消费者只读这个字段。 */
  readonly ip: string;
  readonly ipv4?: string;
  readonly ipv6?: string;
  /** 主地址的来源。 */
  readonly source: string;
}

/** 取一个端点回的地址;响应形状不对或不是 IP 时 undefined。 */
async function fetchIp(fetchImpl: EgressFetch, url: string): Promise<string | undefined> {
  try {
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(3500), headers: { accept: 'application/json, text/plain' } });
    if (!response.ok) return undefined;
    const text = (await response.text()).trim();
    let ip = text;
    try {
      const parsed = JSON.parse(text) as Record<string, unknown>;
      if (typeof parsed['ip'] === 'string') ip = parsed['ip'];
    } catch {
      // 纯文本源（icanhazip）直接就是 IP。
    }
    return isIp(ip) ? ip : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 按族轮询端点。
 * @param family - `any` 时不校验族(兜底端点用)。
 */
async function probeFamily(
  fetchImpl: EgressFetch,
  sources: readonly string[],
  family: 'ipv4' | 'ipv6' | 'any',
): Promise<FamilyAddress | undefined> {
  for (const source of sources) {
    const ip = await fetchIp(fetchImpl, source);
    if (ip === undefined) continue;
    if (family === 'ipv4' && !isIpv4(ip)) continue;
    if (family === 'ipv6' && !isIpv6(ip)) continue;
    return { ip, source };
  }
  return undefined;
}

/**
 * 探测当前出口 IP(两族各一次)。
 * @param fetchImpl - 出站实现（测试注入）。
 * @returns 地址与来源；全部失败时 undefined（由调用方报可重试错误）。
 */
export async function probeEgressIp(fetchImpl: EgressFetch): Promise<EgressProbe | undefined> {
  const [ipv4, ipv6] = await Promise.all([
    probeFamily(fetchImpl, IPV4_SOURCES, 'ipv4'),
    probeFamily(fetchImpl, IPV6_SOURCES, 'ipv6'),
  ]);
  if (ipv4 !== undefined || ipv6 !== undefined) {
    return {
      ip: ipv4?.ip ?? ipv6!.ip,
      ...(ipv4 === undefined ? {} : { ipv4: ipv4.ip }),
      ...(ipv6 === undefined ? {} : { ipv6: ipv6.ip }),
      source: ipv4?.source ?? ipv6!.source,
    };
  }
  /*
   * 族锁定端点可能被网络/代理挡住，而双栈端点还通。它回什么就按形状归到哪一族;
   * 不把一个 IPv6 硬说成 IPv4。
   */
  const fallback = await probeFamily(fetchImpl, [FALLBACK_SOURCE], 'any');
  if (fallback === undefined) return undefined;
  return isIpv4(fallback.ip)
    ? { ip: fallback.ip, ipv4: fallback.ip, source: fallback.source }
    : { ip: fallback.ip, ipv6: fallback.ip, source: fallback.source };
}
