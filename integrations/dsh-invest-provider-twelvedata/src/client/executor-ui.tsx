// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 执行器界面：共用票据与卡片骨架，按本方场馆配置注册。
 *
 * @module dsh-invest-provider-twelvedata/client/executor-ui
 */

import { registerProviderExecutorUi } from 'dsh-invest-executor-ui';

/** 注册本提供方的执行器界面。 */
export function registerTwelveDataExecutorUi(ctx: { readonly effect?: (fn: () => () => void, label?: string) => void }): void {
  registerProviderExecutorUi(ctx, {
    patterns: ['twelvedata', 'twelvedata.*'],
    effectLabel: 'twelvedata:executor-ui',
    provider: 'twelvedata',
    mark: '12',
    accent: '#f59e0b',
    name: (pluginId) => pluginId === 'twelvedata.fx' ? 'Twelve Data 外汇' : 'Twelve Data',
  });
}
