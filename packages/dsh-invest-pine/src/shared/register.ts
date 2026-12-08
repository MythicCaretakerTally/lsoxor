// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 把指标引擎接进核心的 `investIndicatorEngines` 服务(两半共用)。
 *
 * 三条纪律,少一条都会变成静默失效:
 *
 * 1. **动态 `ctx.inject`**:核心的 host/client 半各自 `provide` 这个服务,但到位
 *    时机不由本包决定。静态 inject 会挡住整条启动链,`ctx.get` 采样一次又会永远
 *    错过晚到的服务。`inject` 回调是唯一「到了就接、不来就什么都不做」的写法。
 * 2. **服务缺席/形状不符只告警**:装错 profile 的症状应该是一行日志,而不是让
 *    宿主页面起不来。
 * 3. **注册包在 `effect` 里**:卸载插件(或重载页面)时必须撤掉注册表里的条目,
 *    否则旧的引擎会挡住同语言的新注册。注入回调自己的 `effect` 优先(它更贴近该
 *    服务的生命周期),没有才退回外层 `ctx.effect`。
 *
 * 另外:这一层是**装配期**代码,任何一步失败(构造、重复注册、effect 拒绝)都只
 * 告警 —— `apply` 抛出去会连累整个宿主启动。
 *
 * @module dsh-invest-pine/shared/register
 */

import type { IndicatorEngine } from 'dsh-invest';

/** 注册表里我们真正用到的那一面。 */
export interface IndicatorEngineRegistryLike {
  register(engine: IndicatorEngine): () => void;
}

/** 注入回调收到的 context(只用 `get`/`effect`)。 */
export interface InjectedCtxLike {
  get(name: string): unknown;
  /** cordis 的注入作用域也可能带 effect;有就优先用它。 */
  effect?(fn: () => (() => void) | void, label?: string): unknown;
}

/**
 * 宿主/客户端 context 的最小结构切面。
 *
 * 三项都可能是可选的:老载体、受限部署、替身宿主都可能缺一项。缺了只少一条能力,
 * 不该抛错。
 */
export interface CtxLike {
  /** cordis 内建日志服务;缺席时退回 console。 */
  logger?: unknown;
  /** 可选服务访问。cordis 拒绝直接读未 inject 的服务,所以服务一律走 `get`。 */
  get?(name: string): unknown;
  inject?(
    deps: readonly string[],
    fn: (injected: InjectedCtxLike) => void,
  ): unknown;
  effect?(fn: () => (() => void) | void, label?: string): unknown;
}

export interface RegisterEngineOptions {
  /** effect 的 label(诊断用),例如 `pine:host`。 */
  label: string;
  /** 服务到位时才造引擎:服务不来就不构造(Worker 也不要白起)。 */
  create: () => IndicatorEngine;
}

const PREFIX = '[dsh-invest-pine]';

/** 本次 apply 的诊断出口;宿主 logger 缺席时退回 console 后备。 */
export function warnOf(ctx: CtxLike): (message: string) => void {
  let named: { warn?(message: string): void } | undefined;
  if (typeof ctx.logger === 'function') {
    try {
      named = (ctx.logger as (name?: string) => { warn?(message: string): void })('dsh-invest-pine');
    } catch {
      named = undefined;
    }
  }
  return (message: string) => {
    if (named?.warn) named.warn(message);
    else console.warn(`${PREFIX} ${message}`);
  };
}


/** 服务对象的形状再证一次(cordis 的 get 返回 unknown)。 */
function isRegistry(value: unknown): value is IndicatorEngineRegistryLike {
  return typeof value === 'object'
    && value !== null
    && typeof (value as { register?: unknown }).register === 'function';
}

/** 诊断里只放一行人类可读的消息,不把整个错误对象打进日志。 */
function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 注册指标引擎。
 * @param ctx - 宿主或客户端 context。
 * @param options - label 与引擎工厂。
 */
export function registerEngine(ctx: CtxLike, options: RegisterEngineOptions): void {
  const warn = warnOf(ctx);
  // 一次采样只用于诊断:服务还没到位是正常时序(核心半可能比本包晚挂载)。
  if (typeof ctx.get === 'function' && ctx.get('investIndicatorEngines') === undefined) {
    warn(`investIndicatorEngines 服务尚未就绪,等待注入`);
  }
  if (typeof ctx.inject !== 'function') {
    warn(`ctx.inject 不可用,引擎未注册`);
    return;
  }

  ctx.inject(['investIndicatorEngines'], (injected) => {
    const registry = injected.get('investIndicatorEngines');
    if (!isRegistry(registry)) {
      warn(`investIndicatorEngines 形状不认识,引擎未注册`);
      return;
    }

    let engine: IndicatorEngine;
    try {
      engine = options.create();
    } catch (error) {
      warn(`引擎构造失败:${describeError(error)}`);
      return;
    }

    // 注入作用域的 effect 优先:它跟着这个服务的作用域销毁,比插件外层 ctx 更准。
    const effect = typeof injected.effect === 'function' ? injected.effect : ctx.effect;

    // 注册表对同语言重复注册会抛;那是一次可以解释的拒绝,不是本插件的崩溃。
    const register = (): (() => void) | undefined => {
      try {
        return registry.register(engine);
      } catch (error) {
        warn(`引擎注册失败(可能同语言已注册):${describeError(error)}`);
        return undefined;
      }
    };

    if (typeof effect !== 'function') {
      // 没有 effect 就没有卸载钩子。注册仍然比不注册好:引擎能用,只是留到下次
      // 重挂载 —— 那种场景下同语言重复注册会抛错,所以必须把话说出来。
      warn(`ctx.effect 不可用,引擎注册不会随卸载撤销`);
      register();
      return;
    }
    try {
      effect(() => register(), options.label);
    } catch (error) {
      warn(`引擎注册失败(可能同语言已注册):${describeError(error)}`);
    }
  });
}
