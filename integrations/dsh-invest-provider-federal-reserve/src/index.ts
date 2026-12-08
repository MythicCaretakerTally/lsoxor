/**
 * 宿主半入口：把美联储（H.15）与纽约联储（SOFR / EFFR）的利率序列注册进核心的微内核。
 *
 * 一个面：`ctx.invest.provideDatasets`。这两个源都是日频宏观序列，没有标的与周期轴，
 * 塞进 venue 会把「一条曲线」写成一条可交易序列。
 *
 * @module dsh-invest-provider-federal-reserve
 */

import type { InvestHostCtx } from 'dsh-invest';
import { fedDatasets } from './host/datasets.ts';
import { toCrossAssetUs10y } from './host/scene-adapt.ts';

/** 插件名（宿主 loader 诊断用）。 */
export const name = 'dsh-invest-provider-federal-reserve';

/** 注册面是静态依赖：缺 `invest` 就装不了。 */
export const inject = ['invest'];

/**
 * 插件入口。
 * @param ctx - 宿主插件 context。
 */
export function apply(ctx: InvestHostCtx): void {
  ctx.effect(() => ctx.invest.provideDatasets(
    fedDatasets().map((provider) => ({ ...provider, plugin: name })),
  ), 'federal-reserve:datasets');
  // 跨资产条的「美债 10Y」一格；旧核心没有场景面时只少这一格。
  if (typeof ctx.invest.provideSceneBinding === 'function') {
    ctx.effect(() => {
      const dispose = ctx.invest.provideSceneBinding!({
        scene: 'market:cross-asset:us10y',
        sceneVersion: 1,
        source: 'fed:h15',
        plugin: name,
        adapt: toCrossAssetUs10y,
      });
      return typeof dispose === 'function' ? dispose : () => {};
    }, 'federal-reserve:scene');
  }
}
