/**
 * 执行器界面：共用票据与卡片骨架，按本方场馆配置注册。
 *
 * @module dsh-invest-provider-klineshare/client/executor-ui
 */

import { registerProviderExecutorUi } from 'dsh-invest-executor-ui';

/** 注册本提供方的执行器界面。 */
export function registerKlineshareExecutorUi(ctx: { readonly effect?: (fn: () => () => void, label?: string) => void }): void {
  registerProviderExecutorUi(ctx, {
    patterns: ['klineshare'],
    effectLabel: 'klineshare:executor-ui',
    provider: 'klineshare',
    mark: 'K',
    accent: '#d97706',
    name: "K线分享",
  });
}
