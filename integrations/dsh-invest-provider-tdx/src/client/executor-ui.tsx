// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 执行器界面：共用票据与卡片骨架，按本方场馆配置注册。
 *
 * @module dsh-invest-provider-tdx/client/executor-ui
 */

import { registerProviderExecutorUi } from 'dsh-invest-executor-ui';

/** 注册本提供方的执行器界面。 */
export function registerTdxExecutorUi(ctx: { readonly effect?: (fn: () => () => void, label?: string) => void }): void {
  registerProviderExecutorUi(ctx, {
    patterns: ['tdx'],
    effectLabel: 'tdx:executor-ui',
    provider: 'tdx',
    mark: '通',
    accent: '#2f6fce',
    name: "通达信",
  });
}
