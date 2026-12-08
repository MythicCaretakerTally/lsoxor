// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import type { InvestHostCtx } from 'dsh-invest';
import { PLUGIN_NAME } from './shared/descriptor.ts';
import { yahooManifests } from './shared/manifest.ts';

export const name = PLUGIN_NAME;

/** 静态 inject 只有注册面 `invest`；其它服务一律动态注入。 */
export const inject = ['invest'];

/**
 * 注册三个 venue。
 * @param ctx - 宿主插件 context。
 */
export function apply(ctx: InvestHostCtx): void {
  ctx.effect(
    () => ctx.invest.provideVenues(yahooManifests().map((manifest) => ({ ...manifest, plugin: PLUGIN_NAME }))),
    'yahoo:venues',
  );
}
