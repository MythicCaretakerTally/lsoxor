// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 指数估值卡：PE/PB/股息率与十年分位。
 *
 * @module dsh-invest-market/tests/client/modules/valuation
 */

import { afterEach, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { ValuationSection } from '../../../src/client/components/modules/valuation.tsx';
import { DICT_EN } from '../../../src/client/i18n.ts';
import type { DatasetState } from '../../../src/client/use-dataset.ts';
import type { IndexFundamentalPayload } from '../../../src/client/market-data.ts';
import { mount, type Mounted } from '../helpers/kit.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

/** 一个 ready 的数据态。 */
function ready(value: IndexFundamentalPayload): DatasetState<IndexFundamentalPayload> {
  return {
    status: 'ready',
    value,
    asOf: Date.now(),
    cached: false,
    stale: false,
    retry: () => undefined,
  } as unknown as DatasetState<IndexFundamentalPayload>;
}

/** 挂一组估值卡。 */
function mountValuation(cards: ReadonlyArray<{ id: string; labelKey: string; state: DatasetState<IndexFundamentalPayload> }>): Mounted {
  return mount(createElement(ValuationSection, {
    title: 'Index valuation',
    cards: cards.map((one) => ({
      spec: { id: one.id, labelKey: one.labelKey as never, market: 'cn' as const, index: one.id },
      state: one.state,
    })),
    t: (key: string) => (DICT_EN as Record<string, string>)[key] ?? key,
    locale: 'en',
  }));
}

describe('ValuationSection', () => {
  it('画 PE-TTM / PB / 股息率与十年分位细条', () => {
    mounted = mountValuation([
      {
        id: 'csi300',
        labelKey: 'valuation.csi300',
        state: ready({
          market: 'cn',
          index: '000300',
          peTtm: 12.34,
          peTtmPercentile10y: 18,
          pb: 1.42,
          pbPercentile10y: 64,
          dividendYieldPercent: 2.97,
          asOf: '2026-11-20',
        }),
      },
    ]);
    const card = mounted.query('[data-module="valuation-csi300"]');
    expect(card?.textContent).toContain('CSI 300');
    expect(card?.textContent).toContain('12.34');
    expect(card?.textContent).toContain('PE-TTM');
    expect(card?.textContent).toContain('18%');
    expect(card?.textContent).toContain('1.42');
    expect(card?.textContent).toContain('2.97%');
    expect(card?.textContent).toContain('2026-11-20');
    const fills = card?.querySelectorAll('.dsh-invest-market-percentile-fill') ?? [];
    expect(fills).toHaveLength(2);
    expect(fills[0]?.classList.contains('is-cheap')).toBe(true);
    expect(fills[1]?.classList.contains('is-rich')).toBe(false);
  });

  it('低分位用 accent、高分位用 warn 上色', () => {
    mounted = mountValuation([
      {
        id: 'sse50',
        labelKey: 'valuation.sse50',
        state: ready({ market: 'cn', index: '000016', peTtm: 10, peTtmPercentile10y: 85 }),
      },
    ]);
    const fill = mounted.query('.dsh-invest-market-percentile-fill');
    expect(fill?.classList.contains('is-rich')).toBe(true);
  });

  it('字段全缺时说清「没有这个指数的估值」，不画 0', () => {
    mounted = mountValuation([
      { id: 'csi500', labelKey: 'valuation.csi500', state: ready({ market: 'cn', index: '000905' }) },
    ]);
    expect(mounted.text()).toContain(DICT_EN['valuation.emptyHint']);
  });

  it('数据态失败时给可重试说明', () => {
    mounted = mountValuation([
      {
        id: 'csi300',
        labelKey: 'valuation.csi300',
        state: {
          status: 'error',
          code: 'upstream-error',
          message: 'no token',
          retry: () => undefined,
        } as unknown as DatasetState<IndexFundamentalPayload>,
      },
    ]);
    expect(mounted.text()).toContain(DICT_EN['state.error']);
    expect(mounted.text()).toContain(DICT_EN['state.retry']);
  });
});
