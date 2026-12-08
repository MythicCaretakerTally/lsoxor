// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主半入口：把申万行业分类变迁史注册进核心的微内核。
 *
 * 一个面：`ctx.invest.provideDatasets`。变迁史是没有标的轴与周期轴的横截面历史表；
 * 单只股票的 K 线属于 venue 的 history 面，不在这里。
 *
 * 只走上游官网发布的静态 Excel 附件，没有 API Key、没有网页抓取。
 *
 * @module dsh-invest-provider-sws
 */

import type { InvestHostCtx } from 'dsh-invest';
import { swsDatasetProviders } from './host/datasets.ts';

/** 插件名（宿主 loader 诊断用）。 */
export const name = 'dsh-invest-provider-sws';

/** 注册面是静态依赖：缺 `invest` 就装不了。 */
export const inject = ['invest'];

/**
 * 插件入口。
 * @param ctx - 宿主插件 context。
 */
export function apply(ctx: InvestHostCtx): void {
  ctx.effect(() => ctx.invest.provideDatasets(
    swsDatasetProviders().map((provider) => ({ ...provider, plugin: name })),
  ), 'sws:datasets');
}
