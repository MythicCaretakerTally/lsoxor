// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主半入口：把通达信官网的每日盘后包注册进核心的微内核。
 *
 * 两个面，同一份上游：
 * - `ctx.invest.provideDatasets`：某交易日全市场横截面（`tdx:daily-package`）。
 * - `ctx.invest.provideVenues`：`tdx` venue 的目录/日线/快照/湖，单标的序列由逐日包拼出。
 *
 * 只走官网按日发布的静态 zip，没有 API Key、没有网页抓取。
 *
 * @module dsh-invest-provider-tdx
 */

import type { InvestHostCtx } from 'dsh-invest';
import { TdxDays } from './host/days.ts';
import { tdxDatasets } from './host/datasets.ts';
import { tdxVenue } from './shared/manifest.ts';

/** 插件名（宿主 loader 诊断用）。 */
export const name = 'dsh-invest-provider-tdx';

/** 注册面是静态依赖：缺 `invest` 就装不了。 */
export const inject = ['invest'];

/** 在 `ctx.effect` 里注册；effect 抛错时显式撤销。 */
function registerEffect(
  ctx: { effect(callback: () => (() => void) | void, label: string): unknown },
  label: string,
  register: () => (() => void) | undefined,
): void {
  let dispose: (() => void) | undefined;
  try {
    ctx.effect(() => {
      dispose = register();
      return dispose;
    }, label);
  } catch (error) {
    if (typeof dispose === 'function') dispose();
    throw error;
  }
}

/**
 * 插件入口。
 * @param ctx - 宿主插件 context。
 */
export function apply(ctx: InvestHostCtx): void {
  registerEffect(ctx, 'tdx:venues', () => ctx.invest.provideVenues([
    { ...tdxVenue({ days: new TdxDays({ homeDir: ctx.invest.homeDir }) }), plugin: name },
  ]));

  ctx.effect(() => ctx.invest.provideDatasets(
    tdxDatasets().map((provider) => ({ ...provider, plugin: name })),
  ), 'tdx:datasets');
}
