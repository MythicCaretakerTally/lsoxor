// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * host 半入口：场景声明与数据面接线。
 *
 * 页面数据全部来自 `ctx.invest.data` 的 dataset 推送（新浪 / 腾讯 / 东财 provider）；
 * host 半**不取数、不调度、不缓存**。缓存归核心（`datasets.sqlite` 与浏览器
 * IndexedDB），这里只把行情页的场景声明交给核心。
 *
 * `invest` 不在时只 warn，绝不让插件 pending —— 行情页的主体在浏览器半。
 *
 * @module dsh-invest-market
 */

import type { SceneDeclaration } from 'dsh-invest';
import { MARKET_SCENES } from './shared/scenes.ts';

/** 插件名（宿主 loader 诊断用；路由前缀与缓存目录都以它为准）。 */
export const name = 'dsh-invest-market';

/** host 半的 ctx 最小切面（三条服务接缝都可缺席）。 */
export interface HostCtx {
  effect(fn: () => (() => void) | void, label?: string): void;
  /** cordis 内建日志服务；缺席时退回 console。 */
  logger?: unknown;
  /** 动态注入：依赖到位才执行回调，依赖缺席不会让插件 pending。 */
  inject?(
    deps: readonly string[],
    fn: (injected: { get(name: string): unknown }) => (() => void) | void,
  ): { dispose?: () => void } | void;
}

/** `ctx.invest` 里本插件用到的结构切面（不 import 核心的运行期）。 */
interface InvestSeamLike {
  readonly features?: readonly string[];
  provideScene?(declaration: SceneDeclaration): (() => void) | void;
}

/** 日志端口：宿主给什么用什么，拿不到就退回 console。 */
interface MarketLogger {
  warn(message: string): void;
  error(message: string): void;
  info(message: string): void;
}

/** 把异常折成一句可读文本（不 value-import 核心的 describeError）。 */
function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 探测宿主 logger 的形状；结构探测，不假定它是函数还是对象。 */
function loggerOf(ctx: HostCtx): MarketLogger {
  let named: { warn?(message: string): void; error?(message: string): void; info?(message: string): void } | undefined;
  if (typeof ctx.logger === 'function') {
    try {
      named = (ctx.logger as (name?: string) => { warn?(message: string): void; error?(message: string): void; info?(message: string): void })(
        name,
      );
    } catch {
      named = undefined;
    }
  } else if (typeof ctx.logger === 'object' && ctx.logger !== null) {
    named = ctx.logger as { warn?(message: string): void; error?(message: string): void; info?(message: string): void };
  }
  return {
    warn: (message) => {
      if (typeof named?.warn === 'function') named.warn(message);
      else console.warn(`[${name}] ${message}`);
    },
    error: (message) => {
      if (typeof named?.error === 'function') named.error(message);
      else console.error(`[${name}] ${message}`);
    },
    info: (message) => {
      if (typeof named?.info === 'function') named.info(message);
      else console.info(`[${name}] ${message}`);
    },
  };
}

/**
 * 插件入口。
 * @param ctx - 宿主上下文。
 */
export function apply(ctx: HostCtx): void {
  const log = loggerOf(ctx);
  if (typeof ctx.inject !== 'function') {
    log.warn('ctx.inject 不可用:行情场景未注册(页面仍可用,只是没有跨源选源)。');
    return;
  }

  /*
   * 场景声明：与 webServer 分开注入。核心没有场景面时只 warn，旧 dataset id 的
   * 页面仍然可以工作（本版本客户端已改发场景 id，所以这条 warn 意味着版本不匹配，
   * 而不是“可以继续用”）。
   */
  ctx.inject(['invest'], (injected) => {
    const seam = injected.get('invest') as InvestSeamLike | undefined;
    if (seam === undefined || typeof seam.provideScene !== 'function') {
      log.error('invest 没有 provideScene：行情场景未注册（核心版本不匹配）。');
      return;
    }
    if (seam.features !== undefined && !seam.features.includes('scenes')) {
      log.error('invest.features 不含 scenes：行情场景未注册（核心版本不匹配）。');
      return;
    }
    const disposers: Array<() => void> = [];
    for (const scene of MARKET_SCENES) {
      try {
        const dispose = seam.provideScene(scene);
        if (typeof dispose === 'function') disposers.push(dispose);
      } catch (error) {
        log.warn(`场景 ${scene.id} 注册失败：${describeError(error)}`);
      }
    }
    return () => {
      for (const dispose of disposers) dispose();
    };
  });


}
