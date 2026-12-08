// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * host 半入口(最小):导出 `Config` 与 `apply`。
 *
 * agent 能力以**宿主动作**的形式注册进核心的 `investActions` 注册表,由唯一的
 * `invest_action` 工具在运行期发现;本包不再注册独立工具。所有宿主服务都是
 * **动态注入**:缺了只少一个能力,不会让插件 pending。
 *
 * @module dsh-invest-watchlist
 */

import type { WatchlistHostService } from 'dsh-invest/client/service';
import { resolvePrefs, type ConfigInput, type WatchlistPrefs } from './config.ts';
import {
  actionRegistryOf,
  registerWatchlistActions,
  watchlistServiceOf,
} from './host/actions.ts';
import type { WebLike } from './host/web-tools.ts';
import { registerDynamicActions } from './host/dynamic-actions.ts';
import { registerAiActions } from './host/ai/actions.ts';
import { AI_PREFIX, handleAiRoute } from './host/ai/routes.ts';
import { createAiService, type AiService } from './host/ai/service.ts';
import {
  DYNAMIC_PREFIX,
  handleDynamicRoute,
  type CatalogLike,
  type DynamicHostDeps,
  type DynamicRequestLike,
  type DynamicResponseLike,
  type LlmLike,
  type SessionsLike,
} from './host/dynamic.ts';

export { Config } from './config.ts';

/** 插件名(宿主 loader 诊断用)。 */
export const name = 'dsh-invest-watchlist';

/**
 * 消费面读注册面的**过渡**窄接口。
 *
 * 只声明动态选股实际用到的两件：catalog 槽位与批量报价能力。注册面
 * （`ctx.invest.provideVenue`）不在这里注入。
 */
interface InvestSourcesFace {
  /** 标的目录读面；目录服务晚到，调用时现取。 */
  catalog?(): CatalogLike | undefined;
}

/** host 半的 ctx 最小切面。 */
export interface HostCtx {
  effect(fn: () => (() => void) | void, label?: string): void;
  get?(name: string): unknown;
  /** cordis 内建日志服务;缺席时退回 console。 */
  logger?: unknown;
  inject?(deps: readonly string[], fn: (injected: { get(name: string): unknown }) => (() => void) | void): { dispose?: () => void } | void;
}

/**
 * 插件入口。
 * @param ctx - 宿主上下文。
 * @param config - loader 行 `config:`。
 */

/** 本次 apply 的 logger;宿主没提供时退回 console 后备。 */
function logOf(ctx: { logger?: unknown }): { warn(message: string): void; info(message: string): void } {
  let named: { warn?(message: string): void; info?(message: string): void } | undefined;
  if (typeof ctx.logger === 'function') {
    try {
      named = (ctx.logger as (name?: string) => { warn?(message: string): void; info?(message: string): void })('dsh-invest-watchlist');
    } catch {
      named = undefined;
    }
  }
  return {
    warn: (message) => { if (named?.warn) named.warn(message); else console.warn(`[dsh-invest-watchlist] ${message}`); },
    info: (message) => { if (named?.info) named.info(message); else console.info(`[dsh-invest-watchlist] ${message}`); },
  };
}

