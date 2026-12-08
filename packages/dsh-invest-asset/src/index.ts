/**
 * host 半入口(最小):导出 `Config` 与 `apply`。
 *
 * 资产页的数据来自核心的组合订阅 `ctx.invest.portfolios`(账户 + 策略切片),
 * 浏览器半只消费这一条推送面。所以 host 半**不注册路由、不碰凭据、不写文件**:
 * 它只承载入口偏好,并保证卸载时清干净。
 *
 * 不注册 `asset.*` 宿主动作:核心已经有 `portfolio.list` / `portfolio.status`,
 * 再注册一套同名能力只会让 agent 在两张表里看到同一个东西。
 *
 * @module dsh-invest-asset
 */

import { resolvePrefs, type AssetPrefs, type ConfigInput } from './config.ts';

export { Config } from './config.ts';

/** 插件名(宿主 loader 诊断用)。 */
export const name = 'dsh-invest-asset';

/** host 半的 ctx 最小切面。 */
export interface HostCtx {
  effect(fn: () => (() => void) | void, label?: string): void;
}

/**
 * 插件入口。
 * @param ctx - 宿主上下文。
 * @param config - loader 行 `config:`。
 */
export function apply(ctx: HostCtx, config?: ConfigInput): void {
  const prefs: AssetPrefs = resolvePrefs(config);
  // effect 先立住「卸载时清干净」的形状;host 半目前只持有偏好。
  ctx.effect(() => () => {
    void prefs;
  }, 'dsh-invest-asset: lifecycle');
}
