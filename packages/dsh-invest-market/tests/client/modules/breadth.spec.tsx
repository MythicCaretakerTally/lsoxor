/**
 * 涨跌家数：数字、比例条与「涨跌比」。
 *
 * @module dsh-invest-market/tests/client/modules/breadth
 */

import { afterEach, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { BreadthBody } from '../../../src/client/components/modules/breadth.tsx';
import { DICT_EN, interpolate } from '../../../src/client/i18n.ts';
import { mount, type Mounted } from '../helpers/kit.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

/** 英文文案：按字典 key 取并插值（与真实 Translate 同形）。 */
const translate = (key: string, params?: Record<string, string | number>): string =>
  interpolate((DICT_EN as Record<string, string>)[key] ?? key, params);

/** 挂一条涨跌家数。 */
function mountBreadth(rising: number, falling: number, flat: number): Mounted {
  return mount(createElement(BreadthBody, {
    value: { rising, falling, flat },
    t: translate,
    locale: 'en',
    closed: false,
  }));
}

describe('BreadthBody', () => {
  it('两端数字、涨跌比与总数都可读', () => {
    mounted = mountBreadth(2000, 1500, 100);
    const text = mounted.text();
    expect(text).toContain('2,000');
    expect(text).toContain('1,500');
    expect(text).toContain(DICT_EN['breadth.rising']);
    expect(text).toContain(DICT_EN['breadth.falling']);
    // 涨跌比 = 2000/1500。
    expect(text).toContain('1.33');
    expect(text).toContain('3,600');
  });

  it('比例条按家数占宽', () => {
    mounted = mountBreadth(600, 300, 100);
    const segments = mounted.queryAll('.dsh-invest-market-breadth-seg') as HTMLElement[];
    expect(segments).toHaveLength(3);
    expect(segments[0]?.style.width).toBe('60%');
    expect(segments[2]?.style.width).toBe('30%');
    expect(segments[1]?.style.width).toBe('10%');
  });

  it('全 0 是空态，不是 0 : 0', () => {
    mounted = mountBreadth(0, 0, 0);
    expect(mounted.text()).toContain(DICT_EN['state.empty']);
    expect(mounted.query('.dsh-invest-market-breadth')).toBeNull();
  });

  it('没有下跌时涨跌比给占位符（不做除零）', () => {
    mounted = mountBreadth(300, 0, 10);
    expect(mounted.text()).toContain('—');
  });
});
