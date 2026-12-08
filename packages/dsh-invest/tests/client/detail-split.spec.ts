// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 详情宽屏分栏的夹取与落盘。
 *
 * 宽度阈值、静态区间与「按当前宽度再夹一次」是三条独立判据：阈值决定分栏开不
 * 开，静态区间兜住手改的 localStorage，宽度夹取保证右侧 tab 不被压没。
 */

import { afterEach, describe, expect, test } from 'vitest';
import {
  DETAIL_CHART_MIN_PX,
  DETAIL_SIDE_MIN_PX,
  DETAIL_SPLIT_DEFAULT_PCT,
  DETAIL_SPLIT_HANDLE_PX,
  DETAIL_SPLIT_MAX_PCT,
  DETAIL_SPLIT_MIN_PCT,
  DETAIL_SPLIT_STORAGE_KEY,
  clampDetailSplit,
  detailSplitBounds,
  readDetailSplitPct,
  writeDetailSplitPct,
} from '../../src/client/detail-split.ts';

afterEach(() => {
  try {
    globalThis.localStorage?.removeItem(DETAIL_SPLIT_STORAGE_KEY);
  } catch {
    // 存储不可用的环境里没有东西可清。
  }
});

describe('detailSplitBounds', () => {
  test('宽度未知或不到 900 时用静态区间', () => {
    expect(detailSplitBounds(0)).toEqual({ min: DETAIL_SPLIT_MIN_PCT, max: DETAIL_SPLIT_MAX_PCT });
    expect(detailSplitBounds(899)).toEqual({ min: DETAIL_SPLIT_MIN_PCT, max: DETAIL_SPLIT_MAX_PCT });
  });

  test('宽屏按左图最小宽度与右侧最小宽度收窄', () => {
    const { min, max } = detailSplitBounds(1000);
    expect(min).toBe(Math.max(DETAIL_SPLIT_MIN_PCT, Math.ceil((DETAIL_CHART_MIN_PX / 1000) * 100)));
    expect(max).toBe(Math.min(
      DETAIL_SPLIT_MAX_PCT,
      Math.floor(((1000 - DETAIL_SPLIT_HANDLE_PX - DETAIL_SIDE_MIN_PX) / 1000) * 100),
    ));
    // 60% 仍在区间内，默认值在宽屏下不该被改掉。
    expect(clampDetailSplit(DETAIL_SPLIT_DEFAULT_PCT, 1000)).toBe(DETAIL_SPLIT_DEFAULT_PCT);
  });

  test('窗口从宽拖窄时把越界占比夹回来，不让右栏归零', () => {
    expect(clampDetailSplit(72, 1000)).toBeLessThanOrEqual(72);
    expect(clampDetailSplit(1000, 950)).toBeLessThanOrEqual(72);
    expect(clampDetailSplit(-10, 950)).toBeGreaterThanOrEqual(DETAIL_SPLIT_MIN_PCT);
  });

  test('非有限值退回默认值；静态区间外的手改值被夹取', () => {
    expect(clampDetailSplit(Number.NaN)).toBe(DETAIL_SPLIT_DEFAULT_PCT);
    expect(clampDetailSplit(Number.POSITIVE_INFINITY)).toBe(DETAIL_SPLIT_DEFAULT_PCT);
    expect(clampDetailSplit(999)).toBe(DETAIL_SPLIT_MAX_PCT);
    expect(clampDetailSplit(-999)).toBe(DETAIL_SPLIT_MIN_PCT);
  });
});

describe('localStorage', () => {
  test('没有记录时是默认值；写入后读回同一个整数', () => {
    expect(readDetailSplitPct()).toBe(DETAIL_SPLIT_DEFAULT_PCT);
    expect(writeDetailSplitPct(63)).toBe(true);
    expect(readDetailSplitPct()).toBe(63);
  });

  test('越界与乱码不抛错，退回默认值', () => {
    globalThis.localStorage?.setItem(DETAIL_SPLIT_STORAGE_KEY, '999');
    expect(readDetailSplitPct()).toBe(DETAIL_SPLIT_MAX_PCT);
    globalThis.localStorage?.setItem(DETAIL_SPLIT_STORAGE_KEY, 'not-a-number');
    expect(readDetailSplitPct()).toBe(DETAIL_SPLIT_DEFAULT_PCT);
  });
});
