// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主半入口：把 DexScreener 的交易对搜索注册进核心的微内核。
 *
 * 一个面：`ctx.invest.provideDatasets`。搜索结果是一次横截面快照（关键词进、交易对出），
 * 没有标的与周期轴，塞进 venue 会把「一次搜索」写成「一条序列」。
 *
 * @module dsh-invest-provider-dexscreener
 */

import type { InvestHostCtx } from 'dsh-invest';
import { dexscreenerDatasets } from './host/datasets.ts';

/** 插件名（宿主 loader 诊断用）。 */
export const name = 'dsh-invest-provider-dexscreener';

/** 注册面是静态依赖：缺 `invest` 就装不了。 */
export const inject = ['invest'];

/**
 * 插件入口。
 * @param ctx - 宿主插件 context。
 */
export function apply(ctx: InvestHostCtx): void {
  ctx.effect(() => ctx.invest.provideDatasets(
    dexscreenerDatasets().map((provider) => ({ ...provider, plugin: name })),
  ), 'dexscreener:datasets');
}
