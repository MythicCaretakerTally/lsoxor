// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主半入口：把 DeFiLlama 的三个 dataset 注册进核心的微内核。
 *
 * 一个面：`ctx.invest.provideDatasets`。TVL 与稳定币都是横截面/序列，没有标的与
 * 周期轴，塞进 venue 会把它写成一条可交易序列。
 *
 * @module dsh-invest-provider-defillama
 */

import type { InvestHostCtx } from 'dsh-invest';
import { defillamaDatasets } from './host/datasets.ts';

/** 插件名（宿主 loader 诊断用）。 */
export const name = 'dsh-invest-provider-defillama';

/** 注册面是静态依赖：缺 `invest` 就装不了。 */
export const inject = ['invest'];

/**
 * 插件入口。
 * @param ctx - 宿主插件 context。
 */
export function apply(ctx: InvestHostCtx): void {
  ctx.effect(() => ctx.invest.provideDatasets(
    defillamaDatasets().map((provider) => ({ ...provider, plugin: name })),
  ), 'defillama:datasets');
}
