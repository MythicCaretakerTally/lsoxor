// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 「打开偏好对话框」的请求面:页签、通知与重复打开。
 */

import { describe, expect, test, vi } from 'vitest';
import {
  CLOSED_PREFERENCES,
  createInvestPreferences,
} from '../../src/client/invest/preferences.ts';

describe('偏好请求', () => {
  test('初始是关闭的,并且快照引用稳定', () => {
    const preferences = createInvestPreferences();
    expect(preferences.getSnapshot()).toBe(CLOSED_PREFERENCES);
    expect(preferences.getSnapshot()).toBe(preferences.getSnapshot());
  });

  test('open 记住页签并通知,close 收回', () => {
    const preferences = createInvestPreferences();
    const listener = vi.fn();
    const stop = preferences.subscribe(listener);

    preferences.open('trading');
    expect(preferences.getSnapshot()).toEqual({ open: true, tab: 'trading', seat: 'tab' });
    expect(listener).toHaveBeenCalledTimes(1);

    preferences.close();
    expect(preferences.getSnapshot()).toEqual({ open: false, tab: 'trading', seat: 'tab' });
    expect(listener).toHaveBeenCalledTimes(2);

    stop();
    preferences.open('providers');
    expect(listener).toHaveBeenCalledTimes(2);
  });

  test('重复 open 也换新快照:认领方可能刚换了席位', () => {
    const preferences = createInvestPreferences();
    preferences.open('trading');
    const first = preferences.getSnapshot();
    preferences.open('trading');
    expect(preferences.getSnapshot()).not.toBe(first);
  });

  test('请求记住要开在哪个席位', () => {
    const preferences = createInvestPreferences();
    preferences.open('trading', 'main');
    expect(preferences.getSnapshot()).toEqual({ open: true, tab: 'trading', seat: 'main' });
    preferences.close();
    expect(preferences.getSnapshot()).toEqual({ open: false, tab: 'trading', seat: 'main' });
  });
});
