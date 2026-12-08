// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 执行器界面：共用票据与卡片骨架，按本方场馆配置注册。
 *
 * @module dsh-invest-provider-tiingo/client/executor-ui
 */

import { registerProviderExecutorUi } from 'dsh-invest-executor-ui';

/** 注册本提供方的执行器界面。 */
export function registerTiingoExecutorUi(ctx: { readonly effect?: (fn: () => () => void, label?: string) => void }): void {
  registerProviderExecutorUi(ctx, {
    patterns: ['tiingo', 'tiingo.*'],
    effectLabel: 'tiingo:executor-ui',
    provider: 'tiingo',
    mark: 'T',
    accent: '#10b981',
    name: (pluginId) => pluginId === 'tiingo.fx' ? 'Tiingo 外汇' : 'Tiingo',
  });
}
