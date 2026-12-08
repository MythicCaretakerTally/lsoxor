// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 涨停池：总数、连板徽标、封板时间与打开动作。
 *
 * @module dsh-invest-market/tests/client/modules/limit-up
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { LimitUpBoard } from '../../../src/client/components/modules/limit-up.tsx';
import { DICT_EN, interpolate } from '../../../src/client/i18n.ts';
import type { LimitUpPayload } from '../../../src/client/market-data.ts';
import type { OpenInstrumentTarget } from '../../../src/client/types.ts';
import { flush, mount, type Mounted } from '../helpers/kit.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

/** 三行：2 连板、普通涨停、缺字段的一行。 */
const VALUE: LimitUpPayload = {
  count: 23,
  rows: [
    { ticker: '002242', name: '九阳股份', price: 31.21, changePct: 10.005, streak: 2, time: '09:25:00', reason: '小家电', industry: '小家电' },
    { ticker: '002420', name: '毅昌科技', price: 6.42, changePct: 9.93, streak: 1, time: '09:25:00', industry: '综合' },
    { ticker: '603123', name: '翠微股份', price: 12.1, changePct: 10.01 },
  ],
};

/** 挂一块涨停池。 */
function mountLimitUp(options: {
  readonly value?: LimitUpPayload;
  readonly onOpenInstrument?: (target: OpenInstrumentTarget) => void;
} = {}): Mounted {
  return mount(createElement(LimitUpBoard, {
    value: options.value ?? VALUE,
    t: (key: string, params?: Record<string, string | number>) =>
      interpolate((DICT_EN as Record<string, string>)[key] ?? key, params),
    locale: 'en',
    closed: false,
    ...(options.onOpenInstrument === undefined ? {} : { onOpenInstrument: options.onOpenInstrument }),
  }));
}

describe('LimitUpBoard', () => {
  it('总数只写在标题下的一行里，不是每行重复', () => {
    mounted = mountLimitUp();
    expect(mounted.queryAll('.dsh-invest-market-limit-up-count')).toHaveLength(1);
    expect(mounted.text()).toContain('23 limit-up');
    expect(mounted.queryAll('.dsh-invest-market-limit-up-row')).toHaveLength(3);
  });

  it('连板数 ≥2 才挂徽标；1 连板与缺失都不挂', () => {
    mounted = mountLimitUp();
    const rows = mounted.queryAll('.dsh-invest-market-limit-up-row');
    expect(rows[0]?.querySelector('.dsh-invest-market-limit-up-streak')?.textContent).toBe('2-day streak');
    expect(rows[1]?.querySelector('.dsh-invest-market-limit-up-streak')).toBeNull();
    expect(rows[2]?.querySelector('.dsh-invest-market-limit-up-streak')).toBeNull();
  });

  it('第二行是代码 · 封板时间 · 原因/行业', () => {
    mounted = mountLimitUp();
    const rows = mounted.queryAll('.dsh-invest-market-limit-up-row');
    expect(rows[0]?.querySelector('.dsh-invest-market-code')?.textContent).toBe('002242 · 09:25 · 小家电');
    // 缺时间/原因的一行只剩代码，不留空悬的「·」。
    expect(rows[2]?.querySelector('.dsh-invest-market-code')?.textContent).toBe('603123');
  });

  it('涨跌幅是涨色药丸', () => {
    mounted = mountLimitUp();
    const first = mounted.query('.dsh-invest-market-limit-up-row .dsh-invest-market-primary');
    expect(first?.textContent).toBe('+10.01%');
    expect(first?.classList.contains('is-up')).toBe(true);
  });

  it('点行打开个股详情', async () => {
    const open = vi.fn();
    mounted = mountLimitUp({ onOpenInstrument: open });
    const row = mounted.query('.dsh-invest-market-limit-up-row.is-clickable') as HTMLElement | null;
    await flush(() => { row?.click(); });
    expect(open).toHaveBeenCalledWith(expect.objectContaining({
      template: 'stock',
    }));
  });

  it('空池给空态', () => {
    mounted = mountLimitUp({ value: { count: 0, rows: [] } });
    expect(mounted.text()).toContain(DICT_EN['state.empty']);
    expect(mounted.query('.dsh-invest-market-limit-up')).toBeNull();
  });

  it('总数小于返回行数时按行数说（载荷自相矛盾时不撒谎）', () => {
    mounted = mountLimitUp({ value: { count: 1, rows: VALUE.rows } });
    expect(mounted.text()).toContain('3 limit-up');
  });
});
