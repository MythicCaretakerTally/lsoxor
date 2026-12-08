/**
 * 宿主半入口：把 Alternative.me 的恐慌贪婪指数注册进核心的微内核。
 *
 * 一个面：`ctx.invest.provideDatasets`。情绪指数是一条统计序列，没有标的与周期轴，
 * 塞进 venue 会把「一个读数」写成「一条可交易序列」。
 *
 * @module dsh-invest-provider-alternative-me
 */

import type { InvestHostCtx } from 'dsh-invest';
import { alternativeMeDatasets } from './host/datasets.ts';

/** 插件名（宿主 loader 诊断用）。 */
export const name = 'dsh-invest-provider-alternative-me';

/** 注册面是静态依赖：缺 `invest` 就装不了。 */
export const inject = ['invest'];

/**
 * 插件入口。
 * @param ctx - 宿主插件 context。
 */
export function apply(ctx: InvestHostCtx): void {
  ctx.effect(() => ctx.invest.provideDatasets(
    alternativeMeDatasets().map((provider) => ({ ...provider, plugin: name })),
  ), 'alternative-me:datasets');
}
