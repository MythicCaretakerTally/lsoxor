// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 浏览器侧的 W3C `traceparent`。
 *
 * 不引 OTel:浏览器半只需要给发往本插件路由的请求带一个 trace id,让 host 侧的
 * span 能接在这条链上。span 在 host/provider 侧由 OTel SDK 创建。
 *
 * 只对**同源**且路径属于本插件的请求注入(`/dsh-invest*`),不碰宿主的其它请求;
 * 已经有 `traceparent` 的请求原样保留(上游可能已经给了)。
 * @module dsh-invest/client/trace-context
 */

/** 请求头名。 */
export const TRACE_HEADER = 'traceparent';

/** 一个 trace id 在页面会话内保持不变:同一次打开就是一条链路。 */
let pageTraceId: string | undefined;

/** 十六进制随机串;没有 WebCrypto 时退回 Math.random。 */
function randomHex(bytes: number): string {
  const values = new Uint8Array(bytes);
  const cryptoOf = globalThis.crypto;
  if (cryptoOf !== undefined && typeof cryptoOf.getRandomValues === 'function') {
    cryptoOf.getRandomValues(values);
  } else {
    for (let index = 0; index < bytes; index += 1) values[index] = Math.floor(Math.random() * 256);
  }
  return [...values].map((value) => value.toString(16).padStart(2, '0')).join('');
}

/**
 * 造一个 `traceparent`。
 * @param traceId - 32 位十六进制;缺省用页面级 trace id。
 * @param spanId - 16 位十六进制;缺省随机。
 * @param sampled - 是否采样。
 * @returns W3C 格式。
 */
export function traceparentOf(traceId: string = pageTraceId ?? (pageTraceId = randomHex(16)), spanId = randomHex(8), sampled = true): string {
  return `00-${traceId}-${spanId}-${sampled ? '01' : '00'}`;
}

/**
 * 相对当前页面,这个 URL 该不该带 traceparent。
 * @param url - 请求地址。
 * @param base - 页面 origin。
 * @returns 同源且路径属于 `/dsh-invest*` 时为 true。
 */
export function shouldPropagate(url: string, base: string): boolean {
  let parsed: URL;
  let page: URL;
  try {
    page = new URL(base);
    parsed = new URL(url, page);
  } catch {
    return false;
  }
  if (parsed.origin !== page.origin) return false;
  const path = parsed.pathname;
  return path === '/dsh-invest' || path.startsWith('/dsh-invest/') || path.startsWith('/dsh-invest-');
}

/**
 * 安装 fetch 包装:只给本插件路由加头,返回撤销函数。
 *
 * 不包装 `Request` 输入:仓库里所有请求都是字符串/URL,为一个不存在的用法牺牲
 * body 语义不值得。遇到 `Request` 就原样放行。
 * @param options - fetch 与页面 origin 的测试注入。
 * @returns 撤销函数。
 */
export function installTracePropagation(options: { fetch?: typeof fetch; base?: string } = {}): () => void {
  const original = options.fetch ?? (typeof globalThis.fetch === 'function' ? globalThis.fetch : undefined);
  if (original === undefined) return () => { /* 没有 fetch 就没有要包装的 */ };
  const base = options.base ?? (typeof location === 'undefined' ? 'http://localhost' : location.origin);
  const patched: typeof fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : undefined;
    if (url === undefined || !shouldPropagate(url, base)) return original(input, init);
    const headers = new Headers(init?.headers);
    if (!headers.has(TRACE_HEADER)) headers.set(TRACE_HEADER, traceparentOf());
    return original(input, { ...init, headers });
  };
  globalThis.fetch = patched;
  return () => {
    if (globalThis.fetch === patched) globalThis.fetch = original;
  };
}
