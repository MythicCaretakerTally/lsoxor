// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 详情图预加载深度：可见根数 + 20%。
 */

import { describe, expect, test } from 'vitest';
import { preloadDepthFor, visibleBarsBetween } from '../../src/client/detail-preload.ts';

describe('detail preload depth', () => {
  test('按可见时间区间算根数', () => {
    expect(visibleBarsBetween(0, 199 * 60_000, 60_000)).toBe(200);
    expect(visibleBarsBetween(0, 0, 60_000)).toBe(1);
    expect(visibleBarsBetween(10, 0, 60_000)).toBeUndefined();
    expect(visibleBarsBetween(0, 100, 0)).toBeUndefined();
  });

  test('目标深度是可见根数 + 20%，向上取整', () => {
    expect(preloadDepthFor(200)).toBe(240);
    expect(preloadDepthFor(201)).toBe(242);
    expect(preloadDepthFor(500)).toBe(600);
    expect(preloadDepthFor(undefined)).toBeUndefined();
    expect(preloadDepthFor(0)).toBeUndefined();
  });
});
