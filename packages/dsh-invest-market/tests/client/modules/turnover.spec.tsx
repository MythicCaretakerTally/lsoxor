// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 两市成交额：日频序列的标签、涨跌与柱形。
 *
 * @module dsh-invest-market/tests/client/modules/turnover
 */

import { afterEach, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { TurnoverBody } from '../../../src/client/components/modules/turnover.tsx';
import { DICT_EN, interpolate } from '../../../src/client/i18n.ts';
import type { TurnoverPayload } from '../../../src/client/market-data.ts';
import { mount, type Mounted } from '../helpers/kit.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

/** 英文文案：按字典 key 取并插值（与真实 Translate 同形）。 */
const translate = (key: string, params?: Record<string, string | number>): string =>
  interpolate((DICT_EN as Record<string, string>)[key] ?? key, params);

/** 挂一条成交额。 */
function mountTurnover(payload: TurnoverPayload): Mounted {
  return mount(createElement(TurnoverBody, {
    value: payload,
    t: translate,
    locale: 'en',
    closed: false,
  }));
}

describe('TurnoverBody', () => {
  it('按最新交易日 / 上一交易日标注，并给出较上一日的涨跌', () => {
    mounted = mountTurnover({
      points: [
        { date: '2026-11-17', amount: 1_000_000_000_000 },
        { date: '2026-11-18', amount: 1_200_000_000_000 },
      ],
    });
    const text = mounted.text();
    expect(text).toContain(DICT_EN['turnover.latestDay'].replace('{date}', '2026-11-18'));
    expect(text).toContain(DICT_EN['turnover.previousDay']);
    expect(text).toContain(DICT_EN['turnover.caveat']);
    expect(text).toContain('+20.00%');
    expect(text).not.toContain('same minute');
  });

  it('柱形按最大日归一，最新一根有标记', () => {
    mounted = mountTurnover({
      points: [
        { date: '2026-11-17', amount: 500_000_000_000 },
        { date: '2026-11-18', amount: 1_000_000_000_000 },
      ],
    });
    const bars = mounted.queryAll('.dsh-invest-market-turnover-bar') as HTMLElement[];
    expect(bars).toHaveLength(2);
    expect(bars[0]?.style.height).toBe('50%');
    expect(bars[1]?.style.height).toBe('100%');
    expect(bars[1]?.classList.contains('is-latest')).toBe(true);
    expect(bars[0]?.classList.contains('is-latest')).toBe(false);
  });

  it('空序列画空态，不画 0.00', () => {
    mounted = mountTurnover({ points: [] });
    expect(mounted.text()).toContain(DICT_EN['state.empty']);
    expect(mounted.query('.dsh-invest-market-turnover-amount')).toBeNull();
  });

  it('旧 provider 的载荷（没有 points）按空态画，不让整页崩', () => {
    mounted = mountTurnover({ series: [{ date: '2026-11-18', amount: 1 }] } as unknown as TurnoverPayload);
    expect(mounted.text()).toContain(DICT_EN['state.empty']);
  });

  it('只有一个交易日时不给涨跌幅，上一交易日用占位符', () => {
    mounted = mountTurnover({ points: [{ date: '2026-11-18', amount: 1_200_000_000_000 }] });
    const text = mounted.text();
    expect(text).toContain('—');
    expect(text).not.toContain('%');
  });
});
