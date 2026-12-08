// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 执行器界面：共用票据与卡片骨架，按本方场馆配置注册。
 *
 * @module dsh-invest-provider-polymarket/client/executor-ui
 */

import { registerProviderExecutorUi } from 'dsh-invest-executor-ui';

/** 注册本提供方的执行器界面。 */
export function registerPolymarketExecutorUi(ctx: { readonly effect?: (fn: () => () => void, label?: string) => void }): void {
  registerProviderExecutorUi(ctx, {
    patterns: ['polymarket'],
    effectLabel: 'polymarket:executor-ui',
    provider: 'polymarket',
    mark: 'P',
    accent: '#4c6ef5',
    name: "Polymarket",
  });
}
