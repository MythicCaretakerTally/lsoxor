// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 首页的整页滑动层。
 *
 * 手势、轴锁、边缘阻尼、触控板横滑、当前页高度与跨多页落位都收口在
 * `dsh-invest-ui-primitives` 的 `SwipePager`；这里只保留首页的类名，让原有
 * CSS/滚动测试继续指向同一套视觉与测量。
 *
 * 为什么不是 Ark Carousel：这一层要按**当前页高度**裁切视口、拖向更高邻居时
 * 临时取两页较高者，并在跨多页跳转时禁用位移（中间页可能未挂载）。Ark 的
 * carousel 没有这些契约；强行替换会把首页的空白与闪页带回来。
 *
 * @module dsh-invest-home/client/components/pager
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

/** 首页 pager 的入参（与共享 SwipePager 同形）。 */
export type PagerProps = SwipePagerProps;

/**
 * 可滑动的一页。
 * @param props - 索引、页数与翻页回调。
 * @returns 包裹当前页的容器。
 */
export function Pager(props: PagerProps): ReactElement {
  return createElement(SwipePager, {
    ...props,
    viewportClassName: 'dsh-invest-home-pager-viewport',
    trackClassName: 'dsh-invest-home-pager',
  });
}
