/**
 * 宿主半入口：把 BIS 的四个宏观序列注册进核心的微内核。
 *
 * 一个面：`ctx.invest.provideDatasets`。宏观序列没有标的与周期轴，塞进 venue 会把
 * 「一条统计序列」写成「一条可交易序列」。
 *
 * @module dsh-invest-provider-bis
 */

import type { InvestHostCtx } from 'dsh-invest';
import { bisDatasets } from './host/datasets.ts';

/** 插件名（宿主 loader 诊断用）。 */
export const name = 'dsh-invest-provider-bis';

/** 注册面是静态依赖：缺 `invest` 就装不了。 */
export const inject = ['invest'];

/**
 * 插件入口。
 * @param ctx - 宿主插件 context。
 */
export function apply(ctx: InvestHostCtx): void {
  ctx.effect(() => ctx.invest.provideDatasets(
    bisDatasets().map((provider) => ({ ...provider, plugin: name })),
  ), 'bis:datasets');
}
