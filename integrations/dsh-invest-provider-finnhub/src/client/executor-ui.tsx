// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 执行器界面：共用票据与卡片骨架，按本方场馆配置注册。
 *
 * @module dsh-invest-provider-finnhub/client/executor-ui
 */

import { registerProviderExecutorUi } from 'dsh-invest-executor-ui';

/** 注册本提供方的执行器界面。 */
export function registerFinnhubExecutorUi(ctx: { readonly effect?: (fn: () => () => void, label?: string) => void }): void {
  registerProviderExecutorUi(ctx, {
    patterns: ['finnhub', 'finnhub.*'],
    effectLabel: 'finnhub:executor-ui',
    provider: 'finnhub',
    mark: 'F',
    accent: '#22b573',
    name: (pluginId) => pluginId === 'finnhub.crypto' ? 'Finnhub 加密' : pluginId === 'finnhub.forex' ? 'Finnhub 外汇' : 'Finnhub',
  });
}
