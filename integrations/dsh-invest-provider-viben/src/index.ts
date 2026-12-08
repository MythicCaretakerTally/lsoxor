// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * host 半入口:登录协议与只读浏览的 **HTTP 代理**。
 *
 * 浏览器半不直接跨域打 Viben 的接口 —— 那会把 session cookie、CORS 与超时策略
 * 都摊到页面里,而且不同部署的域名不同。这里由 host 半:
 *
 *  · `POST /dsh-invest-viben/login`  转发一次邮箱登录,把会话 cookie 收在本进程内存;
 *  · `GET  /dsh-invest-viben/session` 用 cookie 问上游「我是谁」;
 *  · `POST /dsh-invest-viben/logout`  尽力通知上游,然后清本地;
 *  · `GET  /dsh-invest-viben/feed`    关注 / 发现 / 推荐三条动态流;
 *  · `GET  /dsh-invest-viben/hot`     排名快照(没有快照时退回热门搜索)。
 *
 * 边界:只允许本机访问、只读;会话/响应只写本机缓存,不打印凭据。缺 `webServer` 时插件照常装,
 * 只是浏览器半拿到 404 —— 那时首页仍然完整,只是这两个 tab 读不到数据。
 *
 * @module dsh-invest-provider-viben
 */

import { readConfig, type ConfigInput } from './config.ts';
import { createVibenCache } from './host/cache.ts';
import { createOAuthFlow } from './host/oauth.ts';
import { handleVibenRoute } from './host/routes.ts';
import { openExternal } from './host/open-external.ts';
import { createSessionStore } from './host/session.ts';
import { createVibenClient, type FetchLike } from './host/viben.ts';
import { DEFAULT_PAGE_SIZE } from './shared/descriptor.ts';
import { LOG_PREFIX, PLUGIN_NAME, ROUTE_PREFIX } from './shared/descriptor.ts';

export { Config, normalizeBaseUrl, readConfig } from './config.ts';
export type { ConfigInput, VibenConfig } from './config.ts';

/** 插件名(宿主 loader 诊断用)。 */
export const name = PLUGIN_NAME;

/** host 半的 ctx 最小切面(所有服务都动态注入)。 */
export interface HostCtx {
  effect(fn: () => (() => void) | void, label?: string): void;
  inject?(
    deps: readonly string[],
    fn: (injected: { get(name: string): unknown }) => (() => void) | void,
  ): { dispose?: () => void } | void;
}

/** `webServer.register` 的最小形状。 */
interface WebServerLike {
  register?(route: {
    kind: 'prefix';
    path: string;
    handler: (req: unknown, res: unknown) => Promise<boolean>;
    auth?: 'anonymous' | 'required' | 'deny';
  }): (() => void) | void;
}

/** 测试用的额外入口(正式调用走 `apply`)。 */
export interface ApplyOptions {
  /** 出站 fetch(默认全局 fetch)。 */
  readonly fetcher?: FetchLike;
  /** 已建好的追踪面(由 `dsh-invest-telemetry` 提供);测试注入。 */
  readonly trace?: InvestTraceLike;
}

/** `ctx.investTrace` 的最小面。 */
interface InvestTraceLike {
  enabled?(): boolean;
  fetch<T extends FetchLike>(name: string, fetcher: T): T;
  route<T extends (req: unknown, res: unknown) => Promise<boolean> | boolean>(name: string, handler: T): T;
}

/** 收窄 `ctx.investTrace`。 */
function traceOf(value: unknown): InvestTraceLike | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const record = value as { fetch?: unknown; route?: unknown };
  return typeof record.fetch === 'function' && typeof record.route === 'function'
    ? value as InvestTraceLike
    : undefined;
}

/**
 * 插件入口。
 * @param ctx - 宿主 context。
 * @param config - loader 行 `config:`(volatile,每次请求现读)。
 * @param options - 测试注入。
 */
