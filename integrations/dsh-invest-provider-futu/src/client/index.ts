/**
 * 浏览器半入口：注册本提供方的执行器界面。
 */
import { registerFutuExecutorUi } from './executor-ui.tsx';

export const name = 'dsh-invest-provider-futu';

export function apply(ctx: { readonly effect?: (fn: () => () => void, label?: string) => void }): void {
  registerFutuExecutorUi(ctx);
}
