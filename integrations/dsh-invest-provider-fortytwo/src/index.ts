// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主半入口：把 42.space 事件结果代币注册进核心的微内核。
 *
 * 一份 manifest、五个切面（同一个 `ctx.effect`，撤就整批撤）：
 *  · `catalog` —— 活跃市场 × outcome（`address.tokenId`）
 *  · `history` —— USDT 价格 K 线（原生桶 `1s/10s/1m/3m/30m/2h/6h/12h/1d`）
 *  · `quote`   —— 按 token 的当前价格（同一市场最多 50 个一批）
 *  · `detail`  —— 简况：问题、全部结果、价格、payout、结算时间
 *  · `execution` —— 本地模拟盘，只盯市，不自动兑付
 *
 * @module dsh-invest-provider-fortytwo
 */

import type { InvestHostCtx } from 'dsh-invest';
import { LOG_PREFIX, PLUGIN_NAME } from './shared/descriptor.ts';
import { fortytwoManifests } from './shared/manifest.ts';

export { fortytwoManifests } from './shared/manifest.ts';
export type { FortytwoManifestOptions } from './shared/manifest.ts';

function logOf(ctx: unknown, name: string): { warn(message: string): void; info(message: string): void } {
  const source = (ctx as { logger?: unknown } | undefined)?.logger;
  let named: { warn?(message: string): void; info?(message: string): void } | undefined;
  if (typeof source === 'function') {
    try {
      named = (source as (n?: string) => { warn?(message: string): void; info?(message: string): void })(name);
    } catch {
      named = undefined;
    }
  }
  return {
    warn: (message) => { if (named?.warn) named.warn(message); else console.warn(`${LOG_PREFIX} ${message}`); },
    info: (message) => { if (named?.info) named.info(message); else console.info(`${LOG_PREFIX} ${message}`); },
  };
}

/** 插件名（宿主 loader 诊断用）。 */
export const name = PLUGIN_NAME;

/** 静态注入只有注册面 `invest`。 */
export const inject = ['invest'];

/**
 * 插件入口。
 * @param ctx - 宿主插件 context。
 */
export function apply(ctx: InvestHostCtx): void {
  const log = logOf(ctx, PLUGIN_NAME);
  ctx.effect(
    () => ctx.invest.provideVenues(
      fortytwoManifests({ warn: (message) => log.warn(message) })
        .map((manifest) => ({ ...manifest, plugin: PLUGIN_NAME })),
    ),
    'fortytwo:venues',
  );
  log.info('数据源 fortytwo（42.space）已注册（事件结果代币：目录 / 价格 K 线 / 报价 / 简况 / 本地模拟盘）');
}
