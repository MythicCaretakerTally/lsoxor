// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 图表类型（价格样式）适配器。
 *
 * `settings` 走核心镜像的 DSL 校验；`dataEngine` 的 host 被换成 `EngineApi`
 * （没有 `data: DataControl`）；`barTransform` 与引擎回调都过 `guard` —— 它们在
 * 渲染/切样式的路径上，一个异常会直接毁掉那一帧。
 *
 * `icon` 与其它接缝**不同**：Vela 的 `ChartTypeDefinition.icon` 是原始 `<svg>` 标记，
 * 不是图标 id，所以这里原样传。
 *
 * @module dsh-invest/client/chart/contributions/adapters/chart-type
 */

import { describeError } from '../../../../shared/errors.ts';
import { domIdOf } from '../../../../shared/chart-contributions/ids.ts';
import { validateSettingsSection } from '../../../../shared/chart-contributions/settings.ts';
import type {
  ChartTypeContribution,
  ContributionBar,
  EngineApi,
  SeriesEngine,
} from '../../../../shared/chart-contributions/types.ts';

/** Vela 的图表类型注册面（结构类型）。 */
export interface ChartTypeSeam {
  registerChartType(def: unknown): void;
  unregisterChartType?(id: string): void;
}

/** 适配依赖。 */
export interface ChartTypeDeps {
  readonly seam: ChartTypeSeam;
  engineApiFor(ctx: unknown): EngineApi;
  readonly warn: (message: string) => void;
}

/** 空引擎：`dataEngine` 抛错时顶上。 */
function emptyEngine(): SeriesEngine {
  return { start: () => {}, suspend: () => {}, resume: () => {}, stop: () => {} };
}

/**
 * 把图表类型贡献交给 Vela。
 * @param contribution - 插件描述符。
 * @param deps - seam / api 工厂 / 诊断。
 * @returns 撤销注册。
 */
export function applyChartType(contribution: ChartTypeContribution, deps: ChartTypeDeps): () => void {
  const id = domIdOf(contribution.id);
  const def: Record<string, unknown> = { id };
  if (contribution.label !== undefined) def['label'] = contribution.label;
  if (contribution.icon !== undefined) def['icon'] = contribution.icon;
  if (contribution.tickerModifier !== undefined) def['tickerModifier'] = contribution.tickerModifier;
  if (contribution.basePainting !== undefined) def['basePainting'] = contribution.basePainting;

  if (contribution.barTransform !== undefined) {
    const transform = contribution.barTransform;
    def['barTransform'] = {
      full: (raw: readonly ContributionBar[]): readonly ContributionBar[] => {
        try {
          return transform.full(raw);
        } catch (error) {
          deps.warn(`图表类型 ${id} barTransform.full: ${describeError(error)}`);
          return raw;
        }
      },
      next: (raw: ContributionBar, previous: ContributionBar | undefined): ContributionBar => {
        try {
          return transform.next(raw, previous);
        } catch (error) {
          deps.warn(`图表类型 ${id} barTransform.next: ${describeError(error)}`);
          return previous === undefined ? raw : previous;
        }
      },
    };
  }

  if (contribution.settings !== undefined) {
    let settings: ReturnType<typeof validateSettingsSection>;
    try {
      settings = validateSettingsSection(contribution.settings);
    } catch (error) {
      deps.warn(`图表类型 ${id} settings: ${describeError(error)}`);
      settings = undefined;
    }
    if (settings === undefined) deps.warn(`图表类型 ${id} settings: 形状不合法，已忽略这一节`);
    else def['settings'] = settings;
  }

  if (contribution.dataEngine !== undefined) {
    const make = contribution.dataEngine;
    def['dataEngine'] = (): SeriesEngine => {
      let instance: SeriesEngine;
      try {
        instance = make();
      } catch (error) {
        deps.warn(`图表类型 ${id} dataEngine: ${describeError(error)}`);
        return emptyEngine();
      }
      function call<T>(what: string, fn: () => T, fallback: T): T {
        try {
          return fn();
        } catch (error) {
          deps.warn(`图表类型 ${id} ${what}: ${describeError(error)}`);
          return fallback;
        }
      }
      return {
        start: (host: unknown) => { call('start', () => instance.start(deps.engineApiFor(host)), undefined); },
        suspend: () => { call('suspend', () => instance.suspend(), undefined); },
        resume: () => { call('resume', () => instance.resume(), undefined); },
        stop: () => { call('stop', () => instance.stop(), undefined); },
        onViewport: (range) => { call('onViewport', () => instance.onViewport?.(range), undefined); },
        onBars: () => { call('onBars', () => instance.onBars?.(), undefined); },
        onSettings: (values) => { call('onSettings', () => instance.onSettings?.(values), undefined); },
      };
    };
  }

  deps.seam.registerChartType(def);
  return () => { deps.seam.unregisterChartType?.(id); };
}