export function apply(ctx: HostCtx, config?: ConfigInput, options: ApplyOptions = {}): void {
  const baseUrl = (): string => readConfig(config).baseUrl;
  const warn = (message: string): void => { console.warn(`${LOG_PREFIX} ${message}`); };
  /*
   * 云 trace 归 `dsh-invest-telemetry`:它提供 `ctx.investTrace`,本包只把自己的
   * 出站请求与路由包进去。缺这个服务时照常工作,只是没有链路。
   */
  let trace: InvestTraceLike | undefined = options.trace;
  const cache = createVibenCache({ warn });
  const session = createSessionStore({ cache, warn });
  const rawFetcher: FetchLike = options.fetcher ?? ((input, init) => fetch(input, init));
  const client = createVibenClient({
    baseUrl,
    fetcher: (input, init) => {
      const current = trace;
      return current === undefined ? rawFetcher(input, init) : current.fetch('viben.http', rawFetcher)(input, init);
    },
  });
  const oauth = createOAuthFlow({
    baseUrl,
    session,
    warn,
    // 每次现读配置:插件页关掉 openBrowser 后下一次登录就不弹系统浏览器。
    openExternal: (url) => (readConfig(config).openBrowser ? openExternal(url) : Promise.resolve(false)),
  });

  ctx.effect(() => () => {
    oauth.dispose();
    cache?.close();
  }, 'dsh-invest-provider-viben: cache & oauth');

  if (typeof ctx.inject === 'function') {
    ctx.inject(['investTrace'], (injected) => {
      const face = traceOf(injected.get('investTrace'));
      if (face === undefined) return;
      trace = face;
      return () => {
        if (trace === face) trace = undefined;
      };
    });
  }

  /*
   * 本地数据库是为了「打开即用」:会话从盘上恢复,发现/推荐/热榜在后台预热;
   * 上游慢或断网时,路由还能回退到上次的缓存(带 stale 标记)。
   * 预热不阻塞启动,失败只 warn。
   */
  const warm = (): void => {
    const current = session.get();
    const auth = current?.auth;
    const owner = current === undefined ? 'anon' : encodeURIComponent(current.user.id);
    const feedKey = (kind: 'latest' | 'recommended' | 'following'): string =>
      `feed:${kind}:${DEFAULT_PAGE_SIZE}::u=${owner}`;
    void (async () => {
      const results = await Promise.allSettled([
        client.fetchFeed({ kind: 'latest', limit: DEFAULT_PAGE_SIZE, ...(auth === undefined ? {} : { auth }) }),
        client.fetchFeed({ kind: 'recommended', limit: DEFAULT_PAGE_SIZE, ...(auth === undefined ? {} : { auth }) }),
        client.fetchHot(auth),
        ...(auth === undefined ? [] : [client.fetchFeed({ kind: 'following', limit: DEFAULT_PAGE_SIZE, auth })]),
      ]);
      const feeds: Array<[string, unknown]> = [];
      for (const [index, result] of results.entries()) {
        if (result.status !== 'fulfilled' || !result.value.ok) continue;
        if (index === 0) feeds.push([feedKey('latest'), result.value.value]);
        if (index === 1) feeds.push([feedKey('recommended'), result.value.value]);
        if (index === 2) feeds.push(['hot', result.value.value]);
        if (index === 3) feeds.push([feedKey('following'), result.value.value]);
      }
      for (const [key, body] of feeds) cache?.writeHttp(key, body);
      if (feeds.length > 0) console.info(`${LOG_PREFIX} 已预热 ${feeds.length} 份本地缓存。`);
    })().catch((error: unknown) => {
      warn(`缓存预热失败:${error instanceof Error ? error.message : String(error)}`);
    });
  };
  const timer = setTimeout(warm, 250);
  timer.unref?.();

  // 恢复的 bearer 会话在后台验一次;401 就清掉,别让过期头像一直挂着。
  const restored = session.get();
  if (restored !== undefined) {
    void client.fetchUser(restored.auth).then((result) => {
      if (!result.ok && result.status === 401) session.clear();
    }).catch(() => undefined);
  }

  if (typeof ctx.inject !== 'function') {
    console.warn(`${LOG_PREFIX} ctx.inject 不可用,登录/浏览路由未注册(首页其余部分照常)。`);
    return;
  }

  ctx.inject(['webServer'], (injected) => {
    const webServer = injected.get('webServer') as WebServerLike | undefined;
    if (webServer === undefined || typeof webServer.register !== 'function') {
      console.info(`${LOG_PREFIX} webServer 未就绪,/dsh-invest-viben 路由未注册(首页照常)。`);
      return;
    }
    let dispose: (() => void) | void;
    const routeDeps = {
      config: () => readConfig(config),
      session,
      client,
      cache,
      oauth,
      warn,
    };
    try {
      dispose = webServer.register({
        kind: 'prefix',
        path: ROUTE_PREFIX,
        auth: 'required',
        handler: (req, res) => {
          const current = trace;
          if (current === undefined) return handleVibenRoute(req as never, res as never, routeDeps);
          return current.route(
            'viben.route',
            (request, response) => handleVibenRoute(request as never, response as never, routeDeps),
          )(req, res);
        },
      });
    } catch (error) {
      console.warn(`${LOG_PREFIX} 路由注册被拒:${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    console.info(`${LOG_PREFIX} 已注册 ${ROUTE_PREFIX}/*(动态/热榜,只读,仅本机;本地缓存已启用)`);
    return typeof dispose === 'function' ? dispose : undefined;
  });
}
