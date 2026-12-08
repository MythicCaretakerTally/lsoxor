// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主半入口:把台湾证交所的目录、日线与收盘快照注册进核心。
 *
 * 本包只有 host 半:数据来自交易所的公开接口,没有浏览器直连的需要。
 *
 * @module dsh-invest-provider-twse
 */

import type { InvestHostCtx } from 'dsh-invest';
import { PLUGIN_NAME } from './shared/descriptor.ts';
import { twseManifests } from './shared/manifest.ts';

/** 插件名(宿主 loader 诊断用,必须与包名一致)。 */
export const name = PLUGIN_NAME;

/** 静态注入只有注册面 `invest`。 */
export const inject = ['invest'];

/**
 * 插件入口。
 * @param ctx - 宿主插件 context。
 */
export function apply(ctx: InvestHostCtx): void {
  ctx.effect(
    () => ctx.invest.provideVenues(
      twseManifests().map((manifest) => ({ ...manifest, plugin: PLUGIN_NAME })),
    ),
    'twse:venues',
  );
}
