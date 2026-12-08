// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 可转债分类页：榜单与「只有报价」的说明。
 *
 * @module dsh-invest-market/tests/client/tabs/convertible-tab
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { ConvertibleTab } from '../../../src/client/tabs/convertible-tab.tsx';
import { createLocaleSource } from '../../../src/client/i18n.ts';
import { CATEGORY_META } from '../../../src/client/category-meta.ts';
import type { MarketCategory, MarketTabProps, OpenInstrumentTarget } from '../../../src/client/types.ts';
import { flush, mount, type Mounted } from '../helpers/kit.ts';
import { framesData } from '../helpers/data.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

const CATEGORIES: readonly MarketCategory[] = CATEGORY_META.map((meta) => ({
  ...meta,
  icon: () => null,
  component: () => null,
}) as unknown as MarketCategory);

const FRAME = {
  rows: [
    { code: '111012', name: '福新转债', price: 736.697, change: 16.922, changePct: 2.351, amount: 9_428_647_043 },
    { code: '111024', name: '澳弘转债', price: 193.81, change: 25.88, changePct: 15.411, amount: 6_949_265_600 },
  ],
};

/** 挂可转债页。 */
function mountConvertible(options: {
  readonly onOpenInstrument?: (target: OpenInstrumentTarget) => void;
} = {}): Mounted {
  const fake = framesData({ 'market:convertible-ranking': FRAME });
  const props: MarketTabProps = {
    data: fake.api,
    localeSource: createLocaleSource(),
    nonce: 0,
    active: true,
    activeId: 'convertible',
    categories: CATEGORIES,
    selectTab: () => undefined,
    ...(options.onOpenInstrument === undefined ? {} : { onOpenInstrument: options.onOpenInstrument }),
  };
  return mount(createElement(ConvertibleTab, props));
}

describe('ConvertibleTab', () => {
  it('按成交额榜画，涨跌是主值、成交额是次要值', async () => {
    mounted = mountConvertible();
    await flush();
    const card = mounted.query('[data-module="cb-amount"]');
    const rows = card?.querySelectorAll('.dsh-invest-market-row') ?? [];
    expect(rows).toHaveLength(2);
    expect(rows[0]?.querySelector('.dsh-invest-market-name')?.textContent).toBe('福新转债');
    expect(rows[0]?.querySelector('.dsh-invest-market-primary')?.textContent).toBe('+2.35%');
    expect(rows[0]?.querySelector('.dsh-invest-market-secondary')?.textContent).toBe('9.43B');
  });

  it('点一行打开带 K 线的详情（东财转债 <>）', async () => {
    const open = vi.fn();
    mounted = mountConvertible({ onOpenInstrument: open });
    await flush();
    const row = mounted.query('[data-module="cb-amount"] .dsh-invest-market-row.is-clickable') as HTMLElement | null;
    await flush(() => { row?.click(); });
    expect(open).toHaveBeenCalledWith(expect.objectContaining({
      venue: 'eastmoney.sh.stock',
      ticker: '111012',
      template: 'market:bond',
      name: '福新转债',
    }));
  });

  it('三张榜单：成交额 / 涨幅 / 跌幅', async () => {
    mounted = mountConvertible();
    await flush();
    const cards = mounted.queryAll('.dsh-invest-market-card');
    expect(cards.map((one) => one.getAttribute('data-module'))).toEqual(['cb-amount', 'cb-gainers', 'cb-losers']);
  });

  it('不显示数据源脚注', async () => {
    mounted = mountConvertible();
    await flush();
    expect(mounted.text()).not.toContain('Eastmoney');
  });
});
