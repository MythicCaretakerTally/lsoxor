/**
 * 港股 / 美股页：报价板 + 一对指数估值（有 Token 才有）。
 *
 * @module dsh-invest-market/tests/client/tabs/market-pages
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { HkTab, UsTab } from '../../../src/client/tabs/market-pages.tsx';
import { createLocaleSource } from '../../../src/client/i18n.ts';
import { CATEGORY_META } from '../../../src/client/category-meta.ts';
import type { MarketCategory, MarketTabProps, OpenInstrumentTarget } from '../../../src/client/types.ts';
import { flush, mount, type Mounted } from '../helpers/kit.ts';
import { framesData, silentData } from '../helpers/data.ts';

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

const HK_FRAME = {
  quotes: [{ id: 'hsi', price: 22410.8, previousClose: 22841.6, open: null, high: null, low: null, change: -430.8, changePct: -1.89 }],
  unavailable: [],
};

const MOVERS = {
  gainers: [{ code: '02800', name: '盈富基金', price: 20.1, changePct: 12.5, market: 116 }],
  losers: [{ code: '09988', name: '阿里巴巴', price: 83.35, changePct: -3.5, market: 116 }],
  unavailable: [],
};

const VALUATION = {
  market: 'hk',
  index: 'HSI',
  asOf: '2026-11-20',
  peTtm: 10.2,
  peTtmPercentile10y: 22,
  pb: 1.1,
  dividendYieldPercent: 3.4,
};

/** 挂一个页面。 */
function mountPage(component: typeof HkTab, options: {
  readonly withValuation?: boolean;
  readonly data?: MarketTabProps['data'];
  readonly onOpenInstrument?: (target: OpenInstrumentTarget) => void;
} = {}): Mounted {
  const props: MarketTabProps = {
    data: options.data ?? framesData({
      'market:hk-quotes': HK_FRAME,
      'market:us-quotes': HK_FRAME,
      'market:hk-movers': MOVERS,
      'market:us-movers': MOVERS,
      ...(options.withValuation === false ? {} : { 'market:index-valuation': VALUATION }),
    }).api,
    localeSource: createLocaleSource(),
    nonce: 0,
    active: true,
    activeId: 'hk',
    categories: CATEGORIES,
    selectTab: () => undefined,
    ...(options.onOpenInstrument === undefined ? {} : { onOpenInstrument: options.onOpenInstrument }),
  };
  return mount(createElement(component, props));
}

describe('港股 / 美股页的估值', () => {
  it('有估值帧时画一对估值卡', async () => {
    mounted = mountPage(HkTab);
    await flush();
    const section = mounted.query('section[data-section="valuation"]');
    expect(section).not.toBeNull();
    expect(section?.querySelectorAll('.dsh-invest-market-card')).toHaveLength(2);
    expect(section?.textContent).toContain('10.20');
    expect(section?.textContent).toContain('3.40%');
    // 报价板与涨跌榜仍在。
    expect(mounted.query('.dsh-invest-market-quote-item')).not.toBeNull();
    const movers = mounted.query('section[data-section="hk-movers"]');
    expect(movers?.querySelectorAll('.dsh-invest-market-card')).toHaveLength(2);
    expect(movers?.textContent).toContain('盈富基金');
  });

  it('没有估值帧（或没配 Token）时整段隐藏，报价页照常', async () => {
    mounted = mountPage(HkTab, { withValuation: false });
    await flush();
    expect(mounted.query('section[data-section="valuation"]')).toBeNull();
    expect(mounted.query('.dsh-invest-market-quote-item')).not.toBeNull();
  });

  it('美股页同样挂估值（.INX / .IXIC 两条订阅）', async () => {
    mounted = mountPage(UsTab, { withValuation: true });
    await flush();
    const section = mounted.query('section[data-section="valuation"]');
    expect(section?.querySelectorAll('.dsh-invest-market-card')).toHaveLength(2);
  });

  it('涨跌榜的行打开东财港股/美股 K 线详情', async () => {
    const open = vi.fn();
    mounted = mountPage(HkTab, { onOpenInstrument: open });
    await flush();
    const row = mounted.query('section[data-section="hk-movers"] .dsh-invest-market-row.is-clickable') as HTMLElement | null;
    expect(row).not.toBeNull();
    await flush(() => { row?.click(); });
    expect(open).toHaveBeenCalledWith(expect.objectContaining({
      template: 'market:index',
    }));
  });

  it('加载中不先画估值段（避免先骨架再隐藏）', () => {
    const data = silentData();
    mounted = mountPage(HkTab, { data });
    expect(mounted.query('section[data-section="valuation"]')).toBeNull();
  });
});
