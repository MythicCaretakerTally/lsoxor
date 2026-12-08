// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 窗口几何数学的单测。
 *
 * 这一层是纯函数,所以每条规则都能被**单独**钉住 —— 而窗口管理器里真正会出错的就是这些数:
 * 窗口被推出框外再也点不到、缩到下限时整体跳一下、级联到第 20 个跑到屏幕外。
 */

import { describe, expect, it } from 'vitest';
import {
  CASCADE,
  CASCADE_STEPS,
  KEEP_ON_SCREEN,
  WINDOW_MIN,
  cascadeGeometry,
  clampToFrame,
  resizeWindow,
  type FrameSize,
  type ResizeHandle,
} from '../../src/client/invest/index.ts';

/** 一个够大的帧。 */
const FRAME: FrameSize = { width: 1_200, height: 800 };

/** 八个把手。 */
const HANDLES: readonly ResizeHandle[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];

describe('夹回帧内', () => {
  it('装得下就整个留在框内(不动)', () => {
    const geometry = { x: 100, y: 100, w: 400, h: 300 };
    expect(clampToFrame(geometry, FRAME)).toEqual(geometry);
  });

  it('推到右边:至少保住 KEEP_ON_SCREEN 可见(而不是整个消失)', () => {
    const clamped = clampToFrame({ x: 5_000, y: 0, w: 400, h: 300 }, FRAME);
    expect(clamped.x).toBe(FRAME.width - KEEP_ON_SCREEN);
  });

  it('推到左边:另一侧至少保住 KEEP_ON_SCREEN', () => {
    const clamped = clampToFrame({ x: -5_000, y: 0, w: 400, h: 300 }, FRAME);
    expect(clamped.x).toBe(KEEP_ON_SCREEN - 400);
  });

  it('推到下边与上边同理', () => {
    expect(clampToFrame({ x: 0, y: 9_000, w: 400, h: 300 }, FRAME).y).toBe(FRAME.height - KEEP_ON_SCREEN);
    expect(clampToFrame({ x: 0, y: -9_000, w: 400, h: 300 }, FRAME).y).toBe(KEEP_ON_SCREEN - 300);
  });

  it('尺寸小于下限时抬到下限(而不是留一个没有把手的小方块)', () => {
    const clamped = clampToFrame({ x: 10, y: 10, w: 1, h: 1 }, FRAME);
    expect(clamped).toMatchObject({ w: WINDOW_MIN.w, h: WINDOW_MIN.h });
  });

  it('比帧还大的窗口**不**被压窄 —— 压窄会改掉用户的布局意图', () => {
    const clamped = clampToFrame({ x: 0, y: 0, w: 2_000, h: 1_500 }, FRAME);
    expect(clamped).toMatchObject({ w: 2_000, h: 1_500 });
  });

  it('帧小到区间反了也给确定结果(不抛、不 NaN)', () => {
    const tiny: FrameSize = { width: 10, height: 10 };
    const clamped = clampToFrame({ x: 0, y: 0, w: 400, h: 300 }, tiny);
    expect(clamped.x).toBe(tiny.width - KEEP_ON_SCREEN);
    expect(clamped.y).toBe(tiny.height - KEEP_ON_SCREEN);
    expect(Number.isFinite(clamped.x)).toBe(true);
  });
});

