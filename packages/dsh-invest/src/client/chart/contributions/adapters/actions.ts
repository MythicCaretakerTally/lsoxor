// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 顶栏 / 右键动作与图标的适配器。
 *
 * Vela 的描述符是纯数据（`when`/`run` 除外），所以这里只做三件事：换 id、
 * 把回调包进 `guard` 与 api、交给注入的 seam。seam 是注入的，测试因此不需要
 * 加载 Vela。
 *
 * @module dsh-invest/client/chart/contributions/adapters/actions
 */

import { describeError } from '../../../../shared/errors.ts';
import { domIdOf, iconIdOf } from '../../../../shared/chart-contributions/ids.ts';
import type {
  ActionApi,
  ChartActionContribution,
  ChartIconContribution,
} from '../../../../shared/chart-contributions/types.ts';
import { guard } from './guard.ts';

export { guard } from './guard.ts';

/** Vela 的动作注册面（结构类型）。 */
export interface ActionSeam {
  registerWidgetAction(desc: unknown): () => void;
  /** 运行时隐藏 Vela 内置顶栏入口；缺省时 `replaces` 只告警。 */
  setBuiltinVisible?(id: 'indicators', visible: boolean): void;
}

/** 图标注册面。 */
export interface IconSeam {
  registerIcon(id: string, svg: string): void;
}

/**
 * 图标字段的两种写法：内置图标 id 原样，插件自己的贡献 id 派生。
 * @param icon - 描述符里写的图标。
 * @returns 传给 Vela 的图标 id。
 */
export function iconRefOf(icon: string): string {
  return icon.includes(':') ? iconIdOf(icon) : icon;
}

/** 一个动作的适配依赖。 */
export interface ActionDeps {
  readonly seam: ActionSeam;
  apiFor(ctx: unknown): ActionApi;
  warn(message: string): void;
}

/**
 * 把一个动作贡献交给 Vela。
 * @param contribution - 插件描述符。
 * @param deps - seam / api 工厂 / 诊断。
 * @returns 撤销注册。
 */
export function applyAction(contribution: ChartActionContribution, deps: ActionDeps): () => void {
  const id = domIdOf(contribution.id);
  const label = typeof contribution.label === 'function'
    ? guard(`动作 ${id} label`, contribution.label, '', deps.warn)
    : contribution.label;

  const desc: Record<string, unknown> = {
    id,
    target: contribution.target,
    label,
    when: (ctx: unknown): boolean => {
      if (contribution.when === undefined) return true;
      return guard(`动作 ${id} when`, () => contribution.when!(deps.apiFor(ctx)), false, deps.warn);
    },
    run: (ctx: unknown): void => {
      const api = deps.apiFor(ctx);
      const report = (error: unknown): void => {
        deps.warn(`动作 ${id} run: ${describeError(error)}`);
        api.toast(describeError(error), 'error');
      };
      try {
        const result = contribution.run(api);
        // `run` 允许返回 Promise：rejection 也必须落到 warn/toast，不能变成未处理拒绝。
        if (typeof (result as Promise<unknown> | undefined)?.then === 'function') {
          void (result as Promise<unknown>).catch(report);
        }
      } catch (error) {
        report(error);
      }
    },
  };
  if (contribution.icon !== undefined) desc['icon'] = iconRefOf(contribution.icon);
  if (contribution.order !== undefined) desc['order'] = contribution.order;
  if (contribution.align !== undefined) desc['align'] = contribution.align;
  if (contribution.mobile !== undefined) desc['mobile'] = contribution.mobile;

  const dispose = deps.seam.registerWidgetAction(desc);
  const replaced = contribution.replaces;
  if (replaced !== undefined) {
    if (deps.seam.setBuiltinVisible === undefined) {
      deps.warn(`动作 ${id}: 没有 setBuiltinVisible，无法接管内置 ${replaced}`);
    } else {
      try {
        deps.seam.setBuiltinVisible(replaced, false);
      } catch (error) {
        deps.warn(`动作 ${id} 隐藏内置 ${replaced}: ${describeError(error)}`);
      }
    }
  }
  return () => {
    if (replaced !== undefined && deps.seam.setBuiltinVisible !== undefined) {
      try {
        deps.seam.setBuiltinVisible(replaced, true);
      } catch (error) {
        deps.warn(`动作 ${id} 恢复内置 ${replaced}: ${describeError(error)}`);
      }
    }
    dispose();
  };
}

/**
 * 注册一个图标。
 * @param contribution - 插件描述符。
 * @param deps - seam / 诊断。
 */
export function applyIcon(
  contribution: ChartIconContribution,
  deps: { seam: IconSeam; warn(message: string): void },
): void {
  const id = iconIdOf(contribution.id);
  try {
    deps.seam.registerIcon(id, contribution.svg);
  } catch (error) {
    deps.warn(`图标 ${id}: ${describeError(error)}`);
  }
}
