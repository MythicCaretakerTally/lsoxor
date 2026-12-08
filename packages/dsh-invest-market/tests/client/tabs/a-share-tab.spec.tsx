// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * A 股分类页：四块内容、休市只说一次、分时失败不坏报价。
 *
 * @module dsh-invest-market/tests/client/tabs/a-share-tab
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { AShareTab } from '../../../src/client/tabs/a-share-tab.tsx';
import { createLocaleSource, DICT_EN } from '../../../src/client/i18n.ts';
import { MARKET_CATEGORY_IDS } from '../../../src/client/category-meta.ts';
import type { MarketCategory, MarketTabProps, OpenInstrumentTarget } from '../../../src/client/types.ts';
import { flush, mount, type Mounted } from '../helpers/kit.ts';
import { framesData, silentData, type FakeData } from '../helpers/data.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

/** A 股六条 dataset 的一帧。 */
function frames(options: { readonly marketStatus?: string; readonly trends?: boolean } = {}): Record<string, unknown> {
  return {
    'market:a-share-indices': {
      marketStatus: options.marketStatus ?? 'trading',
      quotes: [
        { id: 'sse', ticker: 'sh000001', price: 3534.83, previousClose: 3578, open: 3570, high: 3580, low: 3520, change: -43, changePct: -1.2, amount: 650_000_000_000, marketTime: '2026-11-20 15:00:00' },
        { id: 'szse', ticker: 'sz399001', price: 10280.7, previousClose: 10607, open: 10600, high: 10620, low: 10200, change: -326, changePct: -3.09, amount: 613_000_000_000, marketTime: '2026-11-20 15:00:00' },
      ],
      unavailable: ['chinext', 'star50'],
    },
    ...(options.trends === false
      ? {}
      : {
        'market:intraday-trends': {
          series: [{ id: 'sse', previousClose: 3578, points: [{ time: '09:30', price: 3570, averagePrice: 3571 }, { time: '09:31', price: 3560, averagePrice: 3565 }] }],
          unavailable: [],
        },
      }),
    'market:breadth': { rising: 315, falling: 4953, flat: 25 },
    'market:a-share-distribution': {
      total: 5293,
      rising: 315,
      falling: 4953,
      flat: 25,
      buckets: [
        { id: 'down9', count: 100 }, { id: 'down7', count: 200 }, { id: 'down5', count: 500 },
        { id: 'down3', count: 1200 }, { id: 'down1', count: 2600 }, { id: 'down0', count: 353 },
        { id: 'flat', count: 25 },
        { id: 'up0', count: 250 }, { id: 'up1', count: 50 }, { id: 'up3', count: 10 },
        { id: 'up5', count: 4 }, { id: 'up7', count: 0 }, { id: 'up9', count: 1 },
      ],
    },
    'market:a-share-size': {
      quotes: [
        { id: 'large', ticker: '000300', price: 3869.2, changePct: -0.8 },
        { id: 'mid', ticker: '000905', price: 5902, changePct: -2.4 },
        { id: 'small', ticker: '000852', price: 6435.1, changePct: -4.9 },
        { id: 'micro', ticker: '399303', price: 8120.3, changePct: -5.6 },
      ],
      unavailable: [],
    },
    'market:a-share-limit-up-review': {
      date: '2026-11-20',
      count: 38,
      promoted: 16,
      promotionPct: 42.1,
      avgChangePct: -2.02,
      medianChangePct: -2.51,
      up: 16,
      down: 21,
      flat: 1,
    },
    'tencent:turnover': { points: [{ date: '2026-11-19', amount: 1_300_000_000_000 }, { date: '2026-11-20', amount: 1_290_000_000_000 }] },
    'market:turnover': { points: [{ date: '2026-11-19', amount: 1_300_000_000_000 }, { date: '2026-11-20', amount: 1_290_000_000_000 }] },
    'market:limit-pools': {
      date: '2026-11-20',
      limitUp: { count: 62 },
      broken: { count: 18 },
      limitDown: { count: 3 },
      yesterday: { count: 38, promoted: 16 },
      sentiment: {
        breakRatePct: 22.5,
        maxStreak: 6,
        ladder: { '1': 41, '2': 9, '3': 4, '4': 2, '5': 1, '6': 1, '8': 1 },
        promotionPct: 42.1,
      },
    },
    'market:sector-flow': {
      boardType: 'industry',
      period: 'today',
      rows: [
        { code: 'BK0475', name: '银行', changePct: 2.4, mainNet: 1_200_000_000 },
        { code: 'BK0428', name: '电力', changePct: -1.1, mainNet: -300_000_000 },
      ],
    },
    'market:a-share-movers': {
      gainers: [{ ticker: '600519', name: '贵州茅台', price: 1500, changePct: 3.5 }],
      losers: [{ ticker: '600000', name: '浦发银行', price: 9.9, changePct: -2.5 }],
      netInflow: [{ ticker: '300502', name: '新易盛', price: 59.16, changePct: -4.93, netInflow: 1_020_000_000 }],
      netOutflow: [{ ticker: '688825', name: '长鑫科技', price: 30, changePct: -3.2, netInflow: -1_680_000_000 }],
      unavailable: [],
    },
    'market:a-share-margin': {
      date: '2026-12-03',
      rows: [{ ticker: '600519', name: '贵州茅台', marginBalance: 12_000_000_000, shortBalance: 15_000_000 }],
    },
    'market:a-share-lhb': {
      date: '2026-11-20',
      rows: [{ ticker: '600212', name: '绿能慧充', reason: '日涨幅偏离值达到 7%', netBuy: 86_340_000 }],
    },
    'eastmoney:hotspots': {
      industry: [{ code: 'BK1295', name: '其他数字媒体', changePct: 15 }],
      concept: [{ code: 'BK1051', name: '昨日连板', changePct: 1.17 }],
      unavailable: [],
    },
    'market:hotspots': {
      industry: [{ code: 'BK1295', name: '其他数字媒体', changePct: 15 }],
      concept: [{ code: 'BK1051', name: '昨日连板', changePct: 1.17 }],
      unavailable: [],
    },
    'market:index-valuation': {
      market: 'cn',
      index: '000300',
      asOf: '2026-11-20',
      peTtm: 12.34,
      peTtmPercentile10y: 18,
      pb: 1.42,
      dividendYieldPercent: 2.97,
    },
    'eastmoney:hot-sectors': {
      rows: [
        { code: 'BK0475', name: '银行', changePct: 2.4, leader: '招商银行', inflow: 1_200_000_000 },
      ],
    },
    'market:hot-sectors': {
      rows: [
        { code: 'BK0475', name: '银行', changePct: 2.4, leader: '招商银行', inflow: 1_200_000_000 },
      ],
    },
    'eastmoney:capital-flow': {
      rows: [
        { ticker: '300502', name: '新易盛', price: 59.16, changePct: -4.93, mainNet: 1_020_000_000, mainPct: 12.5 },
      ],
    },
    'market:capital-flow': {
      rows: [
        { ticker: '300502', name: '新易盛', price: 59.16, changePct: -4.93, mainNet: 1_020_000_000, mainPct: 12.5 },
      ],
    },
    'market:a-share-limit-up': {
      count: 23,
      rows: [
        { ticker: '002242', name: '九阳股份', price: 31.21, changePct: 10.005, streak: 2, time: '09:25:00', reason: '小家电' },
      ],
    },
  };
}

