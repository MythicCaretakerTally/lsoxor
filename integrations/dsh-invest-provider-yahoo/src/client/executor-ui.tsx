// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 执行器界面：共用票据与卡片骨架，按本方场馆配置注册。
 *
 * @module dsh-invest-provider-yahoo/client/executor-ui
 */

import { registerProviderExecutorUi } from 'dsh-invest-executor-ui';

/** 注册本提供方的执行器界面。 */
export function registerYahooExecutorUi(ctx: { readonly effect?: (fn: () => () => void, label?: string) => void }): void {
  registerProviderExecutorUi(ctx, {
    patterns: ['yahoo.*'],
    effectLabel: 'yahoo:executor-ui',
    provider: 'yahoo',
    mark: 'Y',
    accent: '#7e22ce',
    name: (pluginId) => { const part = pluginId.split('.').at(-1); return part === 'us' ? 'Yahoo 美股' : part === 'hk' ? 'Yahoo 港股' : part === 'cn' ? 'Yahoo A 股' : part === 'jp' ? 'Yahoo 日股' : part === 'kr' ? 'Yahoo 韩股' : part === 'tw' ? 'Yahoo 台股' : part === 'in' ? 'Yahoo 印度股' : 'Yahoo Finance'; },
  });
}
