// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 执行器界面：共用票据与卡片骨架，按本方场馆配置注册。
 *
 * @module dsh-invest-provider-sina/client/executor-ui
 */

import { registerProviderExecutorUi } from 'dsh-invest-executor-ui';

/** 注册本提供方的执行器界面。 */
export function registerSinaExecutorUi(ctx: { readonly effect?: (fn: () => () => void, label?: string) => void }): void {
  registerProviderExecutorUi(ctx, {
    patterns: ['sina.*'],
    effectLabel: 'sina:executor-ui',
    provider: 'sina',
    mark: '新',
    accent: '#d92d4a',
    name: (pluginId) => pluginId.endsWith('.etf') ? '新浪 ETF' : '新浪 A 股',
  });
}
