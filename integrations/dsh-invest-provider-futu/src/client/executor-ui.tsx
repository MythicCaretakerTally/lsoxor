// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 执行器界面：共用票据与卡片骨架，按本方场馆配置注册。
 *
 * @module dsh-invest-provider-futu/client/executor-ui
 */

import { registerProviderExecutorUi } from 'dsh-invest-executor-ui';

/** 注册本提供方的执行器界面。 */
export function registerFutuExecutorUi(ctx: { readonly effect?: (fn: () => () => void, label?: string) => void }): void {
  registerProviderExecutorUi(ctx, {
    patterns: ['futu', 'futu.*'],
    effectLabel: 'futu:executor-ui',
    provider: 'futu',
    mark: '富',
    accent: '#f08c3a',
    name: (pluginId) => { const part = pluginId.split('.').at(-1); return part === 'hk' ? '富途港股' : part === 'us' ? '富途美股' : part === 'sh' ? '富途沪市' : part === 'sz' ? '富途深市' : '富途'; },
  });
}
