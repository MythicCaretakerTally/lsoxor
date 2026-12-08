// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 内嵌探测（`GET /browser-probe?url=…`）：读一次目标站点的响应头，回答
 * 「这个页面允许被 iframe 内嵌吗」。
 *
 * 浏览器拒绝内嵌时**不会**给页面任何可捕获的错误 —— iframe 里只是一片空白。
 * 两条判据必须由我们自己去拿：
 *  · `x-frame-options: DENY / SAMEORIGIN`；
 *  · `content-security-policy` 的 `frame-ancestors` 不含 `*`。
 *
 * 几个只有真打过才知道的坑（都有对应分支）：
 *  1. 有的站点对 `HEAD` 回 405/501 —— 换 `GET` 再读一次头；
 *  2. 有的站点（管理台一类）`HEAD` 的响应**不带**这两条头，只有 `GET` 带；
 *     不问究竟就当成「可内嵌」，用户看到的还是空白帧；
 *  3. `GET` 只是为了读头，响应体必须显式 `cancel()`，否则大文件会一直占着连接。
 *
 * 只读响应头、不读响应体；不可达/超时一律 `reachable:false`，由页面照旧内嵌 ——
 * 编一个「加载失败」比空白更糟。
 *
 * @module dsh-invest/host/browser/probe
 */

import { lookup } from 'node:dns/promises';
import type { BrowserProbeResult } from '../../shared/browser.ts';
import { browserUrlOf, isPrivateHostname, parseFrameAncestors } from '../../shared/browser.ts';
import { describeError } from '../../shared/errors.ts';

/** 探测用的响应面（只声明这条链路会碰的字段）。 */
export interface ProbeResponseLike {
  readonly status: number;
  readonly url: string;
  readonly headers: { get(name: string): string | null };
  readonly body?: { cancel?(): unknown } | null;
}

/** 探测用的 fetch 面（重定向由我们自己跟，见 {@link followOf}）。 */
export type ProbeFetchLike = (
  url: string,
  init: { method: 'HEAD' | 'GET'; redirect: 'manual'; signal: AbortSignal },
) => Promise<ProbeResponseLike>;

/** 构造参数。 */
export interface BrowserProbeOptions {
  /** 直连读取面（测试注入）；缺省全局 `fetch`。 */
  readonly fetchImpl?: ProbeFetchLike;
  /** 一次探测的总时限。 */
  readonly timeoutMs?: number;
  /** 诊断出口。 */
  readonly warn?: (message: string) => void;
  /** 域名解析面（测试注入）；缺省走系统的 DNS 解析。 */
  readonly resolve?: (hostname: string) => Promise<readonly string[]>;
}

/** 缺省时限：够一个正常站点回响应头，又不至于让页面等太久。 */
const DEFAULT_PROBE_TIMEOUT_MS = 8_000;

/** 最多跟几次重定向。 */
const MAX_REDIRECTS = 5;

/** 这两条头是唯一的内嵌信号。 */
function hasEmbedSignals(response: ProbeResponseLike): boolean {
  return response.headers.get('x-frame-options') !== null
    || response.headers.get('content-security-policy') !== null;
}

/**
 * 造一个探测函数。
 *
 * 地址准入与页面共用 `browserUrlOf`（loopback、非 http(s)、带凭据一律不探），
 * 所以 host 不会被页面上的一个链接带去访问本机服务。
 * @param options - 见 {@link BrowserProbeOptions}。
 * @returns 探测函数；永远 resolve（失败即 `reachable:false`）。
 */
export function createBrowserProbe(options: BrowserProbeOptions = {}): (rawUrl: string) => Promise<BrowserProbeResult> {
  const doFetch: ProbeFetchLike = options.fetchImpl
    ?? ((url, init) => fetch(url, init) as unknown as Promise<ProbeResponseLike>);
  const timeoutMs = options.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;
  const resolve = options.resolve ?? (async (hostname: string) => {
    const addresses = await lookup(hostname, { all: true });
    return addresses.map((entry) => entry.address);
  });
  const assertPublic = async (url: string): Promise<void> => {
    const hostname = new URL(url).hostname.replace(/^\[|\]$/g, '');
    const addresses = await resolve(hostname);
    if (addresses.some((address) => isPrivateHostname(address))) {
      throw new Error('解析到了本机或私网地址');
    }
  };
  return async (rawUrl) => {
    const target = browserUrlOf(rawUrl);
    if (target.kind !== 'ok') return { reachable: false };
    const controller = new AbortController();
    const timer = setTimeout(() => { controller.abort(); }, timeoutMs);
    /**
     * 自己跟重定向：`redirect: 'follow'` 会把一个公网地址 302 到
     * `http://127.0.0.1/…` 也照跟不误 —— 那就把一个「读响应头」的探测变成了
     * 本机服务探测。每一跳都按同一个地址准入过一遍，非法就整次判不可达。
     */
    const followOf = async (method: 'HEAD' | 'GET'): Promise<ProbeResponseLike> => {
      let url = target.url;
      for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
        await assertPublic(url);
        const response = await doFetch(url, { method, redirect: 'manual', signal: controller.signal });
        const location = response.status >= 300 && response.status < 400
          ? response.headers.get('location')
          : null;
        if (location === null) return response;
        const next = browserUrlOf(new URL(location, url).href);
        if (next.kind !== 'ok') throw new Error(`重定向到不允许的地址(${next.reason})`);
        url = next.url;
      }
      throw new Error('重定向次数过多');
    };
    try {
      let response = await followOf('HEAD');
      const headRejected = response.status === 405 || response.status === 501;
      if (headRejected) {
        response = await followOf('GET');
      } else if (!hasEmbedSignals(response)) {
        // HEAD 常被省略掉这两条头；GET 才是站点的实际策略。
        response = await followOf('GET');
      }
      const xFrameOptions = response.headers.get('x-frame-options') ?? undefined;
      const frameAncestors = parseFrameAncestors(response.headers.get('content-security-policy'));
      // GET 的响应体没人读：不 cancel 会一直占着套接字。
      void (response as { body?: { cancel?(): unknown } | null }).body?.cancel?.();
      return {
        reachable: true,
        url: response.url,
        status: response.status,
        ...(xFrameOptions === undefined ? {} : { xFrameOptions }),
        ...(frameAncestors === undefined ? {} : { frameAncestors }),
      };
    } catch (error) {
      options.warn?.(`内嵌探测失败(${target.url}):${describeError(error)}`);
      return { reachable: false };
    } finally {
      clearTimeout(timer);
    }
  };
}
