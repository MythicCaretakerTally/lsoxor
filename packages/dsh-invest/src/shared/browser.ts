// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 应用内浏览器页的**纯策略**：地址准入、iframe 沙箱 token 与「能否内嵌」判定。
 *
 * 双半共享，因为判据要在两边都成立：
 *  · host 的 `/browser-probe` 先按同一套地址规则拒掉不该访问的目标（loopback、
 *    非 http(s)），再去读响应头；
 *  · client 的浏览器页按同一套规则决定「这一页能不能画」，并按 `embeddabilityOf`
 *    把探测结果折成「直接内嵌 / 用替代面板 / 照旧内嵌」。
 *
 * 两处各写一份的后果是「host 探了 A、页面判了 B」：探测放行一个页面拒绝的地址，
 * 或者页面把 host 已判死的站点当成可内嵌，用户看到一帧空白。
 *
 * @module dsh-invest/shared/browser
 */

/**
 * 浏览器页 iframe 的沙箱 token。
 *
 * **没有 `allow-same-origin`**：被打开页面停在**不透明 origin** 里，读不到本应用
 * 的 localStorage / 同源接口，也没法把自己的 sandbox 属性摘掉。
 * 「跨站页面 + allow-same-origin + allow-scripts」本身是安全的（页面与本应用不同源），
 * 但只要它把 iframe 导航到**本应用的 origin**，它就和父页面同源了 —— 那一刻
 * `allow-same-origin` 就是沙箱逃逸的出口。所以这里一个都不给。
 *
 * **没有 `allow-top-navigation`**：被浏览的页面不能把整个应用导航走。
 * `allow-popups-to-escape-sandbox` 让 OAuth 弹窗按普通窗口打开（它们本来就和本应用
 * 不同源），登录与「在新标签页打开」因此不会静默失效。
 */
export const BROWSER_PAGE_SANDBOX =
  'allow-scripts allow-forms allow-popups allow-downloads allow-modals allow-popups-to-escape-sandbox';

/** 页面为什么拒绝这个地址。 */
export type BrowserUrlBlockReason = 'invalid' | 'scheme' | 'credentials' | 'loopback' | 'private' | 'self-origin';

/** 地址准入结果。 */
export type BrowserUrlResult =
  | { readonly kind: 'ok'; readonly url: string }
  | { readonly kind: 'blocked'; readonly reason: BrowserUrlBlockReason };

/** 一次内嵌探测的线上结果（host → client，只读）。 */
export interface BrowserProbeResult {
  /** host 真的拿到了响应头。DNS/TLS/超时/被拦截都是 false。 */
  readonly reachable: boolean;
  /** 重定向之后的最终地址。 */
  readonly url?: string;
  readonly status?: number;
  /** 原样的 `x-frame-options` 头。 */
  readonly xFrameOptions?: string;
  /** 解析出的 `frame-ancestors` 源列表；没有该指令时缺席。 */
  readonly frameAncestors?: readonly string[];
}

/** 一个站点能不能内嵌。`unknown` = 探测没拿到结论，照旧内嵌。 */
export type Embeddability = 'embeddable' | 'blocked' | 'unknown';

/** 本机地址（localhost / [::1] / 0.0.0.0 / 127.0.0.0/8，含 `*.localhost`）。 */
export function isLoopbackHostname(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/u, '');
  if (host === 'localhost' || host === '::1' || host === '0.0.0.0' || host.endsWith('.localhost')) return true;
  const parts = host.split('.');
  return parts.length === 4
    && parts[0] === '127'
    && parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}

function ipv4Parts(host: string): number[] | undefined {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/u.exec(host);
  if (match === null) return undefined;
  const parts = match.slice(1).map(Number);
  return parts.every((part) => part <= 255) ? parts : undefined;
}

function isPrivateIPv4(parts: readonly number[]): boolean {
  const [a = 0, b = 0, c = 0] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  return a >= 224;
}

function ipv6Words(host: string): number[] | undefined {
  let text = host;
  const lastColon = text.lastIndexOf(':');
  if (lastColon === -1) return undefined;
  const tail = ipv4Parts(text.slice(lastColon + 1));
  if (tail !== undefined) {
    const high = ((tail[0] ?? 0) << 8) | (tail[1] ?? 0);
    const low = ((tail[2] ?? 0) << 8) | (tail[3] ?? 0);
    text = `${text.slice(0, lastColon + 1)}${high.toString(16)}:${low.toString(16)}`;
  }
  const parts = text.split('::');
  if (parts.length > 2) return undefined;
  const head = parts[0] === '' ? [] : parts[0]!.split(':');
  const rest = parts.length === 2 && parts[1] !== '' ? parts[1]!.split(':') : [];
  if (parts.length === 1 && head.length !== 8) return undefined;
  if (head.length + rest.length > 8) return undefined;
  const words = [
    ...head,
    ...Array.from({ length: 8 - head.length - rest.length }, () => '0'),
    ...rest,
  ].map((part) => Number.parseInt(part, 16));
  return words.every((word) => Number.isInteger(word) && word >= 0 && word <= 0xffff) ? words : undefined;
}

