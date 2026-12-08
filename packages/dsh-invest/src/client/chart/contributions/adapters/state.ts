// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 状态持久化适配器：插件状态落在 workspace 的 `ext` 袋里（即 chart.json.workspace）。
 *
 * `serialize` 每次写盘都会跑，所以插件必须便宜；抛错按"本次没有这段状态"处理
 * （返回 `undefined`，Vela 会删掉这个 key）。
 *
 * @module dsh-invest/client/chart/contributions/adapters/state
 */

import { describeError } from '../../../../shared/errors.ts';
import type { ChartApi, ChartStateContribution } from '../../../../shared/chart-contributions/types.ts';

/** Vela 的状态持久化注册面（结构类型）。 */
export interface StateSeam {
  registerStatePersistence(handler: unknown): () => void;
}

/**
 * 注册一段插件状态。
 * @param contribution - 插件描述符。
 * @param deps - seam / api 工厂 / 诊断。
 * @returns 撤销注册。
 */
export function applyState(
  contribution: ChartStateContribution,
  deps: { seam: StateSeam; apiFor(ctx: unknown): ChartApi; warn: (message: string) => void },
): () => void {
  return deps.seam.registerStatePersistence({
    key: contribution.id,
    scope: contribution.scope,
    serialize: (ctx: unknown): unknown => {
      try {
        return contribution.serialize(deps.apiFor(ctx));
      } catch (error) {
        deps.warn(`状态 ${contribution.id} serialize: ${describeError(error)}`);
        return undefined;
      }
    },
    restore: (payload: unknown, ctx: unknown): void => {
      try {
        contribution.restore(payload, deps.apiFor(ctx));
      } catch (error) {
        deps.warn(`状态 ${contribution.id} restore: ${describeError(error)}`);
      }
    },
  });
}
