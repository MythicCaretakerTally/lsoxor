// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主半入口：把人民银行的社会融资规模增量注册进核心的微内核。
 *
 * 一个面：`ctx.invest.provideDatasets`。社融是月频横截面，没有标的与周期轴；
 * 只读官网按月发布的 Excel 附件，没有 API Key、没有网页抓取。
 *
 * @module dsh-invest-provider-pbc
 */

import type { InvestHostCtx } from 'dsh-invest';
import { pbcDatasets } from './host/datasets.ts';

/** 插件名（宿主 loader 诊断用）。 */
export const name = 'dsh-invest-provider-pbc';

/** 注册面是静态依赖：缺 `invest` 就装不了。 */
export const inject = ['invest'];

/**
 * 插件入口。
 * @param ctx - 宿主插件 context。
 */
export function apply(ctx: InvestHostCtx): void {
  ctx.effect(() => ctx.invest.provideDatasets(
    pbcDatasets().map((provider) => ({ ...provider, plugin: name })),
  ), 'pbc:datasets');
}
