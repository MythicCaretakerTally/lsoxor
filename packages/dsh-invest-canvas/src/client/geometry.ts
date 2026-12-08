/**
 * 画布几何:视图变换、网格吸附、对齐辅助线、框选命中、边路径与「适应画布」。
 *
 * 全是纯函数。画布上的每一次拖动/缩放/连线都只经过这里,所以吸附与命中可以在
 * vitest 里逐条钉住 —— 不需要真实浏览器,也不需要浮点布局。
 *
 * @module dsh-invest-canvas/client/geometry
 */

import { CANVAS_MAX_ZOOM, CANVAS_MIN_ZOOM } from '../shared/canvas.ts';
import type { CanvasCard, CanvasEdge, CanvasSide } from '../shared/canvas.ts';
import { GUIDE_THRESHOLD } from './constants.ts';

/** 画布坐标里的一个点。 */
export interface Point {
  readonly x: number;
  readonly y: number;
}

/** 视图(pan/zoom)。 */
export interface Viewport {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

/** 轴对齐矩形。 */
export interface Rect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** 一条对齐辅助线(画布坐标)。 */
export interface Guide {
  readonly axis: 'x' | 'y';
  readonly position: number;
  readonly from: number;
  readonly to: number;
}

/** 一次拖动的吸附结果:位移与要画的辅助线。 */
export interface SnapResult {
  readonly dx: number;
  readonly dy: number;
  readonly guides: readonly Guide[];
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function clampZoom(zoom: number): number {
  return clamp(zoom, CANVAS_MIN_ZOOM, CANVAS_MAX_ZOOM);
}

/** 屏幕坐标 → 画布坐标。`offset` 是画布元素相对视口的左上角。 */
export function screenToCanvas(px: number, py: number, view: Viewport): Point {
  return { x: (px - view.x) / view.zoom, y: (py - view.y) / view.zoom };
}

/** 画布坐标 → 屏幕坐标。 */
export function canvasToScreen(x: number, y: number, view: Viewport): Point {
  return { x: x * view.zoom + view.x, y: y * view.zoom + view.y };
}

/** 以某个屏幕点为锚缩放:锚点下的画布坐标保持不动。 */
export function zoomAt(view: Viewport, pointer: Point, nextZoom: number): Viewport {
  const zoom = clampZoom(nextZoom);
  const anchor = screenToCanvas(pointer.x, pointer.y, view);
  return {
    zoom,
    x: pointer.x - anchor.x * zoom,
    y: pointer.y - anchor.y * zoom,
  };
}

/** 缩放一个视图,保持视口中心稳定。 */
export function zoomAroundCenter(view: Viewport, width: number, height: number, nextZoom: number): Viewport {
  return zoomAt(view, { x: width / 2, y: height / 2 }, nextZoom);
}

/** 网格吸附:把值吸到最近的格线。 */
export function snapToGrid(value: number, size: number): number {
  if (size <= 0) return value;
  return Math.round(value / size) * size;
}

/** 一张卡的矩形。 */
export function rectOf(card: Pick<CanvasCard, 'x' | 'y' | 'w' | 'h'>): Rect {
  return { left: card.x, top: card.y, width: card.w, height: card.h };
}

/** 两个矩形是否相交(边缘接触算相交:框选时擦过也算选中)。 */
export function intersects(a: Rect, b: Rect): boolean {
  return a.left <= b.left + b.width
    && a.left + a.width >= b.left
    && a.top <= b.top + b.height
    && a.top + a.height >= b.top;
}

/** 由两个角点造矩形(框选用,任意方向拖)。 */
export function rectOfPoints(a: Point, b: Point): Rect {
  return {
    left: Math.min(a.x, b.x),
    top: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  };
}

/**
 * 拖动时的吸附:先吸网格,再吸其它卡片的左/中/右与上/中/下。
 *
 * 辅助线优先于网格 —— 用户的意图是「跟上面那张对齐」,不是「落在第 3 格」。
 * @param rect - 拖动中的矩形(未吸附)。
 * @param others - 其它卡片的矩形(不含被拖的那张)。
 * @param options - `grid` 为 null 表示不吸网格;`threshold` 是画布单位(调用方按缩放换算)。
 * @returns 位移与辅助线(没有命中时 `guides` 为空)。
 */
export function snapMove(
  rect: Rect,
  others: readonly Rect[],
  options: { readonly grid: number | null; readonly threshold?: number },
): SnapResult {
  const threshold = options.threshold ?? GUIDE_THRESHOLD;
  let left = rect.left;
  let top = rect.top;
  if (options.grid !== null && options.grid > 0) {
    left = snapToGrid(left, options.grid);
    top = snapToGrid(top, options.grid);
  }
  const width = rect.width;
  const height = rect.height;
  const xCandidates = [left, left + width / 2, left + width];
  const yCandidates = [top, top + height / 2, top + height];
  let bestX: { delta: number; position: number; from: number; to: number } | undefined;
  let bestY: { delta: number; position: number; from: number; to: number } | undefined;

  for (const other of others) {
    const otherX = [other.left, other.left + other.width / 2, other.left + other.width];
    const otherY = [other.top, other.top + other.height / 2, other.top + other.height];
    for (const candidate of xCandidates) {
      for (const target of otherX) {
        const delta = target - candidate;
        if (Math.abs(delta) > threshold) continue;
        if (bestX === undefined || Math.abs(delta) < Math.abs(bestX.delta)) {
          bestX = {
            delta,
            position: target,
            from: Math.min(other.top, top),
            to: Math.max(other.top + other.height, top + height),
          };
        }
      }
    }
    for (const candidate of yCandidates) {
      for (const target of otherY) {
        const delta = target - candidate;
        if (Math.abs(delta) > threshold) continue;
        if (bestY === undefined || Math.abs(delta) < Math.abs(bestY.delta)) {
          bestY = {
            delta,
            position: target,
            from: Math.min(other.left, left),
            to: Math.max(other.left + other.width, left + width),
          };
        }
      }
    }
  }

  const guides: Guide[] = [];
  const dx = bestX?.delta ?? 0;
  const dy = bestY?.delta ?? 0;
  // 位移之后再看辅助线的跨度,否则线会停在吸附前的位置上。
  if (bestX !== undefined) {
    guides.push({ axis: 'x', position: bestX.position, from: Math.min(bestX.from, top + dy), to: Math.max(bestX.to, top + dy + height) });
  }
  if (bestY !== undefined) {
    guides.push({ axis: 'y', position: bestY.position, from: Math.min(bestY.from, left + dx), to: Math.max(bestY.to, left + dx + width) });
  }
  return { dx, dy, guides };
}

/** 画布内容的包围盒;空画布给 `undefined`。 */
export function boundsOf(cards: readonly CanvasCard[]): Rect | undefined {
  if (cards.length === 0) return undefined;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const card of cards) {
    left = Math.min(left, card.x);
    top = Math.min(top, card.y);
    right = Math.max(right, card.x + card.w);
    bottom = Math.max(bottom, card.y + card.h);
  }
  return { left, top, width: right - left, height: bottom - top };
}

/**
 * 把整张画布放进视口。
 * @param cards - 全部卡片。
 * @param width - 视口宽(px)。
 * @param height - 视口高(px)。
 * @param padding - 四周留白(px)。
 * @returns 视图;空画布给默认值(1:1、原点居中)。
 */
export function fitView(
  cards: readonly CanvasCard[],
  width: number,
  height: number,
  padding = 48,
): Viewport {
  const bounds = boundsOf(cards);
  if (bounds === undefined || width <= 0 || height <= 0) {
    return { x: width / 2, y: height / 2, zoom: 1 };
  }
  const zoom = clampZoom(Math.min(
    (width - padding * 2) / Math.max(bounds.width, 1),
    (height - padding * 2) / Math.max(bounds.height, 1),
    1,
  ));
  return {
    zoom,
    x: (width - bounds.width * zoom) / 2 - bounds.left * zoom,
    y: (height - bounds.height * zoom) / 2 - bounds.top * zoom,
  };
}

/** 四条边的单位方向。 */
const SIDE_VECTOR: Record<CanvasSide, Point> = {
  right: { x: 1, y: 0 },
  left: { x: -1, y: 0 },
  bottom: { x: 0, y: 1 },
  top: { x: 0, y: -1 },
};

/** 一条边的锚点。 */
export function anchorOf(rect: Rect, side: CanvasSide): Point {
  switch (side) {
    case 'left':
      return { x: rect.left, y: rect.top + rect.height / 2 };
    case 'right':
      return { x: rect.left + rect.width, y: rect.top + rect.height / 2 };
    case 'top':
      return { x: rect.left + rect.width / 2, y: rect.top };
    case 'bottom':
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height };
  }
}

