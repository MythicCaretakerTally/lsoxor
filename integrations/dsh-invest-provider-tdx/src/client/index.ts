// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 浏览器半入口：注册本提供方的执行器界面。
 */
import { registerTdxExecutorUi } from './executor-ui.tsx';

export const name = 'dsh-invest-provider-tdx';

export function apply(ctx: { readonly effect?: (fn: () => () => void, label?: string) => void }): void {
  registerTdxExecutorUi(ctx);
}
