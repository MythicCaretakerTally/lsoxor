// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主半入口：把上金所的现货日线注册进核心的微内核。
 *
 * 一个面：`ctx.invest.provideDatasets`。`sge:spot` 是「日期 → 四个价格」的表，
 * `instrument` 是参数而不是标的轴，所以不注册 venue。
 *
 * @module dsh-invest-provider-sge
 */

import type { InvestHostCtx } from 'dsh-invest';
import { sgeDatasets } from './host/datasets.ts';

/** 插件名（宿主 loader 诊断用）。 */
export const name = 'dsh-invest-provider-sge';

/** 注册面是静态依赖：缺 `invest` 就装不了。 */
export const inject = ['invest'];

/**
 * 插件入口。
 * @param ctx - 宿主插件 context。
 */
export function apply(ctx: InvestHostCtx): void {
  ctx.effect(() => ctx.invest.provideDatasets(
    sgeDatasets().map((provider) => ({ ...provider, plugin: name })),
  ), 'sge:datasets');
}
