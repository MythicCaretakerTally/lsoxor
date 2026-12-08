// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * host 半入口:账户代理、宿主凭据域、LLM provider、invest_action 与页面数据源。
 *
 * 四条接缝全部**动态注入**:缺 `webServer` 只少本机路由,缺 `llm` 只少模型组,
 * 缺 `investActions` 只少动作,缺 `credentials` 只退化为内存会话。任何一条缺席
 * 都不该让插件 pending。
 *
 * @module dsh-invest-ai
 */

import { readConfig, type AiConfig, type ConfigInput } from './config.ts';
import { createAiAccount, type AiAccount } from './host/account.ts';
import { createAiActions } from './host/actions.ts';
import { createAiAdapter } from './host/adapter.ts';
import { createOAuthFlow } from './host/oauth.ts';
import { createTurnstileFlow } from './host/turnstile.ts';
import { openExternal } from './host/open-external.ts';
import {
  createAiRouteHandler,
  type AiRequestLike,
  type AiResponseLike,
  type AiRouteHandler,
} from './host/routes.ts';
import type { CredentialsLike } from './host/session.ts';
import type { FetchLike } from './host/upstream.ts';
import { PLUGIN_NAME, PROVIDER_ID, ROUTE_PREFIX } from './shared/descriptor.ts';
import type { AiStatus } from './shared/wire.ts';

export { Config, normalizeBaseUrl, readConfig } from './config.ts';
export type { AiConfig, ConfigInput } from './config.ts';

declare const __PLUGIN_VERSION__: string | undefined;

/** 构建期版本;测试里没有。 */
const PLUGIN_VERSION = typeof __PLUGIN_VERSION__ === 'string' ? __PLUGIN_VERSION__ : '0.0.0';

/** 插件名。 */
export const name = PLUGIN_NAME;

/** host 半的 ctx 最小切面。 */
export interface HostCtx {
  effect(fn: () => (() => void) | void, label?: string): unknown;
  inject?(
    deps: readonly string[],
    fn: (injected: { get(name: string): unknown }) => (() => void) | void,
  ): { dispose?: () => void } | void;
  emit?(event: string, ...args: unknown[]): unknown;
  get?(name: string): unknown;
  logger?: unknown;
}

/** `webServer.register` 最小形状。 */
interface WebServerLike {
  register?(route: {
    kind: 'prefix';
    path: string;
    handler: (req: unknown, res: unknown) => Promise<boolean>;
    auth?: 'anonymous' | 'required' | 'deny';
  }): (() => void) | void;
}

/** `ctx.llm` 最小形状。 */
interface LlmLike {
  registerAdapter(providers: string[], adapter: unknown): (() => void) | { (): void };
}

/** `ctx.investActions` 最小形状。 */
interface InvestActionsLike {
  register(action: unknown): () => void;
  describe?(id: string, text: string): () => void;
}

/** 测试注入。 */
export interface ApplyOptions {
  readonly fetcher?: FetchLike;
  readonly openExternal?: (url: string) => Promise<boolean>;
}

/** 异常 → 一句可读文本。 */
function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 动态注入拿到的服务面。 */
function serviceOf<T>(value: unknown, methods: readonly string[]): T | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const record = value as Record<string, unknown>;
  for (const method of methods) {
    if (typeof record[method] !== 'function') return undefined;
  }
  return value as T;
}

/** logger 面。 */
function loggerOf(ctx: HostCtx): { warn(message: string): void; info(message: string): void } {
  const source = ctx.logger;
  if (typeof source === 'function') {
    try {
      const named = (source as (namespace?: string) => unknown)(name);
      if (typeof named === 'object' && named !== null && typeof (named as { warn?: unknown }).warn === 'function') {
        const face = named as { warn(message: string): void; info?(message: string): void };
        return {
          warn: (message) => { face.warn(message); },
          info: (message) => { (face.info ?? ((text: string) => { console.info(`[${PLUGIN_NAME}] ${text}`); }))(message); },
        };
      }
    } catch {
      /* 老宿主 logger 形状不同 */
    }
  }
  if (typeof source === 'object' && source !== null && typeof (source as { warn?: unknown }).warn === 'function') {
    const face = source as { warn(message: string): void; info?(message: string): void };
    return {
      warn: (message) => { face.warn(message); },
      info: (message) => { (face.info ?? ((text: string) => { console.info(`[${PLUGIN_NAME}] ${text}`); }))(message); },
    };
  }
  return {
    warn: (message) => { console.warn(`[${PLUGIN_NAME}] ${message}`); },
    info: (message) => { console.info(`[${PLUGIN_NAME}] ${message}`); },
  };
}

