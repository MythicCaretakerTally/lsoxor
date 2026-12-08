/**
 * 执行器界面：共用票据与卡片骨架，按本方场馆配置注册。
 *
 * @module dsh-invest-provider-jpx/client/executor-ui
 */

import { registerProviderExecutorUi } from 'dsh-invest-executor-ui';

/** 注册本提供方的执行器界面。 */
export function registerJpxExecutorUi(ctx: { readonly effect?: (fn: () => () => void, label?: string) => void }): void {
  registerProviderExecutorUi(ctx, {
    patterns: ['jpx'],
    effectLabel: 'jpx:executor-ui',
    provider: 'jpx',
    mark: 'J',
    accent: '#2b6cb0',
    name: "JPX",
  });
}
