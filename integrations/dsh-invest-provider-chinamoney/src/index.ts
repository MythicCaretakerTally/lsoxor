// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主半入口：把中国货币网的回购定盘利率注册进核心的微内核。
 *
 * 一个面：`ctx.invest.provideDatasets`。回购定盘利率是「按日的一条横截面序列」，
 * 没有标的与周期轴；单条期限的 K 线不属于这里。
 *
 * 只走上游官网数据栏目按日发布的静态文件，没有 API Key、没有网页抓取。
 *
 * @module dsh-invest-provider-chinamoney
 */

import type { InvestHostCtx } from 'dsh-invest';
import { chinamoneyDatasets } from './host/datasets.ts';

/** 插件名（宿主 loader 诊断用）。 */
export const name = 'dsh-invest-provider-chinamoney';

/** 注册面是静态依赖：缺 `invest` 就装不了。 */
export const inject = ['invest'];

/**
 * 插件入口。
 * @param ctx - 宿主插件 context。
 */
export function apply(ctx: InvestHostCtx): void {
  ctx.effect(() => ctx.invest.provideDatasets(
    chinamoneyDatasets().map((provider) => ({ ...provider, plugin: name })),
  ), 'chinamoney:datasets');
}