function isPrivateIPv6(words: readonly number[]): boolean {
  if (words.length !== 8) return false;
  const first = words[0] ?? 0;
  if (words.every((word) => word === 0)) return true;
  if (words.slice(0, 7).every((word) => word === 0) && words[7] === 1) return true;
  if ((first & 0xff00) === 0xff00) return true;
  if ((first & 0xfe00) === 0xfc00) return true;
  if ((first & 0xffc0) === 0xfe80 || (first & 0xffc0) === 0xfec0) return true;
  if (words.slice(0, 5).every((word) => word === 0) && words[5] === 0xffff) {
    const [hi = 0, lo = 0] = words.slice(6);
    return isPrivateIPv4([hi >> 8, hi & 0xff, lo >> 8, lo & 0xff]);
  }
  return false;
}

/**
 * 地址是否属于回环、私网、链路本地、组播或其它保留段。
 *
 * 主机名不是 IP 字面量时返回 false；DNS 解析后的地址还要再过一次这个判断。
 * @param hostname - URL 的 hostname（IPv6 可带方括号）。
 * @returns 不允许探测或加载时为 true。
 */
export function isPrivateHostname(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/u, '');
  if (isLoopbackHostname(host)) return true;
  const v4 = ipv4Parts(host);
  if (v4 !== undefined) return isPrivateIPv4(v4);
  if (host.includes(':')) {
    const words = ipv6Words(host);
    return words !== undefined && isPrivateIPv6(words);
  }
  return false;
}

/**
 * 把一个链接地址收窄成「浏览器页可以加载的地址」。
 *
 * 只放行 http(s) 且不带用户名/密码：带凭据的地址会进地址栏与日志，
 * 非 http(s) 的协议（data:/blob:/file:/mailto:…）在沙箱 iframe 里各有别的语义。
 * loopback 与**本应用自己的 origin** 都拒：前者是页面要探的内网服务，后者会让
 * 应用在无存储的不透明 origin 里再画一遍自己。`selfOrigin` 缺席时（host 的探测路由）
 * 只做前三条。
 * @param raw - 链接里的 `href`。
 * @param selfOrigin - 本应用的 origin（`window.location.origin`）。
 * @returns 准入结果。
 */
export function browserUrlOf(raw: string, selfOrigin?: string): BrowserUrlResult {
  const text = raw.trim();
  if (text === '') return { kind: 'blocked', reason: 'invalid' };
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { kind: 'blocked', reason: 'invalid' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { kind: 'blocked', reason: 'scheme' };
  if (url.username !== '' || url.password !== '') return { kind: 'blocked', reason: 'credentials' };
  if (selfOrigin !== undefined && selfOrigin !== '' && selfOrigin !== 'null') {
    try {
      if (url.origin === new URL(selfOrigin).origin) return { kind: 'blocked', reason: 'self-origin' };
    } catch {
      /* selfOrigin 解析不出来：当作没有这条规则 */
    }
  }
  if (isLoopbackHostname(url.hostname)) return { kind: 'blocked', reason: 'loopback' };
  if (isPrivateHostname(url.hostname)) return { kind: 'blocked', reason: 'private' };
  return { kind: 'ok', url: url.href };
}

/**
 * 从 `content-security-policy` 头里取 `frame-ancestors` 源列表。
 *
 * 只认这一条指令：其余指令（`default-src` 等）不决定能否被内嵌。
 * @param csp - 响应头原值；`null` 表示没有。
 * @returns 源列表；指令缺席为空时 undefined。
 */
export function parseFrameAncestors(csp: string | null): readonly string[] | undefined {
  if (csp === null) return undefined;
  for (const directive of csp.split(';')) {
    const parts = directive.trim().split(/\s+/).filter((part) => part !== '');
    if (parts.length === 0 || parts[0]?.toLowerCase() !== 'frame-ancestors') continue;
    const sources = parts.slice(1).map((source) => source.toLowerCase());
    return sources.length === 0 ? undefined : sources;
  }
  return undefined;
}

/**
 * 把一次探测折成「能不能内嵌」。
 *
 * 只看浏览器拒绝内嵌时真正会读的两条信号：`x-frame-options` 的 DENY/SAMEORIGIN，
 * 以及 `frame-ancestors` 不允许 `*`（`'self'` 指的是站点自己，永远不含我们）。
 * 拿不到响应（不可达/超时）时不下结论 —— 照旧内嵌比编一个错误面板诚实。
 * @param probe - host 的探测结果。
 * @returns 判定。
 */
export function embeddabilityOf(probe: BrowserProbeResult): Embeddability {
  if (probe.reachable !== true) return 'unknown';
  const xfo = probe.xFrameOptions?.toUpperCase() ?? '';
  if (xfo.includes('DENY') || xfo.includes('SAMEORIGIN')) return 'blocked';
  const ancestors = probe.frameAncestors;
  if (ancestors !== undefined && !ancestors.some((source) => source === '*')) return 'blocked';
  return 'embeddable';
}
