/**
 * 宿主半入口：把中债收益率曲线注册进核心的微内核。
 *
 * 一个面：`ctx.invest.provideDatasets`。收益率曲线是「一个区间的一张表」，没有标的与
 * 周期轴；中债曲线的图表侧留给消费方，不在这里。
 *
 * 只走中央结算公司官网的公开「历史数据」查询页，没有 API Key、没有鉴权。
 *
 * @module dsh-invest-provider-chinabond
 */

import type { InvestHostCtx } from 'dsh-invest';
import { chinabondDatasets } from './host/datasets.ts';

/** 插件名（宿主 loader 诊断用）。 */
export const name = 'dsh-invest-provider-chinabond';

/** 注册面是静态依赖：缺 `invest` 就装不了。 */
export const inject = ['invest'];

/**
 * 插件入口。
 * @param ctx - 宿主插件 context。
 */
export function apply(ctx: InvestHostCtx): void {
  ctx.effect(() => ctx.invest.provideDatasets(
    chinabondDatasets().map((provider) => ({ ...provider, plugin: name })),
  ), 'chinabond:datasets');
}
