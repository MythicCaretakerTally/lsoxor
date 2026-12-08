// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 页面栈的窄屏返回手势。
 *
 * 从页面左缘右滑时页面跟手；松手超过阈值（或甩得够快）就退栈，否则弹回。
 * 起点限定在左缘：系统返回手势都从边缘起手，从页面中间抢横滑会和图表、
 * 横向列表、标的切换打架。判据只认触摸事件，不认 UA 或宽度。
 *
 * 「这一处横滑归 UI」由 DOM 自己声明，见 {@link horizontalGestureOwnedByUi}。
 *
 * @module dsh-invest/client/pages/back-swipe
 */

import { useEffect, useRef, useState, type RefObject } from 'react';

/** 左缘起手区（px）。 */
export const EDGE_START_PX = 28;
/** 判定横向手势前必须移动的距离，避免和纵向滚动抢。 */
export const AXIS_LOCK_PX = 10;
/** 退栈的最小位移（px）；宽页按比例取更大者。 */
export const DISMISS_MIN_PX = 64;
/** 退栈的位移比例（页宽的 30%）。 */
export const DISMISS_RATIO = 0.3;
/** 甩一下也算退栈的速度（px/ms）。 */
export const DISMISS_VELOCITY = 0.5;
/** 跟手结束后的落位时长（ms）。 */
export const SETTLE_MS = 200;
/** 采样间隔小于它的速度不可信（同一帧内的事件常常差 0~1ms）。 */
const VELOCITY_MIN_MS = 8;

/**
 * 松手后是否退栈。
 * @param dx - 手指从起点往右的位移（px）。
 * @param width - 页面宽度（px，量不到按 0）。
 * @param velocity - 松手瞬间的水平速度（px/ms，向右为正）。
 * @returns 是否退栈。
 */
export function decideBackRelease(dx: number, width: number, velocity: number): boolean {
  if (!(dx > 0)) return false;
  const ratio = Number.isFinite(width) && width > 0 ? width * DISMISS_RATIO : 0;
  const threshold = Math.max(DISMISS_MIN_PX, ratio);
  return dx >= threshold || velocity >= DISMISS_VELOCITY;
}

/**
 * `touch-action` 是否表示「横向归我」。
 *
 * 本仓库把 `pan-y` 用作「纵向给浏览器、横向由 pointer 处理」（首页/行情翻页器、
 * 标的切换），所以只写 `pan-y` 也算声明了横滑。`pan-x pan-y` 与 `manipulation`
 * 是浏览器全接管，不算。
 * @param value - 计算后的 `touch-action`。
 * @returns 是否由 UI 接管横向手势。
 */
function touchActionOwns(value: string): boolean {
  const tokens = value.trim().split(/\s+/u);
  if (tokens.includes('none')) return true;
  const panX = tokens.includes('pan-x');
  const panY = tokens.includes('pan-y');
  if (panX && panY) return false;
  return panX || panY;
}

/**
 * 起点处的 UI 有没有自己处理右滑。
 *
 * 四个判据（任一成立就放过）：
 *  - 显式退让属性 `data-dsh-invest-back-swipe="off"`；
 *  - 祖先链上 `touch-action` 声明了横向归属；
 *  - 祖先链上有能继续向左滚的横向滚动容器（滚到头了才轮到返回）；
 *  - 目标在输入控件里。
 * @param target - `touchstart` 的目标。
 * @param boundary - 页面根（查询上界）。
 * @returns UI 已处理时为 `true`，页面手势应让位。
 */
export function horizontalGestureOwnedByUi(target: EventTarget | null, boundary: Element | null): boolean {
  if (!(target instanceof Element)) return true;
  if (boundary !== null && !boundary.contains(target)) return true;
  if (target.closest('input, textarea, select, [contenteditable]') !== null) return true;
  let node: Element | null = target;
  while (node !== null) {
    if (node.getAttribute('data-dsh-invest-back-swipe') === 'off') return true;
    const style = getComputedStyle(node);
    /* jsdom 的 getComputedStyle 不实现这两个属性；退回内联样式，测试与真实浏览器一致。 */
    const inline = (node as Element & { style?: CSSStyleDeclaration }).style;
    const touchAction = (typeof style.touchAction === 'string' ? style.touchAction : '') || inline?.touchAction || '';
    if (touchActionOwns(touchAction)) return true;
    const overflowX = (typeof style.overflowX === 'string' ? style.overflowX : '') || inline?.overflowX || '';
    if ((overflowX === 'auto' || overflowX === 'scroll')
      && node.scrollWidth > node.clientWidth + 1
      && node.scrollLeft > 0) return true;
    if (node === boundary) break;
    node = node.parentElement;
  }
  return false;
}

