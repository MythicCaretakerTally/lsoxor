// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 左右滑动切换标签的**手势层**。
 *
 * 为什么不用横向 `overflow-x: auto` 的翻页器:CSS 里 `overflow-x: auto` 会把
 * `overflow-y` 也算成 `auto`,于是翻页器变成第二个纵向滚动容器 —— 页面向下滚时
 * 滚到的是 tab 内部,而不是页面本身。这里改成 transform:横向手势由 pointer 事件接管,
 * 纵向留给根节点的原生滚动(`touch-action: pan-y`)。
 *
 * 位移作用在整条 track 上,邻居页因此能在拖动时露出来;拖动时两端有阻尼,松手后
 * 超过阈值才切页 —— 与原生 tab 的手感一致。页里的内容由调用方决定挂不挂
 * (首页/行情的懒挂留在各自页面),这里不认。
 *
 * ⚠️ iOS 左边缘右滑、macOS 触控板的「历史翻页」都是**浏览器级**手势:页面里只能被
 * 它们抢走,拦不回来(没有可用的 CSS/JS 出口)。那不是 bug,不要试图吞掉它。
 *
 * @module dsh-invest-ui-primitives/swipe-pager
 */

import {
  createElement,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
  type ReactElement,
  type ReactNode,
} from 'react';

/** 手势方向。 */
export type SwipeDirection = -1 | 0 | 1;

/** 超过这个位移就算一次滑动(px 下限/比例上限取小)。 */
const MIN_THRESHOLD = 28;
const MAX_THRESHOLD = 72;
/** 触发方向判定的比例:页宽的 18%。 */
const THRESHOLD_RATIO = 0.18;
/** 速度阈值(px/ms):甩一下也算,不必拖满比例。 */
const VELOCITY_THRESHOLD = 0.5;
/** 判定为横向手势前必须移动的距离,避免和纵向滚动抢。 */
const AXIS_LOCK_PX = 8;
/** 到端点后的阻尼。 */
const EDGE_RESISTANCE = 0.32;

/**
 * 松手后往哪边翻页。
 * @param dx - 总位移(右正左负)。
 * @param width - 页宽(量不到时按 0 处理)。
 * @param velocity - 松手瞬间的水平速度(px/ms)。
 * @returns `1` 下一页,`-1` 上一页,`0` 不翻。
 */
export function decideSwipe(dx: number, width: number, velocity: number): SwipeDirection {
  const threshold = Math.min(MAX_THRESHOLD, Math.max(MIN_THRESHOLD, width * THRESHOLD_RATIO));
  if (dx <= -threshold || velocity <= -VELOCITY_THRESHOLD) return 1;
  if (dx >= threshold || velocity >= VELOCITY_THRESHOLD) return -1;
  return 0;
}

/** 触控板一次横滑要累积多少 px 才算一次翻页(太小会被惯性事件连翻)。 */
export const WHEEL_SHIFT_PX = 48;
/** 两次滚轮事件之间的停顿超过它,就算另一次手势。 */
export const WHEEL_GESTURE_GAP_MS = 250;

/**
 * 把滚轮增量折算成像素。
 *
 * Firefox 的鼠标滚轮报的是「行」(`deltaMode === 1`),按 48px 的阈值算等于永远
 * 翻不了页;「页」模式同理。
 *
 * @param delta - 原始增量。
 * @param deltaMode - 事件的 `deltaMode`。
 * @returns 像素增量。
 */
export function wheelPixels(delta: number, deltaMode: number): number {
  if (deltaMode === 1) return delta * 16;
  if (deltaMode === 2) return delta * 800;
  return delta;
}

/**
 * 触控板横滑往哪边翻。
 * @param accX - 本次手势已经累积的水平位移(**含**本次的 `deltaX`)。
 * @param deltaX - 本次事件的水平分量。
 * @param deltaY - 本次事件的垂直分量。
 * @returns `1` 下一页,`-1` 上一页,`0` 不动 —— 纵向分量更大时一律放过:
 *          用户在手势里表达的是滚动,不是翻页。
 */
export function decideWheel(accX: number, deltaX: number, deltaY: number): SwipeDirection {
  if (Math.abs(deltaX) <= Math.abs(deltaY)) return 0;
  if (Math.abs(accX) < WHEEL_SHIFT_PX) return 0;
  // 正向 deltaX = 内容往左滚(双指左滑)= 下一页;与手指位移的方向约定相反。
  return accX > 0 ? 1 : -1;
}

