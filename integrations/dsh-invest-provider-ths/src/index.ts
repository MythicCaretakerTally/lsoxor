// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主半入口：把同花顺的人气热榜注册进核心的微内核。
 *
 * 一个面：`ctx.invest.provideDatasets`。没有 venue —— 榜单没有标的与周期轴，
 * 塞进 venue 会把「一张表」写成「一条序列」。
 *
 * @module dsh-invest-provider-ths
 */

import type { InvestHostCtx } from 'dsh-invest';
import { thsDatasets } from './host/datasets.ts';
import { limitUpCardOf, limitUpRowsOf } from './host/rankings.ts';
import { toLimitUpScene } from './host/scene-adapt.ts';

/** 插件名（宿主 loader 诊断用）。 */
export const name = 'dsh-invest-provider-ths';

/** 注册面是静态依赖：缺 `invest` 就装不了。 */
export const inject = ['invest'];

/**
 * 插件入口。
 * @param ctx - 宿主插件 context。
 */
export function apply(ctx: InvestHostCtx): void {
  ctx.effect(() => ctx.invest.provideDatasets(
    thsDatasets().map((provider) => ({ ...provider, plugin: name })),
  ), 'ths:datasets');
  // 首页涨停榜原源是东财；同花顺的载荷是 `items` 与文字连板，走 adapt。
  if (typeof ctx.invest.provideSceneBinding === 'function') {
    ctx.effect(() => ctx.invest.provideSceneBinding!({
      scene: 'home:ranking:eastmoney.a-share-limit-up',
      sceneVersion: 1,
      source: 'ths:limit-up',
      plugin: name,
      adapt: limitUpRowsOf,
    }), 'ths:scene');

    // 首页发现页「涨停聚焦」卡：卡片比榜单多要价与封板时间，单独折一次。
    ctx.effect(() => ctx.invest.provideSceneBinding!({
      scene: 'home:limit-up',
      sceneVersion: 1,
      source: 'ths:limit-up',
      plugin: name,
      adapt: limitUpCardOf,
    }), 'ths:card-limit-up');

    // 行情页 A 股「涨停池」的第二家：同花顺有题材归因与板型，连板是文字（场景契约允许）。
    ctx.effect(() => ctx.invest.provideSceneBinding!({
      scene: 'market:a-share-limit-up',
      sceneVersion: 1,
      source: 'ths:limit-up',
      plugin: name,
      adapt: toLimitUpScene,
    }), 'ths:scene-limit-up');
  }
}
