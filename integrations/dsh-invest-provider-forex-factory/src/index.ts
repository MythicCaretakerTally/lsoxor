// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主半入口：把 Forex Factory 的财经日历注册进核心的微内核。
 *
 * 一个面：`ctx.invest.provideDatasets`。日历是「一周里发生了什么」的横截面，
 * 没有标的与周期轴，塞进 venue 会把一张事件表写成一条序列。
 *
 * @module dsh-invest-provider-forex-factory
 */

import type { InvestHostCtx } from 'dsh-invest';
import { calendarRowsOf } from './host/calendar-adapt.ts';
import { forexFactoryDatasets } from './host/datasets.ts';

/** 插件名（宿主 loader 诊断用）。 */
export const name = 'dsh-invest-provider-forex-factory';

/** 注册面是静态依赖：缺 `invest` 就装不了。 */
export const inject = ['invest'];

/**
 * 插件入口。
 * @param ctx - 宿主插件 context。
 */
export function apply(ctx: InvestHostCtx): void {
  ctx.effect(() => ctx.invest.provideDatasets(
    forexFactoryDatasets().map((provider) => ({ ...provider, plugin: name })),
  ), 'forex-factory:datasets');
  // 首页「财经日历」卡的第二源：同一个宏观事件表，字段名与时区折一次。
  if (typeof ctx.invest.provideSceneBinding === 'function') {
    ctx.effect(() => ctx.invest.provideSceneBinding!({
      scene: 'home:calendar',
      sceneVersion: 1,
      source: 'forex-factory:calendar',
      plugin: name,
      adapt: calendarRowsOf,
    }), 'forex-factory:scene-calendar');
  }
}
