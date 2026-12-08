// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 浏览器半入口：腾讯那张「开盘价」参考自选列。
 *
 * 卡片（成交趋势 / 全球机会）已收归首页：数据仍由本包供（`tencent:turnover` 与
 * `tencent:global`），但渲染器、样式与文案都在 `dsh-invest-home`。这里只留自选表的
 * 一列 —— 它按 `ctx.invest.watchlist` 的列注册面接入，不依赖首页。
 *
 * 语言面晚到也不阻塞：`ctx.inject` 回调里再证一次形状，缺就只少一列。
 *
 * @module dsh-invest-provider-tencent-finance/client
 */

import type { LocaleFace } from 'dsh-invest/client/service';
import { setLocaleFace, translateNow } from './locale.ts';
import { registerTencentExecutorUi } from './executor-ui.tsx';

/** Cordis 插件名（= 包名，也是 ModuleLoader id）。 */
export const name = 'dsh-invest-provider-tencent-finance';

/** 浏览器插件 context 的最小切面。 */
interface ClientCtx {
  fiber?: { readonly name?: string };
  effect(fn: () => (() => void) | void, label?: string): unknown;
  inject?(
    deps: readonly string[],
    fn: (injected: { get(name: string): unknown }) => (() => void) | void,
  ): (() => void) | void;
}

/** 把未知值收窄成普通对象（数组不算）。 */
function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

/**
 * 注册参考自选列；核心或语言面缺席只少一列。
 * @param ctx - 浏览器插件 context。
 */
function registerColumns(ctx: ClientCtx): void {
  if (typeof ctx.inject !== 'function') return;
  ctx.inject(['invest', 'locale'], (injected) => {
    const locale = asRecord(injected.get('locale'));
    if (
      locale !== null
      && typeof locale['getSnapshot'] === 'function'
      && typeof locale['subscribe'] === 'function'
    ) {
      setLocaleFace(locale as unknown as LocaleFace);
    }
    const stopLocale = (): void => { setLocaleFace(undefined); };
    const invest = asRecord(injected.get('invest'));
    const features = invest?.['features'];
    if (invest === null || !Array.isArray(features) || !features.includes('watchlist')) return stopLocale;
    const watchlist = asRecord(invest['watchlist']);
    const watchlistFeatures = watchlist?.['features'];
    const register = watchlist?.['registerColumn'];
    if (
      watchlist === null
      || !Array.isArray(watchlistFeatures)
      || !watchlistFeatures.includes('watchlist:columns')
      || typeof register !== 'function'
    ) {
      return stopLocale;
    }
    let dispose: (() => void) | undefined;
    try {
      dispose = (register as (column: unknown) => () => void).call(watchlist, {
        id: 'tencent:open',
        title: () => translateNow()('column.open'),
        width: 84,
        align: 'right',
        data: ['open'],
        requires: ['watchlist:columns'],
        cell: ({ quote }: { quote?: { cells?: Readonly<Record<string, number | string>> } }) => {
          const open = quote?.cells?.['open'];
          return typeof open === 'number' && Number.isFinite(open) ? open.toFixed(2) : '—';
        },
      });
    } catch {
      dispose = undefined;
    }
    return () => { dispose?.(); stopLocale(); };
  });
}

/**
 * 浏览器半入口。
 * @param ctx - 浏览器插件 context。
 */
export function apply(ctx: ClientCtx): void {
  registerTencentExecutorUi(ctx);
  registerColumns(ctx);
}
