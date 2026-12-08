// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主半入口:把 The Block 的加密资讯注册进核心的微内核。
 *
 * 只面向一个面:
 *
 *  · `detail 切面` —— detail-only manifest `theblock`(投影成
 *    `theblock:detail`),提供标的详情的 `news`。它没有市场轴,所以 `markets` 为空。
 *
 * 本模块**不** value-import 核心,也不被核心 import —— 两侧只共享类型契约。
 * 核心不认识 The Block;缺了这个包,详情面板的资讯 tab 只会显示其它 provider
 * (如 Binance 公告)或空态。
 *
 * 没有 API Key、没有配置项、没有浏览器半。
 *
 * @module dsh-invest-provider-theblock
 */

import type { InvestHostCtx } from 'dsh-invest';
import { LOG_PREFIX, PLUGIN_NAME } from './shared/descriptor.ts';
import { theblockManifest } from './shared/manifest.ts';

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
    warn: (message) => { if (named?.warn) named.warn(message); else console.warn(`[${name}] ${message}`); },
    info: (message) => { if (named?.info) named.info(message); else console.info(`[${name}] ${message}`); },
  };
}

export { theBlockNewsProvider } from './host/detail.ts';
export type { ParsedTheBlockNews, TheBlockDetailOptions } from './host/detail.ts';
export { parseRssItems, plainText, decodeEntities } from './host/rss.ts';
export type { RssItem } from './host/rss.ts';
export { baseAssetOf, cryptoPairOf, isCryptoVenue, titleMatches } from './host/symbol.ts';
export {
  DEFAULT_LIMIT,
  DETAIL_LABEL,
  LOG_PREFIX,
  MAX_LIMIT,
  NEWS_SOURCE,
  PLUGIN_NAME,
  PRIORITY,
  RSS_URL,
  VENUE_DESCRIPTION,
  VENUE_ID,
} from './shared/descriptor.ts';
export { theblockManifest } from './shared/manifest.ts';

/**
 * 在 `ctx.effect` 里注册；effect 在回调之后抛错时显式撤销，避免注册活过插件生命周期。
 * @param ctx - 宿主 context（只需要 effect）。
 * @param label - effect 的诊断名。
 * @param register - 实际注册；返回值就是它的 disposer。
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

/** 插件名(宿主 loader 诊断用)。 */
export const name = PLUGIN_NAME;

/**
 * 插件入口。
 *
 * 服务缺席/形状不符/重复注册都只告警:这是一个可选的资讯源,它失败不该把宿主
 * 启动链拖下去。
 * @param ctx - 宿主插件 context。
 */
export const inject = ['invest'];

export function apply(ctx: InvestHostCtx): void {
  const log = logOf(ctx, 'dsh-invest-provider-theblock');
  const manifest = theblockManifest();
  try {
    registerVenueEffect(ctx, 'theblock:detail', () => ctx.invest.provideVenue({ ...manifest, plugin: PLUGIN_NAME }));
  } catch (error) {
    log.warn(`${LOG_PREFIX} 详情切面注册失败:${error instanceof Error ? error.message : String(error)}`);
  }
}
