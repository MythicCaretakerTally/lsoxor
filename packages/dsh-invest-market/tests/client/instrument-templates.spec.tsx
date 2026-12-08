/**
 * market:etf 详情模板：基金报价带（交易所 / 类型 / 净值 / 区间 / 当日 facts）。
 *
 * @module dsh-invest-market/tests/client/instrument-templates
 */

import { afterEach, describe, expect, it } from 'vitest';
import { createElement, type ReactNode } from 'react';
import { registerMarketTemplates } from '../../src/client/instrument-templates.tsx';
import { createLocaleSource } from '../../src/client/i18n.ts';
import type { InstrumentDetailTemplate } from 'dsh-invest/client/service';
import { flush, mount, type Mounted } from './helpers/kit.ts';
import { framesData } from './helpers/data.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

const ROW = {
  code: '510300',
  name: '沪深300ETF华泰柏瑞',
  price: 4.018,
  change: -0.042,
  changePct: -1.03,
  amount: 1_825_503_912,
  volume: 45_417_170,
  market: 1,
  open: 4.06,
  high: 4.075,
  low: 3.986,
};

const PROFILE = {
  ticker: '510300',
  fundType: 'company',
  exchange: 'sh',
  inceptionDate: '2012-05-28',
};

const NAV = {
  ticker: '510300',
  rows: [{ date: '2026-11-20', netValue: 4.012 }],
};

/** 一个只记录注册结果的模板表。 */
function templateTable(): { table: Map<string, InstrumentDetailTemplate>; registry: unknown } {
  const table = new Map<string, InstrumentDetailTemplate>();
  const registry = {
    register(template: InstrumentDetailTemplate) {
      table.set(template.id, template);
      return () => { table.delete(template.id); };
    },
    get: (id: string) => table.get(id),
    list: () => [...table.values()],
    subscribe: () => () => undefined,
    resolve: async () => ({ id: 'default', resolvedBy: 'default' }),
  };
  return { table, registry };
}

const SLOTS = {
  header: () => null,
  headerActions: () => null,
  facts: () => null,
  chart: () => null,
  chartOverlay: () => null,
  chartToolbar: () => null,
  splitter: () => null,
  tabs: () => null,
  tabBody: () => null,
};

