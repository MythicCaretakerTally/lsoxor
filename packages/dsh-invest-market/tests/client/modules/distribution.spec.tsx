// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 涨跌分布：13 档柱形与三面数字。
 *
 * @module dsh-invest-market/tests/client/modules/distribution
 */

import { afterEach, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { DistributionBoard } from '../../../src/client/components/modules/distribution.tsx';
import { DICT_EN, interpolate } from '../../../src/client/i18n.ts';
import type { DistributionPayload } from '../../../src/client/market-data.ts';
import { mount, type Mounted } from '../helpers/kit.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

const translate = (key: string, params?: Record<string, string | number>): string =>
  interpolate((DICT_EN as Record<string, string>)[key] ?? key, params);

const VALUE: DistributionPayload = {
  total: 5579,
  rising: 312,
  falling: 5235,
  flat: 32,
  buckets: [
    { id: 'down9', count: 120 },
    { id: 'down7', count: 240 },
    { id: 'down5', count: 620 },
    { id: 'down3', count: 1400 },
    { id: 'down1', count: 2400 },
    { id: 'down0', count: 455 },
    { id: 'flat', count: 32 },
    { id: 'up0', count: 210 },
    { id: 'up1', count: 70 },
    { id: 'up3', count: 20 },
    { id: 'up5', count: 8 },
    { id: 'up7', count: 3 },
    { id: 'up9', count: 1 },
  ],
};

describe('DistributionBoard', () => {
  it('13 档柱子与上涨/下跌/总数都可读', () => {
    mounted = mount(createElement(DistributionBoard, {
      value: VALUE, t: translate, locale: 'en', closed: false,
    }));
    expect(mounted.queryAll('.dsh-invest-market-distribution-column')).toHaveLength(13);
    expect(mounted.queryAll('.dsh-invest-market-distribution-bar')).toHaveLength(13);
    expect(mounted.text()).toContain('5,235');
    expect(mounted.text()).toContain('312');
    expect(mounted.text()).toContain('5,579 stocks');
    expect(mounted.query('.dsh-invest-market-distribution')?.getAttribute('aria-label'))
      .toContain('312 up');
  });

  it('柱高按最大档归一；平盘档用灰色', () => {
    mounted = mount(createElement(DistributionBoard, {
      value: {
        ...VALUE,
        total: 3,
        rising: 1,
        falling: 1,
        flat: 1,
        buckets: VALUE.buckets.map((bucket) => ({ ...bucket, count: bucket.id === 'down1' ? 2 : bucket.id === 'flat' ? 1 : 0 })),
      },
      t: translate,
      locale: 'en',
      closed: false,
    }));
    const counts = mounted.queryAll('.dsh-invest-market-distribution-count').map((one) => one.textContent);
    expect(counts[4]).toBe('2');
    expect(counts[6]).toBe('1');
    expect(mounted.query('.dsh-invest-market-distribution-bar.is-flat')).not.toBeNull();
  });

  it('总数为 0 时是空态', () => {
    mounted = mount(createElement(DistributionBoard, {
      value: { total: 0, rising: 0, falling: 0, flat: 0, buckets: VALUE.buckets.map((bucket) => ({ ...bucket, count: 0 })) },
      t: translate,
      locale: 'en',
      closed: true,
    }));
    expect(mounted.text()).toContain(DICT_EN['state.empty']);
    expect(mounted.queryAll('.dsh-invest-market-distribution-bar')).toHaveLength(0);
  });
});
