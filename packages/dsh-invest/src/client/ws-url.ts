// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * WebSocket 端点的 origin 解析。
 *
 * 桌面端把页面装进 `dsh-app://app` 自定义协议:HTTP fetch 由 Electron 的
 * protocol handler 转发给本机宿主,但 **WebSocket 无法在这个协议上升级** ——
 * `ws://app/...` 永远 1006,页面只能退化到轮询。桌面 main 在启动时把真实宿主
 * origin 放进 `__DSH_TRANSPORT__.streamBaseUrl`(DSH 官方 transport 用的同一个
 * 全局),这里优先用它;普通浏览器没有这个全局,回落到 `document.baseURI` 的
 * 同源。
 *
 * 路径必须是**绝对路径**(`/dsh-invest/...`):`dsh-app://app/` 下的相对路径会叠
 * 在页面目录上,拼出来的东西与宿主注册的 exact path 对不上。
 *
 * @module dsh-invest/client/ws-url
 */

/** 桌面 carrier 注入的页面传输面(只读这里用到的 `streamBaseUrl`)。 */
interface PageTransport {
  readonly streamBaseUrl?: unknown;
}

/**
 * 把一条 WS 路径解析成绝对 `ws(s)://` URL。
 * @param path - 以 `/` 开头的绝对路径,例如 `/dsh-invest/mux`。
 * @returns 可连接的 URL;没有页面环境或 base 非法时返回空串(调用方按「连不上」降级)。
 */
export function wsUrlOf(path: string): string {
  const transport = (globalThis as { __DSH_TRANSPORT__?: PageTransport }).__DSH_TRANSPORT__;
  const injected = typeof transport?.streamBaseUrl === 'string' ? transport.streamBaseUrl.trim() : '';
  const base = injected !== ''
    ? injected
    : typeof document !== 'undefined' ? document.baseURI : '';
  if (base === '') return '';
  const absolute = path.startsWith('/') ? path : `/${path}`;
  try {
    const url = new URL(absolute, base);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    return url.href;
  } catch {
    return '';
  }
}
