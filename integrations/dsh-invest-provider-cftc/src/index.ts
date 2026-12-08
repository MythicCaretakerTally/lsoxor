/**
 * 宿主半入口：把 CFTC 的持仓报告注册进核心的微内核。
 *
 * 一个面：`ctx.invest.provideDatasets`。持仓报告是周频横截面，没有标的与周期轴，
 * 塞进 venue 会把「一张表」写成「一条序列」。
 *
 * @module dsh-invest-provider-cftc
 */

import type { InvestHostCtx } from 'dsh-invest';
import { cftcDatasets } from './host/datasets.ts';

/** 插件名（宿主 loader 诊断用）。 */
export const name = 'dsh-invest-provider-cftc';

/** 注册面是静态依赖：缺 `invest` 就装不了。 */
export const inject = ['invest'];

/**
 * 插件入口。
 * @param ctx - 宿主插件 context。
 */
export function apply(ctx: InvestHostCtx): void {
  ctx.effect(() => ctx.invest.provideDatasets(
    cftcDatasets().map((provider) => ({ ...provider, plugin: name })),
  ), 'cftc:datasets');
}
