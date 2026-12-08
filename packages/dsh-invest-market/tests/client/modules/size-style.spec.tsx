/**
 * 大小盘对比：四格 + 小盘减大盘。
 *
 * @module dsh-invest-market/tests/client/modules/size-style
 */

import { afterEach, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { SizeStyleBoard } from '../../../src/client/components/modules/size-style.tsx';
import { DICT_EN, interpolate } from '../../../src/client/i18n.ts';
import type { SizeStylePayload } from '../../../src/client/market-data.ts';
import { mount, type Mounted } from '../helpers/kit.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

const translate = (key: string, params?: Record<string, string | number>): string =>
  interpolate((DICT_EN as Record<string, string>)[key] ?? key, params);

const VALUE: SizeStylePayload = {
  quotes: [
    { id: 'large', ticker: '000300', price: 3869.2, changePct: -0.8 },
    { id: 'mid', ticker: '000905', price: 5902, changePct: -2.4 },
    { id: 'small', ticker: '000852', price: 6435.1, changePct: -4.9 },
    { id: 'micro', ticker: '399303', price: 8120.3, changePct: -5.6 },
  ],
  unavailable: [],
};

describe('SizeStyleBoard', () => {
  it('四档都在，小盘减大盘与「小盘更弱」可读', () => {
    mounted = mount(createElement(SizeStyleBoard, {
      value: VALUE, t: translate, locale: 'en', closed: false,
    }));
    expect(mounted.queryAll('.dsh-invest-market-size-cell')).toHaveLength(4);
    expect(mounted.text()).toContain('Large');
    expect(mounted.text()).toContain('-4.90%');
    expect(mounted.text()).toContain('Small − large -4.10 pts');
    expect(mounted.text()).toContain('Small caps weaker');
    expect(mounted.query('.dsh-invest-market-size-spread')?.className).toContain('is-down');
  });

  it('小盘强于大盘时方向反过来', () => {
    mounted = mount(createElement(SizeStyleBoard, {
      value: {
        ...VALUE,
        quotes: VALUE.quotes.map((quote) => (quote.id === 'small' ? { ...quote, changePct: 2.1 } : quote)),
      },
      t: translate,
      locale: 'en',
      closed: false,
    }));
    expect(mounted.text()).toContain('Small caps stronger');
    expect(mounted.query('.dsh-invest-market-size-spread')?.className).toContain('is-up');
  });

  it('缺小盘时不画差值', () => {
    mounted = mount(createElement(SizeStyleBoard, {
      value: { ...VALUE, quotes: VALUE.quotes.filter((quote) => quote.id !== 'small'), unavailable: ['small'] },
      t: translate,
      locale: 'en',
      closed: false,
    }));
    expect(mounted.query('.dsh-invest-market-size-spread')).toBeNull();
    expect(mounted.text()).toContain('—');
  });

  it('空载荷是空态', () => {
    mounted = mount(createElement(SizeStyleBoard, {
      value: { quotes: [], unavailable: ['large', 'mid', 'small', 'micro'] },
      t: translate,
      locale: 'en',
      closed: true,
    }));
    expect(mounted.text()).toContain(DICT_EN['state.empty']);
  });
});
