// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 详情图的预加载深度：可见根数 + 20%。
 *
 * Vela 的 `bars` 是历史深度上限，不是显示根数。固定 240 在默认 `fitContent`
 * 下刚好是 200 可见 + 20%，但用户缩放到更宽的窗口、或保存过更宽的视口时就不够。
 * 这里把「可见根数」从 Vela 的可见时间区间和周期算出来，再留 20% 缓冲。
 *
 * @module dsh-invest/client/detail-preload
 */

/** 预加载缓冲比例：可见根数 + 20%。 */
export const DETAIL_PRELOAD_MARGIN = 1.2;

/**
 * 一个时间区间里大约有多少根 bar。
 * @param from - 可见区间起点（epoch ms）。
 * @param to - 可见区间终点（epoch ms）。
 * @param intervalMs - 一根 bar 的周期毫秒。
 * @returns 可见根数；区间无效时 undefined。
 */
export function visibleBarsBetween(from: number, to: number, intervalMs: number): number | undefined {
  if (!Number.isFinite(from) || !Number.isFinite(to) || !Number.isFinite(intervalMs) || intervalMs <= 0) return undefined;
  if (to < from) return undefined;
  return Math.max(1, Math.floor((to - from) / intervalMs) + 1);
}

/**
 * 按可见根数算预加载深度。
 * @param visible - 可见根数。
 * @returns `ceil(visible × 1.2)`；无效时 undefined。
 */
export function preloadDepthFor(visible: number | undefined): number | undefined {
  if (visible === undefined || !Number.isFinite(visible) || visible <= 0) return undefined;
  return Math.max(1, Math.ceil(visible * DETAIL_PRELOAD_MARGIN));
}
