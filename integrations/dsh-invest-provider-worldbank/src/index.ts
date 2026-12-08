// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主半入口：把 World Bank 的 Pink Sheet 商品月度价注册进核心的微内核。
 *
 * 一个面：`ctx.invest.provideDatasets`。月度价是「一张表 = 一个横截面」，没有标的与
 * 周期轴；塞进 venue 会把「70 个品种」写成 70 条可交易序列。
 *
 * @module dsh-invest-provider-worldbank
 */

import type { InvestHostCtx } from 'dsh-invest';
import { worldbankDatasets } from './host/datasets.ts';

/** 插件名（宿主 loader 诊断用）。 */
export const name = 'dsh-invest-provider-worldbank';

/** 注册面是静态依赖：缺 `invest` 就装不了。 */
export const inject = ['invest'];

/**
 * 插件入口。
 * @param ctx - 宿主插件 context。
 */
export function apply(ctx: InvestHostCtx): void {
  ctx.effect(() => ctx.invest.provideDatasets(
    worldbankDatasets().map((provider) => ({ ...provider, plugin: name })),
  ), 'worldbank:datasets');
}
