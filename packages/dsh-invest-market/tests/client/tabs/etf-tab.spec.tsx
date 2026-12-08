// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * ETF 分类页：榜单、成交额与打开 ETF 详情。
 *
 * @module dsh-invest-market/tests/client/tabs/etf-tab
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { EtfTab } from '../../../src/client/tabs/etf-tab.tsx';
import { createLocaleSource, DICT_EN } from '../../../src/client/i18n.ts';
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
    { code: '510300', name: '沪深300ETF华泰柏瑞', price: 4.018, change: -0.042, changePct: -1.03, amount: 1_200_000_000, volume: 300_000_000, market: 1 },
    { code: '159919', name: '沪深300ETF嘉实', price: 4.191, change: 0.01, changePct: 0.24, amount: 860_000_000, market: 0 },
  ],
};

/** 挂 ETF 页。 */
function mountEtf(options: {
  readonly onOpenInstrument?: (target: OpenInstrumentTarget) => void;
} = {}): { view: Mounted; calls: ReturnType<typeof framesData>['calls'] } {
  const fake = framesData({ 'market:etf-ranking': FRAME });
  const props: MarketTabProps = {
    data: fake.api,
    localeSource: createLocaleSource(),
    nonce: 0,
    active: true,
    activeId: 'etf',
    categories: CATEGORIES,
    selectTab: () => undefined,
    ...(options.onOpenInstrument === undefined ? {} : { onOpenInstrument: options.onOpenInstrument }),
  };
  return { view: mount(createElement(EtfTab, props)), calls: fake.calls };
}

describe('EtfTab', () => {
  it('按成交额榜画：名次 / 名称 / 代码 / 涨跌 / 成交额', async () => {
    const { view, calls } = mountEtf();
    mounted = view;
    await flush();
    // 三种排序各一次 + ETF 概况的三只 ×（资料 + 净值）。
    expect(calls()).toBe(9);
    const card = view.query('[data-module="etf-amount"]');
    expect(card).not.toBeNull();
    const rows = card?.querySelectorAll('.dsh-invest-market-etf-row') ?? [];
    expect(rows).toHaveLength(2);
    expect(rows[0]?.querySelector('.dsh-invest-market-etf-name')?.textContent).toBe('沪深300ETF华泰柏瑞');
    expect(rows[0]?.querySelector('.dsh-invest-market-code')?.textContent).toBe('510300');
    expect(rows[0]?.querySelector('.dsh-invest-market-etf-price')?.textContent).toBe('4.018');
    expect(rows[0]?.querySelector('.dsh-invest-market-etf-change')?.textContent).toBe('-1.03%');
    expect(rows[0]?.querySelector('.dsh-invest-market-etf-change')?.classList.contains('is-down')).toBe(true);
    expect(rows[0]?.querySelector('.dsh-invest-market-etf-amount')?.textContent).toBe('1.20B');
  });

  it('点一行打开该 ETF 的详情（腾讯 ETF venue，market:etf 模板）', async () => {
    const open = vi.fn();
    const { view } = mountEtf({ onOpenInstrument: open });
    mounted = view;
    await flush();
    const row = view.query('[data-module="etf-amount"] .dsh-invest-market-etf-row.is-clickable') as HTMLElement | null;
    await flush(() => { row?.click(); });
    expect(open).toHaveBeenCalledWith(expect.objectContaining({
      venue: 'tencent',
      ticker: 'sh510300',
      template: 'market:etf',
      name: '沪深300ETF华泰柏瑞',
      price: 4.018,
    }));
  });

  it('三张榜单：成交额 / 涨幅 / 跌幅，窄栏默认只看第一张', async () => {
    const { view } = mountEtf();
    mounted = view;
    await flush();
    const lanes = view.queryAll('.dsh-invest-market-etf-lane');
    expect(lanes.map((one) => one.getAttribute('data-module'))).toEqual(['etf-amount', 'etf-gainers', 'etf-losers']);
    expect(lanes.map((one) => one.getAttribute('data-active'))).toEqual(['true', 'false', 'false']);
  });

  it('分段控件切换榜单', async () => {
    const { view } = mountEtf();
    mounted = view;
    await flush();
    const buttons = view.queryAll('.dsh-invest-market-etf-switch .dsh-invest-market-segment');
    expect(buttons.map((one) => one.textContent)).toEqual(['Turnover', 'Gainers', 'Losers']);
    await flush(() => { (buttons[1] as HTMLButtonElement | undefined)?.click(); });
    const lanes = view.queryAll('.dsh-invest-market-etf-lane');
    expect(lanes.map((one) => one.getAttribute('data-active'))).toEqual(['false', 'true', 'false']);
    expect(buttons[1]?.getAttribute('aria-pressed')).toBe('true');
  });

  it('不显示数据源脚注', async () => {
    const { view } = mountEtf();
    mounted = view;
    await flush();
    expect(view.text()).not.toContain('Eastmoney');
  });

  it('空载荷给空态', async () => {
    const fake = framesData({ 'market:etf-ranking': { rows: [] } });
    mounted = mount(createElement(EtfTab, {
      data: fake.api,
      localeSource: createLocaleSource(),
      nonce: 0,
      active: true,
      activeId: 'etf',
      categories: CATEGORIES,
      selectTab: () => undefined,
    }));
    await flush();
    expect(mounted.text()).toContain(DICT_EN['state.empty']);
  });
});
