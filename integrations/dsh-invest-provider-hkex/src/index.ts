// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主半入口：把港交所的北向日度统计注册进核心的微内核。
 *
 * 一个面：`ctx.invest.provideDatasets`。北向统计是「某交易日的一张横截面表」，
 * 没有标的与周期轴；单只标的的序列留给图表侧的 venue，不在这里。
 *
 * 只走上游官网按日发布的静态文件，没有 API Key、没有网页抓取。
 *
 * @module dsh-invest-provider-hkex
 */

import type { InvestHostCtx } from 'dsh-invest';
import { hkexDatasets } from './host/northbound.ts';

/** 插件名（宿主 loader 诊断用）。 */
export const name = 'dsh-invest-provider-hkex';

/** 注册面是静态依赖：缺 `invest` 就装不了。 */
export const inject = ['invest'];

/**
 * 插件入口。
 * @param ctx - 宿主插件 context。
 */
export function apply(ctx: InvestHostCtx): void {
  ctx.effect(() => ctx.invest.provideDatasets(
    hkexDatasets().map((provider) => ({ ...provider, plugin: name })),
  ), 'hkex:datasets');
}
