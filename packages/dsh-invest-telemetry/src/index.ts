/**
 * host 半入口:把核心遥测事件与 provider 的请求链路送进 OTLP 端点。
 *
 * 两件事:
 *  · 订阅 `ctx.investTelemetry`(核心的窄面),按白名单转成 span;
 *  · 提供 `ctx.investTrace`,给 provider 包入站路由与出站 fetch。
 *
 * 没有端点、依赖缺失、用户退出体验改善计划时都退化成 no-op:插件照常加载,
 * provider 只是没有链路。卸载时退订并关通道。
 *
 * @module dsh-invest-telemetry
 */

import { createTraceFace } from './face.ts';
import { LOG_PREFIX, PLUGIN_NAME, TELEMETRY_SERVICE, TRACE_SERVICE } from './shared/descriptor.ts';
import {
  bakedFromBuild,
  startTrace,
  type TelemetryEventLike,
  type TraceHandle,
  type TraceSdk,
} from './trace.ts';

declare const __PLUGIN_VERSION__: string | undefined;

/** 构建期版本;测试里没有。 */
const PLUGIN_VERSION = typeof __PLUGIN_VERSION__ === 'string' ? __PLUGIN_VERSION__ : '0.0.0';

/** 插件名。 */
export const name = PLUGIN_NAME;

/** host 半的 ctx 最小切面(所有宿主服务都可缺席)。 */
export interface HostCtx {
  effect(fn: () => (() => void) | void, label?: string): unknown;
  provide?(name: string, value: unknown): unknown;
  inject?(
    deps: readonly string[],
    fn: (injected: { get(name: string): unknown }) => (() => void) | void,
  ): { dispose?: () => void } | void;
  logger?: unknown;
}

/** 测试注入。 */
export interface ApplyOptions {
  /** 已建好的上报通道;缺省由 `startTrace` 按环境变量建。 */
  readonly trace?: TraceHandle;
  /** 进程环境;缺省 `process.env`。 */
  readonly env?: Record<string, string | undefined>;
  /** 测试注入:替掉真 SDK 加载。 */
  readonly loadSdk?: () => Promise<TraceSdk>;
}

/** 经 `ctx.inject` 拿到的核心遥测面(结构重述)。 */
interface TelemetryLike {
  subscribe?(listener: (event: TelemetryEventLike) => void): () => void;
  enabled?(): boolean;
}

/** 异常 → 一句可读文本。 */
function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** logger 面;宿主没给时退回 console。 */
function loggerOf(ctx: HostCtx): { warn(message: string): void; info(message: string): void } {
  const source = ctx.logger;
  let named: { warn?(message: string): void; info?(message: string): void } | undefined;
  if (typeof source === 'function') {
    try {
      named = (source as (namespace?: string) => { warn?(message: string): void; info?(message: string): void })(PLUGIN_NAME);
    } catch {
      named = undefined;
    }
  } else if (typeof source === 'object' && source !== null) {
    named = source as { warn?(message: string): void; info?(message: string): void };
  }
  return {
    warn: (message) => {
      if (typeof named?.warn === 'function') named.warn(message);
      else console.warn(`${LOG_PREFIX} ${message}`);
    },
    info: (message) => {
      if (typeof named?.info === 'function') named.info(message);
      else console.info(`${LOG_PREFIX} ${message}`);
    },
  };
}

/** 收窄核心的遥测面。 */
function telemetryOf(value: unknown): TelemetryLike | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const record = value as { subscribe?: unknown; enabled?: unknown };
  return typeof record.subscribe === 'function' ? value as TelemetryLike : undefined;
}

/**
 * 插件入口。
 * @param ctx - 宿主 context。
 * @param options - 测试注入。
 */
export function apply(ctx: HostCtx, options: ApplyOptions = {}): void {
  const log = loggerOf(ctx);
  let trace: TraceHandle | undefined = options.trace;
  /** 用户退出体验改善计划时,provider 自己的 span 也必须停。 */
  let userAllowed: () => boolean = () => true;
  let disposing = false;

  if (options.trace === undefined) {
    void startTrace({
      baked: bakedFromBuild(),
      serviceVersion: PLUGIN_VERSION,
      warn: (message) => { log.warn(message); },
      ...(options.env === undefined ? {} : { env: options.env }),
      ...(options.loadSdk === undefined ? {} : { loadSdk: options.loadSdk }),
    }).then((handle) => {
      if (handle === undefined) return;
      if (disposing) {
        void handle.shutdown().catch(() => { /* 卸载后才建好:直接关掉 */ });
        return;
      }
      trace = handle;
      log.info('云 trace 已启用。');
    }).catch((error: unknown) => {
      log.warn(`云 trace 初始化失败:${describeError(error)}`);
    });
  }

  const face = createTraceFace({ get: () => trace, enabled: () => userAllowed() });
  if (typeof ctx.provide === 'function') {
    try {
      ctx.provide(TRACE_SERVICE, face);
    } catch (error) {
      log.warn(`${TRACE_SERVICE} 未提供(可能已被提供):${describeError(error)}`);
    }
  } else {
    log.warn('ctx.provide 不可用,provider 拿不到 investTrace(本地记录照常)。');
  }

  ctx.effect(() => () => {
    disposing = true;
    const current = trace;
    trace = undefined;
    void current?.shutdown().catch(() => { /* 截止时间内关不掉也不阻塞卸载 */ });
  }, 'dsh-invest-telemetry: trace');

  if (typeof ctx.inject !== 'function') return;

  /*
   * 行为事件从核心的事件流来:核心只落本地,把流交给谁由这里决定。
   * 核心缺席(老宿主/单装本包)时只是少一条上报路径。
   */
  ctx.inject([TELEMETRY_SERVICE], (injected) => {
    const telemetry = telemetryOf(injected.get(TELEMETRY_SERVICE));
    if (telemetry === undefined || typeof telemetry.subscribe !== 'function') return;
    if (typeof telemetry.enabled === 'function') {
      const readEnabled = telemetry.enabled.bind(telemetry);
      userAllowed = () => {
        try {
          return readEnabled() !== false;
        } catch {
          /* 读不到开关时按「未加入」处理:宁可不报,也别在用户退出后继续上报。 */
          return false;
        }
      };
    }
    return telemetry.subscribe((event) => {
      try {
        if (userAllowed()) trace?.event(event);
      } catch {
        /* 观测失败不影响功能 */
      }
    });
  });
}

export { createTraceFace } from './face.ts';
export type { FetchLike, InvestTraceFace, RouteHandler, TraceFaceOptions } from './face.ts';
export type {
  BakedTelemetry,
  TelemetryEventLike,
  TraceDestination,
  TraceHandle,
  TraceResolution,
  TraceSettings,
} from './trace.ts';
