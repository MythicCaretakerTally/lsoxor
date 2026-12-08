// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 执行器界面：共用票据与卡片骨架，按本方场馆配置注册。
 *
 * @module dsh-invest-provider-tushare/client/executor-ui
 */

import { registerProviderExecutorUi } from 'dsh-invest-executor-ui';

/** 注册本提供方的执行器界面。 */
export function registerTushareExecutorUi(ctx: { readonly effect?: (fn: () => () => void, label?: string) => void }): void {
  registerProviderExecutorUi(ctx, {
    patterns: ['tushare.*'],
    effectLabel: 'tushare:executor-ui',
    provider: 'tushare',
    mark: 'T',
    accent: '#6366f1',
    name: (pluginId) => pluginId.includes('.sh.') ? 'TuShare 沪市' : pluginId.includes('.sz.') ? 'TuShare 深市' : pluginId.includes('.bj.') ? 'TuShare 北交所' : 'TuShare',
  });
}