export function apply(ctx: HostCtx, config?: ConfigInput): void {
  const log = logOf(ctx);
  const prefs: WatchlistPrefs = resolvePrefs(config);
  /** harness 的 web 服务；晚到/缺席都不影响动态分组本身，只少 web 工具。 */
  let webRef: WebLike | undefined;
  // host 半目前只持有偏好;effect 先立住「卸载时清干净」的形状,后面往里加东西
  // 不必改生命周期。
  ctx.effect(() => () => {
    void prefs;
  }, 'dsh-invest-watchlist: lifecycle');
  /*
   * agent 动作:服务与注册表都是动态注入。缺了只少几条动作 —— 自选的主表在客户端,
   * 不依赖这两个服务;而它们缺席时让插件 pending 会挡住整个启动链。
   */
  if (typeof ctx.inject !== 'function') {
    log.info('ctx.inject 不可用,watchlist.* 动作未注册。');
    return;
  }

  ctx.inject(['web'], (injected) => {
    webRef = injected.get('web') as WebLike | undefined;
    return () => { webRef = undefined; };
  });

  /*
   * AI 列:定义走 watchlist 文档,值走作用域的 SQLite。服务只造一次 —— 路由与动作
   * 共用同一份单飞/限流;模型与联网面都在调用时现取,晚到也能用。
   */
  let aiRef: AiService | undefined;
  const ensureAi = (): AiService | undefined => {
    if (aiRef !== undefined) return aiRef;
    if (typeof ctx.get !== 'function') return undefined;
    const service = watchlistServiceOf(ctx.get('investWatchlists'));
    const homeDir = (ctx.get('invest') as { homeDir?: unknown } | undefined)?.homeDir;
    if (service === undefined || typeof homeDir !== 'string' || homeDir === '') return undefined;
    aiRef = createAiService({
      service,
      homeDir,
      llm: () => ctx.get?.('llm') as LlmLike | undefined,
      web: () => webRef,
      warn: (message) => { log.warn(message); },
    });
    return aiRef;
  };
  ctx.effect(() => () => {
    aiRef?.close();
    aiRef = undefined;
  }, 'dsh-invest-watchlist: ai store');

  /** 宿主的默认模型;设置/动作没给 provider/model 时用它。 */
  const defaultModelOf = (): { provider: string; model: string } | undefined => {
    try {
      const selection = (ctx.get?.('agentDefaultModel') as {
        currentSelection?: () => { provider?: unknown; model?: unknown };
      } | undefined)?.currentSelection?.();
      return typeof selection?.provider === 'string' && typeof selection.model === 'string'
        ? { provider: selection.provider, model: selection.model }
        : undefined;
    } catch {
      return undefined;
    }
  };

  /** 动态选股需要的宿主服务；路由与后台排期共用同一份收窄。 */
  const runDepsOf = (
    injected: { get(name: string): unknown },
    service: WatchlistHostService,
  ): DynamicHostDeps => {
    const market = (): InvestSourcesFace | undefined => injected.get('investMarket') as InvestSourcesFace | undefined;
    return {
      service,
      llm: injected.get('llm') as LlmLike | undefined,
      catalog: () => market()?.catalog?.(),
      get web() { return webRef; },
      warn: (message) => { log.warn(`${message}`); },
    };
  };

  /** 路由还要会话作用域与默认模型；后台排期已经带着分组自己的作用域。 */
  const routeDepsOf = (
    injected: { get(name: string): unknown },
    service: WatchlistHostService,
  ): DynamicHostDeps => {
    const base = runDepsOf(injected, service);
    return {
      ...base,
      sessions: injected.get('sessions') as SessionsLike | undefined,
      defaultModel: (() => {
        try {
          const selection = (injected.get('agentDefaultModel') as {
            currentSelection?: () => { provider?: unknown; model?: unknown };
          } | undefined)?.currentSelection?.();
          return typeof selection?.provider === 'string' && typeof selection.model === 'string'
            ? { provider: selection.provider, model: selection.model }
            : undefined;
        } catch { return undefined; }
      })(),
      get web() { return base.web; },
    };
  };

  ctx.inject(['webServer', 'investWatchlists', 'llm', 'sessions', 'investMarket', 'agentDefaultModel'], (injected) => {
    const webServer = injected.get('webServer') as {
      register?: (route: {
        kind: 'prefix';
        path: string;
        handler: (req: DynamicRequestLike, res: DynamicResponseLike) => Promise<boolean>;
        auth?: 'anonymous' | 'required' | 'deny';
      }) => (() => void) | void;
    } | undefined;
    const service = watchlistServiceOf(injected.get('investWatchlists'));
    if (webServer === undefined || typeof webServer.register !== 'function' || service === undefined) {
      log.info('webServer/investWatchlists 未就绪,动态分组路由未注册。');
      return;
    }
    const deps = routeDepsOf(injected, service);
    const dispose = webServer.register({
      kind: 'prefix',
      path: DYNAMIC_PREFIX,
      auth: 'required',
      handler: (req, res) => handleDynamicRoute(req, res, deps),
    });
    log.info(`已注册 ${DYNAMIC_PREFIX}/dynamic/*`);
    return typeof dispose === 'function' ? dispose : undefined;
  });

  ctx.inject(['investWatchlists', 'investActions', 'invest'], (injected) => {
    const registry = actionRegistryOf(injected.get('investActions'));
    const ai = ensureAi();
    const watchlist = watchlistServiceOf(injected.get('investWatchlists'));
    if (registry === undefined || ai === undefined || watchlist === undefined) {
      log.info('investWatchlists/investActions/invest 未就绪,watchlist.ai_columns.* 动作未注册。');
      return;
    }
    try {
      const dispose = registerAiActions(registry, {
        ai,
        service: watchlist,
        defaultModel: defaultModelOf,
      });
      log.info('已注册 watchlist.ai_columns.list/values/set/remove/refresh 宿主动作');
      return dispose;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log.warn(`watchlist.ai_columns.* 动作注册失败(可能已被注册):${message}`);
      return;
    }
  });

  ctx.inject(['webServer', 'investWatchlists', 'invest', 'sessions'], (injected) => {
    const webServer = injected.get('webServer') as {
      register?: (route: {
        kind: 'prefix';
        path: string;
        handler: (req: DynamicRequestLike, res: DynamicResponseLike) => Promise<boolean>;
        auth?: 'anonymous' | 'required' | 'deny';
      }) => (() => void) | void;
    } | undefined;
    const ai = ensureAi();
    if (webServer === undefined || typeof webServer.register !== 'function' || ai === undefined) {
      log.info('webServer/invest 未就绪,AI 列路由未注册。');
      return;
    }
    const sessions = injected.get('sessions') as SessionsLike | undefined;
    const dispose = webServer.register({
      kind: 'prefix',
      path: AI_PREFIX,
      auth: 'required',
      handler: (req, res) => handleAiRoute(req, res, { service: ai, ...(sessions === undefined ? {} : { sessions }) }),
    });
    log.info(`已注册 ${AI_PREFIX}/values 与 /refresh`);
    return typeof dispose === 'function' ? dispose : undefined;
  });

  ctx.inject(['investWatchlists', 'investActions'], (injected) => {
    const service = watchlistServiceOf(injected.get('investWatchlists'));
    const registry = actionRegistryOf(injected.get('investActions'));
    if (service === undefined || registry === undefined) {
      log.info('investWatchlists/investActions 未就绪,watchlist.* 动作未注册(其余功能不受影响)。');
      return;
    }
    /*
     * `market` 是规范市场键,取数端会拼进身份(`venue:market:ticker`)。按 venue
     * 声明的市场键在**写入口**校验,否则拼错的键要等到取行情才炸成一句
     * 「没有覆盖 ... 的 venue」。查不到 venue 时放行:校验不能变成装配期的假失败。
     *
     * `investMarket` **不放进依赖列表**:它只喂校验,缺了不该让整组动作都不注册。
     */
    const marketSeam = injected.get('investMarket') as {
      venues?: () => ReadonlyArray<{ readonly id?: unknown; readonly markets?: readonly string[] }>;
    } | undefined;
    const marketsOf = (venue: string): readonly string[] | undefined => {
      try {
        const match = (marketSeam?.venues?.() ?? [])
          .find((one) => String(one.id ?? '').toLowerCase() === venue);
        return match?.markets;
      } catch {
        return undefined;
      }
    };
    /*
     * 注册失败(同名动作已经在了,例如同一 profile 挂了两份)只告警:装配期抛错
     * 会连累整个宿主启动,而自选界面本身并没有坏。
     */
    try {
      const dispose = registerWatchlistActions(registry, service, { marketsOf });
      log.info('已注册 watchlist.list/add/remove/move/pin + group.add/rename/remove 宿主动作');
      return dispose;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log.warn(`watchlist.* 动作注册失败(可能已被注册):${message}`);
      return;
    }
  });

  /*
   * 动态分组动作单独注入:llm / 模型选择缺席时只少这两条动作,不影响基础
   * watchlist.* 与自选界面本身。
   */
  ctx.inject(
    ['investWatchlists', 'investActions', 'llm', 'investMarket', 'agentDefaultModel'],
    (injected) => {
      const service = watchlistServiceOf(injected.get('investWatchlists'));
      const registry = actionRegistryOf(injected.get('investActions'));
      if (service === undefined || registry === undefined) return;
      const defaultModel = (): { provider: string; model: string } | undefined => {
        try {
          const selection = (injected.get('agentDefaultModel') as {
            currentSelection?: () => { provider?: unknown; model?: unknown };
          } | undefined)?.currentSelection?.();
          return typeof selection?.provider === 'string' && typeof selection.model === 'string'
            ? { provider: selection.provider, model: selection.model }
            : undefined;
        } catch {
          return undefined;
        }
      };
      try {
        const dispose = registerDynamicActions(registry, {
          deps: runDepsOf(injected, service),
          defaultModel,
        });
        log.info('已注册 watchlist.dynamic.create/run 宿主动作');
        return dispose;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        log.warn(`watchlist.dynamic.* 动作注册失败(可能已被注册):${message}`);
        return;
      }
    },
  );

}
