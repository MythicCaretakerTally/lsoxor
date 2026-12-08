/**
 * 一级导航条压住了页面哪条边、多大。
 *
 * 导航条是**浮层**（`position: absolute`），不占 tab 页面的布局空间。页面照旧铺满
 * 整个面板，内容要不要让开由页面自己决定：列表/表格让开，画布可以不让开。所以这里
 * 只描述事实，不给结论。
 *
 * 两个消费面：
 *  · CSS —— `InvestApp` 把同一份值写成继承的自定义属性（`--dsh-invest-nav-inset-*`
 *    与 `--dsh-invest-nav-width/height`），页面样式表直接读，不依赖 JS；
 *  · JS —— `InvestNavPageProps.navGeometry`（可选）给需要按导航矩形排版/落点的页面。
 *
 * @module dsh-invest/client/invest/nav-geometry
 */

/** 导航条的两档形态：宽屏左侧竖栏 / 窄屏底部横栏。 */
export type NavDock = 'rail' | 'bottom';

/**
 * 内容至少要让出的四向内边距（px）；只有导航条压住的那一边非零。
 *
 * 宽档自动收起时左边距是 0：导航是「指针到左缘才出现」的浮层，不长期占页面。
 */
export interface NavInset {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

/** 导航条在应用容器内的矩形（相对容器左上角，px）。 */
export interface NavRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** 应用容器自身的尺寸（用来把导航矩形换算成「离哪条边多远」）。 */
export interface NavViewport {
  readonly width: number;
  readonly height: number;
}

/** 一级导航条当前的几何。 */
export interface NavGeometry {
  /** 竖栏还是底部横栏。 */
  readonly dock: NavDock;
  /** 导航条自身占据的厚度：竖栏读宽度，横栏读高度。 */
  readonly thickness: number;
  /** 内容要让出的内边距。 */
  readonly inset: NavInset;
  /** 导航条在容器内的矩形；没有导航条或还没量到时为 null。 */
  readonly rect: NavRect | null;
}

const NO_INSET: NavInset = Object.freeze({ top: 0, right: 0, bottom: 0, left: 0 });

/** 没有导航条（或还没量到）时的值：页面不额外让位。 */
export const NAV_GEOMETRY_NONE: NavGeometry = Object.freeze({
  dock: 'rail',
  thickness: 0,
  inset: NO_INSET,
  rect: null,
});

/** 亚像素噪声会让 ResizeObserver 抖动，统一收到 0.01px。 */
function px(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * 由实测矩形造一份几何。
 *
 * 内边距按**导航条实际压住的范围**算，不是按厚度算：浮层有外边距时，竖栏让出的
 * 是「离左缘多远才越过导航条」，而不是导航条自己的宽度。这样换成浮动胶囊也不会
 * 让内容压到它的 8px 外边距上。
 * @param dock - 当前形态。
 * @param rect - 导航条相对容器的矩形；null 表示没有导航条。
 * @param view - 应用容器尺寸（换算底边/右边距离用）。
 * @param railOverlay - 竖栏是「自动收起的浮层」：页面不必再为它让出左边距。
 * @returns 几何快照。
 */
export function navGeometryOf(
  dock: NavDock,
  rect: NavRect | null,
  view: NavViewport,
  railOverlay = false,
): NavGeometry {
  if (rect === null) return dock === NAV_GEOMETRY_NONE.dock ? NAV_GEOMETRY_NONE : { ...NAV_GEOMETRY_NONE, dock };
  const left = px(rect.left);
  const top = px(rect.top);
  const width = px(rect.width);
  const height = px(rect.height);
  const thickness = Math.max(0, dock === 'rail' ? width : height);
  const inset = dock === 'rail'
    ? { top: 0, right: 0, bottom: 0, left: railOverlay ? 0 : px(left + width) }
    : { top: 0, right: 0, bottom: px(Math.max(0, view.height - top)), left: 0 };
  return {
    dock,
    thickness,
    inset,
    rect: { left, top, width, height },
  };
}

/**
 * 两份几何是否一模一样（用来挡住无意义的重渲染）。
 * @param a - 一份。
 * @param b - 另一份。
 * @returns 所有数值都相等时为 true。
 */
export function sameNavGeometry(a: NavGeometry, b: NavGeometry): boolean {
  if (a === b) return true;
  if (a.dock !== b.dock || a.thickness !== b.thickness) return false;
  if (a.inset.top !== b.inset.top || a.inset.right !== b.inset.right
    || a.inset.bottom !== b.inset.bottom || a.inset.left !== b.inset.left) return false;
  if (a.rect === null || b.rect === null) return a.rect === b.rect;
  return a.rect.left === b.rect.left && a.rect.top === b.rect.top
    && a.rect.width === b.rect.width && a.rect.height === b.rect.height;
}

/**
 * 导航浮层的锚点矩形（相对应用容器，px）。
 *
 * 只要触发按钮的位置：浮层贴在这一项旁边，而不是贴在导航条旁边 —— 底部横栏
 * 条目多时导航条自己会横向滚动，贴导航条会让浮层指向整条栏而不是那个图标。
 */
export interface NavPopoverAnchor {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** 浮层在应用容器里的落点。`top` 与 `bottom` 互斥，给样式直接用。 */
export interface NavPopoverPlacement {
  readonly left: number;
  readonly width: number;
  readonly top: number | null;
  readonly bottom: number | null;
  /** 可用高度上限；超出时内容区自己滚动。 */
  readonly maxHeight: number;
}

/** 浮层与锚点/容器边缘的间距。 */
const POPOVER_MARGIN = 8;

/** 浮层与触发按钮之间的间距。 */
const POPOVER_GAP = 8;

/** 从「锚点 + 容器」算出浮层落点。纯函数，框外/零尺寸也给出确定值。 */
export function navPopoverPlacement(
  dock: NavDock,
  anchor: NavPopoverAnchor,
  container: NavViewport,
): NavPopoverPlacement {
  const width = Math.max(0, container.width);
  const height = Math.max(0, container.height);
  if (dock === 'bottom') {
    const popWidth = Math.max(160, Math.min(320, width - POPOVER_MARGIN * 2));
    const centered = anchor.left + anchor.width / 2 - popWidth / 2;
    const left = clamp(centered, POPOVER_MARGIN, Math.max(POPOVER_MARGIN, width - popWidth - POPOVER_MARGIN));
    // 底边贴着锚点上方；`bottom` 是相对容器底边的距离，容器变矮也不会把浮层顶出视口。
    const bottom = Math.max(POPOVER_MARGIN, height - anchor.top + POPOVER_GAP);
    const maxHeight = Math.max(0, Math.min(360, anchor.top - POPOVER_GAP - POPOVER_MARGIN));
    return { left: px(left), width: px(popWidth), top: null, bottom: px(bottom), maxHeight: px(maxHeight) };
  }
  const left = anchor.left + anchor.width + POPOVER_GAP;
  const popWidth = Math.max(160, Math.min(320, width - left - POPOVER_MARGIN));
  const top = clamp(anchor.top, POPOVER_MARGIN, Math.max(POPOVER_MARGIN, height - POPOVER_MARGIN - 120));
  const maxHeight = Math.max(0, height - top - POPOVER_MARGIN);
  return { left: px(left), width: px(popWidth), top: px(top), bottom: null, maxHeight: px(maxHeight) };
}

/** 把尺寸夹进 `[low, high]`；区间反了（极小容器）时取 `high`。 */
function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high);
}

/**
 * 两份浮层落点是否一模一样（挡住滚动/尺寸观察里的无意义重渲染）。
 * @param a - 一份。
 * @param b - 另一份。
 * @returns 所有数值都相等时为 true。
 */
export function sameNavPopoverPlacement(
  a: NavPopoverPlacement | null,
  b: NavPopoverPlacement | null,
): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  return a.left === b.left && a.width === b.width && a.top === b.top
    && a.bottom === b.bottom && a.maxHeight === b.maxHeight;
}