/** 把跟手位移夹在 0..页宽；量不到宽度（0）时只保留下限。 */
function clampDrag(width: number, value: number): number {
  const max = width > 0 ? width : Number.POSITIVE_INFINITY;
  return Math.min(max, Math.max(0, value));
}

/** 一次触摸手势的状态。 */
interface Gesture {
  readonly startX: number;
  readonly startY: number;
  readonly sheet: HTMLElement;
  readonly width: number;
  axis: 'none' | 'x';
  compensation: number;
  lastX: number;
  lastAt: number;
  velocity: number;
}

/** {@link useBackSwipe} 的入参。 */
export interface UseBackSwipeOptions {
  /** 页面根：手势冒泡到它、左缘坐标以它为准。 */
  readonly sectionRef: RefObject<HTMLElement | null>;
  /** 跟手位移作用的元素（页面 sheet）。 */
  readonly sheetRef: RefObject<HTMLElement | null>;
  /** 页面 id；换页时取消正在进行的拖拽。 */
  readonly pageId: string | undefined;
  readonly enabled: boolean;
  readonly reduceMotion: boolean;
  /** 手势判定为退栈时调用。 */
  readonly onBack: () => void;
}

/**
 * 在文档上挂一层触摸监听，驱动页面 sheet 的跟手位移。
 *
 * 监听挂在 document 而不是 section 上：`AnimatePresence` 在退场期间会同时保留
 * 旧页与新页，逐节点绑监听会在换页时丢掉新节点。
 * @param options - 见 {@link UseBackSwipeOptions}。
 * @returns 当前是否处在跟手拖拽中（渲染 `data-dragging` 用）。
 */
