// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主半入口：把 OpenFIGI 的标识映射注册进核心的微内核。
 *
 * 一个面：`ctx.invest.provideDatasets`。映射是「一个标识进、一串候选出」的查询，
 * 没有标的与周期轴，塞进 venue 会把一次查询写成一条序列。
 *
 * @module dsh-invest-provider-openfigi
 */

import type { InvestHostCtx } from 'dsh-invest';
import { openfigiDatasets } from './host/datasets.ts';

/** 插件名（宿主 loader 诊断用）。 */
export const name = 'dsh-invest-provider-openfigi';

/** 注册面是静态依赖：缺 `invest` 就装不了。 */
export const inject = ['invest'];

/**
 * 插件入口。
 * @param ctx - 宿主插件 context。
 */
export function apply(ctx: InvestHostCtx): void {
  ctx.effect(() => ctx.invest.provideDatasets(
    openfigiDatasets().map((provider) => ({ ...provider, plugin: name })),
  ), 'openfigi:datasets');
}
