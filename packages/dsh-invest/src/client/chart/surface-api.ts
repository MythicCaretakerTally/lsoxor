// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 按 Vela 图表实例登记选择器 API。
 *
 * 顶栏动作是全局描述符；动作真正执行时的 `ctx` / `ctx.chart` 才指向被点击的图。
 * 图表页与标的详情页各登记自己的 ChartApi，全局动作据此解析。
 *
 * @module dsh-invest/client/chart/surface-api
 */

import type { ChartApi } from '../../shared/chart-contributions/types.ts';

const byKey = new WeakMap<object, ChartApi>();

/** 登记一张图或一个 workspace 上下文的 API；返回注销。 */
export function rememberSurfaceApi(key: object, api: ChartApi): () => void {
  byKey.set(key, api);
  return () => {
    if (byKey.get(key) === api) byKey.delete(key);
  };
}

/** 取 `ctx` 或 `ctx.chart` 对应的 API。 */
export function surfaceApiOf(ctx: unknown): ChartApi | undefined {
  if (typeof ctx !== 'object' || ctx === null) return undefined;
  const direct = byKey.get(ctx);
  if (direct !== undefined) return direct;
  const chart = (ctx as { chart?: unknown }).chart;
  return typeof chart === 'object' && chart !== null ? byKey.get(chart) : undefined;
}