/**
 * 事件目标到翻页器之间有没有**用户能横向滚的**容器(卡片行、代码块)。
 *
 * 三个判据缺一不可,每个都对应一次真实误判:
 *  · **只查视口以内**:track 有 n 页宽,视口自己的 `scrollWidth` 永远大于
 *    `clientWidth`;查到 `documentElement` 更糟 —— 页面里任何一处横向溢出都会让
 *    翻页整体失效。
 *  · **要求 `overflow-x` 是 auto/scroll**:卡片为了圆角写了 `overflow: hidden`,
 *    里面内容比卡片宽时 `scrollWidth` 一样会更大,但那不是用户能滚的东西。
 *
 * @param target - 事件目标。
 * @param stop - 查询的上界(视口),不含它自己。
 * @returns 有就返回 `true` —— 那里的横滑属于它,不属于翻页。
 */
function hasHorizontalScroller(target: EventTarget | null, stop: Element | null): boolean {
  let node: Element | null = target instanceof Element ? target : null;
  while (node !== null && node !== stop) {
    const overflowX = getComputedStyle(node).overflowX;
    if ((overflowX === 'auto' || overflowX === 'scroll')
      && node.scrollWidth > node.clientWidth + 1) return true;
    node = node.parentElement;
  }
  return false;
}

/**
 * 两页里更高的那个高度。
 *
 * 量不到的页(0、NaN)不参与;全都量不到时返回 0,调用方据此不动高度。
 * @param a - 当前页高度。
 * @param b - 邻居页高度。
 * @returns 两者较大者。
 */
export function tallerOf(a: number, b: number): number {
  const one = Number.isFinite(a) && a > 0 ? a : 0;
  const two = Number.isFinite(b) && b > 0 ? b : 0;
  return Math.max(one, two);
}

/** 一次按下到松手之间的记录。 */
interface Gesture {
  pointerId: number;
  x: number;
  y: number;
  axis: 'none' | 'x' | 'y';
  /** 已经按哪个方向量过高度。只在方向翻转时重量,不逐帧读布局。 */
  heightFor: -1 | 0 | 1;
  /**
   * 轴锁吞掉的起始位移(带符号)。判定方向之前的那几像素没有跟随手指,
   * 之后一直减掉它 —— 否则手指一动内容就「跳」一下,读起来就是不跟手。
   */
  compensation: number;
  lastX: number;
  lastAt: number;
  velocity: number;
}

/** 翻页器 props。 */
export interface SwipePagerProps {
  /** 当前索引。 */
  readonly index: number;
  /** 总页数。 */
  readonly count: number;
  /** 手势判定要翻页时调用。 */
  readonly onShift: (direction: -1 | 1) => void;
  /** 视口类名；不传用包内默认类。 */
  readonly viewportClassName?: string;
  /** 轨道类名；不传用包内默认类。 */
  readonly trackClassName?: string;
  readonly children?: ReactNode;
}

/**
 * 可滑动的一页。
 * @param props - 索引、页数与翻页回调。
 * @returns 包裹当前页的容器。
 */
