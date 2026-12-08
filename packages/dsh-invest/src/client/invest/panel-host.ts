/**
 * 图表侧栏的富自选视图宿主。
 *
 * 这个模块刻意**不 import Vela**:核心入口在激活时就要把视图提供者接上,而 Vela 是
 * 动态加载的。`chart/extensions.ts` 只从这里读当前视图,`client/index.ts` 只往这里
 * 写核心注册表里的视图 —— 两边都不需要把对方拖进启动链。
 *
 * @module dsh-invest/client/invest/panel-host
 */

import type { WatchlistPanelView } from './watchlist.ts';

let provider: (() => WatchlistPanelView | undefined) | undefined;

/**
 * 设置富自选视图提供者。
 * @param next - 返回当前视图的函数;`undefined` 表示没有。
 * @returns 恢复上一个提供者的 disposer(幂等)。
 */
export function setWatchlistPanelProvider(
  next?: () => WatchlistPanelView | undefined,
): () => void {
  const previous = provider;
  provider = next;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    if (provider === next) provider = previous;
  };
}

/**
 * 当前富自选视图(可能尚未注册)。
 * @returns 视图或 undefined。
 */
export function currentWatchlistPanelView(): WatchlistPanelView | undefined {
  return provider?.();
}
