// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 浏览器半入口:把客户端引擎注册进核心提供的 `investIndicatorEngines`，
 * 并把它挂到图表的「默认引擎」接缝（`ctx.invest.chart.defaultEngine`）。
 *
 * 引擎同时提供批处理 `run` 与 `velaEngine()`;Vela 引擎懒构造,所以「注册了但
 * 没打开图表」不会白起一个 Worker。
 *
 * 本模块**不** value-import 核心,也不被核心 import。
 * @module dsh-invest-pine/client
 */

import { createPineEngine } from './engine.ts';
import { registerEngine, warnOf, type CtxLike } from '../shared/register.ts';

/** 图表默认引擎接缝的最小形状（`ctx.invest.chart.defaultEngine`）。 */
interface DefaultEngineSeam {
  defaultEngine?(contribution: { readonly id: string; readonly language: string; make(): unknown }): () => void;
}

/** 默认引擎的语言 id；与 `investIndicatorEngines` 的 language 一致。 */
const LANGUAGE = 'pine';
const PREFIX = '[dsh-invest-pine]';

/**
 * 把 pine 接到图表侧的默认引擎接缝。
 *
 * `investIndicatorEngines` 给图表页/回测按语言取引擎，`defaultEngine` 给 Vela
 * 的「没有显式引擎时的默认值」。任一条缺席只告警。
 * @param ctx - 浏览器 plugin context。
 */
function registerChartEngine(ctx: CtxLike): void {
  const warn = warnOf(ctx);
  if (typeof ctx.inject !== 'function') return;
  ctx.inject(['invest'], (injected) => {
    const invest = injected.get('invest') as { chart?: DefaultEngineSeam } | undefined;
    const seam = invest?.chart;
    if (seam === undefined) return; // host 半 / 老核心：没有图表接缝
    const registerContribution = seam.defaultEngine?.bind(seam);
    try {
      const engine = createPineEngine();
      const register = (): (() => void) | undefined => {
        try {
          if (registerContribution !== undefined) {
            return registerContribution({ id: 'dsh-invest-pine:default-engine', language: LANGUAGE, make: () => engine.velaEngine?.() });
          }
          return undefined;
        } catch (error) {
          warn(`图表默认引擎注册失败:${error instanceof Error ? error.message : String(error)}`);
          return undefined;
        }
      };
      const effect = typeof injected.effect === 'function' ? injected.effect : ctx.effect;
      if (typeof effect !== 'function') {
        register();
        return;
      }
      effect(() => register(), 'pine:chart-engine');
    } catch (error) {
      warn(`图表默认引擎未注册:${error instanceof Error ? error.message : String(error)}`);
    }
  });
}

/** 插件名(客户端 loader 诊断用)。 */
export const name = 'dsh-invest-pine';

/**
 * 浏览器半的挂载入口。
 * @param ctx - 浏览器插件 context。
 */
export function apply(ctx: CtxLike): void {
  registerEngine(ctx, {
    label: 'pine:client',
    create: () => createPineEngine(),
  });
  registerChartEngine(ctx);
}
