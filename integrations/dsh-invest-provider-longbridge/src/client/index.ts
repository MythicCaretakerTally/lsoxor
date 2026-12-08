// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 浏览器半:把长桥的**图表侧身份**注册进核心。
 *
 * 长桥没有浏览器直连 provider(报价要 App Key/Secret/Access Token 签名,把凭据
 * 放进浏览器是个坏主意),所以这里只登记周期表;数据一律经宿主的
 * `/data/longbridge/bars` 路由取。
 *
 * 走 `ctx.invest.charts` 而不是 value-import 核心:后者会把核心浏览器半打进本包,
 * 宿主里出现第二份注册表。
 *
 * @module dsh-invest-provider-longbridge/client
 */

import { PLUGIN_NAME, SOURCE_ID, TIMEFRAMES } from '../shared/descriptor.ts';
import type { CtxLike, InjectedCtxLike } from '../shared/context.ts';
import { registerLongbridgeExecutorUi } from './executor-ui.tsx';

/** 本次 apply 的 logger;宿主没提供时退回 console 后备。 */
function logOf(ctx: unknown, name: string): { warn(message: string): void; info(message: string): void } {
  const source = (ctx as { logger?: unknown } | undefined)?.logger;
  let named: { warn?(message: string): void; info?(message: string): void } | undefined;
  if (typeof source === 'function') {
    try {
      named = (source as (n?: string) => { warn?(message: string): void; info?(message: string): void })(name);
    } catch {
      named = undefined;
    }
  }
  return {
    warn: (message) => { if (named?.warn) named.warn(message); else console.warn(`[${name}] ${message}`); },
    info: (message) => { if (named?.info) named.info(message); else console.info(`[${name}] ${message}`); },
  };
}

/** 插件名(宿主 loader 诊断用,必须与包名一致)。 */
export const name = PLUGIN_NAME;

/** `ctx.invest.charts` 的最小切面(核心服务面)。 */
interface ChartRegistryLike {
  register(provider: {
    readonly id: string;
    readonly create?: () => unknown;
    readonly timeframes?: readonly string[];
  }): () => void;
}

interface InvestLike {
  readonly charts?: ChartRegistryLike;
}

/**
 * 浏览器半入口。
 * @param ctx - 客户端插件 context。
 */
export function apply(ctx: CtxLike): void {
  const log = logOf(ctx, 'dsh-invest-provider-longbridge');
  registerLongbridgeExecutorUi(ctx as CtxLike & { effect?: (fn: () => () => void, label?: string) => void });
  if (typeof ctx.inject !== 'function') {
    log.warn('ctx.inject 不可用,图表周期表未注册');
    return;
  }
  ctx.inject(['invest'], (injected: InjectedCtxLike) => {
    const invest = injected.get('invest') as InvestLike | undefined;
    const charts = invest?.charts;
    if (charts === undefined || typeof charts.register !== 'function') {
      log.warn('ctx.invest.charts 不可用,图表周期表未注册');
      return;
    }
    const effect = typeof injected.effect === 'function' ? injected.effect : ctx.effect;
    const register = (): (() => void) | undefined => {
      try {
        // 没有 `create`:数据经宿主路由,浏览器不直连长桥。
        return charts.register({ id: SOURCE_ID, timeframes: [...TIMEFRAMES] });
      } catch (error) {
        log.warn(`图表周期表注册失败:${String(error)}`);
        return undefined;
      }
    };
    if (typeof effect !== 'function') {
      register();
      return;
    }
    try {
      effect(() => register(), 'charts:client');
    } catch (error) {
      log.warn(`图表周期表注册失败:${String(error)}`);
    }
  });
}
