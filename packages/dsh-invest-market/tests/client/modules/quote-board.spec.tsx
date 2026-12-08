// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 海外报价板：分组、缺格与打开动作。
 *
 * @module dsh-invest-market/tests/client/modules/quote-board
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { QuoteBoard, type QuoteBoardLayout } from '../../../src/client/components/modules/quote-board.tsx';
import { DICT_EN, interpolate } from '../../../src/client/i18n.ts';
import type { OverseasPayload, OverseasQuote } from '../../../src/client/market-data.ts';
import { flush, mount, type Mounted } from '../helpers/kit.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

/** 三格：涨、跌、缺。 */
const VALUE: OverseasPayload = {
  quotes: [
    { id: 'hsi', price: 22410.8, previousClose: 22841.6, open: null, high: null, low: null, change: -430.8, changePct: -1.89 },
    { id: '00700', price: 344, previousClose: 348.4, open: 341, high: 349.6, low: 339.6, change: -4.4, changePct: -1.26 },
  ],
  unavailable: ['09988'],
};

/** 挂一块报价板。 */
function mountBoard(options: {
  readonly value?: OverseasPayload;
  readonly layout?: QuoteBoardLayout;
  readonly onOpen?: (id: string, quote: OverseasQuote) => void;
} = {}): Mounted {
  return mount(createElement(QuoteBoard, {
    value: options.value ?? VALUE,
    ...(options.layout === undefined ? {} : { layout: options.layout }),
    groups: [
      { id: 'indices', titleKey: 'quotes.group.indices', ids: ['hsi'] },
      { id: 'blueChips', titleKey: 'quotes.group.hkBlue', ids: ['00700', '09988'] },
    ],
    t: (key: string, params?: Record<string, string | number>): string =>
      interpolate((DICT_EN as Record<string, string>)[key] ?? key, params),
    locale: 'en',
    ...(options.onOpen === undefined ? {} : { onOpen: options.onOpen }),
  }));
}

describe('QuoteBoard', () => {
  it('按分组画：名字来自字典，价格与涨跌分开上色', () => {
    mounted = mountBoard();
    const groups = mounted.queryAll('.dsh-invest-market-quote-region');
    expect(groups.map((one) => one.getAttribute('data-group'))).toEqual(['indices', 'blueChips']);
    expect(groups[0]?.querySelector('.dsh-invest-market-quote-region-title')?.textContent).toBe('Indices');
    const cells = mounted.queryAll('.dsh-invest-market-quote-item');
    expect(cells).toHaveLength(3);
    const hsi = cells[0]!;
    expect(hsi.querySelector('.dsh-invest-market-quote-name')?.textContent).toBe('Hang Seng');
    expect(hsi.querySelector('.dsh-invest-market-quote-price')?.textContent).toBe('22,410.80');
    expect(hsi.querySelector('.dsh-invest-market-quote-price')?.classList.contains('is-down')).toBe(true);
    expect(hsi.querySelector('.dsh-invest-market-quote-pct')?.textContent).toBe('-1.89%');
    expect(hsi.querySelector('.dsh-invest-market-quote-change')?.textContent).toBe('-430.80');
  });

  it('有开高低时 title 写当日区间；缺格不带 title', () => {
    mounted = mountBoard();
    const cells = mounted.queryAll('.dsh-invest-market-quote-item') as HTMLElement[];
    expect(cells[1]?.title).toContain('Open 341.00');
    expect(cells[1]?.title).toContain('Prev close 348.40');
    expect(cells[0]?.title).toContain('Open —');
  });

  it('默认按组一行；regions 组才带 data-layout（全球指数的宽屏分栏靠它）', () => {
    mounted = mountBoard();
    const board = mounted.query('.dsh-invest-market-quote-board');
    expect(board?.getAttribute('data-layout')).toBe('grid');
    mounted.unmount();

    mounted = mountBoard({ layout: 'regions' });
    expect(mounted.query('.dsh-invest-market-quote-board')?.getAttribute('data-layout')).toBe('regions');
  });

  it('缺格标「暂不可用」，价格画破折号且不可点', () => {
    mounted = mountBoard({ onOpen: vi.fn() });
    const cells = mounted.queryAll('.dsh-invest-market-quote-item');
    const missing = cells[2]!;
    expect(missing.textContent).toContain(DICT_EN['state.unavailable']);
    expect(missing.querySelector('.dsh-invest-market-quote-price')?.textContent).toBe('—');
    expect(missing.classList.contains('is-clickable')).toBe(false);
  });

  it('点一格把 id 与该帧报价交出去', async () => {
    const onOpen = vi.fn();
    mounted = mountBoard({ onOpen });
    const cell = mounted.queryAll('.dsh-invest-market-quote-item.is-clickable')[1] as HTMLElement;
    await flush(() => { cell.click(); });
    expect(onOpen).toHaveBeenCalledWith('00700', expect.objectContaining({ price: 344 }));
  });

  it('没有打开动作时所有格子都是静态的', () => {
    mounted = mountBoard();
    expect(mounted.queryAll('.dsh-invest-market-quote-item.is-clickable')).toHaveLength(0);
  });

  it('空载荷给空态', () => {
    mounted = mountBoard({ value: { quotes: [], unavailable: [] } });
    expect(mounted.text()).toContain(DICT_EN['state.empty']);
  });
});
