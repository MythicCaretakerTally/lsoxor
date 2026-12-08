// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 键盘快捷键适配器。
 *
 * Vela 的 keymap 调 `when()` **不带参数**、`run(ev: KeyboardEvent)`，而且要求描述符
 * 带 `label`。所以这里的 api 由总控用 workspace 的 context 构造；keymap 的 ctx 是一个所有字段都 undefined 的假对象。
 *
 * @module dsh-invest/client/chart/contributions/adapters/keymap
 */

import { describeError } from '../../../../shared/errors.ts';
import { domIdOf } from '../../../../shared/chart-contributions/ids.ts';
import type { ChartApi, ChartKeybindingContribution } from '../../../../shared/chart-contributions/types.ts';
import { guard } from './guard.ts';

/** Vela 的 keymap 注册面。 */
export interface KeymapSeam {
  register(desc: unknown): () => void;
}

/** 适配依赖。 */
export interface KeymapDeps {
  readonly seam: KeymapSeam;
  /** 与 keydown 无关：总控按 workspace 的当前活动 cell 造。 */
  api(): ChartApi;
  readonly warn: (message: string) => void;
}

/**
 * 注册一条快捷键。
 * @param contribution - 插件描述符。
 * @param deps - seam / api 工厂 / 诊断。
 * @returns 撤销注册。
 */
export function applyKeybinding(
  contribution: ChartKeybindingContribution,
  deps: KeymapDeps,
): () => void {
  const id = domIdOf(contribution.id);
  return deps.seam.register({
    id,
    label: contribution.label ?? id,
    keys: contribution.keys,
    when: (): boolean => (contribution.when === undefined
      ? true
      : guard(`快捷键 ${id} when`, () => contribution.when!(deps.api()), false, deps.warn)),
    run: (): void => {
      const api = deps.api();
      try {
        contribution.run(api);
      } catch (error) {
        deps.warn(`快捷键 ${id} run: ${describeError(error)}`);
        api.toast(describeError(error), 'error');
      }
    },
  });
}
