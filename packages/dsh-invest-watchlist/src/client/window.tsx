// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * `watchlist:table` 工作台窗口。
 *
 * 窗口与右侧栏 tab 是**同一个** `WatchlistSurface`,区别只有:
 *  · 窗口带 `win.visible`(最小化时停轮询/动画);
 *  · 作用域来自 props(会话/工作区/全局),不是 tab 的会话推导。
 *
 * @module dsh-invest-watchlist/client/window
 */

import { createElement, type ReactElement } from 'react';
import type { WindowComponentProps } from 'dsh-invest/client/service';
import { LazyWatchlistSurface } from './lazy-watchlist-surface.tsx';
import type { PositionsSourceStore } from './positions.ts';
import type { LocaleSource } from './viewkit.ts';
import type { WatchlistSettingsStore } from './settings.ts';

/** 窗口组件需要的额外依赖。 */
export interface WatchlistWindowDeps {
  readonly localeSource: LocaleSource;
  readonly settings: WatchlistSettingsStore;
  /** 资产包暴露的持仓服务；缺席时窗口不画「持仓」页签。 */
  readonly positionsService?: PositionsSourceStore;
  readonly onNotify?: (message: string) => void;
}

/**
 * 造窗口组件。
 * @param deps - 语言/偏好/通知。
 * @returns 组件。
 */
export function makeWatchlistWindow(
  deps: WatchlistWindowDeps,
): (props: WindowComponentProps) => ReactElement {
  return function WatchlistWindow(props: WindowComponentProps): ReactElement {
    return createElement(LazyWatchlistSurface, {
      ctx: props.ctx,
      scope: props.scope,
      visible: props.win.visible,
      invest: props.invest,
      localeSource: deps.localeSource,
      settings: deps.settings,
      ...(deps.positionsService === undefined ? {} : { positionsService: deps.positionsService }),
      ...(props.scope.sessionId === null ? {} : { sessionId: props.scope.sessionId }),
      ...(deps.onNotify === undefined ? {} : { onNotify: deps.onNotify }),
    });
  };
}
