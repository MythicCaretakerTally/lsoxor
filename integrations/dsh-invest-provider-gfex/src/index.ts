/**
 * 宿主半入口：把广期所的两个横截面数据面注册进核心的微内核。
 *
 * 一个面：`ctx.invest.provideDatasets`。期货日行情 / 商品期权日行情都是「某交易日的
 * 一张表」，没有标的与周期轴；单合约的序列留给图表侧的 venue，不在这里。
 *
 * 只走上游官网「数据」栏目的公开接口，没有 API Key、没有网页抓取。
 *
 * @module dsh-invest-provider-gfex
 */

import type { InvestHostCtx } from 'dsh-invest';
import { gfexDatasets } from './host/datasets.ts';

/** 插件名（宿主 loader 诊断用）。 */
export const name = 'dsh-invest-provider-gfex';

/** 注册面是静态依赖：缺 `invest` 就装不了。 */
export const inject = ['invest'];

/**
 * 插件入口。
 * @param ctx - 宿主插件 context。
 */
export function apply(ctx: InvestHostCtx): void {
  ctx.effect(() => ctx.invest.provideDatasets(
    gfexDatasets().map((provider) => ({ ...provider, plugin: name })),
  ), 'gfex:datasets');
}
