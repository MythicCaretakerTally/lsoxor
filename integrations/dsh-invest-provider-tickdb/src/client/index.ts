/**
 * 浏览器半入口：注册本提供方的执行器界面。
 */
import { registerTickdbExecutorUi } from './executor-ui.tsx';

export const name = 'dsh-invest-provider-tickdb';

export function apply(ctx: { readonly effect?: (fn: () => () => void, label?: string) => void }): void {
  registerTickdbExecutorUi(ctx);
}
