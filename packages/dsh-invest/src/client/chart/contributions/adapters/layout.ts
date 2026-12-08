// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 布局预设适配器。
 *
 * Vela 的布局表按 id 直接覆盖、删除也不做身份检查，所以 id 必须由**贡献 id 派生**：
 * 否则插件可以把内置的 `4`（四宫格）顶掉，而用户文档里的 `layout: '4'` 会静默变成
 * 另一个东西。
 *
 * @module dsh-invest/client/chart/contributions/adapters/layout
 */

import { domIdOf } from '../../../../shared/chart-contributions/ids.ts';
import type { ChartLayoutContribution } from '../../../../shared/chart-contributions/types.ts';

/**
 * 注册一个布局。
 * @param contribution - 插件描述符（`definition` 是 Vela 的 `LayoutDefinition` 形状）。
 * @param deps - seam / 诊断。
 * @returns 撤销注册。
 */
export function applyLayout(
  contribution: ChartLayoutContribution,
  deps: {
    seam: { registerLayout(definition: unknown): void; unregisterLayout?(id: string): void };
    warn: (message: string) => void;
  },
): () => void {
  const id = domIdOf(contribution.id);
  const definition = typeof contribution.definition === 'object' && contribution.definition !== null
    ? { ...contribution.definition as Record<string, unknown>, id }
    : { id };
  deps.seam.registerLayout(definition);
  return () => { deps.seam.unregisterLayout?.(id); };
}
