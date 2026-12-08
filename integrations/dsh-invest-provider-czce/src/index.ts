// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主半入口：把郑商所的三个横截面数据面注册进核心的微内核。
 *
 * 一个面：`ctx.invest.provideDatasets`。日行情 / 期权 / 持仓排名都是「某交易日的一张表」。
 *
 * 只走上游官网按日发布的纯文本文件，没有 API Key、没有网页抓取。
 *
 * @module dsh-invest-provider-czce
 */

import type { InvestHostCtx } from 'dsh-invest';
import { czceDatasets } from './host/datasets.ts';

/** 插件名（宿主 loader 诊断用）。 */
export const name = 'dsh-invest-provider-czce';

/** 注册面是静态依赖：缺 `invest` 就装不了。 */
export const inject = ['invest'];

/**
 * 插件入口。
 * @param ctx - 宿主插件 context。
 */
export function apply(ctx: InvestHostCtx): void {
  ctx.effect(() => ctx.invest.provideDatasets(
    czceDatasets().map((provider) => ({ ...provider, plugin: name })),
  ), 'czce:datasets');
}
