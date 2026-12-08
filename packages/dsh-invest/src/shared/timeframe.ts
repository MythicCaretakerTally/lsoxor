/**
 * 周期与视窗的可恢复性判断(双半共享)。
 *
 * `chart.json.view` 只有跨过足够多根 bar 才值得恢复。Vela 在首次布局或只有一根
 * bar 时会发 `from === to` 或只覆盖一根 bar 的窗口;把它写回文件,下次打开就会
 * 把整张图压成一根。这里给出唯一判据,host 的文档校验和浏览器恢复共用。
 *
 * 这里处理的是 **Vela 周期写法**（`'60'` / `'D'` / `'W'` / `'M'` / `'10s'`），
 * 不是契约层写法；两者只在 `shared/invest/timeframe.ts` 一处互译。
 *
 * @module dsh-invest/shared/timeframe
 */

import { canonicalTimeframe, resolutionMs } from './market/time.ts';

/** 一天的毫秒数；月只用于排序/视窗估算，不用于切桶。 */
const DAY_MS = 86_400_000;

/** 一个周期大约多长；认不出或 tick 时 `undefined`。 */
export function timeframeMsOf(timeframe: string): number | undefined {
  const canonical = canonicalTimeframe(timeframe);
  if (canonical === undefined) return undefined;
  const fixed = resolutionMs(canonical);
  if (fixed !== undefined) return fixed;
  const month = /^(\d+)M$/.exec(canonical);
  if (month !== null) return Number(month[1]) * 30 * DAY_MS;
  const year = /^(\d+)y$/.exec(canonical);
  if (year !== null) return Number(year[1]) * 365 * DAY_MS;
  return undefined;
}

/** 一个周期大约多长;认不出时退回 1 小时。 */
export function timeframeMs(timeframe: string): number {
  return timeframeMsOf(timeframe) ?? 3_600_000;
}

/** 至少覆盖多少根才值得恢复。 */
export const MIN_VIEW_BARS = 20;

/** 这个视窗能不能安全恢复。 */
export function viewIsUsable(
  view: { readonly from: number; readonly to: number },
  timeframe: string,
): boolean {
  if (!Number.isFinite(view.from) || !Number.isFinite(view.to)) return false;
  return view.to - view.from >= MIN_VIEW_BARS * timeframeMs(timeframe);
}
