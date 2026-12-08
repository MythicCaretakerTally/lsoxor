// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主半入口：把 Kalshi 预测市场注册进核心的微内核。
 *
 * 一份 manifest、六个切面（同一个 `ctx.effect`，撤就整批撤）：
 *  · `catalog` —— 活跃、非组合市场（ticker + 问题 · 合约）
 *  · `history` —— 0–1 概率 K 线（1h 原生，1d 本地聚合）
 *  · `quote`   —— 按 ticker 的批量报价（买一 / 卖一 / 最近成交）
 *  · `detail`  —— 简况：结算规则、结算时间、行权价
 *  · `stream` —— 公开 YES 盘口与逐笔成交
 *  · `execution` —— 本地模拟盘（paper）+ Kalshi demo/live 原生执行器
 *
 * 本模块**不** value-import 核心，也不被核心 import —— 两侧只共享类型契约。
 *
 * @module dsh-invest-provider-kalshi
 */

import type { CredentialStoreFactory, InvestHostCtx } from 'dsh-invest';
import { LOG_PREFIX, PLUGIN_NAME } from './shared/descriptor.ts';
import { kalshiManifests } from './shared/manifest.ts';
import { kalshiExecutionFacet } from './host/execution.ts';

export { kalshiManifests } from './shared/manifest.ts';
export type { KalshiManifestOptions } from './shared/manifest.ts';
export { kalshiExecutionFacet } from './host/execution.ts';
export { createKalshiExecutor } from './host/executor.ts';
export { createKalshiExchange } from './host/exchange.ts';

/** 本次 apply 的 logger；宿主没提供时退回 console 后备。 */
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

/** 静态注入只有注册面 `invest`；其它服务一律动态注入。 */
export const inject = ['invest'];

/**
 * 插件入口。
 * @param ctx - 宿主插件 context。
 */
export function apply(ctx: InvestHostCtx): void {
  const log = logOf(ctx, PLUGIN_NAME);
  // 宿主有 provider 凭据面就用它（记录 + 官方凭据域 + 环境兜底）；没有时切面里的
  // 执行器仍会直接读 live / demo 两组环境变量。
  const credentialStore: CredentialStoreFactory | undefined = typeof ctx.invest.credentialStore === 'function'
    ? (options) => ctx.invest.credentialStore(options)
    : undefined;
  const execution = kalshiExecutionFacet(credentialStore);
  // manifest 自己带 plugin；这里仍按包名补一次，避免以后漏改一处就失去归属。
  ctx.effect(
    () => ctx.invest.provideVenues(
      kalshiManifests({ warn: (message) => log.warn(message), execution })
        .map((manifest) => ({ ...manifest, plugin: PLUGIN_NAME })),
    ),
    'kalshi:venues',
  );
  log.info('数据源 kalshi 已注册（预测市场：目录 / 概率 K 线 / 批量报价 / 简况 / 盘口和逐笔 / paper · testnet · live 执行器）');
}