/** 十个分类的占位（A 股页不读）。 */
const CATEGORIES: readonly MarketCategory[] = MARKET_CATEGORY_IDS.map((id) => ({
  id,
  titleKey: 'category.global',
  summaryKey: 'category.global.summary',
  coverage: 'full',
  datasets: [],
  icon: () => null,
  component: () => null,
}) as unknown as MarketCategory);

/** 挂 A 股页。 */
function mountAShare(options: {
  readonly fake?: FakeData;
  readonly data?: MarketTabProps['data'];
  readonly onOpenInstrument?: (target: OpenInstrumentTarget) => void;
  readonly onRestartGuide?: () => void;
  readonly onDataTime?: (asOf: number | undefined) => void;
  readonly now?: () => number;
} = {}): Mounted {
  const props: MarketTabProps = {
    data: options.data ?? options.fake?.api ?? framesData(frames()).api,
    localeSource: createLocaleSource(),
    nonce: 0,
    active: true,
    activeId: 'a-share',
    categories: CATEGORIES,
    selectTab: () => undefined,
    ...(options.onOpenInstrument === undefined ? {} : { onOpenInstrument: options.onOpenInstrument }),
    ...(options.onRestartGuide === undefined ? {} : { onRestartGuide: options.onRestartGuide }),
    ...(options.onDataTime === undefined ? {} : { onDataTime: options.onDataTime }),
    ...(options.now === undefined ? {} : { now: options.now }),
  };
  return mount(createElement(AShareTab, props));
}