describe('缩放', () => {
  const base = { x: 100, y: 100, w: 400, h: 300 };

  it('八个把手各自只动它该动的那一侧', () => {
    const east = resizeWindow(base, 'e', 50, 0);
    expect(east).toMatchObject({ x: 100, w: 450 });
    const south = resizeWindow(base, 's', 0, 50);
    expect(south).toMatchObject({ y: 100, h: 350 });
    const west = resizeWindow(base, 'w', 50, 0);
    expect(west).toMatchObject({ x: 150, w: 350 });
    const north = resizeWindow(base, 'n', 0, 50);
    expect(north).toMatchObject({ y: 150, h: 250 });
    const southEast = resizeWindow(base, 'se', 50, 50);
    expect(southEast).toEqual({ x: 100, y: 100, w: 450, h: 350 });
    const northWest = resizeWindow(base, 'nw', 50, 50);
    expect(northWest).toEqual({ x: 150, y: 150, w: 350, h: 250 });
    const northEast = resizeWindow(base, 'ne', 50, 50);
    expect(northEast).toEqual({ x: 100, y: 150, w: 450, h: 250 });
    const southWest = resizeWindow(base, 'sw', 50, 50);
    expect(southWest).toEqual({ x: 150, y: 100, w: 350, h: 350 });
  });

  it('位移是"跟着指针走":北/西把手的正位移是缩小,而不是放大', () => {
    // 这条容易写反:把手的位移是**指针的位移**,不是"尺寸的变化量"。
    expect(resizeWindow(base, 'n', 0, 20).h).toBeLessThan(base.h);
    expect(resizeWindow(base, 'w', 20, 0).w).toBeLessThan(base.w);
    expect(resizeWindow(base, 'e', 20, 0).w).toBeGreaterThan(base.w);
    expect(resizeWindow(base, 's', 0, 20).h).toBeGreaterThan(base.h);
  });

  it('拖出去再拖回来回到原样(没有累积漂移)', () => {
    for (const handle of HANDLES) {
      const moved = resizeWindow(base, handle, 20, 20);
      expect(resizeWindow(moved, handle, -20, -20), handle).toEqual(base);
    }
  });

  it('缩到下限时**保持对侧不动**(否则到达下限那一刻窗口会整体跳一下)', () => {
    const shrunk = resizeWindow(base, 'w', 10_000, 0);
    expect(shrunk.w).toBe(WINDOW_MIN.w);
    // 右侧边界不动:x + w 等于原来的 100 + 400。
    expect(shrunk.x + shrunk.w).toBe(base.x + base.w);
    const topshrunk = resizeWindow(base, 'n', 0, 10_000);
    expect(topshrunk.h).toBe(WINDOW_MIN.h);
    expect(topshrunk.y + topshrunk.h).toBe(base.y + base.h);
  });

  it('给出帧时顺带夹一次,且与"先缩放再夹"完全一致', () => {
    const resized = resizeWindow(base, 'e', 500, 500, { frame: FRAME });
    expect(resized).toEqual(clampToFrame(resizeWindow(base, 'e', 500, 500), FRAME));
    // 一个真的会触发夹取的例子:起点已经越过了允许的右边界。
    const beyond = resizeWindow({ x: 1_180, y: 700, w: 400, h: 300 }, 'e', 100, 0, { frame: FRAME });
    expect(beyond.w).toBe(500);
    expect(beyond.x).toBe(FRAME.width - KEEP_ON_SCREEN);
  });

  it('自定义最小尺寸会被尊重', () => {
    const resized = resizeWindow(base, 'e', -10_000, 0, { min: { w: 10, h: 10 } });
    expect(resized.w).toBe(10);
  });
});

describe('级联', () => {
  const base = { x: 48, y: 48, w: 560, h: 380 };

  it('第一个不动,之后逐个错开', () => {
    expect(cascadeGeometry(base, 0)).toEqual(base);
    expect(cascadeGeometry(base, 1)).toEqual({ ...base, x: base.x + CASCADE.x, y: base.y + CASCADE.y });
    expect(cascadeGeometry(base, 2)).toEqual({ ...base, x: base.x + 2 * CASCADE.x, y: base.y + 2 * CASCADE.y });
  });

  it('偏移**循环** —— 第 20 个窗口不该被推到框外', () => {
    expect(cascadeGeometry(base, CASCADE_STEPS)).toEqual(base);
    expect(cascadeGeometry(base, CASCADE_STEPS + 1)).toEqual(cascadeGeometry(base, 1));
    expect(cascadeGeometry(base, 20)).toEqual(cascadeGeometry(base, 20 % CASCADE_STEPS));
  });

  it('只改位置,不改尺寸', () => {
    expect(cascadeGeometry(base, 3)).toMatchObject({ w: base.w, h: base.h });
  });
});
