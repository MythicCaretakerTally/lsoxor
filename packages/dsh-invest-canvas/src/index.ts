// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * host 半入口:画布的**权威状态**在这里(工作区文件、`canvas.*` 动作、HTTP 路由)。
 *
 * 三件事,全部动态注入 —— 缺任何一条都只少一个能力,不让插件 pending:
 *
 *  · `investActions` —— agent 的 `canvas.*` 动作(唯一的 `invest_action` 发现它们);
 *  · `webServer`     —— `/dsh-invest-canvas/*`(页面的读写与订阅解析);
 *  · `invest`        —— 只读 `datasets()` / `scenes()`,把卡片声明的场景解析成实际
 *                      dataset。没有它时动作与路由照常,只是场景无法解析(卡片落在
 *                      `dataset` 兜底上)。
 *
 * 本包**不**注册 dataset / venue / scene:它是应用类插件,不是数据源。
 *
 * @module dsh-invest-canvas
 */

import type { ActionRegistry, DatasetInfo, SceneInfo } from 'dsh-invest';
import { registerCanvasActions } from './host/actions.ts';
import { handleCanvasRoute, writeCanvasNotFound, CANVAS_ROUTE_PREFIX, type CanvasRouteRequest, type CanvasRouteResponse } from './host/routes.ts';
import { createCanvasStore } from './host/store.ts';

/** 插件名(loader 诊断、路由前缀与动作归因都以它为准)。 */
export const name = 'dsh-invest-canvas';

/** 注入回调拿到的窄面。 */
interface InjectedCtx {
  get(name: string): unknown;
}

/** host 半的 ctx 最小切面(所有宿主服务都可缺席)。 */
export interface HostCtx {
  effect(fn: () => (() => void) | void, label?: string): void;
  logger?: unknown;
  get?(name: string): unknown;
  inject?(
    deps: readonly string[],
    fn: (injected: InjectedCtx) => (() => void) | void,
  ): { dispose?: () => void } | void;
}

/** `ctx.invest` 里本插件用到的两个只读方法。 */
interface InvestSeamLike {
  datasets?(): readonly DatasetInfo[];
  scenes?(): readonly SceneInfo[];
}

/** 宿主 webServer 的最小面。 */
interface WebServerLike {
  register(route: {
    kind: 'prefix';
    path: string;
    handler: (req: CanvasRouteRequest, res: CanvasRouteResponse) => Promise<boolean>;
    auth?: 'anonymous' | 'required' | 'deny';
  }): (() => void) | void;
}

interface CanvasLogger {
  warn(message: string): void;
  info(message: string): void;
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 结构探测宿主 logger;没有就退回 console。 */
function loggerOf(ctx: HostCtx): CanvasLogger {
  let named: { warn?(message: string): void; info?(message: string): void } | undefined;
  if (typeof ctx.logger === 'function') {
    try {
      named = (ctx.logger as (context?: string) => { warn?(message: string): void; info?(message: string): void })(name);
    } catch {
      named = undefined;
    }
  } else if (typeof ctx.logger === 'object' && ctx.logger !== null) {
    named = ctx.logger as { warn?(message: string): void; info?(message: string): void };
  }
  return {
    warn: (message) => {
      if (typeof named?.warn === 'function') named.warn(message);
      else console.warn(`[${name}] ${message}`);
    },
    info: (message) => {
      if (typeof named?.info === 'function') named.info(message);
      else console.info(`[${name}] ${message}`);
    },
  };
}

function asSeam(value: unknown): InvestSeamLike | undefined {
  return typeof value === 'object' && value !== null ? value as InvestSeamLike : undefined;
}

/**
 * 插件入口。
 * @param ctx - 宿主上下文。
 */
export function apply(ctx: HostCtx): void {
  const log = loggerOf(ctx);
  const store = createCanvasStore();
  /** 最近一次注入到的 `ctx.invest`;`get` 可用时仍以 `get` 为准。 */
  let liveSeam: InvestSeamLike | undefined;

  const datasetsOf = (): readonly DatasetInfo[] => {
    try {
      const seam = asSeam(ctx.get?.('invest')) ?? liveSeam;
      const list = seam?.datasets?.();
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  };

  const scenesOf = (): readonly SceneInfo[] => {
    try {
      const seam = asSeam(ctx.get?.('invest')) ?? liveSeam;
      const list = seam?.scenes?.();
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  };

  ctx.effect(() => () => {
    liveSeam = undefined;
  }, 'dsh-invest-canvas: lifecycle');

  if (typeof ctx.inject !== 'function') {
    log.warn('ctx.inject 不可用:画布路由与 canvas.* 动作都未注册。');
    return;
  }

  ctx.inject(['invest'], (injected) => {
    liveSeam = asSeam(injected.get('invest'));
    return () => {
      liveSeam = undefined;
    };
  });

  ctx.inject(['webServer'], (injected) => {
    const webServer = injected.get('webServer') as WebServerLike | undefined;
    if (webServer === undefined || typeof webServer.register !== 'function') {
      log.warn('webServer 未就绪,画布读写路由未注册(界面只能看,不能保存)。');
      return;
    }
    try {
      const dispose = webServer.register({
        kind: 'prefix',
        path: CANVAS_ROUTE_PREFIX,
        auth: 'required',
        handler: async (req, res) => {
          const handled = await handleCanvasRoute(req, res, {
            store,
            datasets: datasetsOf,
            scenes: scenesOf,
            warn: (message) => log.warn(message),
          });
          // 前缀路由必须答满:载体剥掉前缀后交给我们的相对路径也可能走到这里。
          if (!handled) writeCanvasNotFound(req, res);
          return handled;
        },
      });
      log.info(`已注册 ${CANVAS_ROUTE_PREFIX}/*`);
      return typeof dispose === 'function' ? dispose : undefined;
    } catch (error) {
      log.warn(`画布路由未注册(可能已被注册):${describeError(error)}`);
      return;
    }
  });

  ctx.inject(['investActions'], (injected) => {
    const registry = injected.get('investActions') as ActionRegistry | undefined;
    if (registry === undefined || typeof registry.register !== 'function') {
      log.warn('investActions 未就绪,canvas.* 动作未注册(界面不受影响)。');
      return;
    }
    try {
      const dispose = registerCanvasActions(registry, { store });
      log.info('已注册 canvas.* 宿主动作');
      return dispose;
    } catch (error) {
      log.warn(`canvas.* 动作注册失败(可能已被注册):${describeError(error)}`);
      return;
    }
  });
}
