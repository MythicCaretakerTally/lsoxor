/**
 * 执行器界面：共用票据与卡片骨架，按本方场馆配置注册。
 *
 * @module dsh-invest-provider-tencent-finance/client/executor-ui
 */

import { registerProviderExecutorUi } from 'dsh-invest-executor-ui';

/** 注册本提供方的执行器界面。 */
export function registerTencentExecutorUi(ctx: { readonly effect?: (fn: () => () => void, label?: string) => void }): void {
  registerProviderExecutorUi(ctx, {
    patterns: ['tencent', 'tencent.*'],
    effectLabel: 'tencent-finance:executor-ui',
    provider: 'tencent',
    mark: '腾',
    accent: '#1d7ff0',
    name: (pluginId) => pluginId.endsWith('.hk') ? '腾讯港股' : pluginId.endsWith('.sh') ? '腾讯沪市' : pluginId.endsWith('.sz') ? '腾讯深市' : pluginId.endsWith('.bj') ? '腾讯北交所' : '腾讯',
  });
}
