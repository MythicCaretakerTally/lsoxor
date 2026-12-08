// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Masonry 的行跨度测量。
 *
 * 网格约定 `grid-auto-rows: 8px`:每个卡槽按自己量到的高度跨若干行,于是两张不同
 * 高度的卡不会把对方顶出一条空白。跨度只能由**实测高度**决定 —— 用内容估算会在
 * 字体、语言、行数变化时错位,而错位的表现(重叠/空洞)在测试里看不见。
 *
 * 这里刻意只做两件事:纯函数 {@link spanOf} 与一个 ResizeObserver 的 hook。列数、
 * 列间距、`data-span` 的跨列规则仍归各消费页的样式表:它们要跟着自己的容器断点走。
 *
 * @module dsh-invest-ui-primitives/masonry
 */

import { useLayoutEffect, useState, type RefObject } from 'react';

/** 网格的行高(CSS 的 `grid-auto-rows` 必须与这个数一致)。 */
export const MASONRY_ROW_HEIGHT = 8;

/**
 * 把像素高度折算成 8px 行数。
 *
 * 向上取整:算小的那一侧会让内容越过自己的网格区域压到下一张卡上,算大最多在
 * 底部留几像素空行 —— 两种误差里只有后者是可接受的。
 * @param height - 卡槽的边框盒高度(含底部留白)。
 * @returns 行跨度,最小 1。
 */
export function spanOf(height: number): number {
  if (!Number.isFinite(height) || height <= 0) return 1;
  return Math.max(1, Math.ceil(height / MASONRY_ROW_HEIGHT));
}

/**
 * 量一个卡槽元素并返回它该跨几行。
 *
 * 首次在 layout effect 里同步量一次(避免首帧按 1 行渲染造成跳动),之后跟随
 * `ResizeObserver`。`enabled` 为假时退回 1 行且不观察 —— 卡片被禁用/窄容器下
 * 不需要测量。
 * @param ref - 卡槽元素。
 * @param enabled - 是否启用测量;缺省启用。
 * @returns 行跨度。
 */
export function useMasonrySpan(ref: RefObject<Element | null>, enabled = true): number {
  const [span, setSpan] = useState(1);

  useLayoutEffect(() => {
    if (!enabled) {
      setSpan(1);
      return undefined;
    }
    const node = ref.current;
    if (node === null) return undefined;

    const measure = (): void => {
      let height = 0;
      try {
        height = node.getBoundingClientRect().height;
      } catch {
        height = 0;
      }
      setSpan(spanOf(height));
    };
    measure();

    if (typeof ResizeObserver === 'undefined') return undefined;
    let observer: ResizeObserver;
    try {
      observer = new ResizeObserver(() => { measure(); });
      observer.observe(node);
    } catch {
      // 观察器不可用(旧内核/测试替身)时保留首帧测量结果即可。
      return undefined;
    }
    return () => { observer.disconnect(); };
  }, [ref, enabled]);

  return span;
}
