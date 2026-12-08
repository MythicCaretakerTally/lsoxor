// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主半入口:把 Polymarket 预测市场注册进核心的微内核。
 *
 * 一份 manifest、六个切面:
 *  · `catalog`  —— 按 24h 成交额排序的活跃市场(事件 → 市场 → outcome)
 *  · `history`  —— outcome 的 0–1 概率 K 线(1h / 4h / 1d / 1w / 1M)
 *  · `snapshot` —— 自选用的最新概率与 24h 涨跌
 *  · `detail`   —— 简况:问题、全部 outcome 的概率、结算时间与结算规则
 *  · `execution` —— 本地 paper + 原生 CLOB live(钱包签名 + L2 API 凭据)
 *  · `stream` / `lake` / `quote` —— CLOB 盘口 / 成交推送、回填与批量报价
 *
 * 本模块**不** value-import 核心,也不被核心 import —— 两侧只共享类型契约。
 *
 * @module dsh-invest-provider-polymarket
 */

import type { CredentialStoreFactory, InvestHostCtx } from 'dsh-invest';
import { LOG_PREFIX, PLUGIN_NAME } from './shared/descriptor.ts';
import { polymarketManifests } from './shared/manifest.ts';

export { polymarketManifests } from './shared/manifest.ts';
export type { PolymarketManifestOptions } from './shared/manifest.ts';

/** 本次 apply 的 logger;宿主没提供时退回 console 后备。 */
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

/** 插件名(宿主 loader 诊断用)。 */
export const name = PLUGIN_NAME;

/** 静态注入注册面;核心不在时保持 pending,而不是降级成一个空插件。 */
export const inject = ['invest'];

/**
 * 在 `ctx.effect` 里注册;effect 在回调之后抛错时显式撤销,避免注册活过插件生命周期。
 * @param ctx - 宿主 context(只需要 effect)。
 * @param label - effect 的诊断名。
 * @param register - 实际注册;返回值就是它的 disposer。
 */
function registerVenueEffect(
  ctx: { effect(callback: () => (() => void) | void, label: string): unknown },
  label: string,
  register: () => (() => void) | undefined,
): void {
  let dispose: (() => void) | undefined;
  try {
    ctx.effect(() => {
      dispose = register();
      return dispose;
    }, label);
  } catch (error) {
    if (typeof dispose === 'function') dispose();
    throw error;
  }
}

/**
 * 插件入口。
 * @param ctx - 宿主插件 context。
 */
export function apply(ctx: InvestHostCtx): void {
  const log = logOf(ctx, PLUGIN_NAME);
  const credentialStore: CredentialStoreFactory | undefined = typeof ctx.invest.credentialStore === 'function'
    ? (options) => ctx.invest.credentialStore!(options)
    : undefined;
  registerVenueEffect(ctx, 'polymarket:venues', () => ctx.invest.provideVenues(
    polymarketManifests({
      warn: (message) => log.warn(message),
      ...(credentialStore === undefined ? {} : { credentialStore }),
    })
      .map((manifest) => ({ ...manifest, plugin: PLUGIN_NAME })),
  ));
  log.info('数据源 polymarket 已注册(预测市场:目录 / 概率 K 线 / 快照 / 简况;paper + 原生 CLOB live)');
}
