/**
 * 宿主半入口：把国家统计局的采购经理指数注册进核心的微内核。
 *
 * 一个面：`ctx.invest.provideDatasets`。PMI 是月频横截面，没有标的与周期轴；
 * 只读「数据发布」栏目里的 HTML 文章，没有 API Key。
 *
 * @module dsh-invest-provider-nbs
 */

import type { InvestHostCtx } from 'dsh-invest';
import { nbsDatasets } from './host/datasets.ts';

/** 插件名（宿主 loader 诊断用）。 */
export const name = 'dsh-invest-provider-nbs';

/** 注册面是静态依赖：缺 `invest` 就装不了。 */
export const inject = ['invest'];

/**
 * 插件入口。
 * @param ctx - 宿主插件 context。
 */
export function apply(ctx: InvestHostCtx): void {
  ctx.effect(() => ctx.invest.provideDatasets(
    nbsDatasets().map((provider) => ({ ...provider, plugin: name })),
  ), 'nbs:datasets');
}
