// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 图例动作与图例气泡的适配器。
 *
 * 图例回调在 Vela 里收到的是 `WidgetContext`；这里换成 `ChartApi`，并把气泡里
 * 每个按钮的 `run` 也包一层。
 *
 * @module dsh-invest/client/chart/contributions/adapters/legend
 */

import { describeError } from '../../../../shared/errors.ts';
import { domIdOf } from '../../../../shared/chart-contributions/ids.ts';
import { iconRefOf } from './actions.ts';
import type {
  ChartApi,
  ChartLegendActionContribution,
  ChartLegendCalloutContribution,
} from '../../../../shared/chart-contributions/types.ts';
import { guard } from './guard.ts';

/** 图例条目信息。 */
interface IndicatorInfo {
  readonly id: string;
  readonly title: string;
  readonly source?: string;
}

/** 图例注册面。 */
export interface LegendSeam {
  registerLegendAction(desc: unknown): () => void;
  registerLegendCallout(desc: unknown): () => void;
}

/** 适配依赖。 */
export interface LegendDeps {
  readonly seam: Pick<LegendSeam, 'registerLegendAction' | 'registerLegendCallout'>;
  apiFor(ctx: unknown): ChartApi;
  readonly warn: (message: string) => void;
}

/**
 * 注册一枚图例动作。
 * @param contribution - 插件描述符。
 * @param deps - seam / api 工厂 / 诊断。
 * @returns 撤销注册。
 */
export function applyLegendAction(
  contribution: ChartLegendActionContribution,
  deps: LegendDeps,
): () => void {
  const id = domIdOf(contribution.id);
  return deps.seam.registerLegendAction({
    id,
    icon: iconRefOf(contribution.icon),
    tooltip: contribution.tooltip,
    ...(contribution.order === undefined ? {} : { order: contribution.order }),
    when: (ctx: unknown, info: IndicatorInfo): boolean => (contribution.when === undefined
      ? true
      : guard(`图例动作 ${id} when`, () => contribution.when!(deps.apiFor(ctx), info), false, deps.warn)),
    run: (ctx: unknown, info: IndicatorInfo): void => {
      try {
        contribution.run(deps.apiFor(ctx), info);
      } catch (error) {
        deps.warn(`图例动作 ${id} run: ${describeError(error)}`);
      }
    },
  });
}

/** 把一个气泡 spec 里所有按钮的 `run` 包成 `(ctx, info) =>`。 */
function wrapSpec(spec: unknown, deps: LegendDeps): unknown {
  if (typeof spec !== 'object' || spec === null) return spec;
  const record = spec as Record<string, unknown>;
  const content = record['content'];
  if (typeof content !== 'object' || content === null) return spec;
  const contentRecord = content as Record<string, unknown>;
  const items = contentRecord['items'];
  if (!Array.isArray(items)) return spec;
  return {
    ...record,
    content: {
      ...contentRecord,
      items: items.map((item) => {
        if (typeof item !== 'object' || item === null) return item;
        const entry = item as Record<string, unknown>;
        if (typeof entry['run'] !== 'function') return item;
        const run = entry['run'] as (ctx: unknown, info: IndicatorInfo) => void;
        return {
          ...entry,
          run: (ctx: unknown, info: IndicatorInfo): void => {
            try {
              run(deps.apiFor(ctx), info);
            } catch (error) {
              deps.warn(`图例气泡 run: ${describeError(error)}`);
            }
          },
        };
      }),
    },
  };
}

/**
 * 注册一条图例气泡。
 * @param contribution - 插件描述符。
 * @param deps - seam / api 工厂 / 诊断。
 * @returns 撤销注册。
 */
export function applyLegendCallout(
  contribution: ChartLegendCalloutContribution,
  deps: LegendDeps,
): () => void {
  const id = domIdOf(contribution.id);
  return deps.seam.registerLegendCallout({
    id,
    ...(contribution.order === undefined ? {} : { order: contribution.order }),
    callout: (info: IndicatorInfo): unknown => guard(
      `图例气泡 ${id}`,
      () => wrapSpec(contribution.callout(info), deps),
      undefined,
      deps.warn,
    ),
  });
}
