// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 详情面板:空态、概览、分时、派生日 K、注入 tab。
 *
 * 钉住的是「不编数据」这件事:缺字段是 `—`,没有假盘口,没有第二遍 ticker。
 */

import { describe, expect, it } from 'vitest';
import { instrumentRefKey } from 'dsh-invest/identity';
import { createElement } from 'react';
import { DetailPanel } from '../../src/client/components/detail-panel.tsx';
import type { WatchlistDetailTabContribution, WatchlistItem, WatchlistQuote } from 'dsh-invest/client/service';
import { DICT_ZH } from '../../src/client/i18nZh.ts';
import { interpolate } from '../../src/client/i18n.ts';
import { formatCompact, formatPrice } from '../../src/client/grid.ts';
import { flush, mount } from './helpers/kit.ts';

const t = (key: string, params?: Record<string, string | number>): string =>
  interpolate(DICT_ZH[key as keyof typeof DICT_ZH] ?? key, params);

/** 用例里的「现在」。 */
const NOW = 1_700_000_000_000;

const ITEM_REF = { venue: 'binance', ticker: 'BTCUSDT' };

const item: WatchlistItem = {
  id: 'i-1',
  ...ITEM_REF,
  groupId: 'g',
  order: 0,
  addedAt: 1,
  note: '长期',
};

/** 一份真实形状的行情:1 分钟价 + 上一根日线前收 + 最后一根日线的开高低量。 */
function quote(patch: Partial<WatchlistQuote> = {}): WatchlistQuote {
  return {
    key: instrumentRefKey(ITEM_REF),
    venue: 'binance',
    ticker: 'BTCUSDT',
    code: 'BTCUSDT',
    name: 'BTCUSDT',
    market: 'BINANCE',
    price: 20_094,
    prevClose: 19_900,
    pct: 0.98,
    chg: 194,
    open: 19_950,
    high: 20_100,
    low: 19_800,
    volume: 12.5,
    amount: 251_175,
    spark: Array.from({ length: 48 }, (_, index) => 20_000 + index * 2),
    providerId: 'dsh-invest:feed',
    asOf: NOW - 20_000,
    fetchedAt: NOW,
    stale: false,
    ...patch,
  };
}

/** 渲染。 */
function render(patch: Partial<Parameters<typeof DetailPanel>[0]> = {}) {
  const props: Record<string, unknown> = { t, locale: 'zh', tabs: [], item, quote: quote() };
  if (Object.hasOwn(patch, 'item')) props['item'] = patch.item;
  if (Object.hasOwn(patch, 'quote')) props['quote'] = patch.quote;
  return mount(createElement(DetailPanel, { ...props, ...patch } as never));
}

/** 一个 tab 的文本。 */
function tabTexts(view: ReturnType<typeof render>): string[] {
  return view.queryAll('.dsh-invest-watchlist-detail-tab').map((one) => one.textContent ?? '');
}

/** 概览里某一行的文本。 */
function rowText(view: ReturnType<typeof render>, key: string): string {
  return (view.query(`[data-row="${key}"]`)?.textContent ?? '');
}

