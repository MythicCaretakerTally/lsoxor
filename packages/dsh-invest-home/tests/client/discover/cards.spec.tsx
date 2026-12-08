// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 收归首页的六张通用卡 + 全球快照卡：五态、行渲染、结构化身份与详情文案。
 *
 * 断言的是渲染结果与派发行为（点了哪一行的哪个目标、往 `useQuoteBatch` 传了哪些
 * 身份），不碰 provider 的取数实现。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type {
  QuoteBatchState,
  UseQuoteBatch,
  WatchlistQuote,
} from 'dsh-invest/client/service';
import type { HomeCardData, HomeCardProps, HomeCardView } from '../../../src/shared/cards.ts';
import type { HomeCardDetailProps } from '../../../src/client/discover/detail-props.ts';
import { HotStocksCard, HotStocksDetail } from '../../../src/client/discover/cards/hot-stocks.tsx';
import { HotSectorsCard, HotSectorsDetail } from '../../../src/client/discover/cards/hot-sectors.tsx';
import { LimitUpCard, LimitUpDetail } from '../../../src/client/discover/cards/limit-up.tsx';
import { CapitalFlowCard, CapitalFlowDetail } from '../../../src/client/discover/cards/capital-flow.tsx';
import { CalendarCard, CalendarDetail } from '../../../src/client/discover/cards/calendar.tsx';
import { TurnoverCard, TurnoverDetail } from '../../../src/client/discover/cards/turnover.tsx';
import { GlobalCard, GlobalDetail } from '../../../src/client/discover/cards/global.tsx';

const mounted: Array<{ root: Root; container: HTMLElement }> = [];

afterEach(() => {
  act(() => {
    for (const { root } of mounted) root.unmount();
  });
  for (const { container } of mounted) container.remove();
  mounted.length = 0;
});

function mount(element: ReactElement): HTMLElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  let root: Root | undefined;
  act(() => {
    root = createRoot(container);
    root.render(element);
  });
  mounted.push({ root: root as Root, container });
  return container;
}

