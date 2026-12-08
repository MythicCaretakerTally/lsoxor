// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 海外分类页（港股 / 期货）：订阅、分组、点击与覆盖说明。
 *
 * @module dsh-invest-market/tests/client/tabs/quote-tab
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { QuoteTab, FUTURES_QUOTE_CONFIG, HK_QUOTE_CONFIG } from '../../../src/client/tabs/quote-tab.tsx';
import { createLocaleSource, DICT_EN } from '../../../src/client/i18n.ts';
import { CATEGORY_META } from '../../../src/client/category-meta.ts';
import type { MarketCategory, MarketCategoryId, MarketTabProps, OpenInstrumentTarget } from '../../../src/client/types.ts';
import { flush, mount, type Mounted } from '../helpers/kit.ts';
import { framesData, type FakeData } from '../helpers/data.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

/** 真实注册表（本页只读 meta）。 */
const CATEGORIES: readonly MarketCategory[] = CATEGORY_META.map((meta) => ({
  ...meta,
  icon: () => null,
  component: () => null,
}) as unknown as MarketCategory);

const HK_FRAME = {
  quotes: [
    { id: 'hsi', price: 22410.8, previousClose: 22841.6, open: 22482.3, high: 22593.5, low: 22307.4, change: -430.8, changePct: -1.89, marketTime: '2026/11/20 16:09:27' },
    { id: '00700', price: 344, previousClose: 348.4, open: 341, high: 349.6, low: 339.6, change: -4.4, changePct: -1.26 },
  ],
  unavailable: ['09988'],
};

const FUTURES_FRAME = {
  quotes: [
    { id: 'au', price: 764.84, previousClose: 778.64, open: 771, high: 773.66, low: 760.36, change: -13.8, changePct: -1.77 },
    { id: 'gc', price: 3542.89, previousClose: 3685.5, open: 3633.8, high: 3638.1, low: 3514.9, change: -142.61, changePct: -3.87 },
  ],
  unavailable: [],
};

/** 挂一个海外分类页。 */
function mountQuote(activeId: MarketCategoryId, config: typeof HK_QUOTE_CONFIG, options: {
  readonly fake?: FakeData;
  readonly onOpenInstrument?: (target: OpenInstrumentTarget) => void;
} = {}): Mounted {
  const props: MarketTabProps = {
    data: (options.fake ?? framesData({ 'market:hk-quotes': HK_FRAME, 'market:futures': FUTURES_FRAME })).api,
    localeSource: createLocaleSource(),
    nonce: 0,
    active: true,
    activeId,
    categories: CATEGORIES,
    selectTab: () => undefined,
    ...(options.onOpenInstrument === undefined ? {} : { onOpenInstrument: options.onOpenInstrument }),
  };
  return mount(createElement(QuoteTab, { ...props, config }));
}

describe('QuoteTab', () => {
  it('港股只订阅 market:hk-quotes，并按指数 / 蓝筹分组', async () => {
    const fake = framesData({ 'market:hk-quotes': HK_FRAME });
    mounted = mountQuote('hk', HK_QUOTE_CONFIG, { fake });
    await flush();
    expect(fake.calls()).toBe(1);
    expect(fake.callsOf('market:hk-quotes')).toBe(1);
    const groups = mounted.queryAll('.dsh-invest-market-quote-region');
    expect(groups.map((one) => one.getAttribute('data-group'))).toEqual(['indices', 'blueChips', 'tech']);
    expect(mounted.text()).toContain('Hang Seng');
    expect(mounted.text()).toContain('Tencent');
    // 这一帧没有的资产标成暂不可用。
    expect(mounted.text()).toContain(DICT_EN['state.unavailable']);
  });

  it('点港股个股打开东财港股 K 线详情', async () => {
    const open = vi.fn();
    mounted = mountQuote('hk', HK_QUOTE_CONFIG, { onOpenInstrument: open });
    await flush();
    const cell = mounted.queryAll('.dsh-invest-market-quote-item.is-clickable')
      .find((one) => one.textContent?.includes('Tencent')) as HTMLElement;
    await flush(() => { cell.click(); });
    expect(open).toHaveBeenCalledWith(expect.objectContaining({
      venue: 'eastmoney.hk.stock',
      ticker: '00700',
      template: 'market:index',
      name: 'Tencent',
      price: 344,
    }));
  });

  it('点港股指数走腾讯指数模板（有 K 线）', async () => {
    const open = vi.fn();
    mounted = mountQuote('hk', HK_QUOTE_CONFIG, { onOpenInstrument: open });
    await flush();
    const cell = mounted.queryAll('.dsh-invest-market-quote-item.is-clickable')
      .find((one) => one.textContent?.includes('Hang Seng')) as HTMLElement;
    await flush(() => { cell.click(); });
    expect(open).toHaveBeenCalledWith(expect.objectContaining({
      venue: 'tencent.index.world',
      ticker: 'hkHSI',
      template: 'market:index',
    }));
  });

  it('不显示数据源脚注', async () => {
    mounted = mountQuote('hk', HK_QUOTE_CONFIG);
    await flush();
    expect(mounted.text()).not.toContain('Longbridge');
  });

  it('期货页：24 个合约分股指 / 国债 / 国内商品 / 外盘四组', async () => {
    mounted = mountQuote('futures', FUTURES_QUOTE_CONFIG);
    await flush();
    const groups = mounted.queryAll('.dsh-invest-market-quote-region');
    expect(groups.map((one) => one.getAttribute('data-group'))).toEqual(['index', 'bonds', 'domestic', 'overseas']);
    const grids = mounted.queryAll('.dsh-invest-market-quote-grid');
    expect(grids[0]?.querySelectorAll('.dsh-invest-market-quote-item')).toHaveLength(8);
    expect(grids[1]?.querySelectorAll('.dsh-invest-market-quote-item')).toHaveLength(4);
    expect(grids[2]?.querySelectorAll('.dsh-invest-market-quote-item')).toHaveLength(8);
    expect(grids[3]?.querySelectorAll('.dsh-invest-market-quote-item')).toHaveLength(4);
    expect(mounted.text()).toContain('Shanghai gold');
    expect(mounted.text()).toContain('Brent');
    expect(mounted.text()).toContain('CSI 300 futures');
  });

  it('数据面失败时给可重试的失败说明', async () => {
    const fake = framesData({ 'market:hk-quotes': HK_FRAME }, { failAll: true });
    mounted = mountQuote('hk', HK_QUOTE_CONFIG, { fake });
    await flush();
    expect(mounted.query('.dsh-invest-market-notice')).not.toBeNull();
    expect(mounted.text()).toContain(DICT_EN['state.retry']);
  });
});
