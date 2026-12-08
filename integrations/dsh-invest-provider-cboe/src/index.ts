/**
 * 宿主半入口：把 Cboe 的指数日线注册进核心的微内核。
 *
 * 两个面，各自一个 `ctx.effect`（一块坏了另一块还在）：
 *  · `ctx.invest` —— history-only venue `cboe`（图表 / 回测）
 *  · `dataset`     —— `cboe:vix` 最新截面（卡片）
 *
 * @module dsh-invest-provider-cboe
 */

import type { InvestHostCtx } from 'dsh-invest';
import { cboeDatasets } from './host/datasets.ts';
import { toCrossAssetVix } from './host/scene-adapt.ts';
import { PLUGIN_NAME } from './shared/descriptor.ts';
import { cboeManifests } from './shared/manifest.ts';

/** 插件名（宿主 loader 诊断用）。 */
export const name = PLUGIN_NAME;

/** 静态注入只有注册面 `invest`；其它服务一律动态注入。 */
export const inject = ['invest'];

/**
 * 插件入口。
 * @param ctx - 宿主插件 context。
 */
export function apply(ctx: InvestHostCtx): void {
  // manifest 自己带 plugin；这里仍按包名补一次，避免以后漏改一处就失去归属。
  ctx.effect(
    () => ctx.invest.provideVenues(cboeManifests().map((manifest) => ({ ...manifest, plugin: PLUGIN_NAME }))),
    'cboe:venues',
  );
  ctx.effect(
    () => ctx.invest.provideDatasets(cboeDatasets().map((provider) => ({ ...provider, plugin: PLUGIN_NAME }))),
    'cboe:datasets',
  );
  // 跨资产条的 VIX 一格；旧核心没有场景面时只少这一格。
  if (typeof ctx.invest.provideSceneBinding === 'function') {
    ctx.effect(() => {
      const dispose = ctx.invest.provideSceneBinding!({
        scene: 'market:cross-asset:vix',
        sceneVersion: 1,
        source: 'cboe:vix',
        plugin: PLUGIN_NAME,
        adapt: toCrossAssetVix,
      });
      return typeof dispose === 'function' ? dispose : () => {};
    }, 'cboe:scene');
  }
}
