// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 浏览器半入口：注册本提供方的执行器界面。
 */
import { registerYahooExecutorUi } from './executor-ui.tsx';

export const name = 'dsh-invest-provider-yahoo';

export function apply(ctx: { readonly effect?: (fn: () => () => void, label?: string) => void }): void {
  registerYahooExecutorUi(ctx);
}
