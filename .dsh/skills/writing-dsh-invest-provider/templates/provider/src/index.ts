// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import type { InvestHostCtx } from 'dsh-invest';
import { slugManifests } from './shared/manifest.ts';

export const name = 'dsh-invest-provider-__slug__';

/**
 * 静态 inject：只有 `invest`。它是必需的注册面，没有它这个插件什么也做不了。
 * 其它服务（investActions / investMarket / …）一律走动态 `ctx.inject` + 形状再证。
 */
export const inject = ['invest'];

export function apply(ctx: InvestHostCtx): void {
  /*
   * 注册是一个事务：`provideVenues` 先校验、再投影、最后一次性提交，
   * 坏一个 manifest 不会留下半批。返回的 disposer 撤整批。
   *
   * `ctx.effect` 是必需的：HMR / 卸载时它替你撤销注册。
   */
  ctx.effect(() => ctx.invest.provideVenues(slugManifests()), '__slug__:venues');
}
