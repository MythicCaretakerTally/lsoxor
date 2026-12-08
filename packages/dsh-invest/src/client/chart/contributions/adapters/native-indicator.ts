// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 原生指标适配器。
 *
 * 两处必须由核心决定、不能由插件直接给 Vela 的：
 * - **type**：Vela 的注册表按它 last-wins，所以只能由贡献 id 派生（否则两个插件
 *   可以互相覆盖，或者顶掉内置的 `volume`）；
 * - **api**：`create()` 的 `start(ctx)` 里带 `DataControl`，这里换成 `EngineApi`；
 *   `isSupported(symbol, data)` 的第二个参数同样不是行情面，换成按 symbol 造的 api。
 *
 * @module dsh-invest/client/chart/contributions/adapters/native-indicator
 */

import { describeError } from '../../../../shared/errors.ts';
import { domIdOf } from '../../../../shared/chart-contributions/ids.ts';
import { validateInputs, type ChartInputSchema } from '../../../../shared/chart-contributions/inputs.ts';
import type {
  EngineApi,
  NativeIndicatorContribution,
  NativeIndicatorInstance,
} from '../../../../shared/chart-contributions/types.ts';

/** Vela 的原生指标注册面（结构类型）。 */
export interface NativeIndicatorSeam {
  registerNativeIndicator(def: unknown): void;
  unregisterNativeIndicator?(type: string): void;
}

/** 适配依赖。 */
export interface NativeIndicatorDeps {
  readonly seam: NativeIndicatorSeam;
  engineApiFor(ctx: unknown): EngineApi;
  /** `isSupported(symbol)` 用的 api（按 symbol 造，不来自 DataControl）。 */
  symbolApiFor(symbol: string): EngineApi;
  readonly warn: (message: string) => void;
}

/** 空实例：`create()` 抛错时顶上。 */
function emptyInstance(): NativeIndicatorInstance {
  return {
    start: () => {}, onBars: () => {}, onViewport: () => {}, setInputs: () => {},
    suspend: () => {}, resume: () => {}, stop: () => {},
  };
}

/**
 * 把原生指标贡献交给 Vela。
 * @param contribution - 插件描述符。
 * @param deps - seam / api 工厂 / 诊断。
 * @returns 撤销注册。
 */
export function applyNativeIndicator(
  contribution: NativeIndicatorContribution,
  deps: NativeIndicatorDeps,
): () => void {
  const type = domIdOf(contribution.id);
  if (contribution.type !== undefined && contribution.type !== type) {
    deps.warn(`原生指标 ${contribution.id}: type 由贡献 id 决定(${type})，忽略 '${contribution.type}'`);
  }

  const def: Record<string, unknown> = {
    type,
    title: contribution.title,
    paneHint: contribution.paneHint,
    overlay: contribution.overlay,
    inputsSchema: (): ChartInputSchema[] => {
      const inputs = (() => {
        try {
          return validateInputs(contribution.inputsSchema());
        } catch (error) {
          deps.warn(`原生指标 ${type} inputsSchema: ${describeError(error)}`);
          return undefined;
        }
      })();
      if (inputs === undefined) {
        deps.warn(`原生指标 ${type} inputsSchema: 形状不合法，按空输入处理`);
        return [];
      }
      return inputs;
    },
    defaultInputs: (): Record<string, unknown> => {
      try {
        return contribution.defaultInputs();
      } catch (error) {
        deps.warn(`原生指标 ${type} defaultInputs: ${describeError(error)}`);
        return {};
      }
    },
    create: (): NativeIndicatorInstance => {
      let instance: NativeIndicatorInstance;
      try {
        instance = contribution.create();
      } catch (error) {
        deps.warn(`原生指标 ${type} create: ${describeError(error)}`);
        return emptyInstance();
      }
      return {
        start: (ctx, inputs) => {
          const raw = ctx as {
            id?: string;
            emit?(output: unknown): void;
            setStatus?(status: 'loading' | 'live' | 'idle'): void;
          };
          try {
            instance.start({
              ...deps.engineApiFor(ctx),
              id: raw.id ?? type,
              emit: (output: unknown) => { raw.emit?.(output); },
              setStatus: (status) => { raw.setStatus?.(status); },
            }, inputs);
          } catch (error) {
            deps.warn(`原生指标 ${type} start: ${describeError(error)}`);
          }
        },
        onBars: () => { try { instance.onBars(); } catch (error) { deps.warn(`原生指标 ${type} onBars: ${describeError(error)}`); } },
        onViewport: (range) => { try { instance.onViewport(range); } catch (error) { deps.warn(`原生指标 ${type} onViewport: ${describeError(error)}`); } },
        setInputs: (inputs) => { try { instance.setInputs(inputs); } catch (error) { deps.warn(`原生指标 ${type} setInputs: ${describeError(error)}`); } },
        suspend: () => { try { instance.suspend(); } catch (error) { deps.warn(`原生指标 ${type} suspend: ${describeError(error)}`); } },
        resume: () => { try { instance.resume(); } catch (error) { deps.warn(`原生指标 ${type} resume: ${describeError(error)}`); } },
        stop: () => { try { instance.stop(); } catch (error) { deps.warn(`原生指标 ${type} stop: ${describeError(error)}`); } },
      };
    },
  };
  if (contribution.shortTitle !== undefined) def['shortTitle'] = contribution.shortTitle;
  if (contribution.legend !== undefined) def['legend'] = contribution.legend;
  if (contribution.catalog !== undefined) def['catalog'] = contribution.catalog;
  if (contribution.multiInstance !== undefined) def['multiInstance'] = contribution.multiInstance;
  if (contribution.reactsToViewport !== undefined) def['reactsToViewport'] = contribution.reactsToViewport;
  if (contribution.beta !== undefined) def['beta'] = contribution.beta;
  if (contribution.isSupported !== undefined) {
    def['isSupported'] = (symbol: string): boolean | Promise<boolean> => {
      try {
        return contribution.isSupported!(deps.symbolApiFor(symbol));
      } catch (error) {
        deps.warn(`原生指标 ${type} isSupported: ${describeError(error)}`);
        return true;
      }
    };
  }
  deps.seam.registerNativeIndicator(def);
  return () => { deps.seam.unregisterNativeIndicator?.(type); };
}
