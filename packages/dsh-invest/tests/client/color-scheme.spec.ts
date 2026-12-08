/**
 * 涨跌配色:根元素变量、订阅与卸载复位。
 *
 * 这里钉的是**跨组件的契约**:偏好字符串只有一个入口(`applyColorScheme`),
 * 图表读的是同一份当前值;任何一处再写死一套红绿,都会让「切一次全站生效」失效。
 * @module tests/client/color-scheme
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  DOWN_VAR,
  SCHEME_ATTR,
  UP_DOWN_PALETTES,
  UP_VAR,
  applyColorScheme,
  clearColorScheme,
  currentColorScheme,
  resolveColorScheme,
  subscribeColorScheme,
  upDownColorsOf,
} from '../../src/client/color-scheme.ts';

/** 每个用例后把全局状态复位,免得住后跑的单测看到上一套配色。 */
afterEach(() => {
  clearColorScheme();
});

describe('配色取值', () => {
  test('两套语义色互相对调', () => {
    expect(UP_DOWN_PALETTES.cn).toEqual({ up: '#f6465d', down: '#0ecb81' });
    expect(UP_DOWN_PALETTES.intl).toEqual({ up: '#0ecb81', down: '#f6465d' });
  });

  test('不认识的值退回默认(红涨绿跌)', () => {
    expect(resolveColorScheme('intl')).toBe('intl');
    expect(resolveColorScheme('cn')).toBe('cn');
    expect(resolveColorScheme('jp')).toBe('cn');
    expect(resolveColorScheme(undefined)).toBe('cn');
    expect(upDownColorsOf()).toEqual(UP_DOWN_PALETTES.cn);
  });
});

describe('applyColorScheme', () => {
  test('写到根元素变量 + 标记,并通知订阅者一次', () => {
    const listener = vi.fn();
    const off = subscribeColorScheme(listener);
    expect(applyColorScheme('intl')).toBe(true);
    expect(currentColorScheme()).toBe('intl');
    const root = document.documentElement;
    expect(root.style.getPropertyValue(UP_VAR)).toBe('#0ecb81');
    expect(root.style.getPropertyValue(DOWN_VAR)).toBe('#f6465d');
    expect(root.getAttribute(SCHEME_ATTR)).toBe('intl');
    expect(listener).toHaveBeenCalledTimes(1);
    off();
  });

  test('同一个值重复应用不通知(图表不应因一次快照重绘)', () => {
    applyColorScheme('intl');
    const listener = vi.fn();
    const off = subscribeColorScheme(listener);
    expect(applyColorScheme('intl')).toBe(false);
    expect(listener).not.toHaveBeenCalled();
    off();
  });

  test('卸载复位:变量与标记都撤掉,当前值回默认', () => {
    applyColorScheme('intl');
    clearColorScheme();
    const root = document.documentElement;
    expect(root.style.getPropertyValue(UP_VAR)).toBe('');
    expect(root.style.getPropertyValue(DOWN_VAR)).toBe('');
    expect(root.hasAttribute(SCHEME_ATTR)).toBe(false);
    expect(currentColorScheme()).toBe('cn');
  });
});
