/**
 * 涨跌停情绪：计数、炸板率、连板梯队与晋级率。
 *
 * @module dsh-invest-market/tests/client/modules/limit-sentiment
 */

import { afterEach, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { LimitSentimentBoard } from '../../../src/client/components/modules/limit-sentiment.tsx';
import { DICT_EN, interpolate } from '../../../src/client/i18n.ts';
import type { LimitPoolsPayload } from '../../../src/client/market-data.ts';
import { mount, type Mounted } from '../helpers/kit.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

/** 英文文案：按字典 key 取并插值。 */
const translate = (key: string, params?: Record<string, string | number>): string =>
  interpolate((DICT_EN as Record<string, string>)[key] ?? key, params);

/** 一份四池汇总。 */
function pools(overrides: Partial<LimitPoolsPayload> = {}): LimitPoolsPayload {
  return {
    date: '2026-11-20',
    limitUp: { count: 62 },
    broken: { count: 18 },
    limitDown: { count: 3 },
    yesterday: { count: 38, promoted: 16 },
    sentiment: {
      breakRatePct: 22.5,
      maxStreak: 6,
      ladder: { '1': 41, '2': 9, '3': 4, '4': 2, '5': 1, '6': 1, '9': 2 },
      promotionPct: 42.1,
    },
    ...overrides,
  };
}

describe('LimitSentimentBoard', () => {
  it('画涨停 / 跌停 / 炸板率 / 最高连板与晋级率', () => {
    mounted = mount(createElement(LimitSentimentBoard, {
      value: pools(), t: translate, locale: 'en', closed: false,
    }));
    const text = mounted.text();
    expect(text).toContain('62');
    expect(text).toContain('3');
    expect(text).toContain('22.5%');
    expect(text).toContain('6');
    expect(text).toContain('Opened 18');
  });

  it('连板梯队升序，7 板以上并成一格', () => {
    mounted = mount(createElement(LimitSentimentBoard, {
      value: pools(), t: translate, locale: 'en', closed: false,
    }));
    const rungs = mounted.queryAll('.dsh-invest-market-sentiment-rung');
    expect(rungs).toHaveLength(7);
    expect(rungs[0]?.textContent).toContain('1st');
    expect(rungs[1]?.textContent).toContain('2 boards');
    // 9 板并进 7+ 那一格：2 家。
    expect(rungs[6]?.textContent).toContain('7+ boards');
    expect(rungs[6]?.textContent).toContain('2');
  });

  it('没有炸板率 / 晋级率时画破折号，不补 0', () => {
    mounted = mount(createElement(LimitSentimentBoard, {
      value: pools({ sentiment: { maxStreak: 0, ladder: {} } }),
      t: translate,
      locale: 'en',
      closed: false,
    }));
    expect(mounted.text()).toContain('—');
    expect(mounted.queryAll('.dsh-invest-market-sentiment-rung')).toHaveLength(0);
  });

  it('四池全空是空态（盘前 / 非交易日）', () => {
    mounted = mount(createElement(LimitSentimentBoard, {
      value: pools({
        limitUp: { count: 0 },
        broken: { count: 0 },
        limitDown: { count: 0 },
        yesterday: { count: 0, promoted: 0 },
        sentiment: { maxStreak: 0, ladder: {} },
      }),
      t: translate,
      locale: 'en',
      closed: true,
    }));
    expect(mounted.text()).toContain(DICT_EN['state.empty']);
    expect(mounted.queryAll('.dsh-invest-market-sentiment-figure')).toHaveLength(0);
  });
});
