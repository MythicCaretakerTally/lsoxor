// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 窗口的几何数学。
 *
 * **纯函数,不碰 DOM、不读时钟。** 把它单独成模块的理由是:窗口管理器里真正会出错的是
 * 这些数,而不是指针事件本身 —— 而数是可以在没有浏览器的情况下钉死的。
 *
 * ## 坐标系:帧坐标,不是视口坐标
 *
 * 浮层挂在宿主的 `shell.overlay` 上,它的包含块是 `.frame`(`position: relative`),
 * 所以几何的参照系是**应用帧**。这比"视口坐标"更好:窗口在用户缩放浏览器窗口时不会漂。
 * 代价是帧尺寸变化时几何**不重算** —— 只在渲染期调 {@link clampToFrame}。
 *
 * ## 为什么允许窗口露在框外
 *
 * 一律裁进框内看起来更整齐,但会把"把窗口推到边上"变成不可能,而且用户**看不到**
 * 自己被移动的窗口去哪了。所以规则是:**装得下就整个留在框内;装不下至少保住
 * {@link KEEP_ON_SCREEN} 像素** —— 标题栏(能拖回来)与右下角缩放点(能改回来)。
 * 这条不是审美:既有实现里第一次真机检查就是这么把窗口弄丢的
 * (挂到屏幕底边外,连自己的缩放角都看不见)。
 *
 * @module dsh-invest/client/invest/geometry
 */

import type { WindowGeometry } from './types.ts';

/** 帧的尺寸。**不是 `window.innerWidth`** —— 见文件头。 */
export interface FrameSize {
  /** 宽。 */
  readonly width: number;
  /** 高。 */
  readonly height: number;
}

/** 一个尺寸。 */
export interface WindowSize {
  /** 宽。 */
  readonly w: number;
  /** 高。 */
  readonly h: number;
}

/** 至少露出的像素。取 48 是因为它同时容得下标题栏的高度与缩放点的边长。 */
export const KEEP_ON_SCREEN = 48;

/** 窗口的最小尺寸。小于它就没有可用的内容区与把手。 */
export const WINDOW_MIN: WindowSize = { w: 240, h: 160 };

/** 级联偏移:连续打开多个窗口时逐个错开。 */
export const CASCADE = { x: 28, y: 24 };

/**
 * 级联**循环**的步数。
 *
 * 必须循环:第 20 个窗口如果还按 `20 × 28px` 偏移,它会被推到框外 ——
 * 而"打开一个看不见的窗口"是最难被用户理解的一种失败。
 */
export const CASCADE_STEPS = 6;

/** 把 `value` 夹进 `[low, high]`。区间反了(极小帧)时取 `high`,于是结果确定。 */
function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high);
}

/**
 * 把窗口夹回帧内,并把尺寸抬到最小。
 *
 * 每个方向的上界是"只剩 {@link KEEP_ON_SCREEN} 可见",下界是"另一侧只剩
 * {@link KEEP_ON_SCREEN} 可见"。所以一个比帧还宽的窗口会保留两侧各露出一部分；压窄会改变用户的布局意图。
 * @param geometry - 目标几何。
 * @param frame - 帧尺寸。
 * @returns 夹好之后的几何(新对象)。
 */
export function clampToFrame(geometry: WindowGeometry, frame: FrameSize): WindowGeometry {
  const w = Math.max(geometry.w, WINDOW_MIN.w);
  const h = Math.max(geometry.h, WINDOW_MIN.h);
  return {
    x: clamp(geometry.x, KEEP_ON_SCREEN - w, frame.width - KEEP_ON_SCREEN),
    y: clamp(geometry.y, KEEP_ON_SCREEN - h, frame.height - KEEP_ON_SCREEN),
    w,
    h,
  };
}

/** 八个缩放把手。 */
export type ResizeHandle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

/**
 * 按把手与位移算出新的几何。
 *
 * 四个方向各自判断而不是八个分支:把手名字里**含** `w`/`e`/`n`/`s` 就说明它动那一侧,
 * 于是八个把手落在四条规则上,而不是八份可能互相漂移的代码。
 *
 * 缩到最小尺寸时**保持对侧不动**(先把 `x` 让出去再定 `w`),否则窗口会在到达下限的
 * 那一刻整体跳一下 —— 那是拖拽手感里最容易察觉的一种瑕疵。
 * @param geometry - 起始几何。
 * @param handle - 被拖的把手。
 * @param deltaX - 水平位移(像素,右为正)。
 * @param deltaY - 垂直位移(像素,下为正)。
 * @param options - 最小尺寸与(可选的)帧夹取。
 * @returns 新的几何。
 */
export function resizeWindow(
  geometry: WindowGeometry,
  handle: ResizeHandle,
  deltaX: number,
  deltaY: number,
  options: { readonly min?: WindowSize; readonly frame?: FrameSize } = {},
): WindowGeometry {
  const min = options.min ?? WINDOW_MIN;
  let { x, y, w, h } = geometry;
  if (handle.includes('w')) {
    const next = Math.max(min.w, w - deltaX);
    x += w - next;
    w = next;
  }
  // 注意不是 else:未来的把手若有交叉语义,两条都该生效。
  if (handle.includes('e')) w = Math.max(min.w, w + deltaX);
  if (handle.includes('n')) {
    const next = Math.max(min.h, h - deltaY);
    y += h - next;
    h = next;
  }
  if (handle.includes('s')) h = Math.max(min.h, h + deltaY);
  const resized: WindowGeometry = { x, y, w, h };
  return options.frame === undefined ? resized : clampToFrame(resized, options.frame);
}

/**
 * 级联出一个新窗口的位置。
 *
 * 只改位置,不改尺寸:描述符给的尺寸是作者对内容的判断,不该被布局策略覆盖。
 * @param base - 基准几何(通常是描述符默认值)。
 * @param index - 当前已有多少个窗口。
 * @returns 错开之后的几何。
 */
export function cascadeGeometry(base: WindowGeometry, index: number): WindowGeometry {
  const step = index % CASCADE_STEPS;
  return { ...base, x: base.x + step * CASCADE.x, y: base.y + step * CASCADE.y };
}