export function useBackSwipe(options: UseBackSwipeOptions): boolean {
  const { sectionRef, sheetRef, pageId, enabled, reduceMotion, onBack } = options;
  const [dragging, setDragging] = useState(false);
  /** 卸载时把挂起的落位计时器清掉，避免在已移除的节点上收尾。 */
  const settleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    if (!enabled) return undefined;
    if (typeof document === 'undefined') return undefined;
    let gesture: Gesture | null = null;
    let settleEnd: { readonly node: HTMLElement; readonly listener: (event: TransitionEvent) => void } | null = null;
    /** 非 passive 的 touchmove 只在候选手势期间挂：常驻会让页面里每次滚动都等 JS。 */
    let moveAttached = false;
    const attachMove = (): void => {
      if (moveAttached) return;
      document.addEventListener('touchmove', onTouchMove, { passive: false });
      moveAttached = true;
    };
    const detachMove = (): void => {
      if (!moveAttached) return;
      document.removeEventListener('touchmove', onTouchMove);
      moveAttached = false;
    };

    const clearSettle = (): void => {
      if (settleTimer.current !== undefined) {
        clearTimeout(settleTimer.current);
        settleTimer.current = undefined;
      }
      if (settleEnd !== null) {
        settleEnd.node.removeEventListener('transitionend', settleEnd.listener);
        settleEnd = null;
      }
    };

    const settleSheet = (sheet: HTMLElement, dismiss: boolean, width: number): void => {
      clearSettle();
      const duration = reduceMotion ? 0 : SETTLE_MS;
      sheet.style.transition = duration === 0 ? 'none' : `transform ${duration}ms cubic-bezier(0.22, 0.61, 0.36, 1)`;
      sheet.style.transform = dismiss && width > 0 ? `translate3d(${width}px, 0, 0)` : 'translate3d(0, 0, 0)';
      const done = (): void => {
        clearSettle();
        sheet.style.transition = '';
        if (dismiss) {
          /* 退场层还要滑出去：位移留着，交给 AnimatePresence 的 exit 收尾。 */
          setDragging(false);
          onBack();
        } else {
          sheet.style.transform = '';
          setDragging(false);
        }
      };
      if (duration === 0) {
        done();
        return;
      }
      const listener = (event: TransitionEvent): void => {
        if (event.propertyName === 'transform') done();
      };
      sheet.addEventListener('transitionend', listener);
      settleEnd = { node: sheet, listener };
      settleTimer.current = setTimeout(done, duration + 60);
    };

    const onTouchStart = (event: TouchEvent): void => {
      if (gesture !== null || settleEnd !== null) return;
      if (event.touches.length !== 1) return;
      const section = sectionRef.current;
      const sheet = sheetRef.current;
      if (section === null || sheet === null) return;
      const target = event.target;
      if (!(target instanceof Node) || !section.contains(target)) return;
      const touch = event.touches[0];
      if (touch === undefined) return;
      const rect = section.getBoundingClientRect();
      const offset = touch.clientX - rect.left;
      if (offset < 0 || offset > EDGE_START_PX) return;
      /* 先判边缘：页面中间的任何一次点按都不该去查祖先样式。 */
      if (horizontalGestureOwnedByUi(target, section)) return;
      gesture = {
        startX: touch.clientX,
        startY: touch.clientY,
        sheet,
        width: rect.width,
        axis: 'none',
        compensation: 0,
        lastX: touch.clientX,
        lastAt: Date.now(),
        velocity: 0,
      };
      attachMove();
    };

    const onTouchMove = (event: TouchEvent): void => {
      if (gesture === null) return;
      if (event.touches.length !== 1) {
        const current = gesture;
        gesture = null;
        if (current.axis === 'x') settleSheet(current.sheet, false, current.width);
        return;
      }
      const touch = event.touches[0];
      if (touch === undefined) return;
      const dxRaw = touch.clientX - gesture.startX;
      const dy = touch.clientY - gesture.startY;
      if (gesture.axis === 'none') {
        if (Math.abs(dxRaw) < AXIS_LOCK_PX && Math.abs(dy) < AXIS_LOCK_PX) return;
        if (Math.abs(dy) >= Math.abs(dxRaw) || dxRaw <= 0) {
          gesture = null;
          detachMove();
          return;
        }
        gesture.axis = 'x';
        gesture.compensation = AXIS_LOCK_PX;
        gesture.sheet.style.transition = 'none';
        setDragging(true);
      }
      /* 轴锁之后这一下由页面接管：横向滚动/浏览器手势到此为止。 */
      event.preventDefault();
      const now = Date.now();
      const elapsed = now - gesture.lastAt;
      if (elapsed >= VELOCITY_MIN_MS) gesture.velocity = (touch.clientX - gesture.lastX) / elapsed;
      gesture.lastX = touch.clientX;
      gesture.lastAt = now;
      const dx = clampDrag(gesture.width, dxRaw - gesture.compensation);
      gesture.sheet.style.transform = `translate3d(${dx.toFixed(1)}px, 0, 0)`;
    };

    const onTouchEnd = (event: TouchEvent): void => {
      if (gesture === null) return;
      const current = gesture;
      gesture = null;
      detachMove();
      if (current.axis !== 'x') {
        setDragging(false);
        return;
      }
      const touch = event.changedTouches[0];
      const lastX = touch?.clientX ?? current.lastX;
      const dx = clampDrag(current.width, lastX - current.startX - current.compensation);
      /* 手指停在原地超过 80ms 再松手不算甩。 */
      const velocity = Date.now() - current.lastAt > 80 ? 0 : current.velocity;
      settleSheet(current.sheet, decideBackRelease(dx, current.width, velocity), current.width);
    };

    const onTouchCancel = (): void => {
      if (gesture === null) return;
      const current = gesture;
      gesture = null;
      detachMove();
      if (current.axis === 'x') settleSheet(current.sheet, false, current.width);
      else setDragging(false);
    };

    document.addEventListener('touchstart', onTouchStart, { passive: true });
    document.addEventListener('touchend', onTouchEnd, { passive: true });
    document.addEventListener('touchcancel', onTouchCancel, { passive: true });
    return () => {
      document.removeEventListener('touchstart', onTouchStart);
      document.removeEventListener('touchend', onTouchEnd);
      document.removeEventListener('touchcancel', onTouchCancel);
      detachMove();
      clearSettle();
      gesture = null;
      setDragging(false);
    };
  }, [enabled, pageId, reduceMotion, onBack, sectionRef, sheetRef]);

  return dragging;
}
