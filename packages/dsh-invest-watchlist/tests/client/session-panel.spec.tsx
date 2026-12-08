/**
 * 会话面板的「自选」区：注册、排序、行情、空态、失败重试与打开动作。
 * @module tests/client/session-panel
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import type {
  InvestQuotesApi,
  InvestWorkbenchServiceLike,
  WatchlistChartTarget,
  WatchlistDocument,
  WatchlistItem,
  WatchlistQuote,
} from 'dsh-invest/client/service';
import { instrumentRefKey } from 'dsh-invest/identity';
import { apply } from '../../src/client/index.tsx';
import {
  WatchPanelCount,
  WatchlistPanelSection,
  WatchPanelHoverContent,
  watchlistPanelItemsOf,
  type WatchPanelInvestSource,
  type WatchPanelSectionProps,
} from '../../src/client/components/session-panel-section.tsx';
import { watchlistCache } from '../../src/client/cache.ts';
import { DICT_ZH } from '../../src/client/i18nZh.ts';
import { boundTranslate, createLocaleSource } from '../../src/client/i18n.ts';
import { displayNameOf } from '../../src/client/query.ts';
import { createWatchlistSettings } from '../../src/client/settings.ts';
import {
  SESSION_PANEL_SECTION_ACTIONS_SLOT,
  SESSION_PANEL_SECTION_SLOT,
  WATCHLIST_PANEL_SECTION_ID,
  WATCHLIST_PANEL_SECTION_ORDER,
} from '../../src/client/constants.ts';
import { flush, mount } from './helpers/kit.ts';
import { makeHost } from './helpers/host.ts';

const REF = { venue: 'cn', market: 'stock', ticker: '600000' } as const;

function item(
  id: string,
  ticker: string,
  order: number,
  extra: Partial<WatchlistItem> = {},
): WatchlistItem {
  return {
    id,
    venue: 'cn',
    market: 'stock',
    ticker,
    name: ticker === '600000' ? 'Alpha' : `Name ${ticker}`,
    groupId: 'g',
    order,
    addedAt: 1,
    ...extra,
  };
}

function group(id: string, name: string, order: number, parentId: string | null = null) {
  return { id, name, parentId, order };
}

function docOf(items: readonly WatchlistItem[], groups = [group('g', 'Watchlist', 0)]): WatchlistDocument {
  return {
    schemaVersion: 3,
    revision: 1,
    createdAt: 1,
    updatedAt: 1,
    groups,
    items,
  };
}

function quoteOf(ticker: string, price: number, pct: number): WatchlistQuote {
  const target = { venue: 'cn', market: 'stock', ticker };
  const prevClose = price / (1 + pct / 100);
  return {
    key: instrumentRefKey(target),
    venue: 'cn',
    market: 'stock',
    ticker,
    price,
    prevClose,
    pct,
    chg: price - prevClose,
    open: price - 0.5,
    high: price + 1,
    low: price - 1,
    spark: [price - 0.3, price - 0.1, price],
    sparkTimes: [1_000, 61_000, 121_000],
    sparkAxis: { windows: [[1_000, 181_000]] },
    providerId: 'test',
    asOf: 1,
    fetchedAt: 1,
    stale: false,
  };
}

function fakeInvest(
  quotes: readonly WatchlistQuote[],
  onNeed?: (fields: readonly string[]) => void,
): InvestWorkbenchServiceLike {
  const face: InvestQuotesApi = {
    subscribeRows(need, handlers) {
      onNeed?.(need.fields ?? []);
      handlers.onQuotes(quotes);
      return () => undefined;
    },
  };
  return {
    features: ['quoteFields'],
    quotes: face,
  } as unknown as InvestWorkbenchServiceLike;
}

function investSourceOf(invest: InvestWorkbenchServiceLike): WatchPanelInvestSource {
  return {
    subscribe: () => () => undefined,
    getSnapshot: () => invest,
  };
}

function fetchDocument(document: WatchlistDocument) {
  const fetchMock = vi.fn(async (input: string) => {
    if (input.includes('/watchlist/quotes')) {
      return new Response(JSON.stringify({ quotes: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ document, revision: document.revision, source: 'file' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const useSessions: WatchPanelSectionProps['useSessions'] = (selector) =>
  selector({ byId: { 'agent-1': { cwd: '/ws' } } });

function section(overrides: Partial<WatchPanelSectionProps> = {}): WatchPanelSectionProps {
  return {
    sessionId: 'agent-1',
    useSessions,
    localeSource: createLocaleSource(),
    settings: createWatchlistSettings(),
    investSource: investSourceOf(fakeInvest([])),
    openWatchlist: vi.fn(),
    openInstrument: vi.fn(),
    ...overrides,
  };
}

async function settle(): Promise<void> {
  await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}

beforeEach(() => {
  watchlistCache.clear();
  localStorage.clear();
  document.head.innerHTML = '';
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('注册', () => {
  it('在会话面板分区席注册「自选」，带包名 id、位置与标题', () => {
    const host = makeHost();
    apply(host.ctx as never);
    const registration = host.others.get(WATCHLIST_PANEL_SECTION_ID)?.[0];
    expect(registration?.spec).toMatchObject({
      name: SESSION_PANEL_SECTION_SLOT,
      id: WATCHLIST_PANEL_SECTION_ID,
      order: WATCHLIST_PANEL_SECTION_ORDER,
    });
    const label = registration?.spec?.['label'];
    expect(typeof label).toBe('function');
    expect((label as () => string)()).toBe(DICT_ZH['panel.watch.title']);
  });

  it('在分区标题尾部席位注册计数，按自选 id 占位', () => {
    const host = makeHost();
    apply(host.ctx as never);
    const entries = host.others.get(WATCHLIST_PANEL_SECTION_ID) ?? [];
    const count = entries.find((entry) => entry.spec?.['name'] === SESSION_PANEL_SECTION_ACTIONS_SLOT);
    expect(count?.spec).toMatchObject({
      name: SESSION_PANEL_SECTION_ACTIONS_SLOT,
      key: WATCHLIST_PANEL_SECTION_ID,
    });
    expect(typeof count?.value).toBe('function');
  });
});

describe('排序', () => {
  it('置顶优先，再按分组树与组内顺序；同一标的只留一行', () => {
    const groups = [
      group('g1', 'A', 0),
      group('g2', 'B', 0, 'g1'),
      group('g3', 'C', 1),
    ];
    const items = [
      item('i1', '1', 0, { groupId: 'g3' }),
      item('i2', '2', 0, { groupId: 'g2' }),
      item('i3', '3', 0, { groupId: 'g1', pinned: true }),
      item('i4', '3', 0, { groupId: 'g3' }),
      item('i5', '5', 1, { groupId: 'g1' }),
    ];
    expect(watchlistPanelItemsOf(docOf(items, groups), 3).map((one) => one.id)).toEqual(['i3', 'i5', 'i2']);
  });
});

describe('渲染', () => {
  it('显示置顶标的最新价与涨跌幅，点击进标的页，底部进自选页', async () => {
    fetchDocument(docOf([item('i1', '600000', 0)]));
    const openInstrument = vi.fn();
    const openWatchlist = vi.fn();
    const dismissOverlay = vi.fn();
    const mounted = mount(createElement(WatchlistPanelSection, section({
      localeSource: (() => {
        const source = createLocaleSource();
        return source;
      })(),
      investSource: investSourceOf(fakeInvest([quoteOf('600000', 12.34, 2.83)])),
      openInstrument,
      openWatchlist,
      dismissOverlay,
    })));
    await settle();
    const rows = mounted.queryAll('[data-testid="watchlist-panel-row"]');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.textContent).toContain('Alpha');
    expect(rows[0]?.textContent).toContain('12.34');
    expect(rows[0]?.textContent).toContain('+2.83%');
    (rows[0]?.querySelector('button') as HTMLButtonElement).click();
    expect(openInstrument).toHaveBeenCalledWith({
      venue: REF.venue,
      ticker: REF.ticker,
      market: REF.market,
      name: 'Alpha',
    } satisfies WatchlistChartTarget);
    expect(dismissOverlay).toHaveBeenCalled();
    (mounted.query('[data-testid="watchlist-panel-open"] button') as HTMLButtonElement).click();
    expect(openWatchlist).toHaveBeenCalled();
    mounted.unmount();
  });

  it('超过 5 只时每 20 秒整页轮换，行情订阅跟着新页走', async () => {
    vi.useFakeTimers();
    try {
      const items = Array.from({ length: 7 }, (_, index) => item(`i${index}`, `70${String(index).padStart(4, '0')}`, index));
      fetchDocument(docOf(items));
      const quotes = items.map((one) => quoteOf(one.ticker, 10 + one.order, 1));
      const mounted = mount(createElement(WatchlistPanelSection, section({
        investSource: investSourceOf(fakeInvest(quotes)),
      })));
      await flush(async () => { await vi.advanceTimersByTimeAsync(120); });
      const rowNames = (): string[] => mounted.queryAll('[data-testid="watchlist-panel-row"]')
        .map((row) => row.textContent?.match(/Name \d+/)?.[0] ?? '');
      expect(rowNames()).toHaveLength(5);
      expect(rowNames()[0]).toBe('Name 700000');
      await flush(async () => { await vi.advanceTimersByTimeAsync(20_000); });
      expect(rowNames()[0]).toBe('Name 700005');
      expect(rowNames()).toHaveLength(5);
      await flush(async () => { await vi.advanceTimersByTimeAsync(20_000); });
      expect(rowNames()[0]).toBe('Name 700000');
      mounted.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it('标题尾部计数是全部去重标的数，不随当前五只轮换', async () => {
    const items = Array.from({ length: 7 }, (_, index) => item(`i${index}`, `70${String(index).padStart(4, '0')}`, index));
    fetchDocument(docOf(items));
    const count = mount(createElement(WatchPanelCount, {
      sessionId: 'agent-1',
      localeSource: createLocaleSource(),
    }));
    const panel = mount(createElement(WatchlistPanelSection, section({
      investSource: investSourceOf(fakeInvest(items.map((one) => quoteOf(one.ticker, 10 + one.order, 1)))),
    })));
    await settle();
    expect(count.query('[data-testid="watchlist-panel-count-value"]')?.textContent).toBe('7');
    expect(count.query('[data-testid="watchlist-panel-count"]')?.textContent).toContain('7 instruments');
    expect(panel.queryAll('[data-testid="watchlist-panel-row"]')).toHaveLength(5);
    panel.unmount();
    count.unmount();
  });

  it('不足 5 只不显示展开收起，正好 5 只显示', async () => {
    for (const [count, visible] of [[4, false], [5, true]] as const) {
      const items = Array.from({ length: count }, (_, index) => item(`i${index}`, `70${String(index).padStart(4, '0')}`, index));
      fetchDocument(docOf(items));
      const mounted = mount(createElement(WatchlistPanelSection, section({
        investSource: investSourceOf(fakeInvest(items.map((one) => quoteOf(one.ticker, 10, 1)))),
      })));
      await settle();
      expect(mounted.query('[data-testid="watchlist-panel-toggle"]') === null).toBe(!visible);
      expect(mounted.query('[data-testid="watchlist-panel-open"]')).not.toBeNull();
      mounted.unmount();
    }
  });

  it('默认展示 5 条并显示展开；展开后列出全部并按涨幅排序，显示收起', async () => {
    vi.useFakeTimers();
    try {
      const items = Array.from({ length: 7 }, (_, index) => item(`i${index}`, `70${String(index).padStart(4, '0')}`, index));
      const pcts = [2.5, -1.2, 4.8, 0.3, -3.4, 1.1, 3.6];
      fetchDocument(docOf(items));
      const mounted = mount(createElement(WatchlistPanelSection, section({
        investSource: investSourceOf(fakeInvest(items.map((one, index) => quoteOf(one.ticker, 10 + one.order, pcts[index]!)))),
      })));
      await flush(async () => { await vi.advanceTimersByTimeAsync(120); });
      const toggle = mounted.query('[data-testid="watchlist-panel-toggle"] button') as HTMLButtonElement;
      expect(toggle.className).toContain('dsh-invest-watchlist-panel-footer-toggle');
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      expect(toggle.textContent).toMatch(/展开|Expand/);
      expect(mounted.queryAll('[data-testid="watchlist-panel-row"]')).toHaveLength(5);
      await flush(async () => { toggle.click(); });
      expect(toggle.getAttribute('aria-expanded')).toBe('true');
      expect(toggle.textContent).toMatch(/收起|Collapse/);
      const expandedNames = mounted.queryAll('[data-testid="watchlist-panel-row"]')
        .map((row) => row.textContent?.match(/Name \d+/)?.[0] ?? '');
      expect(expandedNames).toHaveLength(7);
      expect(expandedNames.slice(0, 3)).toEqual(['Name 700002', 'Name 700006', 'Name 700000']);
      // 展开后按涨幅排序，不参与 20 秒轮换。
      await flush(async () => { await vi.advanceTimersByTimeAsync(20_000); });
      expect(mounted.queryAll('[data-testid="watchlist-panel-row"]')
        .map((row) => row.textContent?.match(/Name \d+/)?.[0] ?? '').slice(0, 3))
        .toEqual(['Name 700002', 'Name 700006', 'Name 700000']);
      await flush(async () => { toggle.click(); });
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      expect(toggle.textContent).toMatch(/展开|Expand/);
      expect(mounted.queryAll('[data-testid="watchlist-panel-row"]')).toHaveLength(5);
      expect(mounted.query('[data-testid="watchlist-panel-open"] button')).not.toBeNull();
      mounted.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it('请求 spark/开高低，行内画迷你走势；右侧涨幅在上、最新价在下', async () => {
    fetchDocument(docOf([item('i1', '600000', 0)]));
    const requested: Array<readonly string[]> = [];
    const quote = quoteOf('600000', 12.34, 2.83);
    const mounted = mount(createElement(WatchlistPanelSection, section({
      investSource: investSourceOf(fakeInvest([quote], (fields) => { requested.push(fields); })),
    })));
    await settle();
    expect(requested.some((fields) => fields.includes('spark') && fields.includes('high'))).toBe(true);
    const row = mounted.query('[data-testid="watchlist-panel-row"]')!;
    const spark = row.querySelector('[data-testid="watchlist-panel-spark"]') as HTMLElement;
    expect(spark.dataset.spark).toBe('ready');
    expect(spark.style.backgroundImage).toContain('data:image/svg+xml');
    const quoteEl = row.querySelector('.dsh-invest-watchlist-panel-quote')!;
    expect([...quoteEl.children].map((child) => child.className)).toEqual([
      'dsh-invest-watchlist-panel-pct',
      'dsh-invest-watchlist-panel-price',
    ]);
    expect(quoteEl.textContent).toContain('+2.83%');
    expect(quoteEl.textContent).toContain('12.34');
    mounted.unmount();
  });

  it('迷你走势线色取最后一点对昨收，宽度 96，首点回落仍按昨收方向', async () => {
    fetchDocument(docOf([item('i1', '600000', 0)]));
    const quote = {
      ...quoteOf('600000', 12.34, 2.83),
      spark: [12.8, 12.5, 12.34],
    };
    const mounted = mount(createElement(WatchlistPanelSection, section({
      investSource: investSourceOf(fakeInvest([quote])),
    })));
    await settle();
    const spark = mounted.query('[data-testid="watchlist-panel-spark"]') as HTMLElement;
    expect(spark.style.backgroundImage).toContain('%23f6465d');
    expect(spark.style.backgroundImage).toContain('width%3D%2296%22');
    expect(decodeURIComponent(spark.style.backgroundImage.replace(/^url\("data:image\/svg\+xml;charset=utf-8,/, '').replace(/\"\)$/, ''))).toContain('<line ');
    mounted.unmount();
  });

  it('hover 卡展示标的 header 与开高低等事实', () => {
    const quote = quoteOf('600000', 12.34, 2.83);
    const mounted = mount(createElement(WatchPanelHoverContent, {
      display: displayNameOf(item('i1', '600000', 0), quote),
      venue: 'cn',
      quote,
      target: { venue: 'cn', ticker: '600000', market: 'stock', name: 'Alpha', family: 'stock' },
      locale: 'en',
      colorScheme: 'cn',
      active: true,
      t: boundTranslate(undefined),
    }));
    expect(mounted.text()).toContain('Alpha');
    expect(mounted.text()).toContain('600000');
    expect(mounted.text()).toContain('CN');
    expect(mounted.text()).toContain('12.34');
    expect(mounted.text()).toContain('+2.83%');
    expect(mounted.text()).toContain('High');
    expect(mounted.text()).toContain('Low');
    expect(mounted.text()).toContain('Open');
    expect(mounted.query('[data-testid="quote-hover-chart-stub"]')).not.toBeNull();
    mounted.unmount();
  });

  it('工作区自选为空时不渲染', async () => {
    fetchDocument(docOf([]));
    const mounted = mount(createElement(WatchlistPanelSection, section()));
    await settle();
    expect(mounted.query('[data-testid="watchlist-panel"]')).toBeNull();
    expect(mounted.query('[data-testid="watchlist-panel-open"]')).toBeNull();
    mounted.unmount();
  });

  it('文档读取中显示骨架与状态文本；失败后可重试', async () => {
    let attempts = 0;
    const fetchMock = vi.fn(async (input: string) => {
      if (input.includes('/watchlist/quotes')) {
        return new Response(JSON.stringify({ quotes: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      attempts += 1;
      if (attempts === 1) throw new Error('boom');
      return new Response(JSON.stringify({
        document: docOf([item('i1', '600000', 0)]),
        revision: 1,
        source: 'file',
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetchMock);
    const mounted = mount(createElement(WatchlistPanelSection, section()));
    expect(mounted.text()).toContain('Loading watchlist');
    await settle();
    expect(mounted.text()).toContain('Could not load the watchlist');
    await flush(() => {
      (mounted.query('.dsh-invest-watchlist-panel-retry') as HTMLButtonElement).click();
    });
    await settle();
    expect(attempts).toBe(2);
    expect(mounted.text()).toContain('Alpha');
    mounted.unmount();
  });

  it('工作台服务晚到时区重新渲染并出数据', async () => {
    fetchDocument(docOf([item('i1', '600000', 0)]));
    let invest: InvestWorkbenchServiceLike | undefined;
    const listeners = new Set<() => void>();
    const source: WatchPanelInvestSource = {
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      getSnapshot: () => invest,
    };
    const mounted = mount(createElement(WatchlistPanelSection, section({ investSource: source })));
    expect(mounted.query('[data-testid="watchlist-panel"]')).toBeNull();
    await flush(() => {
      invest = fakeInvest([quoteOf('600000', 12.34, 2.83)]);
      for (const listener of listeners) listener();
    });
    await settle();
    expect(mounted.text()).toContain('Alpha');
    mounted.unmount();
  });
});
