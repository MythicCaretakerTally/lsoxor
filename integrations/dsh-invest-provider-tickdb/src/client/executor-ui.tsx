/**
 * 执行器界面：共用票据与卡片骨架，按本方场馆配置注册。
 *
 * @module dsh-invest-provider-tickdb/client/executor-ui
 */

import { registerProviderExecutorUi } from 'dsh-invest-executor-ui';

/** 注册本提供方的执行器界面。 */
export function registerTickdbExecutorUi(ctx: { readonly effect?: (fn: () => () => void, label?: string) => void }): void {
  registerProviderExecutorUi(ctx, {
    patterns: ['tickdb'],
    effectLabel: 'tickdb:executor-ui',
    provider: 'tickdb',
    mark: 'T',
    accent: '#0ea5e9',
    name: "TickDB",
  });
}
