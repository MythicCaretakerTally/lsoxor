/**
 * 宿主半入口：把 ECB 的宏观序列与外汇参考汇率注册进核心的微内核。
 *
 * 两个面，各自一个 `ctx.effect`（一块坏了另一块还在）：
 *  · `ctx.invest.provideDatasets` —— 收益率曲线/关键利率/HICP（一条时间轴上的百分数）
 *  · `ctx.invest.provideVenues`   —— `ecb.fx`（有标的与日线周期轴，可上图）
 *
 * @module dsh-invest-provider-ecb
 */

import type { InvestHostCtx } from 'dsh-invest';
import { ecbDatasets } from './host/datasets.ts';
import { ecbManifests } from './shared/manifest.ts';

/** 插件名（宿主 loader 诊断用）。 */
export const name = 'dsh-invest-provider-ecb';

/** 注册面是静态依赖：缺 `invest` 就装不了。 */
export const inject = ['invest'];

/**
 * 插件入口。
 * @param ctx - 宿主插件 context。
 */
export function apply(ctx: InvestHostCtx): void {
  ctx.effect(() => ctx.invest.provideDatasets(
    ecbDatasets().map((provider) => ({ ...provider, plugin: name })),
  ), 'ecb:datasets');
  // 旧核心没有 venue 注册面时只少外汇 K 线，三个 dataset 照常。
  if (typeof ctx.invest.provideVenues === 'function') {
    ctx.effect(() => ctx.invest.provideVenues(
      ecbManifests().map((manifest) => ({ ...manifest, plugin: name })),
    ), 'ecb:venues');
  }
}
