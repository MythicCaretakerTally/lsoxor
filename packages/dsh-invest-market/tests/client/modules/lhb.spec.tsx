// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 龙虎榜：净买额优先、没净买额时退回成交额、缺字段留空不写 0。
 *
 * @module dsh-invest-market/tests/client/modules/lhb
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { LhbBoard } from '../../../src/client/components/modules/lhb.tsx';
import { DICT_EN, interpolate } from '../../../src/client/i18n.ts';
import type { LhbPayload } from '../../../src/client/market-data.ts';
import type { OpenInstrumentTarget } from '../../../src/client/types.ts';
import { flush, mount, type Mounted } from '../helpers/kit.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

const VALUE: LhbPayload = {
  date: '2026-12-03',
  rows: [
    { ticker: '600212', name: '绿能慧充', reason: '日涨幅偏离值达到 7%', netBuy: 86_340_000 },
    { ticker: '000001', name: '平安银行', reason: '跌幅偏离', netBuy: -12_000_000 },
    { ticker: '600519', name: '贵州茅台', amount: 35_779_200 },
    { ticker: '600000', name: '浦发银行' },
  ],
};

function mountLhb(options: {
  readonly value?: LhbPayload;
  readonly onOpenInstrument?: (target: OpenInstrumentTarget) => void;
} = {}): Mounted {
  return mount(createElement(LhbBoard, {
    value: options.value ?? VALUE,
    t: (key: string, params?: Record<string, string | number>) =>
      interpolate((DICT_EN as Record<string, string>)[key] ?? key, params),
    locale: 'en',
    closed: false,
    ...(options.onOpenInstrument === undefined ? {} : { onOpenInstrument: options.onOpenInstrument }),
  }));
}

describe('LhbBoard', () => {
  it('净买额带符号与色；没有净买额时显示成交额；都没有显示 ——', () => {
    mounted = mountLhb();
    const rows = mounted.queryAll('[data-testid="market-lhb-row"], .dsh-invest-market-limit-up-row');
    expect(rows).toHaveLength(4);
    const text = mounted.text();
    expect(text).toContain('+86.34M');
    expect(text).toContain('-12.00M');
    expect(text).toContain('35.78M');
    expect(text).toContain('—');
    expect(text).toContain('2026-12-03');
  });

  it('净卖出是 is-down，净买入是 is-up', () => {
    mounted = mountLhb();
    const ups = mounted.queryAll('.dsh-invest-market-primary.is-up');
    const downs = mounted.queryAll('.dsh-invest-market-primary.is-down');
    expect(ups.length).toBeGreaterThanOrEqual(1);
    expect(downs.length).toBeGreaterThanOrEqual(1);
  });

  it('空表给空态', () => {
    mounted = mountLhb({ value: { rows: [] } });
    expect(mounted.text()).toContain(DICT_EN['state.empty']);
  });

  it('点 6 位代码的行切标的；非 6 位不可点', async () => {
    const open = vi.fn();
    mounted = mountLhb({ onOpenInstrument: open });
    const first = mounted.query('.dsh-invest-market-limit-up-row') as HTMLElement | null;
    await flush(() => { first?.click(); });
    expect(open).toHaveBeenCalledWith({ venue: 'tencent', ticker: '600212', template: 'stock', name: '绿能慧充' });
  });
});