/** 离某点最近的一条边(连线时目标卡用哪一侧)。 */
export function nearestSide(rect: Rect, point: Point): CanvasSide {
  const distances: Array<{ side: CanvasSide; distance: number }> = [
    { side: 'left', distance: Math.abs(point.x - rect.left) },
    { side: 'right', distance: Math.abs(point.x - (rect.left + rect.width)) },
    { side: 'top', distance: Math.abs(point.y - rect.top) },
    { side: 'bottom', distance: Math.abs(point.y - (rect.top + rect.height)) },
  ];
  return distances.reduce((best, one) => (one.distance < best.distance ? one : best)).side;
}

/** 一条边的几何:路径、锚点与标签位置。 */
export interface EdgeGeometry {
  readonly path: string;
  readonly start: Point;
  readonly end: Point;
  readonly label: Point;
}

/**
 * 用三次贝塞尔连接两条边。
 * @param from - 起点卡片的矩形。
 * @param to - 终点卡片的矩形。
 * @param fromSide - 起点侧。
 * @param toSide - 终点侧。
 * @returns SVG `d` 与锚点。
 */
export function edgeGeometry(from: Rect, to: Rect, fromSide: CanvasSide, toSide: CanvasSide): EdgeGeometry {
  const start = anchorOf(from, fromSide);
  const end = anchorOf(to, toSide);
  const distance = Math.hypot(end.x - start.x, end.y - start.y);
  const offset = clamp(distance * 0.45, 28, 160);
  const a = SIDE_VECTOR[fromSide];
  const b = SIDE_VECTOR[toSide];
  const c1 = { x: start.x + a.x * offset, y: start.y + a.y * offset };
  const c2 = { x: end.x + b.x * offset, y: end.y + b.y * offset };
  return {
    path: `M ${round(start.x)} ${round(start.y)} C ${round(c1.x)} ${round(c1.y)}, ${round(c2.x)} ${round(c2.y)}, ${round(end.x)} ${round(end.y)}`,
    start,
    end,
    label: {
      x: (start.x + end.x) / 2,
      y: (start.y + end.y) / 2 - 8,
    },
  };
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/** 卡片的边在文档里的 id 集合(删卡后 UI 用来清理选中)。 */
export function edgeIdsOf(edges: readonly CanvasEdge[], cardId: string): readonly string[] {
  return edges.filter((edge) => edge.from === cardId || edge.to === cardId).map((edge) => edge.id);
}

/** 拖动位移:按缩放换算成画布单位,并保留亚像素以便辅助线精确对齐。 */
export function dragDelta(dxScreen: number, dyScreen: number, zoom: number): Point {
  return { x: dxScreen / zoom, y: dyScreen / zoom };
}

/** 在视口大小变化时把视图夹在合理范围(避免缩放后画布跑到视口外)。 */
export function clampViewToSize(view: Viewport, width: number, height: number): Viewport {
  if (width <= 0 || height <= 0) return view;
  const margin = 280;
  return {
    zoom: clampZoom(view.zoom),
    x: clamp(view.x, -margin - 2400 * view.zoom, width + margin),
    y: clamp(view.y, -margin - 2400 * view.zoom, height + margin),
  };
}
