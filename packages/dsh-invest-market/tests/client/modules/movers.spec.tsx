// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 四张个股榜：方向色、名次与打开动作。
 *
 * @module dsh-invest-market/tests/client/modules/movers
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { MOVER_TONE, MoversGrid } from '../../../src/client/components/modules/movers.tsx';
import { DICT_EN } from '../../../src/client/i18n.ts';
import type { MoversPayload } from '../../../src/client/market-data.ts';
import type { OpenInstrumentTarget } from '../../../src/client/types.ts';
import { flush, mount, type Mounted } from '../helpers/kit.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

/** 四张榜都有内容的一份载荷。 */
const PAYLOAD: MoversPayload = {
  gainers: [
    { ticker: '600519', name: '贵州茅台', price: 1500, changePct: 3.5 },
    { ticker: '300750', name: '宁德时代', price: 210, changePct: 2.1 },
  ],
  losers: [{ ticker: '600000', name: '浦发银行', price: 9.9, changePct: -2.5 }],
  netInflow: [
    { ticker: '300502', name: '新易盛', price: 59.16, changePct: -4.93, netInflow: 1_020_000_000 },
  ],
  netOutflow: [
    { ticker: '688825', name: '长鑫科技', price: 30, changePct: -3.2, netInflow: -1_680_000_000 },
  ],
  unavailable: [],
};

/** 挂四张榜。 */
function mountMovers(options: {
  value?: MoversPayload;
  onOpenInstrument?: (target: OpenInstrumentTarget) => void;
} = {}): Mounted {
  return mount(createElement(MoversGrid, {
    value: options.value ?? PAYLOAD,
    t: (key: string) => (DICT_EN as Record<string, string>)[key] ?? key,
    locale: 'en',
    retry: () => undefined,
    closed: false,
    ...(options.onOpenInstrument === undefined ? {} : { onOpenInstrument: options.onOpenInstrument }),
  }));
}

describe('MoversGrid', () => {
  it('四张榜按涨幅/跌幅/净流入/净流出排列，各带方向色与名次', () => {
    mounted = mountMovers();
    const cards = mounted.queryAll('.dsh-invest-market-card');
    expect(cards.map((one) => one.getAttribute('data-module'))).toEqual([
      'gainers', 'losers', 'netInflow', 'netOutflow',
    ]);
    const first = cards[0]?.querySelector('.dsh-invest-market-row');
    expect(first?.querySelector('.dsh-invest-market-rank')?.classList.contains('is-up')).toBe(true);
    expect(first?.querySelector('.dsh-invest-market-name')?.textContent).toBe('贵州茅台');
    expect(first?.querySelector('.dsh-invest-market-primary')?.textContent).toBe('+3.50%');
    expect(first?.querySelector('.dsh-invest-market-secondary')?.textContent).toBe('1,500.00');
  });

  it('资金榜的主值跟资金方向走色，当天涨跌落到次要值并自带颜色', () => {
    mounted = mountMovers();
    const inflow = mounted.queryAll('.dsh-invest-market-card')
      .find((one) => one.getAttribute('data-module') === 'netInflow');
    const primary = inflow?.querySelector('.dsh-invest-market-primary');
    expect(primary?.textContent).toBe('1.02B');
    // 净流入 → 涨色（红），即便这只股票当天下跌。
    expect(primary?.classList.contains('is-up')).toBe(true);
    const secondary = inflow?.querySelector('.dsh-invest-market-secondary');
    expect(secondary?.textContent).toBe('-4.93%');
    expect(secondary?.classList.contains('is-down')).toBe(true);

    const outflow = mounted.queryAll('.dsh-invest-market-card')
      .find((one) => one.getAttribute('data-module') === 'netOutflow');
    expect(outflow?.querySelector('.dsh-invest-market-primary')?.classList.contains('is-down')).toBe(true);
  });

  it('榜单的方向色是固定的，不随数据变', () => {
    expect(MOVER_TONE).toEqual({ gainers: 'up', losers: 'down', netInflow: 'up', netOutflow: 'down' });
  });

  it('6 位代码的行可点开个股；非 6 位代码不装死', async () => {
    const open = vi.fn();
    mounted = mountMovers({ onOpenInstrument: open });
    const row = mounted.query('.dsh-invest-market-movers .dsh-invest-market-row.is-clickable') as HTMLElement | null;
    expect(row).not.toBeNull();
    await flush(() => { row?.click(); });
    expect(open).toHaveBeenCalledWith(expect.objectContaining({
      template: 'stock',
      name: '贵州茅台',
      price: 1500,
    }));
  });

  it('一张榜没有行时给空态，不是空白', () => {
    mounted = mountMovers({ value: { ...PAYLOAD, gainers: [] } });
    const gainers = mounted.queryAll('.dsh-invest-market-card')
      .find((one) => one.getAttribute('data-module') === 'gainers');
    expect(gainers?.textContent).toContain(DICT_EN['state.empty']);
  });

  it('声明不可用的榜给可重试的失败说明', () => {
    mounted = mountMovers({ value: { ...PAYLOAD, unavailable: ['losers'] } });
    const losers = mounted.queryAll('.dsh-invest-market-card')
      .find((one) => one.getAttribute('data-module') === 'losers');
    expect(losers?.textContent).toContain(DICT_EN['state.error']);
    expect(losers?.textContent).toContain(DICT_EN['state.retry']);
  });
});
