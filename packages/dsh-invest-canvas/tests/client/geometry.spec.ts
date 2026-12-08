/**
 * 画布几何:视图变换、吸附与辅助线、框选、边路径、适应画布。
 */

import { describe, expect, it } from 'vitest';
import {
  canvasToScreen,
  edgeGeometry,
  fitView,
  intersects,
  nearestSide,
  rectOfPoints,
  screenToCanvas,
  snapMove,
  snapToGrid,
  zoomAt,
} from '../../src/client/geometry.ts';
import type { CanvasCard } from '../../src/shared/canvas.ts';

function card(id: string, x: number, y: number, w: number, h: number): CanvasCard {
  return { id, type: 'note', x, y, w, h, z: 1, enabled: true, config: {} };
}

describe('视图变换', () => {
  it('屏幕与画布坐标互逆', () => {
    const view = { x: 120, y: -40, zoom: 1.5 };
    const point = screenToCanvas(300, 200, view);
    expect(canvasToScreen(point.x, point.y, view)).toEqual({ x: 300, y: 200 });
  });

  it('以指针为锚缩放:锚点下的画布坐标不动', () => {
    const view = { x: 0, y: 0, zoom: 1 };
    const pointer = { x: 100, y: 50 };
    const before = screenToCanvas(pointer.x, pointer.y, view);
    const next = zoomAt(view, pointer, 2);
    const after = screenToCanvas(pointer.x, pointer.y, next);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
    expect(next.zoom).toBe(2);
  });

  it('缩放夹在 0.25..2.5', () => {
    expect(zoomAt({ x: 0, y: 0, zoom: 1 }, { x: 0, y: 0 }, 99).zoom).toBe(2.5);
    expect(zoomAt({ x: 0, y: 0, zoom: 1 }, { x: 0, y: 0 }, 0.01).zoom).toBe(0.25);
  });
});

describe('吸附与辅助线', () => {
  it('网格吸附到最近的格线', () => {
    expect(snapToGrid(17, 16)).toBe(16);
    expect(snapToGrid(25, 16)).toBe(32);
    expect(snapToGrid(25, 0)).toBe(25);
  });

  it('靠近其它卡片左边时吸附,并给出一条竖辅助线', () => {
    const others = [{ left: 200, top: 300, width: 100, height: 100 }];
    const result = snapMove({ left: 197, top: 50, width: 100, height: 80 }, others, { grid: null, threshold: 6 });
    expect(result.dx).toBe(3);
    expect(result.guides).toHaveLength(1);
    expect(result.guides[0]).toMatchObject({ axis: 'x', position: 200 });
  });

  it('超出阈值不吸;关掉网格也不回落', () => {
    const others = [{ left: 200, top: 0, width: 100, height: 100 }];
    const result = snapMove({ left: 180, top: 40, width: 100, height: 80 }, others, { grid: null, threshold: 6 });
    expect(result.dx).toBe(0);
    expect(result.guides).toHaveLength(0);
  });

  it('网格先行,辅助线优先于网格', () => {
    const others = [{ left: 200, top: 0, width: 100, height: 100 }];
    const result = snapMove({ left: 198, top: 37, width: 100, height: 80 }, others, { grid: 16, threshold: 10 });
    // 198 先吸到 192,再被 200 的左边拉过去(阈值放大到 10 才够得到)。
    expect(result.dx).toBe(8);
    expect(result.dy).toBe(0);
  });

  it('中心对齐也算', () => {
    const others = [{ left: 0, top: 0, width: 200, height: 100 }];
    // 拖动中卡片中心 104,对方中心 100。
    const result = snapMove({ left: 54, top: 300, width: 100, height: 80 }, others, { grid: null, threshold: 6 });
    expect(result.dx).toBe(-4);
  });
});

describe('框选与边', () => {
  it('任意方向拖出的矩形与卡片相交', () => {
    const rect = rectOfPoints({ x: 120, y: 120 }, { x: 20, y: 20 });
    expect(intersects(rect, { left: 100, top: 100, width: 50, height: 50 })).toBe(true);
    expect(intersects(rect, { left: 300, top: 300, width: 50, height: 50 })).toBe(false);
  });

  it('最近边:鼠标落在右边中段就是 right', () => {
    expect(nearestSide({ left: 0, top: 0, width: 100, height: 100 }, { x: 99, y: 50 })).toBe('right');
    expect(nearestSide({ left: 0, top: 0, width: 100, height: 100 }, { x: 50, y: 99 })).toBe('bottom');
  });

  it('边路径是三次贝塞尔,起止锚点跟着两侧走', () => {
    const geometry = edgeGeometry(
      { left: 0, top: 0, width: 100, height: 100 },
      { left: 300, top: 100, width: 100, height: 100 },
      'right',
      'left',
    );
    expect(geometry.start).toEqual({ x: 100, y: 50 });
    expect(geometry.end).toEqual({ x: 300, y: 150 });
    expect(geometry.path.startsWith('M 100 50 C ')).toBe(true);
    expect(geometry.label).toEqual({ x: 200, y: 92 });
  });

  it('适应画布把全部卡片放进视口', () => {
    const cards = [card('c-1', 0, 0, 200, 100), card('c-2', 400, 300, 200, 100)];
    const view = fitView(cards, 1000, 600);
    const topLeft = canvasToScreen(0, 0, view);
    const bottomRight = canvasToScreen(600, 400, view);
    expect(topLeft.x).toBeGreaterThanOrEqual(0);
    expect(topLeft.y).toBeGreaterThanOrEqual(0);
    expect(bottomRight.x).toBeLessThanOrEqual(1000);
    expect(bottomRight.y).toBeLessThanOrEqual(600);
  });
});
