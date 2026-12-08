// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主半入口：把巨潮资讯的上市公司公告注册进核心的微内核。
 *
 * 一个面：`ctx.invest.provideVenues` —— detail-only manifest 的 `announcements`
 * 切面。注册随 provider fiber 撤销。
 *
 * @module dsh-invest-provider-cninfo
 */

import type { InvestHostCtx } from 'dsh-invest';
import { cninfoDatasets } from './host/datasets.ts';
import { cninfoManifest } from './shared/manifest.ts';

/** 插件名（宿主 loader 诊断用）。 */
export const name = 'dsh-invest-provider-cninfo';

/** 注册面是静态依赖：缺 `invest` 就装不了。 */
export const inject = ['invest'];

/**
 * 插件入口。
 * @param ctx - 宿主插件 context。
 */
export function apply(ctx: InvestHostCtx): void {
  ctx.effect(() => ctx.invest.provideVenues(
    [cninfoManifest()].map((manifest) => ({ ...manifest, plugin: name })),
  ), 'cninfo:venues');
  ctx.effect(() => {
    if (typeof ctx.invest.provideDatasets !== 'function') return undefined;
    return ctx.invest.provideDatasets(
      cninfoDatasets().map((provider) => ({ ...provider, plugin: name })),
    );
  }, 'cninfo:datasets');
}