describe('详情', () => {
  it('没有选中:空态', () => {
    const view = mount(createElement(DetailPanel, { t, locale: 'zh', tabs: [] }));
    expect(view.text()).toContain(DICT_ZH['detail.empty']);
    view.unmount();
  });

  it('默认概览:venue 徽标、最新价与涨跌、八行真实字段(含状态)', () => {
    const view = render();
    // 内建 tab 只有三个,默认停在概览。
    expect(tabTexts(view)).toEqual([
      DICT_ZH['detail.overview'],
      DICT_ZH['detail.intraday'],
      DICT_ZH['detail.daily'],
    ]);
    expect(view.queryAll('.dsh-invest-watchlist-detail-tab')[0]?.getAttribute('aria-pressed')).toBe('true');
    expect(view.query('[data-testid="detail-venue"]')?.textContent).toBe('BINANCE');
    expect(view.query('[data-testid="detail-price"]')?.textContent).toBe(formatPrice(20_094, 'zh'));
    expect(view.query('[data-testid="detail-change"]')?.textContent).toContain('+0.98%');
    expect(view.query('[data-testid="detail-change"]')?.textContent).toContain('+194.00');
    // 前收 / 开 / 高 / 低 各是各的数(写错行会立刻露出来)。
    expect(rowText(view, 'prevClose')).toContain(DICT_ZH['detail.prevClose']);
    expect(rowText(view, 'prevClose')).toContain(formatPrice(19_900, 'zh'));
    expect(rowText(view, 'open')).toContain(formatPrice(19_950, 'zh'));
    expect(rowText(view, 'high')).toContain(formatPrice(20_100, 'zh'));
    expect(rowText(view, 'low')).toContain(formatPrice(19_800, 'zh'));
    expect(rowText(view, 'volume')).toContain(formatCompact(12.5, 'zh'));
    expect(rowText(view, 'amount')).toContain(formatCompact(251_175, 'zh'));
    // 更新时间是 bar 的时间(同一天只写时分秒),不是取数时间。
    expect(rowText(view, 'status')).toContain(DICT_ZH['column.status']);
    // 夹具的 asOf 是 2023 年:按「现在」判断就是过期,不是拿取数时间冒充新鲜。
    expect(rowText(view, 'status')).toContain(DICT_ZH['status.stale']);
    expect(rowText(view, 'updated')).toContain(DICT_ZH['detail.updated']);
    expect(rowText(view, 'updated')).toMatch(/\d{2}:\d{2}:\d{2}/);
    view.unmount();
  });

  it('状态行用与表格相同的 quoteStatusOf:新鲜是实时,超过 30 分钟是过期', () => {
    const freshAt = Date.now() - 20_000;
    const fresh = render({ quote: { ...quote(), asOf: freshAt, fetchedAt: Date.now() } });
    expect(rowText(fresh, 'status')).toContain(DICT_ZH['status.live']);
    fresh.unmount();

    const old = render({ quote: { ...quote(), asOf: Date.now() - 31 * 60_000, fetchedAt: Date.now() } });
    expect(rowText(old, 'status')).toContain(DICT_ZH['status.stale']);
    old.unmount();
  });

  it('更新时间跨天时带上月日,不把昨天的收盘写成今天', () => {
    // 退回日线时 asOf 可能是几小时甚至一天前:只写时分秒会把它读成「刚刚」。
    const asOf = NOW - 2 * 86_400_000;
    const view = render({ quote: { ...quote(), asOf, fetchedAt: NOW } });
    const expected = new Date(asOf).toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    expect(rowText(view, 'updated')).toContain(expected);
    view.unmount();
  });

  it('没有合成盘口:没有买/卖行,也没有「模拟」文案', () => {
    const view = render();
    expect(view.queryAll('[data-side="ask"]')).toHaveLength(0);
    expect(view.queryAll('[data-side="bid"]')).toHaveLength(0);
    expect(view.text()).not.toContain('模拟数据');
    view.unmount();
  });

  it('缺字段渲染 —,不补 0', () => {
    const view = render({
      quote: {
        ...quote(),
        open: undefined,
        high: undefined,
        low: undefined,
        volume: undefined,
        amount: undefined,
      },
    });
    for (const key of ['open', 'high', 'low', 'volume', 'amount']) {
      expect(rowText(view, key)).toContain('—');
    }
    // 有的字段照常显示。
    expect(rowText(view, 'prevClose')).toContain(formatPrice(19_900, 'zh'));
    view.unmount();
  });

  it('完全没有行情:七行都是 —,并说明暂无行情', () => {
    const view = render({ quote: undefined });
    expect(view.text()).toContain(DICT_ZH['detail.noQuote']);
    for (const key of ['prevClose', 'open', 'high', 'low', 'volume', 'amount', 'updated']) {
      expect(rowText(view, key)).toContain('—');
    }
    expect(view.queryAll('.dsh-invest-watchlist-detail-tab')).toHaveLength(3);
    view.unmount();
  });

  it('ticker 只写一次:第一行 ticker,第二行只写场所', () => {
    const view = render();
    expect(view.query('[data-testid="detail-title"]')?.textContent).toBe('BTCUSDT');
    // 第二行曾是 `BINANCE · BTCUSDT`:同一串 ticker 在标题里出现两次。
    expect(view.query('[data-testid="detail-identity"]')?.textContent).toBe('BINANCE');
    const header = view.query('.dsh-invest-watchlist-detail-title');
    const plain = [...(header?.children ?? [])].filter((one) => one.textContent === 'BTCUSDT');
    expect(plain).toHaveLength(1);
    view.unmount();
  });

  it('名称与代码不同时,第二行保留代码:场所 · 代码', () => {
    const view = render({
      item,
      quote: {
        ...quote(),
        name: 'Bitcoin',
        code: 'BTCUSDT',
        market: 'BINANCE',
      },
    });
    expect(view.query('[data-testid="detail-title"]')?.textContent).toBe('Bitcoin');
    // 只写场所会把「Bitcoin」对应哪个合约丢掉 —— 代码必须还在。
    expect(view.query('[data-testid="detail-identity"]')?.textContent).toBe('BINANCE · BTCUSDT');
    view.unmount();
  });

  it('名称与代码不同时第二行是场所 · 代码;没有市场时不写第二行', () => {
    const named = render({
      item: { ...item, venue: 'cn', ticker: '600519' },
      quote: {
        ...quote(),
        key: instrumentRefKey({ venue: 'cn', ticker: '600519' }),
        venue: 'cn',
        ticker: '600519',
        code: '600519',
        name: '贵州茅台',
        market: undefined,
      },
    });
    expect(named.query('[data-testid="detail-title"]')?.textContent).toBe('贵州茅台');
    // 行情没给 market 时回落到条目 venue(CN),代码仍必须出现。
    expect(named.query('[data-testid="detail-identity"]')?.textContent).toBe('CN · 600519');
    named.unmount();

    // 条目自带 venue(BINANCE):行情没给 market 也不能让第二行消失。
    const fallbackVenue = render({ quote: { ...quote(), market: undefined } });
    expect(fallbackVenue.query('[data-testid="detail-title"]')?.textContent).toBe('BTCUSDT');
    expect(fallbackVenue.query('[data-testid="detail-identity"]')?.textContent).toBe('BINANCE');
    fallbackVenue.unmount();
  });

  it('分时:48 点画一条 polyline;没有 spark 显示提示', async () => {
    const view = render();
    await flush(() => {
      view.queryAll('.dsh-invest-watchlist-detail-tab')[1]?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(view.query('svg polyline')).not.toBeNull();
    view.unmount();

    const empty = render({ quote: { ...quote(), spark: [] } });
    await flush(() => {
      empty.queryAll('.dsh-invest-watchlist-detail-tab')[1]?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(empty.text()).toContain(DICT_ZH['detail.noSpark']);
    empty.unmount();
  });

  it('派生 tab:8 根蜡烛并明确「不是日 K」;spark 不足时提示', async () => {
    const view = render();
    await flush(() => {
      view.queryAll('.dsh-invest-watchlist-detail-tab')[2]?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(view.queryAll('svg rect')).toHaveLength(8);
    // 标题与提示都不能说「日 K」:它是 48 根 1 分钟收盘价聚合出来的假蜡烛。
    expect(tabTexts(view)[2]).toBe('派生');
    expect(tabTexts(view)[2]).not.toBe('日 K');
    expect(view.text()).toContain('48 根 1 分钟收盘价');
    expect(view.text()).toContain(DICT_ZH['detail.derived']);
    view.unmount();
    const short = render({ quote: { ...quote(), spark: [1, 2] } });
    await flush(() => {
      short.queryAll('.dsh-invest-watchlist-detail-tab')[2]?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(short.text()).toContain(DICT_ZH['detail.noSpark']);
    short.unmount();
  });

  it('日线退路的 spark 不进分时/派生 tab', async () => {
    const view = render({
      quote: { ...quote(), spark: [19_700, 19_900, 20_000], sparkInterval: '1d' },
    });
    await flush(() => {
      view.queryAll('.dsh-invest-watchlist-detail-tab')[1]?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(view.text()).toContain(DICT_ZH['detail.noSpark']);
    await flush(() => {
      view.queryAll('.dsh-invest-watchlist-detail-tab')[2]?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(view.queryAll('svg rect')).toHaveLength(0);
    expect(view.text()).toContain(DICT_ZH['detail.noSpark']);
    expect(view.text()).not.toContain(DICT_ZH['detail.derived']);
    view.unmount();
  });

  it('注入 tab 出现在末尾并可切换;render 抛错只坏自己', async () => {
    const tabs: WatchlistDetailTabContribution[] = [
      { id: 'alert:notes', title: '笔记', render: () => createElement('div', null, '插件内容') },
      { id: 'alert:boom', title: '炸弹', render: () => { throw new Error('boom'); } },
    ];
    const view = render({ tabs });
    expect(view.queryAll('.dsh-invest-watchlist-detail-tab')).toHaveLength(5);
    await flush(() => {
      view.queryAll('.dsh-invest-watchlist-detail-tab')[3]?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(view.text()).toContain('插件内容');
    await flush(() => {
      view.queryAll('.dsh-invest-watchlist-detail-tab')[4]?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(view.text()).toContain(DICT_ZH['error.unavailable']);
    view.unmount();
  });
});
