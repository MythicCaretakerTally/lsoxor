/**
 * 宽屏详情两栏之间的分隔条。
 *
 * 左右占比写在滚动容器的 CSS 变量 `--dsh-detail-chart-share` 上，样式表按它算
 * 左列宽度；这里只负责拖动、键盘与落盘。做成自包含组件是为了让**所有**详情
 * 模板都能复用：模板只要在图表之后渲染这个插槽，不必各自复制一套拖拽状态。
 *
 * @module dsh-invest/client/instrument/builtin/splitter
 */

import {
  createElement,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { GripVertical } from 'lucide-react';
import { copy } from '../../detail-model.ts';
import {
  DETAIL_SPLIT_DEFAULT_PCT,
  clampDetailSplit,
  detailSplitBounds,
  readDetailSplitPct,
  writeDetailSplitPct,
  type DetailSplitBounds,
} from '../../detail-split.ts';
import type { DetailContext } from '../types.ts';

/** 分隔条要写入的滚动容器类名（模板与插槽的共用契约）。 */
const SCROLL_CLASS = 'dsh-invest-instrument-scroll';

/**
 * 宽屏分隔条。
 * @param props.ctx - 详情上下文（只用语言）。
 * @returns 分隔条节点。
 */
export function DetailSplitter({ ctx }: { readonly ctx: DetailContext }): ReactNode {
  const handleRef = useRef<HTMLDivElement | null>(null);
  const shareRef = useRef(DETAIL_SPLIT_DEFAULT_PCT);
  const draggingRef = useRef(false);
  const [sharePct, setSharePct] = useState(DETAIL_SPLIT_DEFAULT_PCT);
  const [bounds, setBounds] = useState<DetailSplitBounds>(() => detailSplitBounds(0));
  const [dragging, setDragging] = useState(false);
  const label = copy(ctx.locale, '调整图表宽度', 'Resize chart');

  const scrollOf = (): HTMLElement | null => {
    const node = handleRef.current;
    return node === null ? null : node.closest(`.${SCROLL_CLASS}`) as HTMLElement | null;
  };

  const widthOf = (): number => {
    const width = scrollOf()?.getBoundingClientRect().width ?? 0;
    return Number.isFinite(width) && width > 0 ? width : 0;
  };

  const paint = (value: number, width: number): void => {
    scrollOf()?.style.setProperty('--dsh-detail-chart-share', `${value}%`);
    if (width > 0) setBounds(detailSplitBounds(width));
  };

  const apply = (value: number, persist = false): void => {
    const width = widthOf();
    const next = clampDetailSplit(value, width);
    shareRef.current = next;
    setSharePct(next);
    paint(next, width);
    if (persist) writeDetailSplitPct(next);
  };

  useLayoutEffect(() => {
    const width = widthOf();
    const next = clampDetailSplit(readDetailSplitPct(), width);
    shareRef.current = next;
    setSharePct(next);
    paint(next, width);
  }, []);

  useEffect(() => {
    const node = scrollOf();
    if (node === null || typeof ResizeObserver !== 'function') return undefined;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? node.clientWidth;
      if (!Number.isFinite(width) || width <= 0) return;
      const next = clampDetailSplit(shareRef.current, width);
      shareRef.current = next;
      setSharePct(next);
      setBounds(detailSplitBounds(width));
      node.style.setProperty('--dsh-detail-chart-share', `${next}%`);
    });
    observer.observe(node);
    return () => { observer.disconnect(); };
  }, []);

  const beginDrag = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.focus();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    draggingRef.current = true;
    setDragging(true);
  };

  const moveDrag = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (!draggingRef.current) return;
    const rect = scrollOf()?.getBoundingClientRect();
    if (rect === undefined || rect.width <= 0) return;
    apply(((event.clientX - rect.left) / rect.width) * 100);
  };

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    writeDetailSplitPct(shareRef.current);
  };

  return createElement('div', {
    ref: handleRef,
    className: `dsh-invest-instrument-splitter${dragging ? ' is-dragging' : ''}`,
    role: 'separator',
    'aria-orientation': 'vertical',
    'aria-label': label,
    'aria-valuemin': bounds.min,
    'aria-valuemax': bounds.max,
    'aria-valuenow': sharePct,
    tabIndex: 0,
    title: label,
    'data-testid': 'instrument-detail-splitter',
    onPointerDown: beginDrag,
    onPointerMove: moveDrag,
    onPointerUp: endDrag,
    onPointerCancel: endDrag,
    onDoubleClick: () => { apply(DETAIL_SPLIT_DEFAULT_PCT, true); },
    onKeyDown: (event: { key: string; shiftKey: boolean; preventDefault(): void }) => {
      const step = event.shiftKey ? 8 : 2;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        apply(shareRef.current + (event.key === 'ArrowRight' ? step : -step), true);
        return;
      }
      if (event.key === 'Home' || event.key === 'End') {
        event.preventDefault();
        const range = detailSplitBounds(widthOf());
        apply(event.key === 'Home' ? range.min : range.max, true);
      }
    },
  }, createElement('span', {
    className: 'dsh-invest-instrument-splitter-grip',
    'aria-hidden': true,
  }, createElement(GripVertical, { size: 14, strokeWidth: 1.8 })));
}
