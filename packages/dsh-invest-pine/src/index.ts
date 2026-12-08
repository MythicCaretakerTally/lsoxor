// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主半入口:把宿主批处理引擎注册进核心提供的 `investIndicatorEngines`。
 *
 * 本模块**不** value-import 核心,也不被核心 import —— 两侧只共享类型契约。
 * @module dsh-invest-pine
 */

import { createHostPineEngine } from './host/engine.ts';
import { registerEngine, type CtxLike } from './shared/register.ts';

/** 插件名(宿主 loader 诊断用)。 */
export const name = 'dsh-invest-pine';

/**
 * 插件入口。
 *
 * 只做一件事:动态注入 `investIndicatorEngines` 并注册。服务没到、形状不符、没有 effect,
 * 都只告警 —— 本包的失败不该把宿主启动链拖下去。
 * @param ctx - 宿主插件 context。
 */
export function apply(ctx: CtxLike): void {
  registerEngine(ctx, {
    label: 'pine:host',
    create: createHostPineEngine,
  });
}
