/**
 * 默认脚本引擎适配器。
 *
 * Vela 的 `registerDefaultEngine` 也是 last-wins；同语言的第二个注册在这里被拒，
 * 因为"谁赢"不该取决于插件加载顺序。显式的 `engines` 选项（pine 走的那条）仍然优先。
 *
 * @module dsh-invest/client/chart/contributions/adapters/engine
 */

import type { ChartDefaultEngineContribution } from '../../../../shared/chart-contributions/types.ts';

/**
 * 注册一种语言的默认引擎。
 * @param contribution - 插件描述符。
 * @param deps - seam、已占用语言集合、诊断。
 * @returns 撤销函数。
 */
export function applyDefaultEngine(
  contribution: ChartDefaultEngineContribution,
  deps: {
    seam: { registerDefaultEngine(language: string, make: () => unknown): () => void };
    claimed: Set<string>;
    warn: (message: string) => void;
  },
): () => void {
  if (deps.claimed.has(contribution.language)) {
    deps.warn(`默认引擎 ${contribution.language}: 已经被 ${contribution.id} 之外的另一条占用，忽略`);
    return () => {};
  }
  deps.claimed.add(contribution.language);
  const dispose = deps.seam.registerDefaultEngine(contribution.language, () => contribution.make());
  return () => {
    deps.claimed.delete(contribution.language);
    dispose();
  };
}