describe('market:etf 模板', () => {
  it('注册后带 ETF 自己的 tab 集合（不含永远没有数据的盘口）', () => {
    const { table, registry } = templateTable();
    registerMarketTemplates(registry as never, createLocaleSource(), {
      data: framesData().api,
    });
    const etf = table.get('market:etf');
    expect(etf).toBeDefined();
    expect(etf?.defaults.tabs).toEqual(['core:news', 'core:profile']);
    expect([...table.keys()]).toEqual(expect.arrayContaining(['market:board', 'market:quote', 'market:index', 'market:bond', 'market:etf']));
    // 转债模板只画报价 + 图，不挂任何默认 tab（研报/股东/资金流只对正股有意义）。
    expect(table.get('market:bond')?.defaults.tabs).toEqual([]);
  });

  it('有图表的行情模板声明 data-chart 并把分隔条插槽放在图与 tab 之间', () => {
    const { table, registry } = templateTable();
    registerMarketTemplates(registry as never, createLocaleSource(), {
      data: framesData().api,
    });
    const index = table.get('market:index');
    expect(index).toBeDefined();
    const props = {
      ctx: {
        locale: 'en',
        target: { venue: 'tencent.index.world', ticker: 'hkHSI' },
        symbols: [],
        quoteHint: { price: 22000, changePct: 1 },
        chrome: {},
        colors: {},
        template: 'market:index',
        variant: 'page',
        visible: true,
        tab: 'market:index',
        sections: {},
      },
      state: {},
      controller: {},
      slots: {
        ...SLOTS,
        splitter: () => createElement('div', { 'data-testid': 'split-slot' }),
      },
    } as never;
    mounted = mount(createElement(() => index!.render(props) as ReactNode));
    expect(mounted.query('[data-testid="instrument-detail-page"]')?.getAttribute('data-chart')).toBe('true');
    expect(mounted.query('[data-testid="split-slot"]')).not.toBeNull();
  });

  it('quote-only 行情模板不声明宽屏两栏、也不渲染分隔条', () => {
    const { table, registry } = templateTable();
    registerMarketTemplates(registry as never, createLocaleSource(), {
      data: framesData().api,
    });
    const quote = table.get('market:quote');
    expect(quote).toBeDefined();
    const props = {
      ctx: {
        locale: 'en',
        target: { venue: 'sina.world-indices', ticker: 'nikkei' },
        symbols: [],
        quoteHint: { price: 40000, changePct: 1 },
        chrome: {},
        colors: {},
        template: 'market:quote',
        variant: 'page',
        visible: true,
        tab: 'market:quote',
        sections: {},
      },
      state: {},
      controller: {},
      slots: {
        ...SLOTS,
        splitter: () => createElement('div', { 'data-testid': 'split-slot' }),
      },
    } as never;
    mounted = mount(createElement(() => quote!.render(props) as ReactNode));
    expect(mounted.query('[data-testid="instrument-detail-page"]')?.getAttribute('data-chart')).toBe('false');
    expect(mounted.query('[data-testid="split-slot"]')).toBeNull();
  });

  it('画基金身份、净值折溢价、当日区间与 facts', async () => {
    const fake = framesData({
      'market:etf-ranking': { rows: [ROW] },
      'instrument:fund-profile': PROFILE,
      'instrument:fund-net-value': NAV,
    });
    const { table, registry } = templateTable();
    registerMarketTemplates(registry as never, createLocaleSource(), { data: fake.api });
    const etf = table.get('market:etf');
    expect(etf).toBeDefined();
    const ctx = {
      locale: 'en',
      target: { instrumentId: 'tencent:sh510300', venue: 'tencent', ticker: 'sh510300', name: ROW.name },
      symbols: [],
      quoteHint: { price: ROW.price, changePct: ROW.changePct },
      chrome: {},
      colors: {},
      template: 'market:etf',
      variant: 'page',
      visible: true,
      tab: 'market:etf-holdings-view',
      sections: {},
    };
    const props = {
      ctx,
      state: {},
      controller: {},
      slots: SLOTS,
    } as never;
    mounted = mount(createElement(() => etf!.render(props) as ReactNode));
    await flush();
    const text = mounted.text();
    expect(text).toContain('Shanghai');
    expect(text).toContain('Equity');
    expect(text).toContain('NAV');
    expect(text).toContain('4.012');
    expect(text).toContain('Premium 0.15%');
    expect(text).toContain('Open');
    expect(text).toContain('Turnover');
    expect(text).toContain('4.018');
    expect(mounted.query('[role="img"]')?.getAttribute('aria-label')).toBe('Day range 3.986 to 4.075, last 4.018');
  });

  it('没有榜单行与理杏仁数据时只画价格，不画空的净值 / 区间', async () => {
    const { table, registry } = templateTable();
    registerMarketTemplates(registry as never, createLocaleSource(), {
      data: framesData({ 'market:etf-ranking': { rows: [] } }).api,
    });
    const etf = table.get('market:etf');
    const props = {
      ctx: {
        locale: 'en',
        target: { instrumentId: 'tencent:sh510300' },
        symbols: [],
        quoteHint: { price: 4.018, changePct: -1.03 },
        chrome: {},
        colors: {},
        template: 'market:etf',
        variant: 'page',
        visible: true,
        tab: 'core:news',
        sections: {},
      },
      state: {},
      controller: {},
      slots: SLOTS,
    } as never;
    mounted = mount(createElement(() => etf!.render(props) as ReactNode));
    await flush();
    expect(mounted.text()).toContain('4.018');
    expect(mounted.query('[role="img"]')).toBeNull();
    expect(mounted.text()).not.toContain('NAV');
  });
});
