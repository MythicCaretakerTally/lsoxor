/**
 * 宿主半入口：把 SEC EDGAR 的公告 / 公司概况与 XBRL 指标注册进核心的微内核。
 *
 * 两个面，彼此独立：
 *  · `detail 切面` —— detail-only manifest `sec`（投影成 `sec:detail`），
 *    给美股标的提供 `announcements`（申报列表 + 原文链接）与 `profile`
 *    （公司概况）。它没有市场轴，所以 `markets` 为空。
 *  · `dataset sec:xbrl` —— 按公司 + 概念读 XBRL 原始数值，不做重采样。
 *
 * 本模块**不** value-import 核心，也不被核心 import —— 两侧只共享类型契约。
 *
 * @module dsh-invest-provider-sec
 */

import type { InvestHostCtx } from 'dsh-invest';
import { secDatasets } from './host/xbrl.ts';
import { PLUGIN_NAME } from './shared/descriptor.ts';
import { secManifest } from './shared/manifest.ts';

/** 插件名（宿主 loader 诊断用）。 */
export const name = PLUGIN_NAME;

/** 注册面是静态依赖：缺 `invest` 就装不了。 */
export const inject = ['invest'];

/**
 * 插件入口。
 * @param ctx - 宿主插件 context。
 */
export function apply(ctx: InvestHostCtx): void {
  ctx.effect(() => ctx.invest.provideVenues(
    [secManifest()].map((manifest) => ({ ...manifest, plugin: name })),
  ), 'sec:venues');

  ctx.effect(() => ctx.invest.provideDatasets(
    secDatasets().map((provider) => ({ ...provider, plugin: name })),
  ), 'sec:datasets');
}
