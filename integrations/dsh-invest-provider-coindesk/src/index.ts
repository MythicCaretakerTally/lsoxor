// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主半入口:把 CoinDesk 的通用加密资讯注册进核心的微内核。
 *
 * 本包只有一面:`detail 切面`(详情面板的 `news` tab),登记为 detail-only
 * manifest `coindesk`(投影成 `coindesk:detail`)。它不注册行情 venue、不注册
 * 湖驱动、也不需要浏览器半 —— CoinDesk 只提供新闻。
 *
 * 本模块**不** value-import 核心,也不被核心 import —— 两侧只共享类型契约。
 * 缺了这个包,加密标的的资讯会由 Binance 公告 / The Block 提供;装上它之后,
 * 命中 CoinDesk 标题的币种会先显示 CoinDesk 的新闻。
 *
 * @module dsh-invest-provider-coindesk
 */

import type { InvestHostCtx } from 'dsh-invest';
import { LOG_PREFIX, PLUGIN_NAME } from './shared/descriptor.ts';
import { coindeskManifest } from './shared/manifest.ts';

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

/** 只依赖投资注册面。 */
export const inject = ['invest'];

/**
 * 插件入口。
 *
 * 详情 provider 动态注入、缺席只告警:宿主没有 `detail 切面` 时插件仍然装得
 * 上,只是不贡献资讯。
 * @param ctx - 宿主插件 context。
 */
export function apply(ctx: InvestHostCtx): void {
  const log = logOf(ctx, 'dsh-invest-provider-coindesk');
  const manifest = coindeskManifest();
  try {
    registerVenueEffect(ctx, 'coindesk:detail', () => ctx.invest.provideVenue({ ...manifest, plugin: PLUGIN_NAME }));
  } catch (error) {
    log.warn(`${LOG_PREFIX} 详情切面注册失败:${error instanceof Error ? error.message : String(error)}`);
  }
}
