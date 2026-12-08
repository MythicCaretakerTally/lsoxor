/**
 * 昨日涨停表现：均值/中位数/晋级率与涨跌平。
 *
 * @module dsh-invest-market/tests/client/modules/limit-review
 */

import { afterEach, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { LimitReviewBoard } from '../../../src/client/components/modules/limit-review.tsx';
import { DICT_EN, interpolate } from '../../../src/client/i18n.ts';
import type { LimitUpReviewPayload } from '../../../src/client/market-data.ts';
import { mount, type Mounted } from '../helpers/kit.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

const translate = (key: string, params?: Record<string, string | number>): string =>
  interpolate((DICT_EN as Record<string, string>)[key] ?? key, params);

const VALUE: LimitUpReviewPayload = {
  date: '2026-12-08',
  count: 108,
  promoted: 9,
  promotionPct: 8.3,
  avgChangePct: -2.02,
  medianChangePct: -2.51,
  up: 9,
  down: 98,
  flat: 1,
};

describe('LimitReviewBoard', () => {
  it('平均/中位/晋级率与昨日涨停、今日仍涨停可读', () => {
    mounted = mount(createElement(LimitReviewBoard, {
      value: VALUE, t: translate, locale: 'en', closed: false,
    }));
    expect(mounted.text()).toContain('-2.02%');
    expect(mounted.text()).toContain('-2.51%');
    expect(mounted.text()).toContain('8.3%');
    expect(mounted.text()).toContain('Yesterday 108');
    expect(mounted.text()).toContain('Still up 9');
    expect(mounted.text()).toContain('9 up · 98 down · 1 flat');
    expect(mounted.queryAll('.dsh-invest-market-limit-review-seg')).toHaveLength(3);
  });

  it('缺均值/中位数时画破折号，不补 0', () => {
    mounted = mount(createElement(LimitReviewBoard, {
      value: { ...VALUE, avgChangePct: undefined, medianChangePct: undefined, promotionPct: undefined },
      t: translate,
      locale: 'en',
      closed: false,
    }));
    expect(mounted.text()).toContain('—');
    expect(mounted.text()).not.toContain('0.00%');
  });

  it('昨日没有涨停样本时是空态', () => {
    mounted = mount(createElement(LimitReviewBoard, {
      value: { ...VALUE, count: 0, promoted: 0, up: 0, down: 0, flat: 0 },
      t: translate,
      locale: 'en',
      closed: true,
    }));
    expect(mounted.text()).toContain(DICT_EN['state.empty']);
  });
});