describe('AShareTab', () => {
  it('默认「大盘」：指数 / 脉搏 / 涨跌分布 / 大小盘 / 涨跌停 / 昨日涨停 / 两融 / 资金 / 估值九段', async () => {
    mounted = mountAShare();
    await flush();
    const segments = mounted.queryAll('.dsh-invest-market-segment');
    expect(segments.map((one) => one.getAttribute('data-segment'))).toEqual(['market', 'sectors', 'stocks']);
    expect(segments[0]?.getAttribute('aria-pressed')).toBe('true');
    const sections = mounted.queryAll('section[data-section]');
    expect(sections.map((one) => one.getAttribute('data-section'))).toEqual([
      'indices', 'pulse', 'distribution', 'size-style', 'sentiment', 'limit-review',
      'margin', 'valuation', 'capital-flow',
    ]);
    expect(mounted.queryAll('.dsh-invest-market-index')).toHaveLength(4);
    expect(mounted.queryAll('.dsh-invest-market-index-spark svg')).toHaveLength(1);
    expect(mounted.text()).toContain('3,534.83');
    expect(mounted.query('section[data-section="sentiment"]')?.textContent).toContain('62');
    expect(mounted.query('section[data-section="sentiment"]')?.textContent).toContain('22.5%');
    expect(mounted.queryAll('section[data-section="distribution"] .dsh-invest-market-distribution-bar')).toHaveLength(13);
    expect(mounted.queryAll('section[data-section="size-style"] .dsh-invest-market-size-cell')).toHaveLength(4);
    expect(mounted.query('section[data-section="limit-review"]')?.textContent).toContain('-2.02%');
    expect(mounted.query('section[data-section="capital-flow"]')?.textContent).toContain('新易盛');
  });

  it('新浪资金流回退时表头写明全单净额', async () => {
    const fake = framesData({
      ...frames(),
      'market:capital-flow': {
        basis: 'net',
        rows: [{ ticker: '300502', name: '新易盛', price: 59.16, changePct: -4.93, netAmount: 1_020_000_000, netPct: 12.5 }],
      },
    });
    mounted = mountAShare({ fake });
    await flush();
    const section = mounted.query('section[data-section="capital-flow"]');
    expect(section?.textContent).toContain('Fund flow (all-order net)');
    expect(section?.textContent).toContain('新易盛');
  });

  it('估值三个候选都没配置时默认隐藏，其他段照常', async () => {
    const fake = framesData(frames(), {
      errors: { 'market:index-valuation': { code: 'unconfigured', message: 'missing token' } },
    });
    mounted = mountAShare({ fake });
    await flush();
    const sections = mounted.queryAll('section[data-section]').map((one) => one.getAttribute('data-section'));
    expect(sections).not.toContain('valuation');
    expect(sections).toEqual(expect.arrayContaining(['indices', 'pulse', 'capital-flow']));
  });

  it('只有官方文件候选时，估值卡画官方 PE/股息率', async () => {
    const fake = framesData({
      ...frames(),
      'market:index-valuation': {
        market: 'cn',
        index: '000300',
        asOf: '2026-11-19',
        peTotal: 13.77,
        peCalculation: 15,
        dividendYieldTotalPercent: 3.04,
        dividendYieldCalculationPercent: 2.73,
      },
    });
    mounted = mountAShare({ fake });
    await flush();
    const section = mounted.query('section[data-section="valuation"]');
    expect(section).not.toBeNull();
    const text = section?.textContent ?? '';
    expect(text).toContain('13.77');
    expect(text).toContain('15.00');
    expect(text).toContain('3.04%');
    expect(text).toContain('2026-11-19');
  });

  it('估值候选都没装（not-covered）也默认隐藏', async () => {
    const fake = framesData(frames(), {
      errors: { 'market:index-valuation': { code: 'not-covered', message: 'no provider' } },
    });
    mounted = mountAShare({ fake });
    await flush();
    const sections = mounted.queryAll('section[data-section]').map((one) => one.getAttribute('data-section'));
    expect(sections).not.toContain('valuation');
  });

  it('板块热力只在打开「板块」段时订阅：不抢首屏的 push2 配额', async () => {
    const fake = framesData(frames());
    mounted = mountAShare({ fake });
    await flush();
    expect(fake.callsOf('market:sector-flow')).toBe(0);

    const button = mounted.query('[data-segment="sectors"]') as HTMLElement;
    await flush(() => { button.click(); });
    expect(fake.callsOf('market:sector-flow')).toBe(1);
    expect(mounted.queryAll('.dsh-invest-market-heat-cell')).toHaveLength(2);
  });

  it('切到「板块」：热力网格 + 两组板块榜', async () => {
    mounted = mountAShare();
    await flush();
    const button = mounted.query('[data-segment="sectors"]') as HTMLElement;
    await flush(() => { button.click(); });
    expect(mounted.query('[data-segment="sectors"]')?.getAttribute('aria-pressed')).toBe('true');
    const sections = mounted.queryAll('section[data-section]');
    expect(sections.map((one) => one.getAttribute('data-section'))).toEqual(['sector-heat', 'hotspots', 'hot-sectors']);
    expect(mounted.queryAll('.dsh-invest-market-heat-cell')).toHaveLength(2);
    expect(mounted.query('section[data-section="sector-heat"]')?.textContent).toContain('银行');
    expect(mounted.text()).toContain('其他数字媒体');
    expect(mounted.query('section[data-section="hot-sectors"]')?.textContent).toContain('银行');
    expect(mounted.query('section[data-section="hot-sectors"]')?.textContent).toContain('招商银行');
  });

  it('切到「个股」：涨停池 + 龙虎榜 + 四张排行榜', async () => {
    mounted = mountAShare();
    await flush();
    const button = mounted.query('[data-segment="stocks"]') as HTMLElement;
    await flush(() => { button.click(); });
    const sections = mounted.queryAll('section[data-section]');
    expect(sections.map((one) => one.getAttribute('data-section'))).toEqual(['limit-up', 'lhb', 'movers']);
    expect(mounted.query('section[data-section="lhb"]')?.textContent).toContain('绿能慧充');
    expect(mounted.query('section[data-section="lhb"]')?.textContent).toContain('+86.34M');
    expect(mounted.query('section[data-section="limit-up"]')?.textContent).toContain('23 limit-up');
    expect(mounted.query('section[data-section="limit-up"]')?.textContent).toContain('九阳股份');
    expect(mounted.queryAll('section[data-section="movers"] .dsh-invest-market-card')).toHaveLength(4);
  });

  it('分时失败只少曲线，报价照常，指数区给分时自己的重试', async () => {
    mounted = mountAShare({ data: framesData(frames({ trends: false })).api });
    await flush();
    expect(mounted.queryAll('.dsh-invest-market-index-spark svg')).toHaveLength(0);
    expect(mounted.text()).toContain(DICT_EN['trends.unavailable']);
    expect(mounted.text()).toContain('3,534.83');
  });

  it('休市只在一处说明，四个分区不再各挂一条', async () => {
    mounted = mountAShare({ data: framesData(frames({ marketStatus: 'closed' })).api });
    await flush();
    const text = mounted.text();
    expect(text).toContain(DICT_EN['state.closed']);
    expect(text).toContain(DICT_EN['state.closedHint']);
    // 只有页内那一条（分区标题里不再重复「Closed」chip）。
    expect(mounted.queryAll('.dsh-invest-market-phase-note')).toHaveLength(1);
    expect(mounted.queryAll('.dsh-invest-market-section-head .dsh-invest-market-chip.is-closed')).toHaveLength(0);
  });

  it('旧数据上有重试，点了只重订阅这一条 dataset', async () => {
    // 数据面不推新帧：能画出来的只可能来自上一次留下的帧。
    const fake = framesData({}, { silent: true });
    (fake.api as unknown as { scene: { peek: unknown } }).scene.peek = (
      id: string,
    ) => (id === 'market:a-share-indices'
      ? { data: frames()['market:a-share-indices'], asOf: Date.now(), stale: true }
      : undefined);
    mounted = mountAShare({ data: fake.api });
    await flush();
    expect(mounted.text()).toContain(DICT_EN['state.cached']);
    const before = fake.callsOf('market:a-share-indices');
    const chip = mounted.queryAll('.dsh-invest-market-chip.is-action')[0] as HTMLElement | undefined;
    expect(chip).toBeDefined();
    await flush(() => { chip?.click(); });
    expect(fake.callsOf('market:a-share-indices')).toBe(before + 1);
    // 其它 dataset 没有被这条重试带走。
    expect(fake.callsOf('market:breadth')).toBe(1);
  });

  it('点指数卡打开 tencent.index 详情', async () => {
    const open = vi.fn();
    mounted = mountAShare({ onOpenInstrument: open });
    await flush();
    const card = mounted.query('.dsh-invest-market-index.is-clickable') as HTMLElement | null;
    await flush(() => { card?.click(); });
    expect(open).toHaveBeenCalledWith(expect.objectContaining({
      template: 'index',
      assetClass: 'index',
    }));
  });

  it('九条都空时给整页空卡；休市时空卡换成休市文案', async () => {
    // 固定到交易时段内，否则「现在」本身就是休市，第一段也会走休市文案。
    mounted = mountAShare({ data: framesData({}).api, now: () => Date.parse('2026-11-20T10:00:00+08:00') });
    await flush();
    expect(mounted.query('.dsh-invest-market-empty-card')).not.toBeNull();
    expect(mounted.text()).toContain(DICT_EN['emptyCard.title']);

    mounted.unmount();
    // 同样的空载荷，把「现在」挪到收盘后：空卡换成休市文案。
    mounted = mountAShare({ data: framesData({}).api, now: () => Date.parse('2026-11-20T16:20:00+08:00') });
    await flush();
    expect(mounted.text()).toContain(DICT_EN['emptyCard.closedTitle']);
  });

  it('把本页最新一帧的时间报给壳', async () => {
    const report = vi.fn();
    mounted = mountAShare({ onDataTime: report });
    await flush();
    expect(typeof report.mock.calls.at(-1)?.[0]).toBe('number');
  });

  it('没有帧时默认段的分区都有可断言的加载文本', () => {
    mounted = mountAShare({ data: silentData() });
    expect(mounted.text()).toContain(DICT_EN['state.loading']);
  });
});