/**
 * 插件入口。
 * @param ctx - 宿主 context。
 * @param config - loader 行 `config:`。
 * @param options - 测试注入。
 */
export function apply(ctx: HostCtx, config?: ConfigInput, options: ApplyOptions = {}): void {
  const log = loggerOf(ctx);
  const configOf = (): AiConfig => readConfig(config);
  let account: AiAccount | undefined;
  let route: AiRouteHandler | undefined;
  let adapterHandle: (() => void) | undefined;
  let adapterFailed = false;
  let disposed = false;

  const currentAccount = (): AiAccount => {
    if (account === undefined) {
      account = createAiAccount({
        config: configOf,
        ...(options.fetcher === undefined ? {} : { fetcher: options.fetcher }),
        warn: (message) => { log.warn(message); },
        ...(options.openExternal === undefined ? {} : { openBrowser: options.openExternal }),
      });
    }
    return account;
  };

  const theAccount = currentAccount();
  const adapter = createAiAdapter({
    models: () => theAccount.models(),
    apiKey: () => theAccount.apiKey(),
    baseUrl: () => configOf().baseUrl,
    defaultContextWindow: configOf().defaultContextWindow,
    defaultMaxTokens: configOf().defaultMaxTokens,
    ...(options.fetcher === undefined ? {} : { fetcher: options.fetcher }),
    onFailure: (code) => { theAccount.recordFailure(code); },
    onSuccess: () => { theAccount.clearFailure(); },
    onAuthFailure: () => { void theAccount.invalidateKey(); },
    warn: (message) => { log.warn(message); },
  });

  /** provider 与登录态对齐;只在真正就绪时注册。 */
  const syncAdapter = (llm: LlmLike | undefined): void => {
    if (disposed || llm === undefined) return;
    const status = theAccount.snapshot();
    const ready = status.loggedIn && status.models.count > 0 && status.key.configured;
    if (ready && adapterHandle === undefined && !adapterFailed) {
      try {
        adapterHandle = llm.registerAdapter([PROVIDER_ID], adapter) as () => void;
        log.info(`已注册 LLM provider ${PROVIDER_ID}(${String(status.models.count)} 个模型)。`);
      } catch (error) {
        adapterFailed = true;
        log.warn(`LLM provider ${PROVIDER_ID} 注册失败:${describeError(error)}`);
      }
      return;
    }
    if (!ready && adapterHandle !== undefined) {
      try {
        adapterHandle();
      } catch {
        /* 已撤销 */
      }
      adapterHandle = undefined;
      adapterFailed = false;
    }
  };

  /** 动作只能在 account 就绪后注册。 */
  let actionsDispose: (() => void) | undefined;
  const registerActions = (registry: InvestActionsLike): (() => void) => {
    const disposers: Array<() => void> = [];
    for (const action of createAiActions(theAccount)) {
      try {
        disposers.push(registry.register(action));
      } catch (error) {
        log.warn(`动作 ${action.name} 注册失败:${describeError(error)}`);
      }
    }
    if (typeof registry.describe === 'function') {
      try {
        disposers.push(registry.describe(
          'me.token_plan',
          'me.token_plan.*:Token Plan 账户(登录/网页注册/模型清单/余额/套餐/充值);注册在站点网页完成;登录后模型已同步到宿主模型选择器。',
        ));
      } catch (error) {
        log.warn(`Token Plan 动作说明注册失败(工具描述不回填):${describeError(error)}`);
      }
    }
    return () => {
      for (const dispose of [...disposers].reverse()) {
        try { dispose(); } catch { /* 已撤销 */ }
      }
    };
  };

  /** 账户变化 → SSE 与 provider 对齐。 */
  const unsubscribe = theAccount.subscribe(() => {
    route?.broadcast();
    syncAdapter(llm);
  });
  const unsubscribeModels = theAccount.onModels(() => {
    syncAdapter(llm);
    if (adapterHandle !== undefined) {
      try {
        ctx.emit?.('llm/models-updated', PROVIDER_ID);
      } catch (error) {
        log.warn(`llm/models-updated 发送失败:${describeError(error)}`);
      }
    }
  });

  let llm: LlmLike | undefined;
  let oauthFlow: ReturnType<typeof createOAuthFlow> | undefined;
  let turnstileFlow: ReturnType<typeof createTurnstileFlow> | undefined;

  // 凭据域:可能晚到;到了就恢复会话。
  if (typeof ctx.inject === 'function') {
    ctx.inject(['credentials'], (injected) => {
      const face = serviceOf<CredentialsLike>(injected.get('credentials'), ['set']);
      theAccount.attachCredentials(face);
      void theAccount.restore();
      return () => { theAccount.attachCredentials(undefined); };
    });
  }

  // LLM 注册表。
  if (typeof ctx.inject === 'function') {
    ctx.inject(['llm'], (injected) => {
      llm = serviceOf<LlmLike>(injected.get('llm'), ['registerAdapter']);
      syncAdapter(llm);
      return () => {
        if (adapterHandle !== undefined) {
          try { adapterHandle(); } catch { /* 已撤销 */ }
          adapterHandle = undefined;
        }
        llm = undefined;
      };
    });
  }

  // 宿主动作。
  if (typeof ctx.inject === 'function') {
    ctx.inject(['investActions'], (injected) => {
      const registry = serviceOf<InvestActionsLike>(injected.get('investActions'), ['register']);
      if (registry === undefined) {
        log.warn('investActions 形状不符:Token Plan 动作未注册。');
        return;
      }
      actionsDispose = registerActions(registry);
      return () => {
        actionsDispose?.();
        actionsDispose = undefined;
      };
    });
  }

  // 本机路由。
  if (typeof ctx.inject === 'function') {
    ctx.inject(['webServer'], (injected) => {
      const webServer = serviceOf<WebServerLike>(injected.get('webServer'), ['register']);
      if (webServer === undefined) {
        log.warn('webServer 形状不符:/dsh-invest-ai 路由未注册。');
        return;
      }
      oauthFlow = createOAuthFlow({
        account: theAccount,
        openExternal: (url) => (configOf().openBrowser
          ? (options.openExternal ?? openExternal)(url)
          : Promise.resolve(false)),
        warn: (message) => { log.warn(message); },
      });
      turnstileFlow = createTurnstileFlow({
        account: theAccount,
        warn: (message) => { log.warn(message); },
      });
      const currentRoute = createAiRouteHandler({
        account: theAccount,
        config: configOf,
        oauth: oauthFlow,
        turnstile: turnstileFlow,
        warn: (message) => { log.warn(message); },
      });
      route = currentRoute;
      let dispose: (() => void) | undefined;
      try {
        dispose = webServer.register?.({
          kind: 'prefix',
          path: ROUTE_PREFIX,
          auth: 'required',
          handler: (req, res) => currentRoute.handle(req as AiRequestLike, res as AiResponseLike),
        }) as (() => void) | undefined;
      } catch (error) {
        log.warn(`路由注册被拒:${describeError(error)}`);
        route.close();
        route = undefined;
        return;
      }
      log.info(`已注册 ${ROUTE_PREFIX}/*(本机;登录/模型/余额/SSE)`);
      return () => {
        route?.close();
        route = undefined;
        oauthFlow?.dispose();
        oauthFlow = undefined;
        turnstileFlow?.dispose();
        turnstileFlow = undefined;
        if (typeof dispose === 'function') dispose();
      };
    });
  }

  // 卸载:撤销 provider、动作、账户与 SSE。
  try {
    ctx.effect(() => () => {
      disposed = true;
      if (adapterHandle !== undefined) {
        try { adapterHandle(); } catch { /* 已撤销 */ }
        adapterHandle = undefined;
      }
      actionsDispose?.();
      actionsDispose = undefined;
      unsubscribe();
      unsubscribeModels();
      oauthFlow?.dispose();
      oauthFlow = undefined;
      turnstileFlow?.dispose();
      turnstileFlow = undefined;
      route?.close();
      route = undefined;
      theAccount.dispose();
    }, 'dsh-invest-ai: runtime');
  } catch (error) {
    log.warn(`卸载钩子注册失败:${describeError(error)}`);
  }

  // 版本只在日志里,方便排查产物是否更新。
  log.info(`Token Plan ${PLUGIN_VERSION} 已加载。`);
}

export type { AiStatus };
