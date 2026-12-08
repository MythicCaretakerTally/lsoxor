// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 导航「自选」悬停浮层:分组列表、计数、涨幅、缓存、选中态、切组与失败重试。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { instrumentRefKey } from 'dsh-invest/identity';
import type { WatchlistDocument, WatchlistQuote } from 'dsh-invest/client/service';
import { NavGroupsPopover } from '../../src/client/components/nav-groups-popover.tsx';
import { createWatchlistNavGroups, NAV_GROUPS_QUOTES_TTL_MS, type WatchlistNavGroupList } from '../../src/client/nav-groups.ts';
import { DICT_EN } from '../../src/client/i18n.ts';
import { createWatchlistSettings } from '../../src/client/settings.ts';
import { createLocaleSource } from '../../src/client/viewkit.ts';
import { flush, mount } from './helpers/kit.ts';

/** 一份两层的分组文档。 */
function baseDocument(): WatchlistDocument {
  return {
    schemaVersion: 3,
    revision: 1,
    createdAt: 1,
    updatedAt: 1,
    groups: [
      { id: 'g1', name: '核心', parentId: null, order: 0 },
      { id: 'g2', name: '科技', parentId: null, order: 1 },
      { id: 'g3', name: '半导体', parentId: 'g2', order: 0 },
    ],
    items: [
      { id: 'i-0', venue: 'cn', ticker: '0', groupId: 'g1', order: 0, addedAt: 1 },
      { id: 'i-1', venue: 'cn', ticker: '1', groupId: 'g2', order: 0, addedAt: 1 },
      { id: 'i-2', venue: 'cn', ticker: '2', groupId: 'g2', order: 1, addedAt: 1 },
      { id: 'i-3', venue: 'cn', ticker: '3', groupId: 'g3', order: 0, addedAt: 1 },
      { id: 'i-4', venue: 'cn', ticker: '4', groupId: 'g3', order: 1, addedAt: 1 },
      { id: 'i-5', venue: 'cn', ticker: '5', groupId: 'g3', order: 2, addedAt: 1 },
    ],
  };
}

/** 每只票的涨幅;g1=+2, g2=+0.4, g3=-2, 全部=+0.67。 */
const PCT: Readonly<Record<string, number>> = { '0': 2, '1': 4, '2': 4, '3': -2, '4': -2, '5': -2 };

/** 一份报价行。 */
function quoteOf(
  target: { venue: string; ticker: string; market?: string },
  pct: number,
  stale = false,
): WatchlistQuote {
  const at = Date.now();
  return {
    key: instrumentRefKey(target),
    venue: target.venue,
    ticker: target.ticker,
    ...(target.market === undefined ? {} : { market: target.market }),
    price: 10,
    prevClose: 9,
    pct,
    chg: 1,
    providerId: 'test:feed',
    asOf: stale ? at - 2 * 60 * 60_000 : at - 20_000,
    fetchedAt: at,
    stale,
  };
}

/** 一份带行情的页面快照。 */
function published(
  document: WatchlistDocument,
  quotes: readonly WatchlistQuote[],
): WatchlistNavGroupList {
  return {
    groups: document.groups,
    items: document.items,
    revision: document.revision,
    quotes: new Map(quotes.map((quote) => [quote.key, quote])),
  };
}

interface FetchCall {
  readonly url: string;
  readonly method: string;
  readonly body?: unknown;
  readonly headers: Record<string, string>;
}

