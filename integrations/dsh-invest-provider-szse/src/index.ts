// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主半入口：把深交所 ETF 行情注册进核心的注册面。
 *
 * 一个面：`ctx.invest.provideVenues` —— 一份 manifest（catalog + history）。
 * 本模块只 import type，不 value-import 核心；核心不认识深交所。
 *
 * @module dsh-invest-provider-szse
 */

import type { InvestHostCtx } from 'dsh-invest';
import { szseDatasets } from './host/datasets.ts';
import { szseManifests } from './shared/manifest.ts';

/** 插件名(宿主 loader 诊断用)。 */
export const name = 'dsh-invest-provider-szse';

/** 本次 apply 的诊断出口;宿主没提供 logger 时退回 console 后备。 */
function warnOf(ctx: unknown): (message: string) => void {
  const source = (ctx as { logger?: unknown } | undefined)?.logger;
  let named: { warn?(message: string): void } | undefined;
  if (typeof source === 'function') {
    try {
      named = (source as (n?: string) => { warn?(message: string): void })(name);
    } catch {
      named = undefined;
    }
  }
  return (message) => {
    if (named?.warn) named.warn(message);
    else console.warn(`[${name}] ${message}`);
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

/** 静态注入注册面；核心不在时保持 pending，而不是降级成一个空插件。 */
export const inject = ['invest'];

/**
 * 插件入口。
 * @param ctx - 宿主插件 context。
 */
export function apply(ctx: InvestHostCtx): void {
  const warn = warnOf(ctx);
  registerVenueEffect(ctx, 'szse:venues', () => ctx.invest.provideVenues(
    szseManifests({ warn }).map((manifest) => ({ ...manifest, plugin: name })),
  ));

  // ETF 份额是横截面数据，走独立的 dataset 注册面；老宿主没有它就少这一块。
  ctx.effect(() => {
    if (typeof ctx.invest.provideDatasets !== 'function') return undefined;
    return ctx.invest.provideDatasets(
      szseDatasets().map((provider) => ({ ...provider, plugin: name })),
    );
  }, 'szse:datasets');
}
