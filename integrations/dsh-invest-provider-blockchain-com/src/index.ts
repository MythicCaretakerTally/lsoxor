// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主半入口：把 Blockchain.com 的链上数据注册进核心的微内核。
 *
 * 一个面：`ctx.invest.provideDatasets`。链上统计没有标的与周期轴（`SeriesKind` 只有
 * `trade`），塞进 venue 会把「一份快照 + 一条序列」写成两根假 K 线。
 *
 * @module dsh-invest-provider-blockchain-com
 */

import type { InvestHostCtx } from 'dsh-invest';
import { chainDatasets } from './host/datasets.ts';

/** 插件名（宿主 loader 诊断用）。 */
export const name = 'dsh-invest-provider-blockchain-com';

/** 注册面是静态依赖：缺 `invest` 就装不了。 */
export const inject = ['invest'];

/**
 * 插件入口。
 * @param ctx - 宿主插件 context。
 */
export function apply(ctx: InvestHostCtx): void {
  ctx.effect(() => ctx.invest.provideDatasets(
    chainDatasets().map((provider) => ({ ...provider, plugin: name })),
  ), 'blockchain-com:datasets');
}