/** 自选文档 + 报价的 fetch 替身。 */
function stubFetch(options: {
  document?: WatchlistDocument;
  failQuotes?: boolean;
  stale?: boolean;
  pct?: Readonly<Record<string, number>>;
} = {}) {
  const document = options.document ?? baseDocument();
  const calls: FetchCall[] = [];
  const fetch = vi.fn(async (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => {
    const method = init?.method ?? 'GET';
    const body = init?.body === undefined ? undefined : JSON.parse(init.body);
    calls.push({ url, method, headers: init?.headers ?? {}, ...(body === undefined ? {} : { body }) });
    if (url.includes('/dsh-invest/watchlist/quotes')) {
      if (options.failQuotes === true) {
        return { ok: false, status: 500, json: async () => ({ code: 'quote-failed', message: '行情挂了' }) };
      }
      const targets = (body as { targets?: Array<{ venue: string; ticker: string; market?: string }> }).targets ?? [];
      return {
        ok: true,
        status: 200,
        json: async () => ({
          quotes: targets.map((target) => quoteOf(target, (options.pct ?? PCT)[target.ticker] ?? 0, options.stale === true)),
        }),
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({ document, revision: document.revision, source: 'file' }),
    };
  });
  vi.stubGlobal('fetch', fetch);
  return {
    calls,
    quoteCalls: (): FetchCall[] => calls.filter((call) => call.url.includes('/dsh-invest/watchlist/quotes')),
  };
}

/** 渲染浮层。 */
function render(options: {
  active?: boolean;
  sessionId?: string;
  workspace?: string;
  groups?: ReturnType<typeof createWatchlistNavGroups>;
  settings?: ReturnType<typeof createWatchlistSettings>;
} = {}) {
  const groups = options.groups ?? createWatchlistNavGroups();
  const close = vi.fn();
  const navigate = vi.fn();
  const view = mount(createElement(NavGroupsPopover, {
    localeSource: createLocaleSource(),
    settings: options.settings ?? createWatchlistSettings(),
    active: options.active ?? false,
    close,
    navigate,
    groups,
    ...(options.sessionId === undefined ? {} : { sessionId: options.sessionId }),
    ...(options.workspace === undefined ? {} : { workspace: options.workspace }),
  }));
  return { view, groups, close, navigate };
}

/** 行文本。 */
function rowText(view: ReturnType<typeof mount>): string[] {
  return view.queryAll('.dsh-invest-nav-popover-item').map((one) => one.textContent ?? '');
}

/** 各行的涨幅格。 */
function pctRows(view: ReturnType<typeof mount>): string[] {
  return view.queryAll('.dsh-invest-watchlist-nav-pct').map((one) => one.textContent ?? '');
}

/** 等异步读取。 */
async function settle(): Promise<void> {
  await flush(async () => { await Promise.resolve(); });
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('导航自选浮层', () => {
  it('按分组树列出「全部」与各组,计数含子分组,并补取涨幅', async () => {
    const { calls, quoteCalls } = stubFetch();
    const { view } = render();
    await settle();

    expect(calls[0]?.url).toContain('/dsh-invest/watchlist');
    expect(calls[0]?.url).toContain('scope=global');
    expect(view.queryAll('.dsh-invest-nav-popover-item').map((one) => one.getAttribute('data-group-id')))
      .toEqual(['__all__', 'g1', 'g2', 'g3']);
    // 页面没挂载过:一次报价请求覆盖全部成员。
    const quotes = quoteCalls();
    expect(quotes).toHaveLength(1);
    expect((quotes[0]?.body as { targets?: unknown[] }).targets).toHaveLength(6);
    expect(pctRows(view)).toEqual(['+0.67%', '+2.00%', '+0.40%', '-2.00%']);
    expect(rowText(view)).toEqual([
      `${DICT_EN['group.all']}6 symbols+0.67%`,
      '核心1 symbols+2.00%',
      '科技5 symbols+0.40%',
      '半导体3 symbols-2.00%',
    ]);
    // 子分组缩进,层级不丢。
    expect((view.query('[data-group-id="g3"]') as HTMLElement).style.paddingLeft).toBe('21px');
    view.unmount();
  });

  it('自选页已经交过分组与行情时直接画,不再发请求', async () => {
    const document = baseDocument();
    const { calls } = stubFetch();
    const groups = createWatchlistNavGroups();
    groups.publishGroups(published(document, document.items.map((item) => quoteOf(item, PCT[item.ticker] ?? 0))));
    const { view } = render({ groups });
    await settle();

    expect(calls).toEqual([]);
    expect(pctRows(view)).toEqual(['+0.67%', '+2.00%', '+0.40%', '-2.00%']);
    view.unmount();
  });

  it('只补页面没有的行情;同一份结果在 TTL 内复用', async () => {
    const document = baseDocument();
    const { quoteCalls } = stubFetch();
    const groups = createWatchlistNavGroups();
    // 页面只看得见 g1 那一行。
    groups.publishGroups(published(document, [quoteOf(document.items[0]!, 2)]));

    const first = render({ groups });
    await settle();
    const requests = quoteCalls();
    expect(requests).toHaveLength(1);
    expect((requests[0]?.body as { targets?: Array<{ ticker: string }> }).targets?.map((one) => one.ticker))
      .toEqual(['1', '2', '3', '4', '5']);
    expect(pctRows(first.view)).toEqual(['+0.67%', '+2.00%', '+0.40%', '-2.00%']);
    first.view.unmount();

    // 再悬停一次:行情在缓存寿命内,不再请求。
    const second = render({ groups });
    await settle();
    expect(quoteCalls()).toHaveLength(1);
    expect(pctRows(second.view)).toEqual(['+0.67%', '+2.00%', '+0.40%', '-2.00%']);
    second.view.unmount();
  });

  it('行情缓存过期后重新取一次', async () => {
    let clock = 1_000_000;
    const document = baseDocument();
    const { quoteCalls } = stubFetch();
    const groups = createWatchlistNavGroups({ now: () => clock });
    groups.publishGroups(published(document, [quoteOf(document.items[0]!, 2)]));

    const first = render({ groups });
    await settle();
    expect(quoteCalls()).toHaveLength(1);
    first.view.unmount();

    clock += NAV_GROUPS_QUOTES_TTL_MS + 1;
    const second = render({ groups });
    await settle();
    expect(quoteCalls()).toHaveLength(2);
    second.view.unmount();
  });

  it('绿涨红跌配色下涨幅格带 is-intl', async () => {
    stubFetch();
    const settings = createWatchlistSettings();
    settings.attach({
      getSnapshot: () => ({ status: 'ready', value: { colorScheme: 'intl' }, writable: true }),
      subscribe: () => () => undefined,
      async set() { return undefined; },
    });
    const { view } = render({ settings });
    await settle();
    expect(view.query('.dsh-invest-watchlist-nav-pct')?.classList.contains('is-intl')).toBe(true);
    view.unmount();
  });

  it('缺行情的成员超过一次报价上限时分批请求', async () => {
    const items = Array.from({ length: 501 }, (_, index) => ({
      id: `i-${index}`,
      venue: 'cn',
      ticker: String(index),
      groupId: 'g1',
      order: index,
      addedAt: 1,
    }));
    const document: WatchlistDocument = {
      ...baseDocument(),
      groups: [{ id: 'g1', name: '核心', parentId: null, order: 0 }],
      items,
    };
    const { quoteCalls } = stubFetch({ document });
    const { view } = render();
    await settle();
    const batches = quoteCalls().map((call) => (call.body as { targets?: unknown[] }).targets?.length ?? 0);
    expect(batches).toEqual([500, 1]);
    expect(pctRows(view)).toEqual(['+0.01%']);
    view.unmount();
  });

  it('收盘后过期行情也进均值,不把整列变成 —', async () => {
    stubFetch({ stale: true });
    const { view } = render();
    await settle();
    expect(pctRows(view)).toEqual(['+0.67%', '+2.00%', '+0.40%', '-2.00%']);
    view.unmount();
  });

  it('报价失败时保留计数,涨幅显示 —', async () => {
    stubFetch({ failQuotes: true });
    const { view } = render();
    await settle();
    expect(view.text()).toContain('6 symbols');
    expect(pctRows(view)).toEqual(['—', '—', '—', '—']);
    view.unmount();
  });

  it('有会话时按工作区那份读', async () => {
    const { calls } = stubFetch();
    const { view } = render({ sessionId: 's-1', workspace: '/w' });
    await settle();
    expect(calls[0]?.url).not.toContain('scope=global');
    expect(calls[0]?.headers['x-dsh-invest-session']).toBe('s-1');
    expect(calls[0]?.headers['x-dsh-invest-workspace']).toBe('/w');
    view.unmount();
  });

  it('点一行:请求切组、切页并关闭浮层', async () => {
    stubFetch();
    const { view, groups, close, navigate } = render();
    await settle();
    await flush(() => {
      view.query('[data-group-id="g2"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(groups.activeGroup()).toBe('g2');
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(groups.consume()).toBe('g2');
    view.unmount();
  });

  it('已经在自选页时只切组,不再切页', async () => {
    stubFetch();
    const { view, navigate } = render({ active: true });
    await settle();
    await flush(() => {
      view.query('[data-group-id="g1"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(navigate).not.toHaveBeenCalled();
    view.unmount();
  });

  it('选中态来自自选页的回报', async () => {
    stubFetch();
    const groups = createWatchlistNavGroups();
    groups.publishActive('g2');
    const { view } = render({ groups });
    await settle();
    expect(view.query('[data-group-id="g2"]')?.getAttribute('aria-current')).toBe('true');
    expect(view.query('[data-group-id="g2"] .dsh-invest-nav-popover-check')).not.toBeNull();
    expect(view.query('[data-group-id="g1"]')?.getAttribute('aria-current')).toBeNull();
    view.unmount();
  });

  it('只有一个分组时不单独画「全部」', async () => {
    stubFetch({
      document: {
        ...baseDocument(),
        groups: [{ id: 'g1', name: '核心', parentId: null, order: 0 }],
        items: [{ id: 'i-0', venue: 'cn', ticker: '0', groupId: 'g1', order: 0, addedAt: 1 }],
      },
    });
    const groups = createWatchlistNavGroups();
    groups.publishActive('g1');
    const { view } = render({ groups });
    await settle();
    expect(view.queryAll('.dsh-invest-nav-popover-item').map((one) => one.getAttribute('data-group-id')))
      .toEqual(['g1']);
    expect(view.query('[data-group-id="g1"]')?.getAttribute('aria-current')).toBe('true');
    expect(pctRows(view)).toEqual(['+2.00%']);
    view.unmount();
  });

  it('读取失败给可重试的说明;重试成功后画出列表', async () => {
    let attempts = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('/watchlist/quotes')) {
        return { ok: true, status: 200, json: async () => ({ quotes: [] }) };
      }
      attempts += 1;
      if (attempts === 1) {
        return {
          ok: false,
          status: 500,
          json: async () => ({ code: 'read-failed', message: '自选文件损坏' }),
        };
      }
      const document = baseDocument();
      return {
        ok: true,
        status: 200,
        json: async () => ({ document, revision: document.revision, source: 'file' }),
      };
    }));
    const { view } = render();
    await settle();
    expect(view.text()).toContain(DICT_EN['nav.groupsFailed']);
    expect(view.text()).toContain('自选文件损坏');

    await flush(() => {
      view.query('.dsh-invest-nav-popover-retry')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await settle();
    expect(view.queryAll('.dsh-invest-nav-popover-item')).toHaveLength(4);
    view.unmount();
  });
});