export function SwipePager(props: SwipePagerProps): ReactElement {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const [dragging, setDragging] = useState(false);
  const wheelAcc = useRef(0);
  const lastWheelAt = useRef(0);
  /*
   * 一次手势只翻一页。触控板松手后的惯性事件会持续几百毫秒(比任何冷却都长),
   * 冷却一过它们就会把位移重新攒够,表现是「滑一下跳两页」。所以判据是「这次手势
   * 已经用掉了」—— 只有停顿出一次手势之后才重新上膛。
   */
  const wheelArmed = useRef(true);
  /*
   * 跨多页的跳转不播位移:中间的页可能根本没挂载,滑过去是一串空白。
   * 用渲染期派生状态(而不是 effect)算它 —— 必须和 index 在同一次提交里生效,
   * 否则浏览器已经把过渡起了头。
   */
  const [transition, setTransition] = useState({ index: props.index, instant: false });
  if (transition.index !== props.index) {
    setTransition({ index: props.index, instant: Math.abs(props.index - transition.index) > 1 });
  }

  /*
   * 位移直接写成 track 的 inline transform,不走自定义属性。
   *
   * 自定义属性会**继承**:每写一次,下面四页(卡片、列表、图表)整棵子树都要重算样式,
   * 拖动时每帧一次,手感就糊了。transform 只有 track 自己的样式变化,而且能交给合成器。
   */
  const applyTransform = (dragPx: number, index: number): void => {
    const track = trackRef.current;
    if (track === null) return;
    const drag = dragPx === 0 ? '0px' : `${dragPx.toFixed(1)}px`;
    // 两段 translate3d 相加,而不是 calc(... + 负值):后者各浏览器写法更挑,
    // 而 transform 列表按顺序叠加,语义一样。
    track.style.transform = `translate3d(${-index * 100}%, 0, 0) translate3d(${drag}, 0, 0)`;
  };

  /**
   * 开关 track 上的过渡。按下时立刻关掉(不等 React 重渲染),否则第一帧的位移
   * 会被 220ms 的过渡吃掉 —— 那种「先黏一下再动」就是不跟手。
   */
  const setTrackTransition = (enabled: boolean): void => {
    const track = trackRef.current;
    if (track !== null) track.style.transition = enabled ? '' : 'none';
  };

  /*
   * 每一页的高度与视口宽度都在**变化时**量好缓存。
   *
   * 拖动起手时现量是这里最贵的一笔:一次 getBoundingClientRect 会强制整页同步布局,
   * 而它恰好发生在手指刚过轴锁阈值的那一帧 —— 读起来就是「起手黏一下」。
   * 现在读的都是缓存,拖动期间一次布局都不碰。
   */
  const heights = useRef<readonly number[]>([]);
  const viewportWidth = useRef(0);

  const measureChildren = useCallback((): void => {
    const track = trackRef.current;
    if (track === null) return;
    const next: number[] = [];
    for (const child of Array.from(track.children)) {
      next.push((child as HTMLElement).getBoundingClientRect().height);
    }
    heights.current = next;
    const viewport = viewportRef.current;
    if (viewport !== null) viewportWidth.current = viewport.getBoundingClientRect().width;
  }, []);

  /** 第 index 页的高度(缓存;量不到就是 0)。 */
  const heightAt = useCallback((index: number): number => {
    const cached = heights.current[index];
    return typeof cached === 'number' && Number.isFinite(cached) ? cached : 0;
  }, []);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    /*
     * 桌面上的鼠标拖动留给文字选择：页面里全是可复制的行情/资讯文本，鼠标横拖
     * 既翻页又起选区，两个都做不完整。桌面翻页走触控板横滑与页签。
     */
    if (event.pointerType === 'mouse') return;
    if (gesture.current !== null) return;
    gesture.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      axis: 'none',
      heightFor: 0,
      compensation: 0,
      lastX: event.clientX,
      lastAt: Date.now(),
      velocity: 0,
    };
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const current = gesture.current;
    if (current === null || current.pointerId !== event.pointerId) return;
    const dx = event.clientX - current.x;
    const dy = event.clientY - current.y;
    if (current.axis === 'none') {
      if (Math.abs(dx) < AXIS_LOCK_PX && Math.abs(dy) < AXIS_LOCK_PX) return;
      current.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      if (current.axis === 'x') {
        current.compensation = dx === 0 ? 0 : Math.sign(dx) * AXIS_LOCK_PX;
        setTrackTransition(false);
        setDragging(true);
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          /* 老内核/测试环境没有指针捕获:手势仍按坐标算 */
        }
      }
    }
    if (current.axis !== 'x') return;
    // 用户开始拖了:上一次跨页跳转留下的「不播动画」到此为止。
    if (transition.instant) setTransition((previous) => ({ ...previous, instant: false }));
    /*
     * 拖向邻居时视口临时取两者较高者:否则邻居比当前页高的时候,手指拖出来的
     * 那半页会被视口裁掉。松手/取消后 reset 回当前页高度。
     */
    const direction: -1 | 1 = dx < 0 ? 1 : -1;
    if (current.heightFor !== direction) {
      current.heightFor = direction;
      const height = tallerOf(heightAt(props.index), heightAt(props.index + direction));
      const viewport = viewportRef.current;
      if (viewport !== null && height > 0) {
        // 拖动中高度要一步到位:带 180ms 过渡的话,手指下面那块可视区会一直追着长。
        viewport.style.transition = 'none';
        viewport.style.height = `${height}px`;
      }
    }
    const now = Date.now();
    const elapsed = now - current.lastAt;
    if (elapsed > 0) current.velocity = (event.clientX - current.lastX) / elapsed;
    current.lastX = event.clientX;
    current.lastAt = now;
    // 减掉轴锁吞掉的那几像素:内容从第一帧起就和手指 1:1,没有起手的跳变。
    const mx = dx - current.compensation;
    const atStart = props.index <= 0 && mx > 0;
    const atEnd = props.index >= props.count - 1 && mx < 0;
    applyTransform(atStart || atEnd ? mx * EDGE_RESISTANCE : mx, props.index);
  };

  /*
   * 触控板横滑:不 preventDefault —— 横向滚轮在根节点上没有可滚的东西,本来就不会
   * 动页面。纵向分量更大时放手,让根节点照常滚。
   */
  const onWheel = (event: ReactWheelEvent<HTMLDivElement>): void => {
    const now = Date.now();
    // 停顿够久就是另一次手势:滚动一屏之后的残量不该算进下一次横滑。
    if (now - lastWheelAt.current > WHEEL_GESTURE_GAP_MS) {
      wheelAcc.current = 0;
      wheelArmed.current = true;
    }
    lastWheelAt.current = now;

    const dx = wheelPixels(event.deltaX, event.deltaMode);
    const dy = wheelPixels(event.deltaY, event.deltaMode);
    /*
     * 纵向为主 = 用户在手势里表达的是滚动。已经攒的横向位移要一起清掉:滚一屏动态
     * 时每次都有几像素手抖,不清的话「滚完再轻轻侧推一下」就会翻页并把滚动位置
     * 送回顶部 —— 那是比手势没反应更糟的一种坏。
     */
    if (Math.abs(dx) <= Math.abs(dy)) {
      wheelAcc.current = 0;
      return;
    }
    // 这次手势已经翻过一页了:惯性尾巴全部丢掉,也别再读一遍样式。
    if (!wheelArmed.current) return;
    if (hasHorizontalScroller(event.target, viewportRef.current)) return;
    wheelAcc.current += dx;
    const direction = decideWheel(wheelAcc.current, dx, dy);
    if (direction === 0) return;
    wheelAcc.current = 0;
    wheelArmed.current = false;
    const next = props.index + direction;
    if (next >= 0 && next <= props.count - 1) props.onShift(direction);
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const current = gesture.current;
    if (current === null || current.pointerId !== event.pointerId) return;
    const horizontal = current.axis === 'x';
    const dx = event.clientX - current.x;
    const velocity = current.velocity;
    reset();
    if (!horizontal) return;
    const direction = decideSwipe(dx, viewportWidth.current, velocity);
    // 端点没有下一页:往端点外甩一下不该切到不存在的页(手感与原生分页一致)。
    const next = props.index + direction;
    if (direction !== 0 && next >= 0 && next <= props.count - 1) props.onShift(direction);
  };

  /*
   * 视口高度 = 当前页的高度。所有面板都在同一条 track 上(滑动时才能看见相邻页),
   * 但 track 的高度是最高那一页;不裁的话短页(热榜)下面会留一大块空白。
   */
  const measure = useCallback((): void => {
    const viewport = viewportRef.current;
    if (viewport === null) return;
    /*
     * 拖动途中被观察者叫醒(邻居页预取回来、长高了):这时视口必须取两页的较大者,
     * 否则一醒就缩回当前页高度,手指底下那块可视区会突然被裁掉。
     */
    const current = gesture.current;
    const dragging = current !== null && current.axis === 'x';
    const neighbor = current !== null && current.heightFor !== 0 ? current.heightFor : 1;
    const height = dragging
      ? tallerOf(heightAt(props.index), heightAt(props.index + neighbor))
      : heightAt(props.index);
    if (height <= 0) return;
    if (dragging) viewport.style.transition = 'none';
    viewport.style.height = `${height}px`;
  }, [heightAt, props.index]);

  useLayoutEffect(() => {
    measureChildren();
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const track = trackRef.current;
    if (track === null) return undefined;
    // 观察**每一页**:邻居的高度要在它自己长高时就更新,而不是等切过去再量。
    const observer = new ResizeObserver(() => { measureChildren(); measure(); });
    for (const child of Array.from(track.children)) observer.observe(child);
    return () => { observer.disconnect(); };
  }, [measure, measureChildren, props.count]);

  const reset = (): void => {
    setTrackTransition(true);
    const viewport = viewportRef.current;
    if (viewport !== null) viewport.style.transition = '';
    applyTransform(0, props.index);
    if (gesture.current !== null) gesture.current = null;
    setDragging(false);
    measure();
  };

  // 落点跟着 index 走:切页(点标签、键盘、手势)都从当前位移过渡到新页。
  useLayoutEffect(() => {
    applyTransform(0, props.index);
  }, [props.index]);

  /*
   * 手势挂在**视口**而不是 track 上:track 自己带 transform,指针捕获挂在被变换的
   * 元素上在浏览器里不可靠;视口不位移,捕获与坐标都以它为准。
   */
  return createElement('div', {
    ref: viewportRef,
    className: (props.viewportClassName ?? 'dsh-invest-ui-swipe-pager-viewport'),
    onPointerDown,
    onWheel,
    onPointerMove,
    onPointerUp,
    onPointerCancel: reset,
    onPointerLeave: (event: ReactPointerEvent<HTMLDivElement>) => {
      // 指针离开元素且没有捕获时不能继续拖动;有捕获时浏览器不会再发 leave。
      if (gesture.current !== null && gesture.current.axis === 'x') {
        const captured = event.currentTarget.hasPointerCapture?.(event.pointerId) === true;
        if (!captured) reset();
      }
    },
  }, createElement('div', {
    ref: trackRef,
    className: (props.trackClassName ?? 'dsh-invest-ui-swipe-pager-track'),
    'data-dragging': dragging ? 'true' : 'false',
    'data-instant': transition.instant ? 'true' : 'false',
  }, props.children));
}