function click(element: Element): void {
  act(() => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
}

function cardView(local: string): HomeCardView {
  return {
    id: `dsh-invest-home:${local}`,
    local,
    variants: [],
    name: { zh: '卡片', en: 'Card' },
    description: { zh: '说明', en: 'Description' },
    defaultSpan: 1,
    dataset: { id: `dataset:${local}` },
    available: true,
    enabled: true,
    position: 0,
    span: 1,
  };
}

const EMPTY_QUOTES: QuoteBatchState = {
  status: 'empty',
  byId: new Map(),
  missing: new Set<string>(),
  stale: false,
  retry: () => undefined,
  quoteOf: () => undefined,
};

function ready(value: unknown, stale = false): HomeCardData {
  return { status: 'ready', value, asOf: 1, ...(stale ? { stale: true as const } : {}) };
}

function props(local: string, overrides: Partial<HomeCardProps> = {}): HomeCardProps {
  return {
    id: `dsh-invest-home:${local}`,
    local,
    locale: 'zh',
    active: true,
    card: cardView(local),
    data: { status: 'loading' },
    useQuoteBatch: (() => EMPTY_QUOTES) as UseQuoteBatch,
    open: vi.fn(),
    openInstrument: vi.fn(),
    openPage: vi.fn(),
    ...overrides,
  };
}

function detailProps(local: string, overrides: Partial<HomeCardDetailProps> = {}): HomeCardDetailProps {
  return {
    card: cardView(local),
    locale: 'zh',
    data: { status: 'loading' },
    close: vi.fn(),
    openInstrument: vi.fn(),
    openPage: vi.fn(),
    ...overrides,
  };
}

/** 一行带场所的行情；键是 `venue:ticker`。 */
function quoteOfMap(map: ReadonlyMap<string, WatchlistQuote>) {
  return (target: { readonly venue?: string; readonly ticker: string }) =>
    map.get(`${target.venue ?? ''}:${target.ticker}`);
}

const HOT_STOCKS = {
  rows: [
    { ticker: '600519', target: { venue: 'eastmoney.sh.stock', ticker: '600519' }, name: '贵州茅台', price: 1500, changePct: 1.2, turnover: 1e9 },
    { ticker: '000001', target: { venue: 'eastmoney.sz.stock', ticker: '000001' }, name: '平安银行', price: 12.34, changePct: -0.5, turnover: 2.5e8 },
  ],
};

describe('热门股票卡', () => {
  it('画排名 / 名称+代码 / 价格 / 涨跌幅 / 成交额，摘要行给出涨跌家数', () => {
    const container = mount(createElement(HotStocksCard, props('hot-stocks', { data: ready(HOT_STOCKS) })));
    expect(container.textContent).toContain('贵州茅台');
    expect(container.textContent).toContain('1500.00');
    expect(container.textContent).toContain('+1.20%');
    expect(container.textContent).toContain('2 只');
    expect(container.textContent).toContain('1 涨');
    expect(container.textContent).toContain('1 跌');
    expect(container.querySelectorAll('[data-stock-ticker]')).toHaveLength(2);
  });

  it('点一行用行里带来的结构化身份打开，不从代码段猜场所', () => {
    const openInstrument = vi.fn();
    const container = mount(createElement(HotStocksCard, props('hot-stocks', {
      data: ready(HOT_STOCKS),
      openInstrument,
    })));
    click(container.querySelector('[data-stock-ticker="000001"]')!);
    expect(openInstrument).toHaveBeenCalledWith(
      { venue: 'eastmoney.sz.stock', ticker: '000001' },
      undefined,
      '平安银行',
    );
  });

  it('行情批次只要带场所的行；没有场所的行按数据集价格画', () => {
    const calls: Array<readonly { readonly venue: string; readonly ticker: string }[]> = [];
    const container = mount(createElement(HotStocksCard, props('hot-stocks', {
      data: ready({
        rows: [
          { ticker: '600519', target: { venue: 'eastmoney.sh.stock', ticker: '600519' }, name: '贵州茅台', price: 1500, changePct: 1.2, turnover: 1e9 },
          { ticker: '000001', name: '平安银行', price: 12.34, changePct: -0.5, turnover: 2.5e8 },
        ],
      }),
      useQuoteBatch: ((rows: readonly { venue: string; ticker: string }[]) => {
        calls.push(rows);
        return EMPTY_QUOTES;
      }) as UseQuoteBatch,
    })));
    expect(calls[0]).toEqual([{ venue: 'eastmoney.sh.stock', ticker: '600519' }]);
    expect(container.textContent).toContain('12.34');
  });

  it('有实时价时覆盖数据集里的价格与涨跌幅', () => {
    const quote = { price: 11, pct: 3.3 } as WatchlistQuote;
    const container = mount(createElement(HotStocksCard, props('hot-stocks', {
      data: ready(HOT_STOCKS),
      useQuoteBatch: (() => ({ ...EMPTY_QUOTES, quoteOf: quoteOfMap(new Map([['eastmoney.sz.stock:000001', quote]])) })) as UseQuoteBatch,
    })));
    expect(container.textContent).toContain('11.00');
    expect(container.textContent).toContain('+3.30%');
  });

  it('缺成交额的行整行丢掉，不用 0 顶替', () => {
    const container = mount(createElement(HotStocksCard, props('hot-stocks', {
      data: ready({ rows: [{ ticker: '600519', name: '贵州茅台', price: 1, changePct: 1 }] }),
    })));
    expect(container.textContent).toContain('暂无数据');
  });

  it('详情画完整表头', () => {
    const container = mount(createElement(HotStocksDetail, detailProps('hot-stocks', { data: ready(HOT_STOCKS) })));
    expect(container.textContent).toContain('全部热门股票');
    expect(container.textContent).toContain('排名');
    expect(container.textContent).toContain('成交额');
  });
});

const HOT_SECTORS = {
  rows: [
    { code: 'BK0475', target: { venue: 'eastmoney.board', ticker: 'BK0475' }, name: '银行', changePct: 2.4, inflow: 1.2e9, leader: '招商银行' },
    { code: 'industry-1', name: '证券', changePct: -0.8 },
  ],
};

describe('热门板块卡', () => {
  it('有板块身份的行可点、用 market:board 模板打开', () => {
    const openInstrument = vi.fn();
    const container = mount(createElement(HotSectorsCard, props('hot-sectors', {
      data: ready(HOT_SECTORS),
      openInstrument,
    })));
    click(container.querySelector('[data-sector-code="BK0475"]')!);
    expect(openInstrument).toHaveBeenCalledWith(
      { venue: 'eastmoney.board', ticker: 'BK0475' },
      'market:board',
      '银行',
    );
  });

  it('没有板块身份的行是静态行，不假装可点', () => {
    const container = mount(createElement(HotSectorsCard, props('hot-sectors', { data: ready(HOT_SECTORS) })));
    expect(container.querySelector('[data-sector-code="industry-1"]')?.tagName).toBe('DIV');
    expect(container.textContent).toContain('证券');
  });
});

const LIMIT_UP = {
  count: 42,
  rows: [
    { ticker: '600519', target: { venue: 'eastmoney.sh.stock', ticker: '600519' }, name: '贵州茅台', price: 1500, changePct: 10, streak: 3, time: '09:25:00', reason: '酿酒行业' },
    { ticker: '000001', target: { venue: 'eastmoney.sz.stock', ticker: '000001' }, name: '平安银行', price: 12.34, changePct: 10.02 },
  ],
};

describe('涨停聚焦卡', () => {
  it('总数取载荷的 count，连板与首封时间按行画', () => {
    const container = mount(createElement(LimitUpCard, props('limit-up', { data: ready(LIMIT_UP) })));
    expect(container.textContent).toContain('42');
    expect(container.textContent).toContain('3连板');
    expect(container.textContent).toContain('09:25');
    expect(container.textContent).toContain('酿酒行业');
  });

  it('单日首板画「首板」而不是「1连板」', () => {
    const container = mount(createElement(LimitUpCard, props('limit-up', {
      data: ready({ count: 1, rows: [{ ...LIMIT_UP.rows[0]!, streak: 1 }] }),
    })));
    expect(container.textContent).toContain('首板');
  });

  it('详情画完整涨停池', () => {
    const container = mount(createElement(LimitUpDetail, detailProps('limit-up', { data: ready(LIMIT_UP) })));
    expect(container.textContent).toContain('全部涨停');
    expect(container.textContent).toContain('贵州茅台');
  });
});

const CAPITAL_FLOW = {
  rows: [
    { ticker: '300750', target: { venue: 'eastmoney.sz.stock', ticker: '300750' }, name: '宁德时代', price: 210, changePct: 1.2, mainNet: 5e8, mainPct: 12.34 },
    { ticker: '002594', target: { venue: 'eastmoney.sz.stock', ticker: '002594' }, name: '比亚迪', price: 250, changePct: -1.6, netAmount: -3e8, netPct: -8.76 },
  ],
};

describe('主力资金卡', () => {
  it('主力口径与全单口径各用一套表头，同一张卡里按行选', () => {
    const container = mount(createElement(CapitalFlowCard, props('capital-flow', { data: ready(CAPITAL_FLOW) })));
    expect(container.textContent).toContain('净流入');
    expect(container.textContent).toContain('宁德时代');
    expect(container.textContent).toContain('比亚迪');
  });

  it('详情用主力口径的表头', () => {
    const container = mount(createElement(CapitalFlowDetail, detailProps('capital-flow', {
      data: ready({ rows: [CAPITAL_FLOW.rows[0]!] }),
    })));
    expect(container.textContent).toContain('全部主力净流入');
    expect(container.textContent).toContain('主力净占比');
  });
});

const CALENDAR = {
  rows: [
    { date: '2026-11-19', time: '09:30', event: '中国11月LPR报价', importance: 4, country: '中国', previous: '3.10%', forecast: '3.10%', actual: '3.10%', url: 'https://wallstreetcn.com/calendar/CN123456/overview' },
    { date: '2026-11-19', time: '21:30', event: '美国初请失业金人数', importance: 2, country: '美国' },
  ],
};

describe('财经日历卡', () => {
  it('事件、重要度与原文链接都在；来源脚注写明华尔街见闻', () => {
    const container = mount(createElement(CalendarCard, props('calendar', { data: ready(CALENDAR) })));
    expect(container.textContent).toContain('中国11月LPR报价');
    expect(container.textContent).toContain('高');
    expect(container.textContent).toContain('中');
    expect(container.querySelector('a')?.href).toContain('wallstreetcn.com');
    expect(container.textContent).toContain('数据来源：华尔街见闻');
  });

  it('没有事件的行丢掉，按空态画', () => {
    const container = mount(createElement(CalendarCard, props('calendar', {
      data: ready({ rows: [{ date: '2026-11-19' }] }),
    })));
    expect(container.textContent).toContain('暂无数据');
  });

  it('详情画前值 / 预期 / 实际', () => {
    const container = mount(createElement(CalendarDetail, detailProps('calendar', { data: ready(CALENDAR) })));
    expect(container.textContent).toContain('近期财经日历');
    expect(container.textContent).toContain('前值');
    expect(container.textContent).toContain('预期');
    expect(container.textContent).toContain('实际');
  });
});

const TURNOVER = {
  points: [
    { date: '2026-11-27', amount: 1.5e12 },
    { date: '2026-11-28', amount: 1.8e12 },
  ],
};

describe('成交趋势卡', () => {
  it('最新值 + 日期 + 较前日变化，走势图画每个点', () => {
    const container = mount(createElement(TurnoverCard, props('turnover', { data: ready(TURNOVER) })));
    expect(container.textContent).toContain('最新');
    expect(container.textContent).toContain('18000.00亿');
    expect(container.textContent).toContain('2026-11-28');
    expect(container.querySelectorAll('[data-turnover-bar]')).toHaveLength(2);
  });

  it('金额不是有限非负数的点丢掉', () => {
    const container = mount(createElement(TurnoverCard, props('turnover', {
      data: ready({ points: [{ date: '2026-11-28', amount: -1 }] }),
    })));
    expect(container.textContent).toContain('暂无数据');
  });

  it('详情按新在前画逐日表', () => {
    const container = mount(createElement(TurnoverDetail, detailProps('turnover', { data: ready(TURNOVER) })));
    expect(container.textContent).toContain('两市成交额：最近 2 个交易日');
    expect(container.textContent).toContain('成交额（元）');
  });
});

const GLOBAL = {
  quotes: [
    { id: 'sse', price: 3200.5, previousClose: 3180, open: 3190, high: 3210, low: 3170, change: 20.5, changePct: 0.64 },
    { id: 'nasdaq', price: 18000, previousClose: 18100, open: 18050, high: 18100, low: 17900, change: -100, changePct: -0.55, marketTime: '2026-11-27 16:00:00' },
  ],
  unavailable: ['brent'],
};

describe('全球机会卡', () => {
  it('按指数 / 商品分组，缺失的资产画「暂无行情」', () => {
    const container = mount(createElement(GlobalCard, props('global', { data: ready(GLOBAL) })));
    expect(container.textContent).toContain('全球指数');
    expect(container.textContent).toContain('商品');
    expect(container.textContent).toContain('上证指数');
    expect(container.textContent).toContain('布伦特原油');
    expect(container.textContent).toContain('暂无行情');
    // 七个固定资产全部画出来（两个有行情、五个标缺），分组本身不增删行。
    expect(container.querySelectorAll('[data-global-asset]')).toHaveLength(7);
  });

  it('换源时按实际供数的 dataset 写来源', () => {
    const container = mount(createElement(GlobalCard, props('global', {
      data: { status: 'ready', value: GLOBAL, asOf: 1, source: 'tencent:global' },
    })));
    expect(container.textContent).toContain('数据来源：腾讯行情');
    expect(container.textContent).not.toContain('数据来源：新浪财经');
  });

  it('认不出源时不画来源', () => {
    const container = mount(createElement(GlobalCard, props('global', {
      data: { status: 'ready', value: GLOBAL, asOf: 1, source: 'acme:global' },
    })));
    expect(container.textContent).not.toContain('数据来源');
  });

  it('详情多出今开 / 最高 / 最低 / 行情时间', () => {
    const container = mount(createElement(GlobalDetail, detailProps('global', { data: ready(GLOBAL) })));
    expect(container.textContent).toContain('今开');
    expect(container.textContent).toContain('最高');
    expect(container.textContent).toContain('最低');
    expect(container.textContent).toContain('行情时间');
    expect(container.textContent).toContain('11-27 16:00');
  });
});

describe('通用卡的五态', () => {
  const CASES = [
    { name: '热门股票', Card: HotStocksCard, local: 'hot-stocks' },
    { name: '热门板块', Card: HotSectorsCard, local: 'hot-sectors' },
    { name: '涨停聚焦', Card: LimitUpCard, local: 'limit-up' },
    { name: '主力资金', Card: CapitalFlowCard, local: 'capital-flow' },
    { name: '财经日历', Card: CalendarCard, local: 'calendar' },
    { name: '成交趋势', Card: TurnoverCard, local: 'turnover' },
    { name: '全球机会', Card: GlobalCard, local: 'global' },
  ] as const;

  for (const item of CASES) {
    it(`${item.name}：loading / empty / static 都有可读文本`, () => {
      const loading = mount(createElement(item.Card, props(item.local, { data: { status: 'loading' } })));
      expect(loading.textContent).toContain('正在读取');
      const empty = mount(createElement(item.Card, props(item.local, { data: { status: 'empty' } })));
      expect(empty.textContent).toContain('暂无数据');
      const fixed = mount(createElement(item.Card, props(item.local, { data: { status: 'static' } })));
      expect(fixed.textContent).toContain('暂无数据');
    });

    it(`${item.name}：失败态只答原因与重试，重试走同一条订阅`, () => {
      const retry = vi.fn();
      const container = mount(createElement(item.Card, props(item.local, {
        data: { status: 'error', code: 'upstream-error', message: '上游不可用', retry },
      })));
      expect(container.textContent).toContain('上游不可用');
      const button = [...container.querySelectorAll('button')].find((one) => one.textContent === '重试');
      click(button!);
      expect(retry).toHaveBeenCalledTimes(1);
    });
  }
});
