// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 行情页的整页滑动层。
 *
 * 实现已收口到 `dsh-invest-ui-primitives` 的 `SwipePager`；市场页只保留自己的
 * 视口/轨道类名。与首页差异只在面板内边距与主题令牌，那些仍留在本包 CSS。
 *
 * @module dsh-invest-market/client/components/pager
 */

import { createElement, type ReactElement } from 'react';
import { SwipePager, type SwipePagerProps } from 'dsh-invest-ui-primitives';

export {
  decideSwipe,
  decideWheel,
  tallerOf,
  wheelPixels,
  type SwipeDirection,
} from 'dsh-invest-ui-primitives';

/** 行情 pager 的入参（与共享 SwipePager 同形）。 */
export type PagerProps = SwipePagerProps;

/**
 * 可滑动的一页。
 * @param props - 索引、页数与翻页回调。
 * @returns 包裹当前页的容器。
 */
export function Pager(props: PagerProps): ReactElement {
  return createElement(SwipePager, {
    ...props,
    viewportClassName: 'dsh-invest-market-pager-viewport',
    trackClassName: 'dsh-invest-market-pager',
  });
}
