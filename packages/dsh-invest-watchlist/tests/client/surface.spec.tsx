// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 自选表面:空态、筛选、选中、添加、视图弹层、更多菜单、状态行与降级。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement, useSyncExternalStore } from 'react';
import { WatchlistSurface, applyGroupOrder } from '../../src/client/components/watchlist-surface.tsx';
import { createLocaleSource, DICT_EN, interpolate } from '../../src/client/i18n.ts';
import { createWatchlistSettings } from '../../src/client/settings.ts';
import { DEFAULT_GRID_PRESENTATION } from '../../src/client/grid.ts';
import { WATCHLIST_CSS } from '../../src/client/styles.ts';
import { ROW_VIEW_STORAGE_KEY } from '../../src/client/rowmode.ts';
import { watchlistCache } from '../../src/client/cache.ts';
import { INVEST_SOURCES_STORAGE_KEY, resetSourcesStore, SYMBOL_SEARCH_PAGE_KIND } from 'dsh-invest/client';
import { GROUP_ALL, GROUP_POSITIONS } from '../../src/client/query.ts';
import { createWatchlistNavGroups } from '../../src/client/nav-groups.ts';
import { WATCHLIST_DYNAMIC_PAGE } from '../../src/client/constants.ts';
import { clearDynamicPageFace, dynamicPageFace, WatchlistDynamicPage } from '../../src/client/dynamic-page.tsx';
import {
  DEFAULT_TABLE_PREFS,
  TABLE_PREFS_STORAGE_KEY,
  readTablePrefs,
  resetTablePrefsStoreForTests,
  writeTablePrefs,
  type HotbarKey,
} from '../../src/client/table-prefs.ts';
import type {
  InstrumentDetailController,
  InstrumentDetailFace,
  InstrumentDetailInstance,
  InstrumentDetailSnapshot,
  InvestPagesApi,
  WatchlistDocument,
  WatchlistGroup,
} from 'dsh-invest/client/service';
import { flush, mount } from './helpers/kit.ts';
import { instrumentRefKey } from 'dsh-invest/identity';

/** 'venue:ticker' / 'venue:market:ticker' → 结构化标的。 */
function refOf(id: string): { venue: string; market?: string; ticker: string } {
  const parts = id.split(':');
  if (parts.length >= 3) return { venue: parts[0]!, market: parts[1]!, ticker: parts.slice(2).join(':') };
  return { venue: parts[0]!, ticker: parts.slice(1).join(':') };
}

/** 对齐键。 */
function keyOf(id: string): string {
  return instrumentRefKey(refOf(id));
}

vi.mock('../../src/client/components/grid-table.tsx', async () => {
  const { createElement: h, useEffect } = await import('react');
  return {
    GridTable: (props: {
      rows: readonly ({ id: string; venue: string; ticker: string; market?: string } | { section: string; count: number })[];
      venueCounts?: ReadonlyMap<string, number>;
      columns: readonly { contribution: { id: string }; visible: boolean }[];
      sort?: { key: string; dir: 'asc' | 'desc' };
      presentation?: Record<string, boolean>;
      emptyText?: string;
      ai?: {
        headers: ReadonlyMap<string, { columnId: string; sortMetric?: number }>;
        states: ReadonlyMap<string, unknown>;
        cells: ReadonlyMap<string, unknown>;
        onRefresh(columnId: string): void;
      };
      onSelect(item: { id: string }): void;
      onVisibleRange(rows: readonly { venue: string; ticker: string; market?: string }[]): void;
      selectedId: string | null;
      onContextMenu(item: { id: string }, x: number, y: number): void;
      onKeyDown(event: KeyboardEvent, item: { id: string }): void;
      onSort(kind: string): void;
    }) => {
      const data = props.rows.filter((row): row is { id: string; venue: string; ticker: string; market?: string } => 'id' in row);
      useEffect(() => {
        props.onVisibleRange(data.map((one) => ({
          venue: one.venue,
          ticker: one.ticker,
          ...(one.market === undefined ? {} : { market: one.market }),
        })));
      }, [props.rows]);
      /** 按下的键交给 surface(和真实 GridTable 一样带一个 item)。 */
      const key = (name: string, patch: KeyboardEventInit = {}) => {
        const first = data[0];
        props.onKeyDown(new KeyboardEvent('keydown', { key: name, bubbles: true, ...patch }), first as never);
      };
      return h('div', { 'data-testid': 'watchlist-grid', tabIndex: 0 },
      h('span', { 'data-testid': 'rows' }, String(data.length)),
      h('span', { 'data-testid': 'empty-text' }, props.emptyText ?? ''),
      h('span', { 'data-testid': 'column-ids' }, props.columns.filter((one) => one.visible).map((one) => one.contribution.id).join(',')),
      h('span', { 'data-testid': 'selected' }, props.selectedId ?? ''),
      h('span', { 'data-testid': 'sort' }, JSON.stringify(props.sort ?? null)),
      h('span', { 'data-testid': 'presentation' }, JSON.stringify(props.presentation ?? null)),
      h('span', { 'data-testid': 'venue-counts' }, JSON.stringify([...(props.venueCounts ?? new Map())])),
      /*
       * 行的 data-row-index 就是交给 Grid 的行号(含分组标题行)。
       * surface 用它把选中行滚进视口。
       */
      h('table', null, h('tbody', null, ...props.rows.map((row, index) => ('section' in row
        ? h('tr', { key: `section-${index}`, 'data-row-index': index, 'data-section-label': row.section })
        : h('tr', {
          key: `${row.id}-${index}`,
          'data-row-index': index,
          'data-id': row.id,
        }))))),
      h('button', {
        type: 'button',
        'data-testid': 'select-first',
        onClick: () => { const first = data[0]; if (first !== undefined) props.onSelect(first); },
      }, 'select'),
      h('button', {
        type: 'button',
        'data-testid': 'select-second',
        onClick: () => { const second = data[1]; if (second !== undefined) props.onSelect(second); },
      }, 'select-second'),
      h('button', {
        type: 'button',
        'data-testid': 'visible',
        onClick: () => props.onVisibleRange([{ venue: 'cn', ticker: '0' }]),
      }, 'visible'),
      h('button', {
        type: 'button',
        'data-testid': 'context',
        onClick: () => { const first = data[0]; if (first !== undefined) props.onContextMenu(first, 10, 20); },
      }, 'context'),
      h('button', {
        type: 'button',
        'data-testid': 'context-second',
        onClick: () => { const second = data[1]; if (second !== undefined) props.onContextMenu(second, 10, 20); },
      }, 'context-second'),
      h('button', {
        type: 'button',
        'data-testid': 'sort-pct',
        onClick: () => props.onSort('pct'),
      }, 'sort-pct'),
      h('button', {
        type: 'button',
        'data-testid': 'sort-name',
        onClick: () => props.onSort('name'),
      }, 'sort-name'),
      h('button', {
        type: 'button',
        'data-testid': 'sort-spark',
        onClick: () => props.onSort('spark'),
      }, 'sort-spark'),
      ...(props.ai === undefined || ![...props.ai.headers.values()].some((header) => header.sortMetric !== undefined)
        ? []
        : [h('button', {
          type: 'button',
          'data-testid': 'sort-ai',
          onClick: () => {
            const sortable = [...props.ai!.headers.entries()].find(([, header]) => header.sortMetric !== undefined);
            if (sortable !== undefined) props.onSort(sortable[0]);
          },
        }, 'sort-ai')]),
      h('button', {
        type: 'button',
        'data-testid': 'key-down',
        onClick: () => key('ArrowDown'),
      }, 'key'),
      h('button', {
        type: 'button',
        'data-testid': 'key-up',
        onClick: () => key('ArrowUp'),
      }, 'key-up'),
      h('button', {
        type: 'button',
        'data-testid': 'key-home',
        onClick: () => key('Home'),
      }, 'key-home'),
      h('button', {
        type: 'button',
        'data-testid': 'key-end',
        onClick: () => key('End'),
      }, 'key-end'),
      h('button', {
        type: 'button',
        'data-testid': 'key-delete',
        onClick: () => key('Delete'),
      }, 'delete'),
      h('button', {
        type: 'button',
        'data-testid': 'key-escape',
        onClick: () => key('Escape'),
      }, 'escape'),
      h('button', {
        type: 'button',
        'data-testid': 'key-context',
        onClick: () => key('ContextMenu'),
      }, 'key-context'),
      h('button', {
        type: 'button',
        'data-testid': 'key-shift-f10',
        onClick: () => key('F10', { shiftKey: true }),
      }, 'key-shift-f10'),
      h('button', {
        type: 'button',
        'data-testid': 'key-slash',
        onClick: () => key('/'),
      }, 'slash'));
    },
  };
});

/** 一份两行的文档。 */
function baseDocument(): WatchlistDocument {
  return {
    schemaVersion: 3,
    revision: 1,
    createdAt: 1,
    updatedAt: 1,
    groups: [
      { id: 'g1', name: '核心', parentId: null, order: 0 },
      { id: 'g2', name: '科技', parentId: null, order: 1 },
    ],
    items: [
      { id: 'i-0', venue: 'cn', ticker: '0', groupId: 'g1', order: 0, addedAt: 1 },
      { id: 'i-1', venue: 'cn', ticker: '1', groupId: 'g2', order: 0, addedAt: 1 },
    ],
  };
}

/** 应用一次 ops(只实现用例需要的几种)。 */
function applyOps(doc: WatchlistDocument, ops: Array<Record<string, unknown>>): WatchlistDocument {
  let next = doc;
  for (const op of ops) {
    if (op['kind'] === 'add') {
      const items = op['items'] as Array<{ venue: string; ticker: string; market?: string; name?: string; groupId: string }>;
      next = {
        ...next,
        items: [...next.items, ...items.map((one, index) => ({
          id: `new-${index}`,
          venue: one.venue,
          ticker: one.ticker,
          ...(one.market === undefined ? {} : { market: one.market }),
          ...(one.name === undefined ? {} : { name: one.name }),
          groupId: one.groupId,
          order: next.items.length + index,
          addedAt: 1,
        }))],
      };
    } else if (op['kind'] === 'view') {
      next = { ...next, view: op['view'] as never };
    } else if (op['kind'] === 'remove') {
      const ids = new Set(op['itemIds'] as string[]);
      next = { ...next, items: next.items.filter((one) => !ids.has(one.id)) };
    }
  }
  return { ...next, revision: next.revision + 1 };
}

/** 一次 fetch 的选项。 */
interface FetchOptions {
  /** 每条行情的覆盖字段(market/stale/providerId…)。 */
  readonly quote?: Record<string, unknown>;
  /** 按 instrumentId 覆盖字段(不同行有不同 pct 时用)。 */
  readonly quoteById?: Record<string, Record<string, unknown>>;
  /** 行情返回空数组(还没拿到行情)。 */
  readonly noQuotes?: boolean;
  /** 第一次成功之后,后续的行情请求失败(用来观察「刷新失败」那一帧)。 */
  readonly failQuoteRefresh?: boolean;
  /** `/dsh-invest/sources` 的投影;`[]` 用来测空注册表的空态。 */
  readonly sources?: readonly unknown[];
  /** 第一次读 `/sources` 失败（之后恢复），用来测失败空态与重试。 */
  readonly failSourcesOnce?: boolean;
  /** `/data/:venue/symbols` 的目录;缺省给一个只有两个 crypto 标的的源。 */
  readonly symbolsByVenue?: Readonly<Record<string, ReadonlyArray<{ ticker: string; market?: string; description?: string }>>>;
  /** `/watchlist/fields` 的字段目录。 */
  readonly fields?: readonly unknown[];
  /** `/dsh-invest-watchlist/ai/values` 返回的值。 */
  readonly aiValues?: readonly unknown[];
  /** 打开宿主的目录索引路径;给了才模拟 `/catalog/*` 三条路由。 */
  readonly catalog?: {
    readonly status?: unknown;
    readonly warm?: unknown;
    /** 第二/三个参数是请求里的 `offset` 与 `venues`(宿主分页游标/源子集)。 */
    readonly search?: (q: string, offset: number, venues: readonly string[] | undefined) => unknown;
  };
}

/** `/sources` 的默认替身:资产/市场类别来自投影,不是客户端常量。 */
const ENUMERABLE = { capabilities: { enumerate: true } } as const;

const DEFAULT_SOURCES = [
  { id: 'binance', label: { zh: '币安', en: 'Binance' }, assetClass: 'crypto', marketType: 'spot', venue: ENUMERABLE },
  { id: 'coinbase', label: { zh: 'Coinbase', en: 'Coinbase' }, assetClass: 'crypto', marketType: 'spot', venue: ENUMERABLE },
  { id: 'hyperliquid', label: { zh: 'Hyperliquid', en: 'Hyperliquid' }, assetClass: 'crypto', marketType: 'perp', venue: ENUMERABLE },
  { id: 'fx', label: { zh: '外汇', en: 'FX' }, assetClass: 'fx', marketType: 'fx', venue: ENUMERABLE },
  { id: 'tencent', label: { zh: 'A股', en: 'A-shares' }, assetClass: 'equity', marketType: 'spot', aliases: ['SSE', 'SZSE', 'BSE'], venue: ENUMERABLE },
];

/** 目录替身:只有 binance 声明目录,其它源就是空目录。 */
const DEFAULT_SYMBOLS: Readonly<Record<string, ReadonlyArray<{ ticker: string; description?: string }>>> = {
  binance: [
    { ticker: 'BTCUSDT', description: 'BTC / USDT' },
    { ticker: 'ETHUSDT', description: 'ETH / USDT' },
  ],
};

/** 一个按 URL 分派的 fetch。 */
function makeFetch(initial: WatchlistDocument = baseDocument(), options: FetchOptions = {}) {
  const calls: Array<{ url: string; method: string; body?: unknown }> = [];
  let doc = initial;
  let nextRead: { ok: boolean; status: number; json(): Promise<unknown> } | undefined;
  /** 下一次读挂住,直到 release()(用来观察「刷新中」那一帧)。 */
  let holdNext = false;
  let releaseRead: (() => void) | undefined;
  const quotePatch = options.quote ?? {};
  let quoteCalls = 0;
  let sourcesCalls = 0;
  const fetch = vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    const method = init?.method ?? 'GET';
    calls.push({ url, method, ...(init?.body === undefined ? {} : { body: JSON.parse(init.body) }) });
    if (method === 'GET' && url.includes('/dsh-invest/watchlist/fields')) {
      return { ok: true, status: 200, json: async () => ({ fields: options.fields ?? [] }) };
    }
    if (method === 'GET' && url.includes('/dsh-invest/sources')) {
      sourcesCalls += 1;
      if (options.failSourcesOnce === true && sourcesCalls === 1) {
        return { ok: false, status: 500, json: async () => ({ code: 'sources-failed', message: '源列表读取失败' }) };
      }
      return { ok: true, status: 200, json: async () => ({ sources: options.sources ?? DEFAULT_SOURCES }) };
    }
    if (method === 'POST' && url.includes('/dsh-invest-watchlist/dynamic/run')) {
      const body = init?.body === undefined ? undefined : JSON.parse(String(init.body)) as { groupId?: unknown };
      return { ok: true, status: 200, json: async () => ({ groupId: body?.groupId }) };
    }
    if (options.catalog !== undefined && method === 'GET' && url.includes('/dsh-invest/catalog/status')) {
      return {
        ok: true,
        status: 200,
        json: async () => options.catalog!.status ?? {
          ok: true,
          index: { available: true, rows: 2, venues: [{ venue: 'binance', rows: 1, fetchedAt: 1 }] },
          warming: { running: false, total: 0, done: 0, failed: 0, pending: 0, active: 0 },
        },
      };
    }
    if (options.catalog !== undefined && method === 'GET' && url.includes('/dsh-invest/catalog/search')) {
      const params = new URL(url, 'http://x').searchParams;
      const q = params.get('q') ?? '';
      const offset = Number(params.get('offset') ?? 0);
      const rawVenues = params.get('venues');
      const venues = rawVenues === null ? undefined : rawVenues.split(',').filter((one) => one !== '');
      return {
        ok: true,
        status: 200,
        json: async () => options.catalog!.search?.(q, offset, venues) ?? {
          ok: true, q, limit: 800, total: 2,
          rows: [
            { venue: 'binance', market: 'spot', ticker: 'BTCUSDT', description: 'BTC / USDT', base: 'BTC', quote: 'USDT' },
            { venue: 'coinbase', market: 'spot', ticker: 'BTC/USDT', description: 'BTC / USDT', base: 'BTC', quote: 'USDT' },
          ],
          warming: { running: false, total: 0, done: 0, failed: 0, pending: 0, active: 0 },
        },
      };
    }
    if (options.catalog !== undefined && method === 'POST' && url.includes('/dsh-invest/catalog/warm')) {
      return {
        ok: true,
        status: 202,
        json: async () => ({
          ok: true,
          warming: options.catalog!.warm ?? { running: true, total: 2, done: 0, failed: 0, pending: 2, active: 0 },
        }),
      };
    }
    if (method === 'GET' && /\/dsh-invest\/data\/([^/]+)\/symbols/.test(url)) {
      const venue = /\/dsh-invest\/data\/([^/]+)\/symbols/.exec(url)?.[1] ?? '';
      const symbols = options.symbolsByVenue ?? DEFAULT_SYMBOLS;
      return { ok: true, status: 200, json: async () => ({ symbols: symbols[venue] ?? [] }) };
    }
    if (method === 'GET' && url.includes('/dsh-invest-watchlist/ai/values')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          groupId: options.aiValues === undefined ? '' : 'g1',
          savedAt: 1,
          stale: [],
          values: options.aiValues ?? [],
          runs: [],
        }),
      };
    }
    if (method === 'GET' && url.includes('/watchlist') && holdNext) {
      holdNext = false;
      return new Promise((resolve) => {
        releaseRead = () => {
          resolve({ ok: true, status: 200, json: async () => ({ document: doc, revision: doc.revision, source: 'file' }) });
        };
      });
    }
    if (method === 'GET' && url.includes('/watchlist') && nextRead !== undefined) {
      const response = nextRead;
      nextRead = undefined;
      return response;
    }
    if (url.includes('/quotes')) {
      quoteCalls += 1;
      if (options.noQuotes === true) return { ok: true, status: 200, json: async () => ({ quotes: [] }) };
      if (options.failQuoteRefresh === true && quoteCalls > 1) {
        return {
          ok: false,
          status: 500,
          json: async () => ({ code: 'quote-failed', message: '行情后端挂了' }),
        };
      }
      // 报价请求是 POST，标的集合在结构化 targets 里。
      const requestBody = init?.body === undefined ? undefined : JSON.parse(String(init.body));
      const ids = ((requestBody?.targets ?? []) as Array<{ venue: string; market?: string; ticker: string }>)
        .map((target) => [target.venue, target.market, target.ticker].filter((one) => one !== undefined).join(':'));
      // 一批行情默认是「刚刚」的;要观察延迟/过期就按用例把 asOf 往前推。
      const fetchedAt = Date.now();
      return {
        ok: true,
        status: 200,
        json: async () => ({
          quotes: ids.map((id) => ({
            key: keyOf(id),
            venue: refOf(id).venue,
            ticker: refOf(id).ticker,
            code: refOf(id).ticker,
            name: `名-${id}`,
            price: 10,
            prevClose: 9,
            pct: 1,
            chg: 1,
            amount: 1e8,
            turnover: 1,
            vr: 1,
            spark: [1, 2, 3],
            providerId: 'dsh-invest:feed',
            asOf: fetchedAt - 20_000,
            fetchedAt,
            stale: false,
            ...quotePatch,
            ...options.quoteById?.[id],
          })),
        }),
      };
    }
    if (method === 'PUT') {
      const body = JSON.parse(init?.body ?? '{}') as {
        ops?: Array<Record<string, unknown>>;
        patch?: Partial<WatchlistDocument>;
        document?: WatchlistDocument;
      };
      doc = body.document
        ?? (body.patch === undefined
          ? applyOps(doc, body.ops ?? [])
          : { ...doc, ...body.patch });
      return { ok: true, status: 200, json: async () => ({ document: doc, revision: doc.revision }) };
    }
    return { ok: true, status: 200, json: async () => ({ document: doc, revision: doc.revision, source: 'file' }) };
  });
  vi.stubGlobal('fetch', fetch);
  return {
    fetch,
    calls,
    get document() { return doc; },
    setNextRead(response: { ok: boolean; status: number; json(): Promise<unknown> }) {
      nextRead = response;
    },
    holdNextRead() { holdNext = true; },
    release() { releaseRead?.(); releaseRead = undefined; },
  };
}

/**
 * 设置 store(300 秒刷新,避免用例里触发轮询)。
 * @param value - 宿主快照里额外要声明的偏好(密度/配色等)。
 */
function settingsStore(value: Record<string, unknown> = {}) {
  const store = createWatchlistSettings();
  store.attach({
    getSnapshot: () => ({ status: 'ready', value: { refreshSec: 300, ...value }, writable: true }),
    subscribe: () => () => undefined,
    async set() { return undefined; },
  });
  return store;
}

/** 渲染。 */
function render(patch: Record<string, unknown> = {}, investPatch: Record<string, unknown> = {}) {
  const onNotify = vi.fn();
  const invest = {
    features: ['windowType', 'watchlist'],
    openWindow: vi.fn(),
    setActiveInstrument: vi.fn(),
    registerWindowType: vi.fn(),
    watchlist: {
      features: [],
      snapshot: () => ({ columns: [], rowActions: [], detailTabs: [] }),
      subscribe: () => () => undefined,
    },
    ...investPatch,
  };
  const view = mount(createElement(WatchlistSurface, {
    ctx: { effect: () => undefined } as never,
    scope: { kind: 'global', workspaceId: null, sessionId: null } as never,
    visible: true,
    localeSource: createLocaleSource(),
    settings: settingsStore(),
    invest: invest as never,
    onNotify,
    ...patch,
  }));
  return { view, onNotify, invest };
}

/** 设置受控 input 的值并触发 React。 */
async function typeInto(element: Element, value: string): Promise<void> {
  await flush(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** 设置受控 textarea 的值并触发 React。 */
async function typeIntoTextarea(element: Element, value: string): Promise<void> {
  await flush(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    setter?.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** 设置受控 select 的值并触发 React。 */
async function choose(element: Element, value: string): Promise<void> {
  await flush(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
    setter?.call(element, value);
    element.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

/** 打开分组下拉并选一个分组。 */
async function chooseGroup(view: ReturnType<typeof mount>, groupId: string): Promise<void> {
  const item = view.query(`[data-group-id="${groupId}"]`);
  if (item === null) throw new Error(`group ${groupId} not found`);
  await click(item);
}

/** 按文本找按钮。 */
function button(view: ReturnType<typeof mount>, text: string): HTMLElement | undefined {
  return view.queryAll('button').find((one) => one.textContent === text) as HTMLElement | undefined;
}

/** 宿主 Menu 的弹层没有 testid:按我们传的 listClassName 找。 */
const MENU_LIST_CLASS: Readonly<Record<string, string>> = {
  'more-menu': 'moremenu',
  'filter-menu': 'filtermenu',
  'rowmode-menu': 'rowmodemenu',
  'group-create-menu': 'grouptabsmenu',
  'group-menu': 'groupmenu',
  // 列弹层 portal 到 body,和宿主的菜单一样不在挂载容器里。
  'columns-popover': 'columns',
};

/** 按属性或菜单的开类找节点。 */
function part(view: ReturnType<typeof mount>, testId: string): HTMLElement | undefined {
  const list = MENU_LIST_CLASS[testId];
  if (list !== undefined) {
    return (document.querySelector(`.dsh-invest-watchlist-${list}`) ?? undefined) as HTMLElement | undefined;
  }
  return (view.query(`[data-testid="${testId}"]`) ?? undefined) as HTMLElement | undefined;
}

/**
 * 每个可重排键在工具栏里的落点。
 *
 * `search` 是图标 + 输入框两个兄弟节点(没有包裹元素),所以取输入框当锚点。
 */
const HOTBAR_SELECTOR: Readonly<Record<HotbarKey, string>> = {
  group: '[data-testid="group-tabs"]',
  search: 'input[type="search"]',
  filter: '[data-testid="filter-button"]',
  rowmode: '.is-rowmode-anchor',
  columns: '[data-testid="columns-button"]',
  more: '[data-testid="more-button"]',
};

/**
 * 工具栏里某个键的节点(顺序用例按它取)。
 * @param view - 已挂载的界面。
 * @param key - 工具栏键。
 * @returns 节点,或 null。
 */
function hotbarPart(view: ReturnType<typeof mount>, key: HotbarKey): Element | null {
  if (key === 'group') return part(view, 'group-tabs') ?? null;
  return part(view, 'watchlist-toolbar')?.querySelector(HOTBAR_SELECTOR[key]) ?? null;
}

/**
 * 把一份呈现偏好写进存储(表面在挂载时读一次)。
 * @param patch - 要覆盖的字段。
 */
function seedTablePrefs(patch: Partial<typeof DEFAULT_TABLE_PREFS> = {}): void {
  writeTablePrefs({ ...DEFAULT_TABLE_PREFS, ...patch });
  // 共享 store 的快照可能还停在上一个挂载上:种子写的是「挂载前」的存储,
  // 不丢快照的话这次播种对已存在的快照无效。
  resetTablePrefsStoreForTests();
}

/** 打开设置弹层并切到某个分区。 */
async function openSettingsTab(
  view: ReturnType<typeof mount>,
  key: 'tableSettings.appearance' | 'tableSettings.hotbar' | 'tableSettings.watchlists',
): Promise<void> {
  await click(part(view, 'table-settings-button'));
  const tab = [...document.querySelectorAll('.dsh-invest-watchlist-settings-tab')]
    .find((one) => one.textContent === DICT_EN[key]);
  await click(tab);
}

/** 设置面板里某一行开关的 input(按行文本里的标签找)。 */
function settingsSwitch(label: string): HTMLInputElement | null {
  const row = [...document.querySelectorAll('.dsh-invest-watchlist-settings-toggle')]
    .find((one) => one.textContent?.includes(label));
  return (row?.querySelector('input') ?? null) as HTMLInputElement | null;
}

/** 当前交给 GridTable 的呈现选项(替身把它原样打印出来)。 */
function presentationOf(view: ReturnType<typeof mount>): Record<string, boolean> {
  return JSON.parse(part(view, 'presentation')?.textContent ?? 'null') as Record<string, boolean>;
}

/** 工具栏预览里的键序(与真实工具栏同一份顺序表)。 */
function previewKeys(): Array<string | null> {
  return [...document.querySelectorAll('[data-testid="hotbar-preview"] [data-hotbar-key]')]
    .map((one) => one.getAttribute('data-hotbar-key'));
}

/** 工具栏设置列表里的键序。 */
function hotbarRowKeys(): Array<string | null> {
  return [...document.querySelectorAll('.dsh-invest-watchlist-settings-hotbar-row')]
    .map((one) => one.getAttribute('data-hotbar-key'));
}

/** 工具栏设置列表里某个键的那一行。 */
function hotbarRow(key: HotbarKey): HTMLElement | null {
  return document.querySelector(`.dsh-invest-watchlist-settings-hotbar-row[data-hotbar-key="${key}"]`);
}

/**
 * 把产物样式真的挂进文档(级联断言用)。
 *
 * 必须在 `afterEach` 里摘掉:一个用例留下的 `<style>` 会让后面的用例拿到它没
 * 打算测的规则,失败还会指向错误的位置。
 */
const injectedStyles: HTMLStyleElement[] = [];
function injectStyles(): void {
  const style = document.createElement('style');
  style.textContent = WATCHLIST_CSS;
  document.head.appendChild(style);
  injectedStyles.push(style);
}

/** 点一下。 */
async function click(target: Element | null | undefined): Promise<void> {
  await flush(() => {
    target?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

/** 打开「更多」菜单。 */
async function openMore(view: ReturnType<typeof mount>): Promise<void> {
  await click(part(view, 'more-button'));
}

/** 「更多」菜单项 → 文案(宿主 Menu 只认 id 与 label,没有 data-action)。 */
const MORE_ACTION_LABEL: Readonly<Record<string, string>> = {
  export: DICT_EN['chrome.export'],
};

/** 按文案找某个菜单里的一项。 */
function menuItemByText(
  view: ReturnType<typeof mount>,
  menu: string,
  text: string,
): HTMLElement | undefined {
  return [...(part(view, menu)?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])]
    .find((one) => one.textContent === text);
}

/** 「更多」菜单里的一项。 */
function menuItem(view: ReturnType<typeof mount>, action: string): HTMLElement | undefined {
  const label = MORE_ACTION_LABEL[action];
  return [...(part(view, 'more-menu')?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])]
    .find((one) => one.textContent === label);
}

/**
 * 移除确认:Delete 与右键菜单都先弹出它,点「移除」才真的写。
 * @param view - 已挂载的界面。
 * @param accept - 点「移除」还是「取消」。
 */
async function answerRemove(view: ReturnType<typeof mount>, accept = true): Promise<void> {
  expect(part(view, 'confirm-remove')).not.toBeUndefined();
  await flush(async () => {
    part(view, accept ? 'confirm-accept' : 'confirm-cancel')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await Promise.resolve();
    await Promise.resolve();
  });
}

/** 行右键菜单由宿主的 Menu 渲染,我们只给它一个开类。 */
function rowMenu(): HTMLElement | undefined {
  return (document.querySelector('.dsh-invest-watchlist-rowmenu') ?? undefined) as HTMLElement | undefined;
}

/** 行菜单里的菜单项。 */
function rowMenuItems(): HTMLElement[] {
  return [...(rowMenu()?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
}

/** 等行情:可见窗口 → 80ms 防抖 → 取一次行情 → 渲染。 */
async function settleQuotes(): Promise<void> {
  await flush(async () => { await new Promise((resolve) => { setTimeout(resolve, 140); }); });
  await flush(async () => { await Promise.resolve(); });
}

/** 状态行的文本。 */
function metaText(view: ReturnType<typeof mount>): string {
  return part(view, 'watchlist-meta')?.textContent ?? '';
}

beforeEach(() => {
  document.body.innerHTML = '';
  // 两类偏好都落 localStorage:用例之间不能互相带状态。
  localStorage.removeItem(ROW_VIEW_STORAGE_KEY);
  localStorage.removeItem(TABLE_PREFS_STORAGE_KEY);
  // 呈现偏好还有一份模块级快照:只清存储会留下上一个用例的值。
  resetTablePrefsStoreForTests();
  // 文档/行情/字段目录与源清单也跨用例共享:不清理会让下一个用例直接水合上一个用例的数据。
  watchlistCache.clear();
  resetSourcesStore();
});

afterEach(() => {
  vi.unstubAllGlobals();
  // 见 injectStyles:样式表不能漏到下一个用例。
  for (const style of injectedStyles.splice(0)) style.remove();
});

describe('数据态', () => {
  it('空文档:空态 + 计数 0', async () => {
    makeFetch({ ...baseDocument(), items: [] });
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    expect(view.text()).toContain(DICT_EN['surface.empty']);
    expect(metaText(view)).toContain(interpolate(DICT_EN['summary.rows'], { n: 0 }));
    view.unmount();
  });

  it('有数据:grid 收到两行;分组计数', async () => {
    makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    expect(view.query('[data-testid="rows"]')?.textContent).toBe('2');
    await click(part(view, 'group-select'));
    expect(view.text()).toContain('核心');
    view.unmount();
  });

  it('读取失败:错误标题 + 重试;重试成功后恢复', async () => {
    const fake = makeFetch();
    fake.setNextRead({ ok: false, status: 500, json: async () => ({ message: '磁盘坏了' }) });
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    expect(view.text()).toContain(DICT_EN['surface.error']);
    expect(view.text()).toContain('磁盘坏了');
    await flush(async () => {
      button(view, DICT_EN['surface.retry'])?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });
    expect(view.query('[data-testid="rows"]')).not.toBeNull();
    view.unmount();
  });

  it('source=backup 显示警告', async () => {
    const fake = makeFetch();
    fake.setNextRead({
      ok: true,
      status: 200,
      json: async () => ({ document: baseDocument(), revision: 1, source: 'backup' }),
    });
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    expect(view.text()).toContain(DICT_EN['surface.sourceBackup']);
    view.unmount();
  });

  it('文档未到也先画工具栏与表头,不整页 loading', async () => {
    const fake = makeFetch();
    fake.holdNextRead();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    expect(part(view, 'watchlist-grid')).not.toBeUndefined();
    expect(part(view, 'watchlist-toolbar')).not.toBeUndefined();
    expect(part(view, 'empty-text')?.textContent).toBe(DICT_EN['surface.loading']);
    fake.release();
    await flush(async () => { await Promise.resolve(); });
    expect(part(view, 'rows')?.textContent).toBe('2');
    view.unmount();
  });

  it('visible=false 时不发请求(窗口最小化)', async () => {
    const fake = makeFetch();
    const { view } = render({ visible: false });
    await flush(async () => { await Promise.resolve(); });
    expect(fake.calls.filter((call) => call.url.includes('/watchlist'))).toHaveLength(0);
    expect(view.text()).toContain(DICT_EN['surface.loading']);
    view.unmount();
  });
});

describe('顶栏', () => {
  it('两行控制件:分组 tablist + 搜索/筛选/列/更多工具栏;低频动作不在工具栏里', async () => {
    makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    const toolbar = part(view, 'watchlist-toolbar');
    expect(toolbar).not.toBeUndefined();
    expect(toolbar?.querySelector('input[type="search"]')).not.toBeNull();
    expect(part(view, 'group-tabs')).not.toBeUndefined();
    // 工具栏里的按钮只剩图标件:导出/重置 收进了「更多」。
    const labels = [...(toolbar?.querySelectorAll('button') ?? [])].map((one) => one.getAttribute('aria-label'));
    expect(labels).toEqual([
      DICT_EN['filter.title'],
      DICT_EN['rowMode.title'],
      DICT_EN['chrome.columns'],
      DICT_EN['batch.open'],
      DICT_EN['tableSettings.title'],
      DICT_EN['chrome.more'],
    ]);
    for (const key of ['chrome.export'] as const) {
      expect(view.query(`[aria-label="${DICT_EN[key]}"]`)).toBeNull();
    }
    view.unmount();
  });

  it('分组下拉改变过滤;父分组在前,子分组带缩进', async () => {
    makeFetch({
      ...baseDocument(),
      groups: [
        { id: 'g1', name: '核心', parentId: null, order: 0 },
        { id: 'g1a', name: '半导体', parentId: 'g1', order: 0 },
        { id: 'g2', name: '科技', parentId: null, order: 1 },
      ],
    });
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    expect(view.queryAll('[data-testid="group-tabs"] [role="tab"]').map((one) => one.textContent))
      .toEqual([
        DICT_EN['group.all'],
        '核心',
        '└ 半导体',
        '科技',
      ]);
    await chooseGroup(view, 'g2');
    expect(view.query('[data-testid="rows"]')?.textContent).toBe('1');
    view.unmount();
  });

  it('只有一个分组时不再画重复的「全部」行', async () => {
    makeFetch({
      ...baseDocument(),
      groups: [{ id: 'g1', name: '核心', parentId: null, order: 0 }],
      items: [{ id: 'i-0', venue: 'cn', ticker: '0', groupId: 'g1', order: 0, addedAt: 1 }],
    });
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    const rows = view.queryAll('[data-testid="group-tabs"] [role="tab"]');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.textContent).toBe('核心');
    expect(rows[0]?.getAttribute('aria-selected')).toBe('true');
    expect(view.text()).not.toContain(DICT_EN['group.all']);
    view.unmount();
  });
});

describe('状态行', () => {
  it('没有行情:只数与时间;没有均值', async () => {
    makeFetch(baseDocument(), { noQuotes: true });
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    expect(metaText(view)).toContain(interpolate(DICT_EN['summary.rows'], { n: 2 }));
    expect(part(view, 'meta-avg')).toBeUndefined();
    expect(metaText(view)).toMatch(/\d{2}:\d{2}:\d{2}$/);
    view.unmount();
  });

  it('有行情:行数/均涨跌/时间在同一行', async () => {
    makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await settleQuotes();
    const text = metaText(view);
    expect(text).toContain(interpolate(DICT_EN['summary.rows'], { n: 2 }));
    expect(text).toContain('+1.00%');
    expect(text).toMatch(/\d{2}:\d{2}:\d{2}$/);
    expect(part(view, 'summary-row')?.textContent)
      .toContain(interpolate(DICT_EN['summary.rows'], { n: 2 }));
    view.unmount();
  });

  it('均值为负:带符号并染跌色', async () => {
    makeFetch(baseDocument(), { quote: { pct: -2, market: 'binance' } });
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await settleQuotes();
    expect(part(view, 'summary-row')?.textContent).toContain('-2.00%');
    expect(part(view, 'summary-row')?.querySelector('.is-down')).not.toBeNull();
    view.unmount();
  });

  it('均值与只数同一个集合:筛选后取当前视图,而不是整个文档', async () => {
    makeFetch(baseDocument(), { quoteById: { 'cn:0': { pct: 1 }, 'cn:1': { pct: -3 } } });
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await settleQuotes();
    // 全量:两条 → (1 + -3) / 2 = -1.00%
    expect(part(view, 'summary-row')?.textContent).toContain('-1.00%');
    expect(part(view, 'summary-row')?.textContent).toContain(interpolate(DICT_EN['summary.rows'], { n: 2 }));

    await chooseGroup(view, 'g2');
    // 筛选后:只剩 cn:1 → -3.00%;只数同时变成 1
    expect(part(view, 'summary-row')?.textContent).toContain(interpolate(DICT_EN['summary.row'], { n: 1 }));
    expect(part(view, 'summary-row')?.textContent).toContain('-3.00%');
    view.unmount();
  });

  it('合并后只数/均值各出现一次', async () => {
    makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await settleQuotes();
    // 同一行里只出现一次「N 行」与一次均涨跌。
    expect(metaText(view).split(interpolate(DICT_EN['summary.rows'], { n: 2 })).length).toBe(2);
    expect(metaText(view).split('+1.00%').length).toBe(2);
    expect(view.query('.dsh-invest-watchlist-footer')).toBeNull();
    view.unmount();
  });
});

describe('空详情', () => {
  it('没选中:不画占位提示;选中后显示详情面板', async () => {
    makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    expect(part(view, 'detail-hint')).toBeUndefined();
    expect(view.query('.dsh-invest-watchlist-detail')).toBeNull();
    await click(part(view, 'select-first'));
    expect(view.query('.dsh-invest-watchlist-detail')).not.toBeNull();
    view.unmount();
  });
});

describe('更多菜单', () => {
  it('只剩列/行模式/筛选/导出', async () => {
    makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await openMore(view);
    const actions = [...(part(view, 'more-menu')?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])]
      .map((one) => one.textContent);
    expect(actions).toEqual([
      DICT_EN['chrome.columns'],
      DICT_EN['rowMode.rowMode'],
      DICT_EN['filter.title'],
      DICT_EN['chrome.export'],
    ]);
    view.unmount();
  });

  it('导出不抛,选中后收起菜单', async () => {
    const create = vi.fn(() => 'blob:x');
    const revoke = vi.fn();
    vi.stubGlobal('URL', { createObjectURL: create, revokeObjectURL: revoke });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });

    await openMore(view);
    await click(menuItem(view, 'export'));
    expect(create).toHaveBeenCalled();
    expect(part(view, 'more-menu')).toBeUndefined();
    view.unmount();
  });

  it('导入:从分组菜单选完文件后整份替换', async () => {
    const fake = makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await click(part(view, 'group-create'));
    await flush(async () => {
      menuItemByText(view, 'group-create-menu', DICT_EN['group.import'])
        ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });
    const input = document.querySelector('input[type="file"]') as HTMLInputElement | null;
    expect(input).not.toBeNull();
    // jsdom 的 File 没有 text();这里只要一个能读出文本的替身(actions 只调 file.text())。
    const content = JSON.stringify(baseDocument());
    Object.defineProperty(input, 'files', { value: [{ text: async () => content }] });
    await flush(async () => {
      input?.dispatchEvent(new Event('change', { bubbles: true }));
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    const put = fake.calls.find((call) => call.method === 'PUT');
    expect(put?.body).toHaveProperty('document');
    view.unmount();
  });

  it('Esc 关闭并把焦点还给「更多」', async () => {
    makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    const trigger = part(view, 'more-button') as HTMLElement;
    trigger.focus();
    await openMore(view);
    expect(part(view, 'more-menu')).not.toBeUndefined();
    await flush(() => {
      trigger.focus();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(part(view, 'more-menu')).toBeUndefined();
    view.unmount();
  });

  it('右缘的菜单交给宿主 portal,并贴右对齐', async () => {
    makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });

    await openMore(view);
    expect(part(view, 'more-menu')?.getAttribute('data-portal')).toBe('true');
    expect(part(view, 'more-menu')?.getAttribute('data-align')).toBe('end');
    await click(part(view, 'more-button'));

    await click(part(view, 'filter-button'));
    expect(part(view, 'filter-menu')?.getAttribute('data-portal')).toBe('true');
    expect(part(view, 'filter-menu')?.getAttribute('data-align')).toBe('end');
    await click(part(view, 'filter-button'));

    await click(part(view, 'group-create'));
    expect(part(view, 'group-create-menu')?.getAttribute('data-portal')).toBe('true');
    expect(part(view, 'group-create-menu')?.getAttribute('data-align')).toBe('end');
    await click(part(view, 'group-create'));
    view.unmount();
  });

  it('触发器与菜单内部的 pointerdown 不关闭;外部 pointerdown 关闭', async () => {
    makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await openMore(view);
    const trigger = part(view, 'more-button') as HTMLElement;
    await flush(() => { trigger.dispatchEvent(new Event('pointerdown', { bubbles: true })); });
    expect(part(view, 'more-menu')).not.toBeUndefined();
    await flush(() => {
      menuItem(view, 'export')?.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    expect(part(view, 'more-menu')).not.toBeUndefined();
    await flush(() => {
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    expect(part(view, 'more-menu')).toBeUndefined();
    view.unmount();
  });
});

describe('Vela 面板布局', () => {
  it('header 只放标题:工具栏留在 body 顶部,选中行只联动图表、不画底部详情', async () => {
    makeFetch();
    const { view } = render({
      showDetail: false,
      showDetailHint: false,
      showAddBar: false,
      velaPanel: true,
    });
    await flush(async () => { await Promise.resolve(); });

    const root = part(view, 'watchlist-surface') as HTMLElement;
    expect(root.className).toContain('is-vela-panel');
    const head = root.querySelector('.dsh-invest-watchlist-head');
    expect(head).not.toBeNull();
    expect(head?.querySelector('[data-testid="watchlist-toolbar"]')).not.toBeNull();
    // 工具栏是面板根的后代,不再 portal 到宿主 header.slot。
    expect(root.contains(part(view, 'watchlist-toolbar') as Node)).toBe(true);

    await click(part(view, 'select-first'));
    expect(view.query('.dsh-invest-watchlist-detail')).toBeNull();
    expect(view.query('.dsh-invest-watchlist-detail-hint')).toBeNull();

    view.unmount();
  });

  it('Vela:hotbar 显隐落在面板根上', async () => {
    seedTablePrefs({ hotbar: { ...DEFAULT_TABLE_PREFS.hotbar, rowmode: false } });
    injectStyles();
    makeFetch();
    const { view } = render({
      showDetail: false,
      showDetailHint: false,
      showAddBar: false,
      velaPanel: true,
    });
    await flush(async () => { await Promise.resolve(); });

    const root = part(view, 'watchlist-surface') as HTMLElement;
    expect(root.className).toContain('hotbar-no-rowmode');
    const anchor = root.querySelector('.is-rowmode-anchor');
    expect(anchor).not.toBeNull();
    expect(getComputedStyle(anchor as Element).display).toBe('none');
    // 只藏这一件。
    expect(getComputedStyle(root.querySelector('.is-columns-anchor') as Element).display)
      .not.toBe('none');

    view.unmount();
  });

  it('Vela:图标画法与密度的根类落在面板根上', async () => {
    seedTablePrefs({ iconStyle: 'hide' });
    makeFetch();
    const { view } = render({
      showDetail: false,
      showDetailHint: false,
      showAddBar: false,
      velaPanel: true,
      settings: settingsStore({ density: 'compact' }),
    });
    await flush(async () => { await Promise.resolve(); });

    const root = part(view, 'watchlist-surface') as HTMLElement;
    expect(root.className).toContain('is-hide-icons');
    expect(root.className).toContain('is-compact');
    expect(root.className).not.toContain('is-monochrome-icons');

    view.unmount();
  });

  it('Vela:monochrome 也落在同一份根类上', async () => {
    seedTablePrefs({ iconStyle: 'monochrome' });
    makeFetch();
    const { view } = render({
      showDetail: false,
      showDetailHint: false,
      showAddBar: false,
      velaPanel: true,
    });
    await flush(async () => { await Promise.resolve(); });

    const root = part(view, 'watchlist-surface') as HTMLElement;
    expect(root.className).toContain('is-monochrome-icons');
    expect(root.className).not.toContain('is-hide-icons');
    view.unmount();
  });

});

describe('视图弹层(列)', () => {
  it('弹层挂到 body 上并按触发器量落点:工具栏的 overflow 裁不到它', async () => {
    makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    const trigger = part(view, 'columns-button') as HTMLElement;
    trigger.getBoundingClientRect = () => ({
      x: 900, y: 60, left: 900, top: 60, right: 928, bottom: 88, width: 28, height: 28,
      toJSON: () => ({}),
    }) as DOMRect;
    await click(trigger);

    const popover = part(view, 'columns-popover');
    expect(popover?.parentElement).toBe(document.body);
    expect(popover?.closest('.dsh-invest-watchlist-toolbar')).toBeNull();
    // 贴触发器右缘、落在它下沿之外(jsdom 视口 1024×768:右 96、上 92)。
    expect(popover?.style.right).toBe('96px');
    expect(popover?.style.top).toBe('92px');
    view.unmount();
  });

  it('字段目录提供未覆盖字段的列', async () => {
    makeFetch(baseDocument(), { fields: [{ id: 'high', kind: 'price' }, { id: 'pe', kind: 'ratio' }] });
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await flush(async () => { await Promise.resolve(); });
    await click(part(view, 'columns-button'));
    const popover = part(view, 'columns-popover');
    expect(popover?.textContent ?? '').toContain(DICT_EN['field.high']);
    expect(popover?.textContent ?? '').toContain(DICT_EN['field.pe']);
    expect(popover?.querySelectorAll('.dsh-invest-watchlist-check')).toHaveLength(12);
    view.unmount();
  });

  it('一行一列:勾选框 + 名称 + 宽度 + ↑/↓;排序控件已从弹层移除', async () => {
    makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await click(part(view, 'columns-button'));
    expect(part(view, 'columns-popover')).not.toBeUndefined();
    expect(part(view, 'sort-select')).toBeUndefined();
    expect(part(view, 'sort-dir')).toBeUndefined();
    const rows = [...(part(view, 'columns-popover')?.querySelectorAll('.dsh-invest-watchlist-check') ?? [])];
    expect(rows).toHaveLength(10);
    for (const row of rows) {
      expect(row.querySelectorAll('input[type="checkbox"]')).toHaveLength(1);
      expect(row.querySelectorAll('input[type="number"]')).toHaveLength(1);
      expect(row.querySelectorAll('button')).toHaveLength(2);
    }
    // 上/下按钮的读屏名是「动作 + 列名」,不是内部 id + up/down。
    const nameRowButtons = rows[0]?.querySelectorAll('button') ?? [];
    expect(nameRowButtons[0]?.getAttribute('aria-label'))
      .toBe(`${DICT_EN['column.moveUp']} ${DICT_EN['column.name']}`);
    expect(nameRowButtons[1]?.getAttribute('aria-label'))
      .toBe(`${DICT_EN['column.moveDown']} ${DICT_EN['column.name']}`);
    // 没有内部 id 泄漏进 accessible name。
    expect(nameRowButtons[0]?.getAttribute('aria-label')).not.toContain('dsh-invest-watchlist:');
    view.unmount();
  });

  it('宽度:每敲一键不写,blur 才提交一次;空值不写', async () => {
    const fake = makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await click(part(view, 'columns-button'));
    const afterOpen = fake.calls.filter((call) => call.method === 'PUT').length;

    const width = (): HTMLInputElement => part(view, 'columns-popover')
      ?.querySelector('input[type="number"]') as HTMLInputElement;
    await typeInto(width(), '200');
    expect(width().value).toBe('200');
    // 打字不写:每按一键一次 PUT 会把「2」夹成 40。
    expect(fake.calls.filter((call) => call.method === 'PUT')).toHaveLength(afterOpen);

    await flush(() => {
      width().focus();
      width().blur();
    });
    const puts = fake.calls.filter((call) => call.method === 'PUT');
    expect(puts).toHaveLength(afterOpen + 1);
    expect(puts.at(-1)?.body).toMatchObject({
      ops: [{
        kind: 'view',
        view: {
          columns: expect.arrayContaining([
            expect.objectContaining({ id: 'dsh-invest-watchlist:name', width: 200 }),
          ]),
        },
      }],
    });

    // 空值不写 0/40:清空再 blur,PUT 数量不变,值回到当前宽度。
    await typeInto(width(), '');
    await flush(() => {
      width().focus();
      width().blur();
    });
    expect(fake.calls.filter((call) => call.method === 'PUT')).toHaveLength(afterOpen + 1);
    expect(width().value).toBe('200');
    view.unmount();
  });

  it('Escape 丢掉草稿(不写盘),也不关整个弹层;再按一次 Esc 才关并还焦点', async () => {
    const fake = makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    const trigger = part(view, 'columns-button') as HTMLElement;
    await click(trigger);
    const width = part(view, 'columns-popover')
      ?.querySelector('input[type="number"]') as HTMLInputElement;
    await typeInto(width, '300');
    expect(width.value).toBe('300');
    await flush(() => {
      width.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(width.value).not.toBe('300');
    expect(fake.calls.some((call) => call.method === 'PUT')).toBe(false);
    expect(part(view, 'columns-popover')).not.toBeUndefined();

    await flush(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(part(view, 'columns-popover')).toBeUndefined();
    expect(document.activeElement).toBe(trigger);
    view.unmount();
  });

  it('外部 pointerdown 关闭视图弹层;点另一个图标会换弹层', async () => {
    makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await click(part(view, 'columns-button'));
    expect(part(view, 'columns-popover')).not.toBeUndefined();
    await flush(() => {
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    expect(part(view, 'columns-popover')).toBeUndefined();

    await click(part(view, 'columns-button'));
    await click(part(view, 'more-button'));
    expect(part(view, 'columns-popover')).toBeUndefined();
    expect(part(view, 'more-menu')).not.toBeUndefined();
    await click(part(view, 'more-button'));
    expect(part(view, 'more-menu')).toBeUndefined();
    view.unmount();
  });
});

describe('表头排序', () => {
  /** stub 收到的当前排序。 */
  function currentSort(view: ReturnType<typeof mount>): unknown {
    return JSON.parse(part(view, 'sort')?.textContent ?? 'null');
  }

  it('点涨跌幅默认降序,再点一次升序;换列按该列默认方向', async () => {
    const fake = makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    expect(currentSort(view)).toMatchObject({ key: 'order', dir: 'asc' });

    await click(part(view, 'sort-pct'));
    let puts = fake.calls.filter((call) => call.method === 'PUT');
    expect(puts.at(-1)?.body).toMatchObject({ ops: [{ kind: 'view', view: { sort: { key: 'pct', dir: 'desc' } } }] });
    expect(currentSort(view)).toMatchObject({ key: 'pct', dir: 'desc' });

    await click(part(view, 'sort-pct'));
    puts = fake.calls.filter((call) => call.method === 'PUT');
    expect(puts.at(-1)?.body).toMatchObject({ ops: [{ kind: 'view', view: { sort: { key: 'pct', dir: 'asc' } } }] });

    await click(part(view, 'sort-name'));
    puts = fake.calls.filter((call) => call.method === 'PUT');
    expect(puts.at(-1)?.body).toMatchObject({ ops: [{ kind: 'view', view: { sort: { key: 'name', dir: 'asc' } } }] });
    view.unmount();
  });

  it('没有排序语义的列(走势/状态)点了不写', async () => {
    const fake = makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await click(part(view, 'sort-spark'));
    expect(fake.calls.some((call) => call.method === 'PUT')).toBe(false);
    view.unmount();
  });

  it('AI 数值列:按 AI 值排序,再点反向', async () => {
    const percent = {
      id: 'met-p', label: '胜率', prompt: '给概率', mode: 'each' as const,
      kind: 'number' as const, suffix: '%', provider: 'p', model: 'm',
    };
    const doc: WatchlistDocument = {
      ...baseDocument(),
      groups: [
        { id: 'g1', name: '核心', parentId: null, order: 0, aiColumns: [{ id: 'col-a', name: '概率', metrics: [percent] }] },
        { id: 'g2', name: '空组', parentId: null, order: 1 },
      ],
      items: [
        { id: 'i-0', venue: 'cn', ticker: '0', groupId: 'g1', order: 0, addedAt: 1 },
        { id: 'i-2', venue: 'cn', ticker: '2', groupId: 'g1', order: 1, addedAt: 1 },
      ],
    };
    makeFetch(doc, {
      aiValues: [
        { columnId: 'col-a', metricIndex: 0, membershipId: 'i-0', num: 12, status: 'ok', computedAt: 1 },
        { columnId: 'col-a', metricIndex: 0, membershipId: 'i-2', num: 72, status: 'ok', computedAt: 1 },
      ],
    });
    const { view } = render();
    await flush(async () => { await Promise.resolve(); await Promise.resolve(); });
    await chooseGroup(view, 'g1');
    await flush(async () => { await Promise.resolve(); });
    const rowIds = (): (string | null)[] => view.queryAll('tr[data-id]').map((row) => row.getAttribute('data-id'));
    expect(rowIds()).toEqual(['i-0', 'i-2']);

    await click(part(view, 'sort-ai'));
    await flush(async () => { await Promise.resolve(); });
    expect(currentSort(view)).toMatchObject({ key: 'dsh-invest-watchlist:ai.col-a', dir: 'desc' });
    expect(rowIds()).toEqual(['i-2', 'i-0']);

    // 切到没有这一列的「全部」:残留的 AI 排序键(此时是 desc)退回默认顺序,
    // 不能拿 item.order 乘上 desc 把整表倒过来。
    await chooseGroup(view, '__all__');
    await flush(async () => { await Promise.resolve(); });
    expect(rowIds()).toEqual(['i-0', 'i-2']);

    // 切回来:排序键还在,重新按 AI 值降序。
    await chooseGroup(view, 'g1');
    for (let attempt = 0; attempt < 4; attempt += 1) await flush(async () => { await Promise.resolve(); });
    expect(rowIds()).toEqual(['i-2', 'i-0']);

    await click(part(view, 'sort-ai'));
    await flush(async () => { await Promise.resolve(); });
    expect(currentSort(view)).toMatchObject({ key: 'dsh-invest-watchlist:ai.col-a', dir: 'asc' });
    expect(rowIds()).toEqual(['i-0', 'i-2']);
    view.unmount();
  });

  it('AI 文本列没有排序入口', async () => {
    const risk = {
      id: 'met-r', label: '风险', prompt: '给风险', mode: 'group' as const,
      kind: 'text' as const, provider: 'p', model: 'm',
    };
    const doc: WatchlistDocument = {
      ...baseDocument(),
      groups: [{ id: 'g1', name: '核心', parentId: null, order: 0, aiColumns: [{ id: 'col-r', name: '风险', metrics: [risk] }] }],
      items: [{ id: 'i-0', venue: 'cn', ticker: '0', groupId: 'g1', order: 0, addedAt: 1 }],
    };
    makeFetch(doc);
    const { view } = render();
    await flush(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(part(view, 'sort-ai')).toBeUndefined();
    view.unmount();
  });
});

describe('交互', () => {
  it('选中行 → 详情 + 联动 setActiveInstrument', async () => {
    makeFetch();
    const { view, invest } = render();
    await flush(async () => { await Promise.resolve(); });
    await flush(() => {
      view.query('[data-testid="select-first"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(invest.setActiveInstrument).toHaveBeenCalledWith({ venue: 'cn', ticker: '0' }, expect.anything());
    // 身份是解析后的 ticker + venue(不再是整串 instrumentId)。
    expect(view.query('[data-testid="detail-title"]')?.textContent).toBe('0');
    expect(view.query('[data-testid="detail-identity"]')?.textContent).toBe('CN');
    view.unmount();
  });

  it('选中行 → 图表拿到结构化标的(名字/市场/资产类别),不再拼串', async () => {
    const doc = baseDocument();
    makeFetch({
      ...doc,
      items: [{
        id: 'i-0',
        venue: 'tencent',
        ticker: '600519',
        name: '贵州茅台',
        groupId: 'g1',
        order: 0,
        addedAt: 1,
      }],
    });
    const onSelectInstrument = vi.fn();
    const { view } = render({ velaPanel: true, onSelectInstrument });
    await flush(async () => { await Promise.resolve(); });
    await flush(() => {
      view.query('[data-testid="select-first"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    // assetClass 来自源投影(`/sources`),不在下游从 ticker 猜。
    expect(onSelectInstrument).toHaveBeenCalledWith({
      venue: 'tencent',
      ticker: '600519',
      name: '贵州茅台',
      assetClass: 'equity',
    });
    view.unmount();
  });

  it('搜索过滤;清空恢复', async () => {
    makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    const search = view.query('input[type="search"]');
    expect(search).not.toBeNull();
    await typeInto(search as Element, '1');
    expect(view.query('[data-testid="rows"]')?.textContent).toBe('1');
    await typeInto(search as Element, '不存在');
    expect(view.text()).toContain(interpolate(DICT_EN['surface.emptySearch'], { q: '不存在' }));
    await typeInto(search as Element, '');
    expect(view.query('[data-testid="rows"]')?.textContent).toBe('2');
    view.unmount();
  });

  it('分组过滤:点「科技」只剩一行', async () => {
    makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await chooseGroup(view, 'g2');
    expect(view.query('[data-testid="rows"]')?.textContent).toBe('1');
    view.unmount();
  });
});

describe('导入 TradingView 列表', () => {
  /** 设置弹层 portal 到 body,不在 view 容器里。 */
  function settingsButton(text: string): HTMLElement | undefined {
    return [...document.querySelectorAll('button')].find((one) => one.textContent === text);
  }

  /** 与界面同一份字典与插值:通知文案不手抄。 */
  function copy(key: keyof typeof DICT_EN, params?: Record<string, string | number>): string {
    return interpolate(DICT_EN[key], params);
  }

  /** 在 baseDocument 上再加一条 membership。 */
  function withItem(instrumentId: string, groupId: string): WatchlistDocument {
    const doc = baseDocument();
    return {
      ...doc,
      items: [...doc.items, {
        id: `i-${instrumentId}`,
        ...refOf(instrumentId),
        groupId,
        order: 9,
        addedAt: 1,
      }],
    };
  }

  /**
   * 走真实的文件选择器(和 `更多菜单 > 导入` 同一套办法):不弹原生文件框,
   * 只把「选中了哪份文件」折成一次 change;`text` 缺省就是用户取消。
   * @param text - 文件内容;不传表示没选文件。
   * @returns 那次选择器的 accept 类型。
   */
  async function chooseFile(text?: string): Promise<string> {
    const input = [...document.querySelectorAll('input[type="file"]')].at(-1) as
      HTMLInputElement | undefined;
    expect(input).toBeDefined();
    if (text !== undefined) {
      Object.defineProperty(input, 'files', {
        value: [{ text: async () => text }],
        configurable: true,
      });
    }
    await flush(async () => {
      input?.dispatchEvent(new Event('change', { bubbles: true }));
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    return input?.accept ?? '';
  }

  /** 点一次「导入 TradingView 列表」并给一份文件内容,等写入跑完。 */
  async function importTradingView(
    view: ReturnType<typeof mount>,
    text?: string,
  ): Promise<string> {
    await openSettingsTab(view, 'tableSettings.watchlists');
    await click(settingsButton(DICT_EN['tableSettings.importTradingView']));
    return chooseFile(text);
  }

  it('取消选择:不写文档、不弹提示', async () => {
    const fake = makeFetch();
    const { view, onNotify } = render();
    await flush(async () => { await Promise.resolve(); });
    expect(await importTradingView(view)).toBe('.txt,.csv,text/plain');
    expect(fake.calls.filter((call) => call.method === 'PUT')).toHaveLength(0);
    expect(onNotify).not.toHaveBeenCalled();
    view.unmount();
  });

  it('读 /sources 失败:导入提示带重试,重试成功后导入同一份文件', async () => {
    const fake = makeFetch(baseDocument(), { failSourcesOnce: true });
    const { view, onNotify } = render();
    await flush(async () => { await Promise.resolve(); });
    await importTradingView(view, 'BINANCE:BTCUSDT\n');
    // 失败空态:「源还没读到」+ 重试。
    const notice = document.querySelector('[data-testid="settings-import-notice"]');
    expect(notice?.textContent).toBe(DICT_EN['notice.importTradingViewNoSources']);
    expect(document.querySelector('[data-testid="settings-import-retry"]')).not.toBeNull();

    const retry = document.querySelector('[data-testid="settings-import-retry"]') as HTMLButtonElement;
    await flush(async () => { retry.click(); await Promise.resolve(); });
    await flush(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    const puts = fake.calls.filter((call) => call.method === 'PUT' && JSON.stringify(call.body).includes('"kind":"add"'));
    expect(puts).toHaveLength(1);
    expect(puts[0]?.body).toMatchObject({
      ops: [{ kind: 'add', items: [{ venue: 'binance', ticker: 'BTCUSDT', groupId: 'g1' }] }],
    });
    expect(onNotify).toHaveBeenCalledWith(copy('notice.importTradingView', { added: 1, existing: 0, skipped: 0 }));
    view.unmount();
  });

  it('只发分组里没有的标的:重复的算未加入', async () => {
    const fake = makeFetch(withItem('binance:BTCUSDT', 'g1'));
    const { view, onNotify } = render();
    await flush(async () => { await Promise.resolve(); });
    await importTradingView(
      view,
      '# my list\nBINANCE:BTCUSDT\nCOINBASE:ETH-USD\nNASDAQ:AAPL\nBINANCE:BTCUSDT\n',
    );
    const puts = fake.calls.filter((call) => call.method === 'PUT');
    // 一条 PUT:store.add 是全有或全无,所以已经存在的 id 必须在调用前滤掉。
    expect(puts).toHaveLength(1);
    expect(puts[0]?.body).toMatchObject({
      ops: [{ kind: 'add', items: [{ venue: 'coinbase', ticker: 'ETH-USD', groupId: 'g1' }] }],
    });
    expect(onNotify).toHaveBeenCalledWith(
      copy('notice.importTradingView', { added: 1, existing: 1, skipped: 2 })
      + ' ' + copy('notice.importTradingViewUnknownVenue', { prefixes: 'NASDAQ' }),
    );
    view.unmount();
  });

  it('每个标的都已在分组里:不发请求,提示同时给出已有与跳过数', async () => {
    const fake = makeFetch(withItem('binance:BTCUSDT', 'g1'));
    const { view, onNotify } = render();
    await flush(async () => { await Promise.resolve(); });
    // 一行重复 + 一行解析跳过:两条「没进表」的原因必须出现在同一条提示里,
    // 否则「都在分组里」会把解析器吞掉的那一行也一并盖掉。
    await importTradingView(view, 'BINANCE:BTCUSDT\nNASDAQ:AAPL\n');
    expect(fake.calls.filter((call) => call.method === 'PUT')).toHaveLength(0);
    const message = copy('notice.importTradingViewExisting', { existing: 1, skipped: 1 })
      + ' ' + copy('notice.importTradingViewUnknownVenue', { prefixes: 'NASDAQ' });
    expect(onNotify).toHaveBeenCalledWith(message);
    // 占位符必须都填上:漏传参数时模板里的 {skipped} 会原样留下。
    expect(message).not.toContain('{');
    expect(onNotify).not.toHaveBeenCalledWith(
      copy('notice.importTradingView', { added: 0, existing: 1, skipped: 1 }),
    );
    view.unmount();
  });

  it('父分组导入:子分组里已有的标的不再添加', async () => {
    const fake = makeFetch({
      ...baseDocument(),
      groups: [
        { id: 'g1', name: '核心', parentId: null, order: 0 },
        { id: 'g1a', name: '半导体', parentId: 'g1', order: 0 },
        { id: 'g2', name: '科技', parentId: null, order: 1 },
      ],
      items: [{ id: 'i-a', venue: 'binance', ticker: 'BTCUSDT', groupId: 'g1a', order: 0, addedAt: 1 }],
    });
    const { view, onNotify } = render();
    await flush(async () => { await Promise.resolve(); });
    await chooseGroup(view, 'g1');
    await importTradingView(view, 'BINANCE:BTCUSDT\nCOINBASE:ETH-USD\n');
    const puts = fake.calls.filter((call) => call.method === 'PUT' && JSON.stringify(call.body).includes('"kind":"add"'));
    // 父分组的表格把子分组的行也画出来,所以子分组里已有的不能再造一条 membership。
    expect(puts).toHaveLength(1);
    expect(puts[0]?.body).toMatchObject({
      ops: [{ kind: 'add', items: [{ venue: 'coinbase', ticker: 'ETH-USD', groupId: 'g1' }] }],
    });
    expect(onNotify).toHaveBeenCalledWith(
      copy('notice.importTradingView', { added: 1, existing: 1, skipped: 0 }),
    );
    view.unmount();
  });

  it('当前选中具体分组:导入落到该分组(默认分组指向别处也一样)', async () => {
    const fake = makeFetch();
    const { view, onNotify } = render({ settings: settingsStore({ defaultGroup: 'g1' }) });
    await flush(async () => { await Promise.resolve(); });
    await chooseGroup(view, 'g2');
    await importTradingView(view, 'BINANCE:BTCUSDT\n');
    const puts = fake.calls.filter((call) => call.method === 'PUT' && JSON.stringify(call.body).includes('"kind":"add"'));
    expect(puts).toHaveLength(1);
    expect(puts[0]?.body).toMatchObject({
      ops: [{ kind: 'add', items: [{ venue: 'binance', ticker: 'BTCUSDT', groupId: 'g2' }] }],
    });
    expect(onNotify).toHaveBeenCalledWith(
      copy('notice.importTradingView', { added: 1, existing: 0, skipped: 0 }),
    );
    view.unmount();
  });

  it('「全部」视图:导入落到 defaultGroup', async () => {
    const fake = makeFetch();
    const { view, onNotify } = render({ settings: settingsStore({ defaultGroup: 'g2' }) });
    await flush(async () => { await Promise.resolve(); });
    // 不选分组:activeGroup 仍是「全部」,目标由偏好决定。
    await importTradingView(view, 'BINANCE:BTCUSDT\n');
    const puts = fake.calls.filter((call) => call.method === 'PUT' && JSON.stringify(call.body).includes('"kind":"add"'));
    expect(puts).toHaveLength(1);
    expect(puts[0]?.body).toMatchObject({
      ops: [{ kind: 'add', items: [{ venue: 'binance', ticker: 'BTCUSDT', groupId: 'g2' }] }],
    });
    expect(onNotify).toHaveBeenCalledWith(
      copy('notice.importTradingView', { added: 1, existing: 0, skipped: 0 }),
    );
    view.unmount();
  });

  it('写入失败:给出失败提示,不当成成功', async () => {
    const fake = makeFetch();
    const realFetch = fake.fetch;
    // 只让写失败:读设置与读文档仍走原替身,才能进到「导入」这一步。
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
      if ((init?.method ?? 'GET') === 'PUT') {
        return { ok: false, status: 409, json: async () => ({ code: 'stale-revision', message: '冲突' }) };
      }
      return realFetch(url, init);
    }));
    const { view, onNotify } = render();
    await flush(async () => { await Promise.resolve(); });
    await importTradingView(view, 'BINANCE:BTCUSDT\n');
    // 设置弹层盖着表格的状态行,所以失败必须在这里出声。
    expect(onNotify).toHaveBeenCalledWith(copy('notice.importTradingViewFailed'));
    expect(onNotify).not.toHaveBeenCalledWith(
      copy('notice.importTradingView', { added: 1, existing: 0, skipped: 0 }),
    );
    view.unmount();
  });

  it('文档里没有分组:提示先建分组,不发请求', async () => {
    const fake = makeFetch({ ...baseDocument(), groups: [], items: [] });
    const { view, onNotify } = render();
    await flush(async () => { await Promise.resolve(); });
    await importTradingView(view, 'BINANCE:BTCUSDT\n');
    expect(fake.calls.filter((call) => call.method === 'PUT')).toHaveLength(0);
    expect(onNotify).toHaveBeenCalledWith(copy('notice.noGroup'));
    view.unmount();
  });

  it('没有可导入的行:警告而不是成功', async () => {
    const fake = makeFetch();
    const { view, onNotify } = render();
    await flush(async () => { await Promise.resolve(); });
    await importTradingView(view, 'NASDAQ:AAPL\n');
    expect(fake.calls.filter((call) => call.method === 'PUT')).toHaveLength(0);
    expect(onNotify).toHaveBeenCalledWith(
      copy('notice.importTradingViewEmpty', { skipped: 1 })
      + ' ' + copy('notice.importTradingViewUnknownVenue', { prefixes: 'NASDAQ' }),
    );
    expect(onNotify).not.toHaveBeenCalledWith(copy('notice.importTradingView', {
      added: 0, existing: 0, skipped: 1,
    }));
    view.unmount();
  });

  it('成功通知同时给出新增与跳过数(CRLF、BOM 也认)', async () => {
    const fake = makeFetch();
    const { view, onNotify } = render();
    await flush(async () => { await Promise.resolve(); });
    await importTradingView(
      view,
      '\uFEFFBINANCE:BTCUSDT\r\nCOINBASE:ETH-USD\r\nFX:EURUSD\r\nNASDAQ:AAPL\r\n',
    );
    const puts = fake.calls.filter((call) => call.method === 'PUT' && JSON.stringify(call.body).includes('"kind":"add"'));
    expect(puts).toHaveLength(1);
    expect(puts[0]?.body).toMatchObject({
      ops: [{
        kind: 'add',
        items: [
          { venue: 'binance', ticker: 'BTCUSDT', groupId: 'g1' },
          { venue: 'coinbase', ticker: 'ETH-USD', groupId: 'g1' },
          { venue: 'fx', ticker: 'EURUSD', groupId: 'g1' },
        ],
      }],
    });
    const message = copy('notice.importTradingView', { added: 3, existing: 0, skipped: 1 })
      + ' ' + copy('notice.importTradingViewUnknownVenue', { prefixes: 'NASDAQ' });
    expect(onNotify).toHaveBeenCalledWith(message);
    /*
     * 同一条结果还必须出现在**弹层里面**:toast 挂在面板根上(z-index 55),
     * 设置遮罩是 1200,只发 toast 等于用户在弹层里什么都看不到。
     */
    const dialog = document.querySelector('[data-testid="table-settings"]');
    expect(dialog).not.toBeNull();
    const notice = dialog?.querySelector('[data-testid="settings-import-notice"]');
    expect(notice?.textContent).toBe(message);
    view.unmount();
  });

  it('原有的 JSON 导入仍走整份替换', async () => {
    const fake = makeFetch();
    const { view, onNotify } = render();
    await flush(async () => { await Promise.resolve(); });
    await openSettingsTab(view, 'tableSettings.watchlists');
    await click(settingsButton(DICT_EN['tableSettings.importJson']));
    expect(await chooseFile(JSON.stringify({
      schemaVersion: 3,
      groups: [{ id: 'g9', name: '导入', parentId: null, order: 0 }],
      items: [{ venue: 'binance', ticker: 'BTCUSDT', groupId: 'g9', order: 0 }],
    }))).toBe('application/json,.json');
    const puts = fake.calls.filter((call) => call.method === 'PUT');
    expect(puts).toHaveLength(1);
    expect(puts[0]?.body).toMatchObject({
      document: { items: [{ venue: 'binance', ticker: 'BTCUSDT', groupId: 'g9' }] },
    });
    expect(onNotify).toHaveBeenCalledWith(copy('notice.imported', { n: 1 }));
    view.unmount();
  });
});

describe('更多交互', () => {
  it('右键先选中该行;菜单移除要确认后才写,删的是右键那一行', async () => {
    const fake = makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await click(part(view, 'context-second'));
    // 关键:菜单开在第二行,选中态必须跟着它,而不是留在第一行。
    expect(view.query('[data-testid="selected"]')?.textContent).toBe('i-1');
    expect(rowMenu()).not.toBeUndefined();
    // 菜单挂在 body 下,不在面板里(否则 fixed 坐标会相对面板)。
    expect(view.container.contains(rowMenu() ?? null)).toBe(false);
    expect(rowMenu()?.parentElement).toBe(document.body);

    await flush(async () => {
      rowMenuItems().find((one) => one.textContent === DICT_EN['action.remove'])
        ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });
    // 菜单收起,弹层出现,但还没写。
    expect(rowMenu()).toBeUndefined();
    expect(part(view, 'confirm-remove')).not.toBeUndefined();
    expect(part(view, 'confirm-remove')?.textContent)
      .toContain(interpolate(DICT_EN['confirm.remove'], { code: '1' }));
    expect(fake.calls.some((call) => call.method === 'PUT')).toBe(false);

    await answerRemove(view);
    const put = fake.calls.find((call) => call.method === 'PUT');
    expect(put?.body).toMatchObject({ ops: [{ kind: 'remove', itemIds: ['i-1'] }] });
    view.unmount();
  });

  it('紧凑密度:portal 的行菜单带 is-compact,面板内的「更多」菜单由根上的类管', async () => {
    makeFetch();
    const settings = createWatchlistSettings();
    settings.attach({
      getSnapshot: () => ({ status: 'ready' as const, value: { refreshSec: 300, density: 'compact' }, writable: true }),
      subscribe: () => () => undefined,
      async set() { return undefined; },
    });
    const { view } = render({ settings });
    await flush(async () => { await Promise.resolve(); });
    expect(view.query('.dsh-invest-watchlist-root')?.className).toContain('is-compact');

    await click(part(view, 'context-second'));
    // 菜单在 body 下,继承不到根的 12px —— 密度要显式交给宿主的 Menu。
    expect(rowMenu()?.hasAttribute('data-compact')).toBe(true);
    await click(part(view, 'key-escape'));

    await openMore(view);
    expect(part(view, 'more-menu')?.hasAttribute('data-compact')).toBe(true);
    view.unmount();
  });

  it('确认弹层:取消与 Escape 都不写,焦点回到网格', async () => {
    const fake = makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    const grid = part(view, 'watchlist-grid') as HTMLElement;
    grid.focus();
    await click(part(view, 'select-first'));
    await click(part(view, 'key-delete'));
    expect(part(view, 'confirm-remove')?.getAttribute('role')).toBe('dialog');
    await answerRemove(view, false);
    expect(part(view, 'confirm-remove')).toBeUndefined();
    expect(fake.calls.some((call) => call.method === 'PUT')).toBe(false);
    expect(document.activeElement).toBe(grid);

    await click(part(view, 'key-delete'));
    expect(part(view, 'confirm-remove')).not.toBeUndefined();
    await flush(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(part(view, 'confirm-remove')).toBeUndefined();
    expect(fake.calls.some((call) => call.method === 'PUT')).toBe(false);
    expect(document.activeElement).toBe(grid);
    view.unmount();
  });

  it('确认弹层:role=dialog + aria-modal + 标题;Tab/Shift+Tab 不离开弹层', async () => {
    makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await click(part(view, 'select-first'));
    await click(part(view, 'key-delete'));
    const dialog = part(view, 'confirm-remove') as HTMLElement;
    expect(dialog.getAttribute('role')).toBe('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    const labelId = dialog.getAttribute('aria-labelledby') ?? '';
    expect(document.getElementById(labelId)?.textContent)
      .toBe(interpolate(DICT_EN['confirm.remove'], { code: '0' }));

    const cancel = part(view, 'confirm-cancel');
    const accept = part(view, 'confirm-accept');
    // 打开即聚焦「取消」(默认安全的一侧)。
    expect(document.activeElement).toBe(cancel);
    const tab = async (shiftKey = false): Promise<void> => {
      await flush(() => {
        document.dispatchEvent(new KeyboardEvent('keydown', {
          key: 'Tab', shiftKey, bubbles: true, cancelable: true,
        }));
      });
    };
    await tab();
    expect(document.activeElement).toBe(accept);
    await tab();
    expect(document.activeElement).toBe(cancel);
    await tab(true);
    expect(document.activeElement).toBe(accept);
    await answerRemove(view, false);
    view.unmount();
  });

  it('两个面板同时挂载时确认弹层标题 id 不冲突(useId)', async () => {
    makeFetch();
    const first = render();
    const second = render();
    await flush(async () => { await Promise.resolve(); });
    for (const view of [first.view, second.view]) {
      await click(part(view, 'select-first'));
      await click(part(view, 'key-delete'));
    }
    const ids = [first.view, second.view]
      .map((view) => part(view, 'confirm-remove')?.getAttribute('aria-labelledby') ?? '');
    expect(ids[0]).not.toBe('');
    expect(ids[1]).not.toBe('');
    expect(ids[0]).not.toBe(ids[1]);
    // 每个 aria-labelledby 都指向自己那份标题。
    for (const view of [first.view, second.view]) {
      const id = part(view, 'confirm-remove')?.getAttribute('aria-labelledby') ?? '';
      expect(document.getElementById(id)).not.toBeNull();
    }
    await answerRemove(first.view, false);
    await answerRemove(second.view, false);
    first.view.unmount();
    second.view.unmount();
  });

  it('Delete 只作用于选中行:右键过的第二行,即使回调带的是第一行', async () => {
    const fake = makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await click(part(view, 'context-second'));
    expect(view.query('[data-testid="selected"]')?.textContent).toBe('i-1');
    // 菜单开着时 Esc 先关菜单;stub 的 key-delete 故意传第一行,删除仍按选中行。
    await click(part(view, 'key-escape'));
    expect(rowMenu()).toBeUndefined();
    await click(part(view, 'key-delete'));
    expect(part(view, 'confirm-remove')?.textContent)
      .toContain(interpolate(DICT_EN['confirm.remove'], { code: '1' }));
    await answerRemove(view);
    const put = fake.calls.find((call) => call.method === 'PUT');
    expect(put?.body).toMatchObject({ ops: [{ kind: 'remove', itemIds: ['i-1'] }] });
    view.unmount();
  });

  it('键盘:↓/↑/Home/End 移动选中;Esc 关菜单并回网格;/ 聚焦搜索;ContextMenu 开菜单', async () => {
    makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    const grid = part(view, 'watchlist-grid') as HTMLElement;
    grid.focus();

    await click(part(view, 'key-down'));
    expect(view.query('[data-testid="selected"]')?.textContent).toBe('i-0');
    await click(part(view, 'key-down'));
    expect(view.query('[data-testid="selected"]')?.textContent).toBe('i-1');
    await click(part(view, 'key-up'));
    expect(view.query('[data-testid="selected"]')?.textContent).toBe('i-0');
    await click(part(view, 'key-end'));
    expect(view.query('[data-testid="selected"]')?.textContent).toBe('i-1');
    await click(part(view, 'key-home'));
    expect(view.query('[data-testid="selected"]')?.textContent).toBe('i-0');

    await flush(() => {
      view.query('[data-testid="key-slash"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(document.activeElement?.getAttribute('type')).toBe('search');

    // ContextMenu 开菜单,随后 Esc 收起并把焦点还给网格。
    await flush(() => {
      view.query('[data-testid="key-context"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(rowMenu()).not.toBeUndefined();
    grid.focus();
    await click(part(view, 'key-escape'));
    expect(rowMenu()).toBeUndefined();
    expect(document.activeElement).toBe(grid);
    view.unmount();
  });

  it('Shift+F10 把菜单锚在选中行下沿,不再用写死的坐标', async () => {
    makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    const row = view.query('tr[data-row-index="1"]') as HTMLElement;
    vi.spyOn(row, 'getBoundingClientRect').mockReturnValue({
      left: 10,
      top: 40,
      right: 210,
      bottom: 60,
      width: 200,
      height: 20,
      x: 10,
      y: 40,
      toJSON: () => ({}),
    } as DOMRect);
    await click(part(view, 'select-second'));
    await click(part(view, 'key-shift-f10'));
    const menu = rowMenu();
    expect(menu).not.toBeNull();
    // 坐标交给宿主 Menu 的锚点(它自己 portal + 夹取),不再写 left/top。
    expect(menu?.getAttribute('data-anchor-point')).toBe('18,58');
    view.unmount();
  });

  it('Tab 顺序:搜索 → 列 → + → 设置 → 更多 → 网格', async () => {
    makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    const order = [
      view.query('input[type="search"]'),
      part(view, 'columns-button'),
      part(view, 'batch-add-button'),
      part(view, 'table-settings-button'),
      part(view, 'more-button'),
      part(view, 'watchlist-grid'),
    ];
    for (const node of order) expect(node).not.toBeNull();
    for (let index = 1; index < order.length; index += 1) {
      const previous = order[index - 1] as Node;
      const current = order[index] as Node;
      expect(previous.compareDocumentPosition(current) & Node.DOCUMENT_POSITION_FOLLOWING)
        .toBeTruthy();
    }
    view.unmount();
  });
});

/** 可手动触发 resize 的 ResizeObserver 替身。 */
function stubResizeObserver() {
  let notify: ((width: number) => void) | undefined;
  class TestResizeObserver {
    constructor(callback: ResizeObserverCallback) {
      notify = (width) => {
        callback([{ contentRect: { width } } as ResizeObserverEntry], this as never);
      };
    }
    observe(): void { /* jsdom 没有布局 */ }
    unobserve(): void { /* noop */ }
    disconnect(): void { /* noop */ }
  }
  vi.stubGlobal('ResizeObserver', TestResizeObserver);
  return {
    resize(width: number): void { notify?.(width); },
  };
}

describe('窄表面的列与横向滚动', () => {
  /** 表格实际收到的列 id。 */
  function columnIds(view: ReturnType<typeof mount>): string[] {
    const text = view.query('[data-testid="column-ids"]')?.textContent ?? '';
    return text === '' ? [] : text.split(',');
  }

  it('列不随宽度裁:400/500/700 都是同一组可见列,放不下交给横向滚动', async () => {
    makeFetch();
    const resize = stubResizeObserver();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await flush(() => { resize.resize(400); });
    const narrow = columnIds(view);
    // 默认可见:name/price/amount/spark/status —— pct 已合并进 price 列。
    expect(narrow).toEqual([
      'dsh-invest-watchlist:name',
      'dsh-invest-watchlist:price',
      'dsh-invest-watchlist:amount',
      'dsh-invest-watchlist:spark',
      'dsh-invest-watchlist:status',
    ]);
    await flush(() => { resize.resize(500); });
    expect(columnIds(view)).toEqual(narrow);
    await flush(() => { resize.resize(700); });
    expect(columnIds(view)).toEqual(narrow);
    view.unmount();
  });

  it('700px 显示全部默认可见列(涨跌额/换手/量比仍是默认隐藏)', async () => {
    makeFetch();
    const resize = stubResizeObserver();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await flush(() => { resize.resize(700); });
    expect(columnIds(view)).toHaveLength(5);
    expect(columnIds(view)).toContain('dsh-invest-watchlist:amount');
    expect(columnIds(view)).not.toContain('dsh-invest-watchlist:chg');
    view.unmount();
  });

  it('缩放不改视图:不发 PUT;列菜单仍有全部 10 列', async () => {
    const fake = makeFetch();
    const resize = stubResizeObserver();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await flush(() => { resize.resize(400); });
    expect(fake.calls.some((call) => call.method === 'PUT')).toBe(false);
    await click(part(view, 'columns-button'));
    expect(part(view, 'columns-popover')?.querySelectorAll('input[type="checkbox"]')).toHaveLength(10);
    view.unmount();
  });

  it('缩放后选中项还是同一个(selectedId 不被丢)', async () => {
    makeFetch();
    const resize = stubResizeObserver();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await flush(() => {
      view.query('[data-testid="select-first"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(view.query('[data-testid="selected"]')?.textContent).toBe('i-0');
    await flush(() => { resize.resize(400); });
    expect(view.query('[data-testid="selected"]')?.textContent).toBe('i-0');
    view.unmount();
  });

  it('勾上默认隐藏的涨跌额:表头出现、列宽之和超过面板;取消勾选后消失', async () => {
    const fake = makeFetch();
    const resize = stubResizeObserver();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await flush(() => { resize.resize(400); });
    expect(columnIds(view)).not.toContain('dsh-invest-watchlist:chg');
    await click(part(view, 'columns-button'));

    /** 按列名找显隐复选框。 */
    const amountBox = (): HTMLInputElement => [...(part(view, 'columns-popover')
      ?.querySelectorAll('input[type="checkbox"]') ?? [])]
      .find((one) => one.getAttribute('aria-label') === DICT_EN['column.chg']) as HTMLInputElement;
    expect(amountBox().checked).toBe(false);

    await click(amountBox());
    await flush(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(fake.calls.some((call) => call.method === 'PUT')).toBe(true);
    // 勾选必须真的出现(不按宽度裁列)。
    expect(columnIds(view)).toContain('dsh-invest-watchlist:chg');
    // 放不下 → 由 Grid 容器的最小宽度触发横向滚动,而不是静默吞列。
    const minWidths: Record<string, number> = {
      name: 148, price: 92, pct: 72, chg: 80, amount: 92, turnover: 72, vr: 68, spark: 84, status: 56,
    };
    const sum = columnIds(view).reduce((total, id) => total + (minWidths[id.split(':').at(-1) ?? ''] ?? 0), 0);
    expect(sum).toBeGreaterThan(400);
    expect(amountBox().checked).toBe(true);

    await click(amountBox());
    await flush(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(columnIds(view)).not.toContain('dsh-invest-watchlist:chg');
    expect(amountBox().checked).toBe(false);
    view.unmount();
  });

  it('用户隐藏的列在任何宽度都不回来', async () => {
    makeFetch({
      ...baseDocument(),
      view: {
        sort: { key: 'order', dir: 'asc' },
        columns: [{ id: 'dsh-invest-watchlist:pct', order: 0, width: 80, visible: false }],
      },
    });
    const resize = stubResizeObserver();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await flush(() => { resize.resize(700); });
    expect(columnIds(view)).not.toContain('dsh-invest-watchlist:pct');
    view.unmount();
  });

  /**
   * 面板宽度 → 折叠工具栏。所有 ResizeObserver 一起通知:根(面板宽度)与 Grid
   * (表格宽度)各有一个,只通知最后一个会把宽度喂给错的组件。
   */
  function stubPanelWidth() {
    const callbacks: ResizeObserverCallback[] = [];
    class TestResizeObserver {
      constructor(callback: ResizeObserverCallback) { callbacks.push(callback); }
      observe(): void { /* jsdom 没有布局 */ }
      unobserve(): void { /* noop */ }
      disconnect(): void { /* noop */ }
    }
    vi.stubGlobal('ResizeObserver', TestResizeObserver);
    return {
      resize(width: number): void {
        for (const callback of [...callbacks]) {
          callback([{ contentRect: { width } } as ResizeObserverEntry], {} as never);
        }
      },
    };
  }

  /** 面板宽度:根与 Grid 各有一个 ResizeObserver,统一喂。 */
  async function renderInVelaPanel(width: number) {
    const resize = stubPanelWidth();
    const made = render({ velaPanel: true });
    await flush(async () => { await Promise.resolve(); });
    await flush(() => { resize.resize(width); });
    return made;
  }

  it('Vela 侧栏 400/320 都不折叠:筛选/行模式/列/设置/添加留在工具栏', async () => {
    makeFetch();
    const resize = stubPanelWidth();
    const { view } = render({ velaPanel: true });
    await flush(async () => { await Promise.resolve(); });

    for (const width of [400, 320]) {
      await flush(() => { resize.resize(width); });
      const root = part(view, 'watchlist-surface') as HTMLElement;
      // 工具栏独占面板整宽,320(面板最小宽)也放得下全部控件。
      expect(root.className).not.toContain('is-toolbar-compact');
      for (const id of [
        'filter-button', 'rowmode-button', 'columns-button', 'table-settings-button', 'batch-add-button',
      ]) {
        expect(root.querySelector(`[data-testid="${id}"]`)).not.toBeNull();
      }
    }

    // 「更多」是图标按钮,不是文字省略号。
    expect(part(view, 'more-button')?.querySelector('svg')).not.toBeNull();
    // 窄屏时工具栏会收起「列/行模式/筛选」,它们必须能从更多菜单打开。
    await click(part(view, 'more-button') as HTMLElement);
    const more = part(view, 'more-menu') as HTMLElement;
    const actions = [...more.querySelectorAll('[role="menuitem"]')].map((one) => one.textContent);
    expect(actions).toEqual([
      DICT_EN['chrome.columns'],
      DICT_EN['rowMode.rowMode'],
      DICT_EN['filter.title'],
      DICT_EN['chrome.export'],
    ]);
    view.unmount();
  });

  it('tab / 工作台窗口的工具栏也一直完整', async () => {
    makeFetch();
    const resize = stubPanelWidth();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await flush(() => { resize.resize(340); });
    expect(part(view, 'table-settings-button')).not.toBeUndefined();
    expect(part(view, 'columns-button')).not.toBeUndefined();
    view.unmount();
  });
});

describe('表格样式契约', () => {
  it('数字被裁时不用省略号;视口可横向滚动', () => {
    for (const rule of WATCHLIST_CSS.match(/\.dsh-invest-watchlist-grid[^{]*\{[^}]*\}/g) ?? []) {
      expect(rule).not.toContain('ellipsis');
    }
    expect(WATCHLIST_CSS).not.toMatch(/\.dsh-invest-watchlist-table\s*\{[^}]*overflow:\s*hidden/);
    expect(WATCHLIST_CSS).toContain('white-space: nowrap');
  });

  it('吸附底色取自面板自己的 --wl-bg,不引宿主没声明的令牌', () => {
    expect(WATCHLIST_CSS).toMatch(/--wl-surface:\s*var\(--wl-bg\)\s*;/);
    expect(WATCHLIST_CSS).not.toMatch(/--wl-surface:[^;]*--dsw-alias-bg-elevated/);
    // 宿主的 elevated 令牌并没有声明过,引它只会落到写死的深色 fallback。
    expect(WATCHLIST_CSS).not.toContain('--dsw-alias-bg-elevated');
  });

  it('柔和底色用宿主声明过的 --dsw-alias-bg-layer-1(带半透明 fallback)', () => {
    expect(WATCHLIST_CSS).toContain('--wl-bg-soft: var(--dsw-alias-bg-layer-1,');
    expect(WATCHLIST_CSS).toContain('--wl-bg-soft: var(--dsw-alias-bg-layer-1, rgba(128, 128, 128, 0.06))');
    expect(WATCHLIST_CSS).not.toMatch(/--wl-bg-soft:[^;]*--dsw-alias-bg-elevated/);
  });

  it('行 hover 用半透明染色,深浅主题都看得见', () => {
    expect(WATCHLIST_CSS).toContain('--wl-bg-hover: var(--dsw-alias-interactive-bg-hover,');
  });

  it('工具栏 32px 不换行;图标按钮 28×28;状态行单行省略;空详情 28px', () => {
    // 触屏档在样式表末尾另有一条换行规则(40px 目标放不下);这里只钉桌面那一块。
    const desktop = WATCHLIST_CSS.slice(0, WATCHLIST_CSS.indexOf('@media (pointer: coarse)'));
    const toolbarBlocks = [...desktop.matchAll(/(?:^|\n)\.dsh-invest-watchlist-toolbar \{([^}]*)\}/g)]
      .map((match) => match[1] ?? '');
    // 曾经有过一块没人用的旧规则(位置更靠后),它靠级联把新规则整条盖掉了。
    expect(toolbarBlocks).toHaveLength(1);
    expect(toolbarBlocks[0]).toContain('flex-wrap: nowrap');
    expect(toolbarBlocks[0]).toContain('height: 32px');
    for (const block of toolbarBlocks) {
      expect(block).not.toContain('flex-wrap: wrap');
      expect(block).not.toContain('margin-left: auto');
    }
    expect(desktop).toMatch(/\.dsh-invest-watchlist-icon-button \{[^}]*width: 28px/);
    expect(desktop).toMatch(/\.dsh-invest-watchlist-icon-button \{[^}]*height: 28px/);
    expect(WATCHLIST_CSS).toMatch(/\.dsh-invest-watchlist-meta \{[^}]*white-space: nowrap/);
    expect(WATCHLIST_CSS).toMatch(/\.dsh-invest-watchlist-meta \{[^}]*text-overflow: ellipsis/);
  });

  it('分组栏与分组下拉由同一个容器查询(559px)决定,不会同时出现', () => {
    const block = WATCHLIST_CSS.slice(WATCHLIST_CSS.indexOf('@container (max-width: 559px)'));
    expect(block).toMatch(/\.dsh-invest-watchlist-sidebar \{\s*display: none/);
    expect(block).toMatch(/\.dsh-invest-watchlist-group-select \{\s*display: block/);
    expect(WATCHLIST_CSS).toMatch(/\.dsh-invest-watchlist-group-select \{[^}]*display: none/);
  });

  it('工具栏的真实级联是不换行、不右对齐(jsdom 计算样式)', async () => {
    makeFetch();
    // 把产物样式真的挂进文档:重复块/被覆盖的声明在这里才会露出来。
    injectStyles();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    const computed = getComputedStyle(part(view, 'watchlist-toolbar') as HTMLElement);
    expect(computed.flexWrap).toBe('nowrap');
    expect(computed.marginLeft).toBe('0px');
    expect(computed.height).toBe('32px');
    view.unmount();
  });

  it('所有可点控件都有键盘焦点环', () => {
    expect(WATCHLIST_CSS).toContain(':focus-visible');
    expect(WATCHLIST_CSS).toMatch(/:focus-visible[^{]*\{[^}]*outline: 2px solid var\(--wl-accent\)/);
  });

  it('列弹层 ~220px、一行一列;排序控件与样式都已删除', () => {
    expect(WATCHLIST_CSS).toMatch(/\.dsh-invest-watchlist-columns \{[^}]*width: 220px/);
    expect(WATCHLIST_CSS).toMatch(/\.dsh-invest-watchlist-check \{[^}]*grid-template-columns: 16px minmax\(0, 1fr\) 48px 24px 24px/);
    expect(WATCHLIST_CSS).not.toContain('.dsh-invest-watchlist-columns-sort');
    expect(WATCHLIST_CSS).not.toContain('.dsh-invest-watchlist-sort-select');
  });

  it('窄于 400px 时 placeholder 让位给搜索图标;下拉收窄', () => {
    const block = WATCHLIST_CSS.slice(WATCHLIST_CSS.indexOf('@container (max-width: 399px)'));
    expect(block).toMatch(/\.dsh-invest-watchlist-search-icon \{\s*display: inline-flex/);
    expect(block).toMatch(/::placeholder \{\s*color: transparent/);
    expect(block).not.toContain('.is-chrome');
  });

  it('工具栏不再有折叠态:没有 is-toolbar-compact / is-chrome 的隐藏规则', () => {
    expect(WATCHLIST_CSS).not.toContain('is-toolbar-compact');
    expect(WATCHLIST_CSS).not.toContain('is-toolbar-tiny');
    expect(WATCHLIST_CSS).not.toContain('.is-chrome');
  });

  it('横向滚动条可达但不吃行高(thin / 9px)', () => {
    expect(WATCHLIST_CSS).toMatch(/\.dsh-invest-watchlist-table \{[^}]*scrollbar-width: thin/);
    expect(WATCHLIST_CSS).toMatch(/\.dsh-invest-watchlist-table::-webkit-scrollbar \{[^}]*height: 9px/);
  });

  it('移除确认是面板内的一层 role=dialog(不是原生 confirm)', () => {
    expect(WATCHLIST_CSS).toMatch(/\.dsh-invest-watchlist-confirm \{[^}]*position: absolute/);
    expect(WATCHLIST_CSS).toMatch(/\.dsh-invest-watchlist-confirm \{[^}]*inset: 0/);
    // 破坏性按钮用 error 令牌,不是 --wl-up:后者在 intl 配色里是绿色。
    expect(WATCHLIST_CSS).toMatch(/\.dsh-invest-watchlist-button\.is-danger \{[^}]*color: var\(--dsw-alias-state-error-primary, #f6465d\)/);
    expect(WATCHLIST_CSS).toMatch(/\.dsh-invest-watchlist-button\.is-danger \{[^}]*border-color: var\(--dsw-alias-state-error-primary, #f6465d\)/);
    expect(WATCHLIST_CSS).not.toMatch(/\.dsh-invest-watchlist-button\.is-danger \{[^}]*var\(--wl-up\)/);
  });
});


describe('批量加入', () => {
  it('窄屏且有页面栈时压 symbol-search 页,不挂弹窗', async () => {
    makeFetch();
    const open = vi.fn(() => 'page:1');
    const pages = {
      open,
      hasSeat: () => true,
      seat: () => 'tab',
      subscribe: () => () => undefined,
      stack: () => [],
      top: () => undefined,
      back: () => false,
      closeAll: () => undefined,
      register: () => () => undefined,
      registration: () => undefined,
      retainSeat: () => () => undefined,
      setSeat: () => undefined,
    } as unknown as InvestPagesApi;
    const descriptor = Object.getOwnPropertyDescriptor(window, 'innerWidth');
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    try {
      const { view } = render({ pages });
      await flush(async () => { await Promise.resolve(); });
      await click(part(view, 'batch-add-button'));
      expect(open).toHaveBeenCalledWith(expect.objectContaining({ kind: SYMBOL_SEARCH_PAGE_KIND }));
      expect(document.querySelector('[data-testid="batch-dialog"]')).toBeNull();
      view.unmount();
    } finally {
      if (descriptor === undefined) delete (window as { innerWidth?: number }).innerWidth;
      else Object.defineProperty(window, 'innerWidth', descriptor);
    }
  });

  it('手动输入 tencent:600519 直接加入当前分组', async () => {
    const fake = makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await click(part(view, 'batch-add-button'));
    await flush(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    const input = document.querySelector('[data-testid="batch-manual-input"]');
    expect(input).not.toBeNull();
    await typeInto(input!, 'tencent:600519');
    await click(document.querySelector('[data-testid="batch-manual-add"]'));
    await flush(async () => { await Promise.resolve(); });
    const put = fake.calls.find((call) => call.method === 'PUT');
    expect(put?.body).toMatchObject({
      ops: [{ kind: 'add', items: [{ venue: 'tencent', ticker: '600519', groupId: 'g1' }] }],
    });
    // 弹窗不关:用户可以接着加下一只。
    expect(document.querySelector('[data-testid="batch-dialog"]')).not.toBeNull();
    view.unmount();
  });

  it('手动输入的行在目录里取名字与市场键,一起写入', async () => {
    const fake = makeFetch(undefined, {
      catalog: {
        search: () => ({
          ok: true,
          q: '600519',
          limit: 8,
          total: 1,
          rows: [{ venue: 'tencent', ticker: '600519', market: 'stock', name: '贵州茅台' }],
        }),
      },
    });
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await click(part(view, 'batch-add-button'));
    await flush(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    await typeInto(document.querySelector('[data-testid="batch-manual-input"]')!, 'tencent:600519');
    await click(document.querySelector('[data-testid="batch-manual-add"]'));
    await flush(async () => { await Promise.resolve(); });
    const put = fake.calls.find((call) => call.method === 'PUT');
    expect(put?.body).toMatchObject({
      ops: [{
        kind: 'add',
        items: [{
          venue: 'tencent',
          ticker: '600519',
          market: 'stock',
          name: '贵州茅台',
          groupId: 'g1',
        }],
      }],
    });
    view.unmount();
  });

  it('手动输入查不到目录时照常加入,只带 venue/ticker', async () => {
    const fake = makeFetch(undefined, {
      catalog: {
        search: () => ({ ok: true, q: '600519', limit: 8, total: 0, rows: [] }),
      },
    });
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await click(part(view, 'batch-add-button'));
    await flush(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    await typeInto(document.querySelector('[data-testid="batch-manual-input"]')!, 'tencent:600519');
    await click(document.querySelector('[data-testid="batch-manual-add"]'));
    await flush(async () => { await Promise.resolve(); });
    const put = fake.calls.find((call) => call.method === 'PUT');
    expect(put?.body).toMatchObject({
      ops: [{ kind: 'add', items: [{ venue: 'tencent', ticker: '600519', groupId: 'g1' }] }],
    });
    view.unmount();
  });

  it('裸 A 股代码被拒绝:不再猜一个默认交易所', async () => {
    const fake = makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await click(part(view, 'batch-add-button'));
    await flush(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    await typeInto(document.querySelector('[data-testid="batch-manual-input"]')!, '600519');
    await click(document.querySelector('[data-testid="batch-manual-add"]'));
    await flush(async () => { await Promise.resolve(); });
    expect(fake.calls.find((call) => call.method === 'PUT')).toBeUndefined();
    expect(document.querySelector('.dsh-invest-watchlist-add-manual-error')?.textContent)
      .toBe(DICT_EN['add.manualInvalid']);
    view.unmount();
  });

  it('手动输入未知交易所:原因里带出那个 venue', async () => {
    const fake = makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await click(part(view, 'batch-add-button'));
    await flush(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    await typeInto(document.querySelector('[data-testid="batch-manual-input"]')!, 'nasdaq:aapl');
    await click(document.querySelector('[data-testid="batch-manual-add"]'));
    await flush(async () => { await Promise.resolve(); });
    expect(fake.calls.find((call) => call.method === 'PUT')).toBeUndefined();
    expect(document.querySelector('.dsh-invest-watchlist-add-manual-error')?.textContent)
      .toBe(interpolate(DICT_EN['add.manualUnknownVenue'], { venue: 'nasdaq' }));
    view.unmount();
  });

  it('读 /sources 失败:加标的弹窗给可重试错误,而不是永远转圈', async () => {
    // 重试成功后行来自宿主目录索引（逐源 /symbols 已下线）。
    makeFetch(baseDocument(), { failSourcesOnce: true, catalog: {} });
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await click(part(view, 'batch-add-button'));
    await flush(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    const failed = document.querySelector('[data-testid="add-sources-unavailable"]');
    expect(failed).not.toBeNull();
    expect(failed?.textContent).toContain(DICT_EN['add.sourcesReadFailed']);

    const retry = failed?.querySelector('button') as HTMLButtonElement;
    await flush(async () => { retry.click(); await Promise.resolve(); });
    // 源回来后要再走一遍目录初始化，查询词还有 200ms 去抖。
    await flush(async () => { await new Promise((resolve) => { setTimeout(resolve, 500); }); });
    expect(document.querySelector('[data-testid="add-sources-unavailable"]')).toBeNull();
    expect(document.querySelectorAll('.dsh-invest-watchlist-add-row').length).toBeGreaterThan(0);
    view.unmount();
  });

  it('数据源为空时手动输入给可重试提示,不猜交易所', async () => {
    const fake = makeFetch(baseDocument(), { sources: [] });
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await click(part(view, 'batch-add-button'));
    await flush(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    await typeInto(document.querySelector('[data-testid="batch-manual-input"]')!, 'tencent:600519');
    await click(document.querySelector('[data-testid="batch-manual-add"]'));
    await flush(async () => { await Promise.resolve(); });
    expect(fake.calls.find((call) => call.method === 'PUT')).toBeUndefined();
    expect(document.querySelector('.dsh-invest-watchlist-add-manual-error')?.textContent)
      .toBe(DICT_EN['add.manualSources']);
    view.unmount();
  });

  it('数据源注册表为空时,多选器是空态并可重试', async () => {
    makeFetch(baseDocument(), { sources: [] });
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await click(part(view, 'batch-add-button'));
    await flush(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    const empty = document.querySelector('[data-testid="add-no-sources"]');
    expect(empty).not.toBeNull();
    expect(empty?.textContent).toContain(DICT_EN['symbolSearch.noSources']);
    // 不再画任何写死的候选行。
    expect(document.querySelectorAll('.dsh-invest-watchlist-add-row')).toHaveLength(0);
    view.unmount();
  });

  it('detail-only / 无目录源不进预热队列，也不再逐源枚举', async () => {
    const fake = makeFetch(baseDocument(), {
      sources: [
        { id: 'coindesk', label: { zh: 'CoinDesk', en: 'CoinDesk' }, assetClass: 'crypto' },
        { id: 'coinm', label: { zh: 'COIN-M', en: 'COIN-M' }, assetClass: 'crypto', venue: { capabilities: { enumerate: false } } },
        { id: 'binance', label: { zh: '币安', en: 'Binance' }, assetClass: 'crypto', venue: ENUMERABLE },
      ],
      catalog: {},
    });
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await click(part(view, 'batch-add-button'));
    await flush(async () => { await new Promise((resolve) => { setTimeout(resolve, 800); }); });
    const urls = fake.calls.map((call) => call.url);
    // 只有声明可枚举的源进预热；detail-only 的源既不预热也不逐源枚举。
    const warm = fake.calls.find((call) => call.method === 'POST' && call.url.includes('/catalog/warm'));
    expect(warm?.url).toBe('/dsh-invest/catalog/warm?venues=binance');
    expect(urls.some((url) => /\/data\/[^/]+\/symbols/.test(url))).toBe(false);
    view.unmount();
  });

  it('有目录索引时:一条 search 出结果,不再逐源 /symbols;warm 先只排主源', async () => {
    const fake = makeFetch(baseDocument(), {
      sources: [
        { id: 'coinbase', label: { zh: 'Coinbase', en: 'Coinbase' }, assetClass: 'crypto', marketType: 'spot', order: 1, venue: ENUMERABLE },
        { id: 'binance', label: { zh: '币安', en: 'Binance' }, assetClass: 'crypto', marketType: 'spot', order: 0, venue: ENUMERABLE },
        { id: 'tencent', label: { zh: 'A股', en: 'A-shares' }, assetClass: 'equity', marketType: 'spot', order: 10, venue: ENUMERABLE },
      ],
      catalog: {
        search: (q) => ({
          ok: true, q, limit: 800, total: 2,
          rows: [
            { venue: 'binance', market: 'spot', ticker: 'BTCUSDT', description: 'BTC / USDT', base: 'BTC', quote: 'USDT' },
            { venue: 'coinbase', market: 'spot', ticker: 'BTC/USDT', description: 'BTC / USDT', base: 'BTC', quote: 'USDT' },
          ],
          warming: { running: false, total: 3, done: 3, failed: 0, pending: 0, active: 0 },
        }),
      },
    });
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await click(part(view, 'batch-add-button'));
    await flush(async () => { await new Promise((resolve) => { setTimeout(resolve, 800); }); });
    const urls = fake.calls.map((call) => call.url);
    expect(urls.some((url) => url.includes('/dsh-invest/data/binance/symbols'))).toBe(false);
    expect(urls.some((url) => url.includes('/dsh-invest/data/coinbase/symbols'))).toBe(false);
    expect(urls.some((url) => url.includes('/dsh-invest/catalog/search'))).toBe(true);
    const warm = fake.calls.find((call) => call.method === 'POST' && call.url.includes('/catalog/warm'));
    expect(warm?.url).toBe('/dsh-invest/catalog/warm?venues=binance%2Ccoinbase%2Ctencent');
    const rows = [...document.querySelectorAll('.dsh-invest-watchlist-add-row')];
    expect(rows).toHaveLength(1);
    expect(rows[0]?.textContent).toContain('Binance');
    await click(rows[0]?.querySelector('input[type="checkbox"]'));
    await click(document.querySelector('[data-testid="batch-submit"]'));
    await flush(async () => { await Promise.resolve(); });
    const put = fake.calls.find((call) => call.method === 'PUT');
    expect(put?.body).toMatchObject({
      ops: [{ kind: 'add', items: [{ venue: 'binance', ticker: 'BTCUSDT', market: 'spot', groupId: 'g1' }] }],
    });
    view.unmount();
  });

  it('索引模式:首屏只预热主源,主源排完自动补长尾源(不必等用户搜索)', async () => {
    const sources = Array.from({ length: 21 }, (_, index) => ({
      id: `s${String(index).padStart(2, '0')}`,
      label: { zh: `源${index}`, en: `Source ${index}` },
      assetClass: 'crypto',
      marketType: 'spot',
      order: index,
      venue: ENUMERABLE,
    }));
    const fake = makeFetch(baseDocument(), {
      sources,
      catalog: {
        warm: { running: false, total: 0, done: 0, failed: 0, pending: 0, active: 0 },
        search: (q) => ({
          ok: true, q, limit: 500, total: 1,
          rows: [{ venue: 's00', market: 'spot', ticker: 'BTCUSDT', description: 'BTC / USDT', base: 'BTC', quote: 'USDT' }],
          warming: { running: false, total: 0, done: 0, failed: 0, pending: 0, active: 0 },
        }),
      },
    });
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await click(part(view, 'batch-add-button'));
    await flush(async () => { await new Promise((resolve) => { setTimeout(resolve, 500); }); });
    const calls = fake.calls.filter((call) => call.method === 'POST' && call.url.includes('/catalog/warm'));
    // 第一次只排主源;主源这一轮已排完(running:false),长尾随即自动补上。
    expect(calls).toHaveLength(2);
    expect(calls[0]?.url).not.toContain('s20');
    expect(calls[0]?.url.split('venues=')[1]?.split('%2C')).toHaveLength(20);
    expect(calls[1]?.url.split('venues=')[1]?.split('%2C')).toEqual(['s20']);

    // 已经在补了,输入不再重复排一次。
    await typeInto(document.querySelector('[data-testid="batch-input"]')!, 'BTCUSDT');
    await flush(async () => { await new Promise((resolve) => { setTimeout(resolve, 500); }); });
    expect(fake.calls.filter((call) => call.method === 'POST' && call.url.includes('/catalog/warm'))).toHaveLength(2);
    view.unmount();
  });

  it('浏览列表:只画视口附近的行,滚到末尾再按偏移预取下一页', async () => {
    const rows = Array.from({ length: 700 }, (_, index) => ({
      venue: 'binance',
      market: 'spot',
      ticker: `C${String(index).padStart(4, '0')}USDT`,
      description: `C${String(index).padStart(4, '0')} / USDT`,
      base: `C${String(index).padStart(4, '0')}`,
      quote: 'USDT',
    }));
    const fake = makeFetch(baseDocument(), {
      catalog: {
        search: (q, offset) => ({
          ok: true, q, limit: 500, total: rows.length,
          rows: rows.slice(offset, offset + 500),
          warming: { running: false, total: 0, done: 0, failed: 0, pending: 0, active: 0 },
        }),
      },
    });
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await click(part(view, 'batch-add-button'));
    await flush(async () => { await new Promise((resolve) => { setTimeout(resolve, 500); }); });
    const list = document.querySelector('[data-testid="add-list"]') as HTMLElement;
    const rowsNow = (): number => document.querySelectorAll('.dsh-invest-watchlist-add-row').length;
    const rowTexts = (): string[] => [...document.querySelectorAll('.dsh-invest-watchlist-add-row')]
      .map((one) => one.textContent ?? '');
    // 首屏只取 120 行,画的是一屏的量(jsdom 没有布局,按兜底 40 行)。
    expect(rowsNow()).toBe(40);
    expect(fake.calls.filter((call) => call.url.includes('/catalog/search'))[0]?.url)
      .toBe('/dsh-invest/catalog/search?q=&limit=120');

    /*
     * jsdom 没有布局:把列表与行块的位置补成真实浏览器里的关系 —— 行块在滚动内容
     * 顶部下方 30px,视口 600px。行块顶边随滚动上移,滚动距离与它相消。
     */
    Object.defineProperty(list, 'clientHeight', { configurable: true, value: 600 });
    const rowsBox = list.querySelector('.dsh-invest-watchlist-add-rows') as HTMLElement;
    const rect = (top: number): DOMRect => ({
      top, bottom: top, left: 0, right: 0, width: 0, height: 0, x: 0, y: top, toJSON: () => ({}),
    }) as DOMRect;
    Object.defineProperty(list, 'getBoundingClientRect', { configurable: true, value: () => rect(0) });
    Object.defineProperty(rowsBox, 'getBoundingClientRect', {
      configurable: true,
      value: () => rect(30 - list.scrollTop),
    });

    // 滚到 1500px:窗口跟着走,只画视口附近那一段;已加载的行还够,不该再发请求。
    list.scrollTop = 1_500;
    await flush(() => { list.dispatchEvent(new Event('scroll')); });
    expect(rowsNow()).toBeGreaterThan(10);
    expect(rowsNow()).toBeLessThan(40);
    expect(rowTexts()[0]).not.toContain('C0000');

    // 滚到已加载行数的末尾:预取下一页,偏移是上一页真正返回的行数。
    Object.defineProperty(list, 'scrollHeight', { configurable: true, value: 120 * 58 + 30 });
    list.scrollTop = 120 * 58 + 30 - 600;
    await flush(async () => {
      list.dispatchEvent(new Event('scroll'));
      await new Promise((resolve) => { setTimeout(resolve, 50); });
    });
    const searches = fake.calls.filter((call) => call.url.includes('/catalog/search'));
    expect(searches.some((call) => call.url.includes('offset=500'))).toBe(true);
    view.unmount();
  });

  it('切换资产类别 tab:服务端按源子集重新分页,名称跟着索引里的 description 走', async () => {
    const cryptoRow = {
      venue: 'binance', market: 'spot', ticker: 'BTCUSDT', description: 'BTC / USDT', base: 'BTC', quote: 'USDT',
    };
    const stockRow = {
      venue: 'tencent', market: 'stock', ticker: '600519', description: '贵州茅台', base: '600519', quote: '',
    };
    const fake = makeFetch(baseDocument(), {
      sources: [
        { id: 'binance', label: { zh: '币安', en: 'Binance' }, assetClass: 'crypto', marketType: 'spot', order: 0, venue: ENUMERABLE },
        { id: 'tencent', label: { zh: '腾讯', en: 'Tencent' }, assetClass: 'equity', marketType: 'stock', order: 1, venue: ENUMERABLE },
      ],
      catalog: {
        search: (q, offset, venues) => {
          const scoped = venues === undefined
            ? [cryptoRow, stockRow]
            : venues.includes('tencent') ? [stockRow] : venues.length === 0 ? [] : [cryptoRow];
          return {
            ok: true, q, limit: 500, total: scoped.length,
            rows: scoped.slice(offset, offset + 500),
            warming: { running: false, total: 0, done: 0, failed: 0, pending: 0, active: 0 },
          };
        },
      },
    });
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await click(part(view, 'batch-add-button'));
    await flush(async () => { await new Promise((resolve) => { setTimeout(resolve, 500); }); });
    const searches = (): string[] => fake.calls
      .map((call) => call.url)
      .filter((url) => url.includes('/dsh-invest/catalog/search'));
    // 「全部」不发送 venues 过滤。
    expect(searches()[0]).not.toContain('venues=');
    expect(document.querySelectorAll('.dsh-invest-watchlist-add-row')).toHaveLength(2);

    // 右侧 venue 单选:只把选中的源下推给目录搜索。
    const venueSelect = document.querySelector('select.dsh-invest-watchlist-add-market') as HTMLSelectElement;
    expect(venueSelect).not.toBeNull();
    const tencentOption = [...venueSelect.options].find((option) => option.value === 'tencent');
    expect(tencentOption).toBeDefined();
    venueSelect.value = 'tencent';
    await flush(() => { venueSelect.dispatchEvent(new Event('change', { bubbles: true })); });
    await flush(async () => { await new Promise((resolve) => { setTimeout(resolve, 500); }); });
    expect(searches().some((url) => url.includes('venues=tencent'))).toBe(true);
    expect(document.querySelectorAll('.dsh-invest-watchlist-add-row')).toHaveLength(1);

    // 回到 All:恢复全部源。
    venueSelect.value = 'all';
    await flush(() => { venueSelect.dispatchEvent(new Event('change', { bubbles: true })); });
    await flush(async () => { await new Promise((resolve) => { setTimeout(resolve, 500); }); });
    expect(document.querySelectorAll('.dsh-invest-watchlist-add-row')).toHaveLength(2);

    // 切到「A 股」:请求带 venues=tencent(而不是在已加载的两行里筛)。
    const stockTab = [...document.querySelectorAll('.dsh-invest-watchlist-add-tab')]
      .find((one) => (one.textContent ?? '') === DICT_EN['add.market.cn']);
    expect(stockTab).toBeDefined();
    await click(stockTab);
    await flush(async () => { await new Promise((resolve) => { setTimeout(resolve, 500); }); });
    expect(searches().some((url) => url.includes('venues=tencent'))).toBe(true);
    const rows = [...document.querySelectorAll('.dsh-invest-watchlist-add-row')];
    expect(rows).toHaveLength(1);
    expect(rows[0]?.textContent).toContain('600519');
    // 索引行的 description 就是名称:第二行不再只剩代码。
    expect(rows[0]?.textContent).toContain('贵州茅台');
    // 缺省图标显示类别(A 股 = A),不是代码首字。
    const mark = rows[0]?.querySelector('.dsh-invest-watchlist-asset-icon');
    expect(mark?.textContent).toBe('A');
    expect(mark?.classList.contains('mark-a-share')).toBe(true);
    // 股票行优先显示名称,代码退到副行。
    expect(rows[0]?.querySelector('.dsh-invest-watchlist-add-name strong')?.textContent).toBe('贵州茅台');
    expect(rows[0]?.querySelector('.dsh-invest-watchlist-add-name small')?.textContent).toContain('600519');

    // tab 由源打平生成:All / A 股 / 加密;没有源的类别不画空 tab。
    const tabLabels = [...document.querySelectorAll('.dsh-invest-watchlist-add-tab')]
      .map((one) => (one.textContent ?? '').trim());
    expect(tabLabels).toEqual([
      DICT_EN['add.tabAll'],
      DICT_EN['add.market.cn'],
      DICT_EN['add.market.crypto'],
    ]);
    view.unmount();
  });

  it('预测多市场事件:outcome 用市场问题里的候选名,不重复 Yes', async () => {
    const rows = [
      {
        venue: 'polymarket', market: 'prediction', ticker: 'market-alice', base: 'market-alice',
        description: 'Will Alice win the 2026 World Chess Championship? · Yes',
        eventId: 'chess', eventTitle: '2026 World Chess Championship: Winner', outcomeIndex: 0, price: 0.13,
      },
      {
        venue: 'polymarket', market: 'prediction', ticker: 'market-bob', base: 'market-bob',
        description: 'Will Bob win the 2026 World Chess Championship? · Yes',
        eventId: 'chess', eventTitle: '2026 World Chess Championship: Winner', outcomeIndex: 0, price: 0.88,
      },
    ];
    const fake = makeFetch(baseDocument(), {
      sources: [
        { id: 'polymarket', label: { zh: 'Polymarket', en: 'Polymarket' }, assetClass: 'prediction', marketType: 'future', order: 0, venue: ENUMERABLE },
      ],
      catalog: {
        search: (q, offset) => ({
          ok: true, q, limit: 500, total: rows.length,
          rows: rows.slice(offset, offset + 500),
          warming: { running: false, total: 0, done: 0, failed: 0, pending: 0, active: 0 },
        }),
      },
    });
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await click(part(view, 'batch-add-button'));
    await flush(async () => { await new Promise((resolve) => { setTimeout(resolve, 500); }); });

    const events = [...document.querySelectorAll('.dsh-invest-watchlist-add-row')];
    expect(events).toHaveLength(1);
    await click(events[0]);
    const outcomes = [...document.querySelectorAll('.dsh-invest-watchlist-add-venue')];
    expect(outcomes).toHaveLength(2);
    expect(outcomes[0]?.textContent).toContain('Alice');
    expect(outcomes[0]?.textContent).toContain('0.13');
    expect(outcomes[1]?.textContent).toContain('Bob');
    expect(outcomes[1]?.textContent).toContain('0.88');
    expect(outcomes[0]?.textContent).not.toContain('Yes');
    view.unmount();
  });

  it('同一股票的前缀/后缀/前导零代码折成一行', async () => {
    const rows = [
      { venue: 'hk', market: 'hk', ticker: 'hk09988', base: 'hk09988', description: '阿里巴巴-W' },
      { venue: 'eastmoney-hk', market: 'hk', ticker: '09988', base: '09988', description: '阿里巴巴-W' },
      { venue: 'futu.hk', market: 'hk', ticker: '09988.HK', base: '09988.HK', description: '阿里巴巴-W' },
      { venue: 'yahoo.hk', market: 'hk', ticker: '9988.HK', base: '9988.HK', description: '阿里巴巴-W' },
      { venue: 'eastmoney-hk', market: 'hk', ticker: '00005', base: '00005', description: '汇丰控股' },
      { venue: 'futu.hk', market: 'hk', ticker: '00005.HK', base: '00005.HK', description: '汇丰控股' },
      { venue: 'yahoo.hk', market: 'hk', ticker: '0005.HK', base: '0005.HK', description: '汇丰控股' },
      { venue: 'tencent', market: 'cn', ticker: '000002', base: '000002', description: '万科A' },
      { venue: 'yahoo.cn', market: 'cn', ticker: '000002.SZ', base: '000002.SZ', description: '万科A' },
    ];
    const fake = makeFetch(baseDocument(), {
      sources: [
        { id: 'hk', label: { zh: '港股', en: 'HK stocks' }, assetClass: 'equity', order: 0, venue: ENUMERABLE },
        { id: 'eastmoney-hk', label: { zh: '东方财富港股', en: 'Eastmoney HK' }, assetClass: 'equity', order: 1, venue: ENUMERABLE },
        { id: 'futu.hk', label: { zh: 'Futu港股', en: 'Futu HK' }, assetClass: 'equity', order: 2, venue: ENUMERABLE },
        { id: 'yahoo.hk', label: { zh: 'Yahoo港股', en: 'Yahoo HK' }, assetClass: 'equity', order: 3, venue: ENUMERABLE },
        { id: 'tencent', label: { zh: '腾讯行情', en: 'Tencent' }, assetClass: 'equity', aliases: ['SSE', 'SZSE', 'BSE'], order: 4, venue: ENUMERABLE },
        { id: 'yahoo.cn', label: { zh: 'Yahoo A股', en: 'Yahoo A-shares' }, assetClass: 'equity', order: 5, venue: ENUMERABLE },
      ],
      catalog: {
        search: (q, offset) => ({
          ok: true, q, limit: 500, total: rows.length,
          rows: rows.slice(offset, offset + 500),
          warming: { running: false, total: 0, done: 0, failed: 0, pending: 0, active: 0 },
        }),
      },
    });
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await click(part(view, 'batch-add-button'));
    await flush(async () => { await new Promise((resolve) => { setTimeout(resolve, 500); }); });

    const list = [...document.querySelectorAll('.dsh-invest-watchlist-add-row')];
    expect(list).toHaveLength(3);
    const byName = (name: string): Element | undefined => list.find((row) =>
      (row.querySelector('.dsh-invest-watchlist-add-name strong')?.textContent ?? '') === name);
    expect(byName('阿里巴巴-W')?.textContent).toContain('4 venues');
    expect(byName('汇丰控股')?.textContent).toContain('3 venues');
    expect(byName('万科A')?.textContent).toContain('2 venues');
    view.unmount();
  });

  it('预测市场按 event 聚合:一行一个事件,右侧列出 multi outcome', async () => {
    const predictionRows = [
      {
        venue: 'polymarket', market: 'prediction', ticker: 'will-x-win', base: 'will-x-win',
        description: 'Will X win? · Yes', eventId: 'e1', eventTitle: 'Will X win?', outcomeIndex: 0, price: 0.62,
      },
      {
        venue: 'polymarket', market: 'prediction', ticker: 'will-x-win.1', base: 'will-x-win.1',
        description: 'Will X win? · No', eventId: 'e1', eventTitle: 'Will X win?', outcomeIndex: 1, price: 0.38,
      },
    ];
    const fake = makeFetch(baseDocument(), {
      sources: [
        { id: 'polymarket', label: { zh: 'Polymarket', en: 'Polymarket' }, assetClass: 'prediction', marketType: 'future', order: 0, venue: ENUMERABLE },
      ],
      catalog: {
        search: (q, offset) => ({
          ok: true, q, limit: 500, total: predictionRows.length,
          rows: predictionRows.slice(offset, offset + 500),
          warming: { running: false, total: 0, done: 0, failed: 0, pending: 0, active: 0 },
        }),
      },
    });
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await click(part(view, 'batch-add-button'));
    await flush(async () => { await new Promise((resolve) => { setTimeout(resolve, 500); }); });

    const events = [...document.querySelectorAll('.dsh-invest-watchlist-add-row')];
    expect(events).toHaveLength(1);
    expect(events[0]?.querySelector('.dsh-invest-watchlist-add-name strong')?.textContent)
      .toBe('Will X win?');
    expect(events[0]?.textContent).toContain('2 outcomes');

    const outcomes = [...document.querySelectorAll('.dsh-invest-watchlist-add-venue')];
    expect(outcomes).toHaveLength(2);
    expect(outcomes[0]?.textContent).toContain('Yes');
    expect(outcomes[0]?.textContent).toContain('0.62');
    expect(outcomes[1]?.textContent).toContain('No');
    expect(outcomes[1]?.textContent).toContain('0.38');
    view.unmount();
  });

  it('索引有源失败时:说清是哪个源,并能就地重试', async () => {
    let failures: Array<{ venue: string; message: string }> = [{ venue: 'zebpay', message: 'HTTP 403' }];
    const fake = makeFetch(baseDocument(), {
      catalog: {
        get warm() {
          return {
            running: false, total: 2, done: 1,
            failed: failures.length, pending: 0, active: 0,
            failures,
          };
        },
        search: (q) => ({
          ok: true, q, limit: 500, total: 1,
          rows: [{ venue: 'binance', market: 'spot', ticker: 'BTCUSDT', description: 'BTC / USDT', base: 'BTC', quote: 'USDT' }],
          warming: { running: false, total: 2, done: 1, failed: failures.length, pending: 0, active: 0, failures },
        }),
      },
    });
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await click(part(view, 'batch-add-button'));
    await flush(async () => { await new Promise((resolve) => { setTimeout(resolve, 500); }); });
    const notice = document.querySelector('[data-testid="add-index-failed"]');
    expect(notice).not.toBeNull();
    expect(notice?.textContent).toContain('zebpay');
    expect(notice?.textContent).toContain('1');

    // 点重试:只对失败的那个源再排一次(它们没成功过,不需要 force)。
    failures = [];
    await click(document.querySelector('[data-testid="add-index-retry"]'));
    await flush(async () => { await new Promise((resolve) => { setTimeout(resolve, 50); }); });
    const retryCalls = fake.calls.filter((call) => call.method === 'POST' && call.url.includes('/catalog/warm'));
    expect(retryCalls.at(-1)?.url).toBe('/dsh-invest/catalog/warm?venues=zebpay');
    // 成功的那一轮把失败列表清空 → 提示消失。
    expect(document.querySelector('[data-testid="add-index-failed"]')).toBeNull();
    view.unmount();
  });

  it('旧宿主不认识 offset:重复页当作到底,不要一直点没有反应的「加载更多」', async () => {
    const rows = [
      { venue: 'binance', market: 'spot', ticker: 'BTCUSDT', description: 'BTC / USDT', base: 'BTC', quote: 'USDT' },
      { venue: 'coinbase', market: 'spot', ticker: 'BTC/USDT', description: 'BTC / USDT', base: 'BTC', quote: 'USDT' },
    ];
    const fake = makeFetch(baseDocument(), {
      catalog: {
        // 旧宿主:忽略 offset,total 却报一个很大的数。
        search: (q) => ({
          ok: true, q, limit: 500, total: 100,
          rows,
          warming: { running: false, total: 0, done: 0, failed: 0, pending: 0, active: 0 },
        }),
      },
    });
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await click(part(view, 'batch-add-button'));
    await flush(async () => { await new Promise((resolve) => { setTimeout(resolve, 500); }); });
    expect(document.querySelectorAll('.dsh-invest-watchlist-add-row')).toHaveLength(1);
    // 列表撑不满一屏,自动加载会试着要第二页(offset=2);旧宿主回同一页 → 停下。
    await flush(async () => { await new Promise((resolve) => { setTimeout(resolve, 300); }); });
    const searches = fake.calls.filter((call) => call.url.includes('/catalog/search'));
    expect(searches.some((call) => call.url.includes('offset=2'))).toBe(true);
    expect(searches.some((call) => call.url.includes('offset=4'))).toBe(false);
    // 同一页回来 = 宿主没按偏移取:停下并给「已加载全部」,而不是继续要下一页。
    expect(document.querySelector('[data-testid="add-loaded-all"]')).not.toBeNull();
    expect(document.querySelectorAll('.dsh-invest-watchlist-add-row')).toHaveLength(1);
    expect(document.querySelector('[data-testid="add-load-more"]')).toBeNull();
    view.unmount();
  });

  it('浏览列表:索引预热完成时自动刷新已加载的页,不用关闭重开', async () => {
    let warming = { running: true, total: 2, done: 0, failed: 0, pending: 2, active: 0 };
    let indexRows = 1;
    let catalogRows = [
      { venue: 'binance', market: 'spot', ticker: 'AAAUSDT', description: 'AAA / USDT', base: 'AAA', quote: 'USDT' },
    ];
    makeFetch(baseDocument(), {
      catalog: {
        get status() {
          return {
            ok: true,
            index: { available: true, rows: indexRows, venues: [{ venue: 'binance', rows: indexRows, fetchedAt: 1 }] },
            warming,
          };
        },
        get warm() { return warming; },
        search: (q, offset) => ({
          ok: true, q, limit: 500, total: catalogRows.length,
          rows: catalogRows.slice(offset, offset + 500),
          warming,
        }),
      },
    });
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await click(part(view, 'batch-add-button'));
    await flush(async () => { await new Promise((resolve) => { setTimeout(resolve, 500); }); });
    expect(document.body.textContent).toContain('AAA');
    // 勾上这一行:后台刷新是「合并新行」,不能把用户的选择清掉。
    const firstCheck = document.querySelector('.dsh-invest-watchlist-add-row input[type="checkbox"]');
    await click(firstCheck);
    expect(document.querySelector('[data-testid="batch-submit"]')?.textContent).toContain('1');

    // 索引建完了,又长出一个标的:轮询应当自己把列表刷出来。
    catalogRows = [...catalogRows, {
      venue: 'binance', market: 'spot', ticker: 'BBBUSDT', description: 'BBB / USDT', base: 'BBB', quote: 'USDT',
    }];
    indexRows = 2;
    warming = { running: false, total: 2, done: 2, failed: 0, pending: 0, active: 0 };
    await flush(async () => {
      window.dispatchEvent(new CustomEvent('dsh-invest:catalog', { detail: { type: 'revision', revision: 2 } }));
      // 面板对 revision 做 400ms 尾沿去抖；等过这一段再断言。
      await new Promise((resolve) => { setTimeout(resolve, 500); });
    });
    expect(document.body.textContent).toContain('BBB');
    // 旧行还在、勾选还在:刷新只 diff 新增行,不重建列表。
    expect(document.body.textContent).toContain('AAA');
    expect(document.querySelectorAll('.dsh-invest-watchlist-add-row')).toHaveLength(2);
    expect(document.querySelector('[data-testid="batch-submit"]')?.textContent).toContain('1');
    view.unmount();
  });

  it('+ 打开多选器,一次 PUT 加入多个市场', async () => {
    // 行来自宿主目录索引：默认查询返回同一源的两只标的。
    const fake = makeFetch(baseDocument(), {
      catalog: {
        search: (q) => ({
          ok: true, q, limit: 800, total: 2,
          rows: [
            { venue: 'binance', market: 'spot', ticker: 'BTCUSDT', description: 'BTC / USDT', base: 'BTC', quote: 'USDT' },
            { venue: 'binance', market: 'spot', ticker: 'ETHUSDT', description: 'ETH / USDT', base: 'ETH', quote: 'USDT' },
          ],
          warming: { running: false, total: 1, done: 1, failed: 0, pending: 0, active: 0 },
        }),
      },
    });
    const { view, onNotify } = render();
    await flush(async () => { await Promise.resolve(); });
    await click(part(view, 'batch-add-button'));
    const dialog = document.querySelector('[data-testid="batch-dialog"]');
    expect(dialog).not.toBeNull();
    // 索引路径对查询词有 200ms 去抖。
    await flush(async () => { await new Promise((resolve) => { setTimeout(resolve, 400); }); });
    const rows = [...document.querySelectorAll('.dsh-invest-watchlist-add-row')];
    expect(rows.length).toBeGreaterThan(1);
    await click(rows[0]?.querySelector('input[type="checkbox"]'));
    await click(rows[1]?.querySelector('input[type="checkbox"]'));
    const submit = document.querySelector('[data-testid="batch-submit"]') as HTMLButtonElement;
    expect(submit.disabled).toBe(false);
    await click(submit);
    await flush(async () => { await Promise.resolve(); });
    const put = fake.calls.find((call) => call.method === 'PUT');
    expect(put?.body).toMatchObject({
      ops: [{
        kind: 'add',
        items: [
          { venue: 'binance', ticker: 'BTCUSDT', groupId: 'g1' },
          { venue: 'binance', ticker: 'ETHUSDT', groupId: 'g1' },
        ],
      }],
    });
    expect(onNotify).toHaveBeenCalledWith(expect.stringContaining('2'));
    expect(document.querySelector('[data-testid="batch-dialog"]')).toBeNull();
    view.unmount();
  });
});

describe('筛选菜单', () => {
  it('资产类别与交易所筛选真的改变行数', async () => {
    makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await click(part(view, 'filter-button'));
    expect(part(view, 'filter-menu')).not.toBeUndefined();
    // 选择不关菜单(多组筛选可以连着点),选中态由宿主的 selectedIds 画勾。
    await click(menuItemByText(view, 'filter-menu', DICT_EN['filter.stocks']));
    expect(view.query('[data-testid="rows"]')?.textContent).toBe('2');
    await click(menuItemByText(view, 'filter-menu', DICT_EN['filter.crypto']));
    expect(view.query('[data-testid="rows"]')?.textContent ?? '0').toBe('0');
    await click(menuItemByText(view, 'filter-menu', DICT_EN['filter.allAssets']));
    await click(menuItemByText(view, 'filter-menu', 'CN'));
    expect(view.query('[data-testid="rows"]')?.textContent).toBe('2');
    view.unmount();
  });
});

describe('表格设置', () => {
  it('弹层走宿主 Modal:卡片挂在 body 上,Esc 关闭', async () => {
    makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await click(part(view, 'table-settings-button'));
    const card = document.querySelector('.dsh-invest-watchlist-settings');
    expect(card?.getAttribute('role')).toBe('dialog');
    expect(card?.getAttribute('aria-modal')).toBe('true');
    expect(card?.getAttribute('aria-label')).toBe(DICT_EN['tableSettings.title']);
    // portal 到 body:不在挂载容器里,才不会被面板根的 container-type 限制成只盖住侧栏。
    expect(view.container.contains(card)).toBe(false);
    await flush(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(document.querySelector('[data-testid="table-settings"]')).toBeNull();
    view.unmount();
  });

  it('打开设置,切外观,并在工具栏开关后隐藏分组控件', async () => {
    makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await click(part(view, 'table-settings-button'));
    const dialog = document.querySelector('[data-testid="watchlist-surface"] .dsh-invest-watchlist-settings')
      ?? document.querySelector('.dsh-invest-watchlist-settings');
    expect(dialog).not.toBeNull();
    await click([...document.querySelectorAll('button')].find((one) => one.textContent === DICT_EN['tableSettings.hotbar']));
    // 工具栏控件现在是带顺序/拖动的行(键名就是 data-hotbar-key),不再是普通 toggle。
    const groupToggle = hotbarRow('group')?.querySelector('input');
    expect(groupToggle).not.toBeNull();
    await click(groupToggle);
    await click(document.querySelector('.dsh-invest-watchlist-settings-close'));
    expect(part(view, 'watchlist-surface')?.className).toContain('hotbar-no-group');
    view.unmount();
  });

  it('呈现选项真的交给 GridTable:外观开关写进 presentation,其余位按默认', async () => {
    makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    /** GridTable 拿到的呈现选项(替身把它原样打印出来)。 */
    const presentation = (): Record<string, boolean> => JSON.parse(
      part(view, 'presentation')?.textContent ?? 'null',
    ) as Record<string, boolean>;
    expect(presentation()).toEqual({ ...DEFAULT_GRID_PRESENTATION });

    await click(part(view, 'table-settings-button'));
    await click([...document.querySelectorAll('button')]
      .find((one) => one.textContent === DICT_EN['tableSettings.appearance']));
    const fullNames = [...document.querySelectorAll('.dsh-invest-watchlist-settings-toggle')]
      .find((row) => row.textContent?.includes(DICT_EN['tableSettings.fullNames']))
      ?.querySelector('input');
    expect(fullNames).not.toBeNull();
    await click(fullNames);
    await click(document.querySelector('.dsh-invest-watchlist-settings-close'));

    // fullNames 来自本地面板偏好,其余四位必须仍然按默认 —— 少传整个对象
    // 就会让 GridTable 掉回默认值,外观开关看起来生效、实际没有任何变化。
    expect(presentation()).toEqual({ ...DEFAULT_GRID_PRESENTATION, fullNames: false });
    view.unmount();
  });

  it('改一次偏好就落盘:卸载再挂载仍是改后的值', async () => {
    makeFetch();
    const first = render();
    await flush(async () => { await Promise.resolve(); });
    /** GridTable 拿到的呈现选项(替身把它原样打印出来)。 */
    const fullNames = (view: ReturnType<typeof mount>): boolean => (JSON.parse(
      part(view, 'presentation')?.textContent ?? 'null',
    ) as Record<string, boolean>)['fullNames'] ?? false;
    expect(fullNames(first.view)).toBe(true);

    await click(part(first.view, 'table-settings-button'));
    await click([...document.querySelectorAll('button')]
      .find((one) => one.textContent === DICT_EN['tableSettings.appearance']));
    const toggle = [...document.querySelectorAll('.dsh-invest-watchlist-settings-toggle')]
      .find((row) => row.textContent?.includes(DICT_EN['tableSettings.fullNames']))
      ?.querySelector('input');
    expect(toggle).not.toBeNull();
    await click(toggle);
    await click(document.querySelector('.dsh-invest-watchlist-settings-close'));

    /*
     * 写盘发生在**改的那一刻**,不是卸载时:直接读存储与再读一遍模块。
     * `setTablePrefs` 绕过 read/write 模块(比如只 setState)时这里立刻红。
     */
    expect(JSON.parse(localStorage.getItem(TABLE_PREFS_STORAGE_KEY) ?? '{}'))
      .toMatchObject({ fullNames: false });
    expect(readTablePrefs().fullNames).toBe(false);
    expect(fullNames(first.view)).toBe(false);
    first.view.unmount();

    const second = render();
    await flush(async () => { await Promise.resolve(); });
    expect(fullNames(second.view)).toBe(false);
    second.view.unmount();
  });

  it('两个表面共享同一份呈现偏好:一边改,另一边立刻重画且整份不被覆盖', async () => {
    /*
     * US-4:tab 与工作台窗口可能同时挂两个表面。各自一份 state 时,后写的会把
     * 对方刚写下的字段整份盖回旧值 —— 界面上表现为「这边改了、那边没变,刷新后
     * 又退回去」。共享 store + 与最新值合并之后,两边同时看到同一次写入。
     */
    seedTablePrefs({
      openGroupId: 'g2',
      hotbarOrder: ['more', 'columns', 'rowmode', 'filter', 'search', 'group'],
    });
    makeFetch();
    const first = render();
    const second = render();
    await flush(async () => { await Promise.resolve(); });
    const fullNamesOf = (view: ReturnType<typeof mount>): boolean =>
      (presentationOf(view)['fullNames'] ?? false);
    expect(fullNamesOf(first.view)).toBe(true);
    expect(fullNamesOf(second.view)).toBe(true);

    await click(part(first.view, 'table-settings-button'));
    await click([...document.querySelectorAll('button')]
      .find((one) => one.textContent === DICT_EN['tableSettings.appearance']));
    const toggle = [...document.querySelectorAll('.dsh-invest-watchlist-settings-toggle')]
      .find((row) => row.textContent?.includes(DICT_EN['tableSettings.fullNames']))
      ?.querySelector('input');
    await click(toggle);

    // 第二个表面**没有重新挂载**,只是订阅到了同一次写入。
    expect(fullNamesOf(second.view)).toBe(false);
    expect(fullNamesOf(first.view)).toBe(false);
    // 合并写盘:种子里的开屏分组与工具栏顺序都还在,不是拿默认值整份覆盖。
    expect(readTablePrefs()).toMatchObject({
      fullNames: false,
      openGroupId: 'g2',
      hotbarOrder: ['more', 'columns', 'rowmode', 'filter', 'search', 'group'],
    });
    first.view.unmount();
    second.view.unmount();

    // 落盘之后才「重启」:丢掉内存快照再挂,值仍从存储读回来。
    resetTablePrefsStoreForTests();
    const third = render();
    await flush(async () => { await Promise.resolve(); });
    expect(fullNamesOf(third.view)).toBe(false);
    third.view.unmount();
  });
});

describe('工具栏顺序与显隐', () => {
  it('按 hotbarOrder 画:顺序真的换了,每个控件仍只有一个', async () => {
    seedTablePrefs({ hotbarOrder: ['more', 'search', 'filter', 'rowmode', 'columns', 'group'] });
    makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });

    const order: HotbarKey[] = ['more', 'search', 'filter', 'rowmode', 'columns'];
    const nodes = order.map((key) => hotbarPart(view, key));
    for (const node of nodes) expect(node).not.toBeNull();
    for (let index = 1; index < nodes.length; index += 1) {
      const previous = nodes[index - 1] as Node;
      const current = nodes[index] as Node;
      expect(previous.compareDocumentPosition(current) & Node.DOCUMENT_POSITION_FOLLOWING)
        .toBeTruthy();
    }
    /*
     * 换顺序 ≠ 换控件:每个键只画一次。两个搜索框会共用同一份 state,两个「更多」
     * 会各开各的弹层 —— 这正是去重归一化(review focus)要挡住的东西。
     */
    for (const key of order) {
      expect(part(view, 'watchlist-toolbar')?.querySelectorAll(HOTBAR_SELECTOR[key]))
        .toHaveLength(1);
    }
    expect(view.queryAll('[data-testid="group-tabs"]')).toHaveLength(1);
    view.unmount();
  });

  it('hotbar.rowmode=false:根上挂 hotbar-no-rowmode,样式表把 .is-rowmode-anchor 藏掉', async () => {
    seedTablePrefs({ hotbar: { ...DEFAULT_TABLE_PREFS.hotbar, rowmode: false } });
    // 把产物样式真的挂进文档:只断言字符串会漏掉「规则写了但选择器不匹配」。
    injectStyles();
    makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });

    expect(part(view, 'watchlist-surface')?.className).toContain('hotbar-no-rowmode');
    // 控件仍在 DOM 里:显隐是 CSS 的事,顺序表与键集合不受影响。
    const anchor = hotbarPart(view, 'rowmode');
    expect(anchor).not.toBeNull();
    expect(getComputedStyle(anchor as Element).display).toBe('none');
    // 只藏这一件:别的键不能跟着消失。
    expect(getComputedStyle(hotbarPart(view, 'columns') as Element).display).not.toBe('none');
    view.unmount();
  });
});

describe('表格设置:配色开关', () => {
  it('四项配色开关都在,并各自写进 presentation 与本地存储', async () => {
    // 资金费率开关只在行情真带 funding 时可用;这条用例要翻它,所以喂一条。
    makeFetch(baseDocument(), { quote: { funding: -0.01 } });
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await settleQuotes();
    await openSettingsTab(view, 'tableSettings.appearance');

    for (const key of [
      'tableSettings.colorBySign',
      'tableSettings.colorStrength',
      'tableSettings.redNegativeFunding',
      'tableSettings.candleColors',
    ] as const) {
      expect(settingsSwitch(DICT_EN[key])).not.toBeNull();
    }
    expect(presentationOf(view)).toEqual({ ...DEFAULT_GRID_PRESENTATION });

    /*
     * 顺序有讲究:colorStrength 在「按涨跌上色」关掉之后不可用(它只在方向上色时
     * 才有可见结果),所以先把它打开,再关方向。
     */
    await click(settingsSwitch(DICT_EN['tableSettings.colorStrength']));
    await click(settingsSwitch(DICT_EN['tableSettings.colorBySign']));
    await click(settingsSwitch(DICT_EN['tableSettings.redNegativeFunding']));
    await click(settingsSwitch(DICT_EN['tableSettings.candleColors']));
    await click(document.querySelector('.dsh-invest-watchlist-settings-close'));

    /*
     * 每个开关都必须落到 GridTable 的呈现选项上:只改本地 state 的开关会在
     * 这里显示成「点了没反应」。
     */
    expect(presentationOf(view)).toEqual({
      ...DEFAULT_GRID_PRESENTATION,
      colorBySign: false,
      colorStrength: true,
      redNegativeFunding: true,
      candleColors: true,
    });
    expect(readTablePrefs()).toMatchObject({
      colorBySign: false,
      colorStrength: true,
      redNegativeFunding: true,
      candleColors: true,
    });
    view.unmount();
  });

  it('烛台配色只改表根的呈现偏好,不偷偷改写宿主的 colorScheme', async () => {
    makeFetch();
    /** 宿主设置面收到的写入(这条用例里应当一条都没有)。 */
    const written: Array<[string, unknown]> = [];
    const settings = createWatchlistSettings();
    settings.attach({
      getSnapshot: () => ({ status: 'ready', value: { refreshSec: 300 }, writable: true }),
      subscribe: () => () => undefined,
      async set(field, value) { written.push([field, value]); },
    });
    const { view } = render({ settings });
    await flush(async () => { await Promise.resolve(); });

    await openSettingsTab(view, 'tableSettings.appearance');
    await click(settingsSwitch(DICT_EN['tableSettings.candleColors']));
    expect(readTablePrefs().candleColors).toBe(true);
    // 它是样式层的别名(`is-candle-colors`),不是宿主的 colorScheme。
    expect(written).toEqual([]);
    view.unmount();
  });

  it('宿主 colorScheme 进呈现选项:spark 与单元格用同一个方向', async () => {
    makeFetch();
    const { view } = render({ settings: settingsStore({ colorScheme: 'intl' }) });
    await flush(async () => { await Promise.resolve(); });
    // 单元格的颜色走根上的 .is-intl;spark 只能靠这一位选字面量色对。
    expect(presentationOf(view).colorScheme).toBe('intl');
    expect(part(view, 'watchlist-surface')?.className).toContain('is-intl');
    view.unmount();
  });

  it('烛台配色也落在汇总行与状态行上:均涨跌读的是同一对涨跌色', async () => {
    // 把产物样式真的挂进文档:只断言类名会漏掉「类挂上了但选择器不匹配」。
    injectStyles();
    seedTablePrefs({ candleColors: true });
    makeFetch(baseDocument(), {
      quoteById: { 'cn:0': { pct: 2.5 }, 'cn:1': { pct: 1 } },
    });
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await settleQuotes();

    const summary = part(view, 'summary-row') as HTMLElement;
    const meta = part(view, 'watchlist-meta') as HTMLElement;
    /*
     * 这两块都不在表根里(`summary` 在表格上方、`meta` 在根的直接子级),只给表挂
     * `is-candle-colors` 的话它们会退回根上的红涨绿跌 —— 同一屏两套涨跌色。
     */
    expect(summary.className).toContain('is-candle-colors');
    expect(meta.className).toContain('is-candle-colors');
    for (const host of [summary, meta]) {
      expect(getComputedStyle(host).getPropertyValue('--wl-up')).toBe('#0ecb81');
      expect(getComputedStyle(host).getPropertyValue('--wl-down')).toBe('#f6465d');
    }
    // 均值那一格的颜色确实读这对变量(实色值,不是写死的红/绿)。
    const avg = part(view, 'summary-avg') as HTMLElement;
    expect(avg.className).toContain('is-up');
    expect(getComputedStyle(avg).color).toBe('rgb(14, 203, 129)');
    view.unmount();
  });

  it('没开烛台配色时,汇总行与状态行不改写涨跌色', async () => {
    injectStyles();
    makeFetch(baseDocument(), { quoteById: { 'cn:0': { pct: 2.5 }, 'cn:1': { pct: 1 } } });
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await settleQuotes();

    const summary = part(view, 'summary-row') as HTMLElement;
    expect(summary.className).not.toContain('is-candle-colors');
    // 没有本地声明 → 继承根上的默认红涨色。
    expect(getComputedStyle(summary).getPropertyValue('--wl-up')).toBe('#f6465d');
    view.unmount();
  });

  it('烛台配色也落在内联详情上(不只 Vela 的详情条)', async () => {
    // tab/窗口里的详情贴在表格下方,是另一个读 `var(--wl-up)` 的块。Vela 详情条
    // 已有同一份类;内联这份不挂的话,开关打开后表是烛台色、详情还是默认色。
    injectStyles();
    seedTablePrefs({ candleColors: true });
    makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await click(part(view, 'select-first'));

    const detail = view.query('.dsh-invest-watchlist-detail') as HTMLElement | null;
    expect(detail).not.toBeNull();
    expect(detail?.className).toContain('is-candle-colors');
    // 类真的匹配到规则(不是只挂了一个没人读的类名)。
    expect(getComputedStyle(detail as HTMLElement).getPropertyValue('--wl-up')).toBe('#0ecb81');
    view.unmount();
  });

  it('资金费率开关:数据源不给费率时禁用并写出前提,仍留在原布局里', async () => {
    makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await openSettingsTab(view, 'tableSettings.appearance');

    const sw = settingsSwitch(DICT_EN['tableSettings.redNegativeFunding']);
    expect(sw).not.toBeNull();
    expect(sw?.disabled).toBe(true);
    // 行本身不能被藏掉:截图里它仍然是一行,只是不可用 + 注解。
    expect(sw?.closest('.dsh-invest-watchlist-settings-toggle')).not.toBeNull();
    expect(document.querySelector('[data-testid="settings-note-redNegativeFunding"]')?.textContent)
      .toBe(DICT_EN['tableSettings.redNegativeFundingUnavailable']);
    view.unmount();
  });

  it('资金费率开关:行情带 funding 时可用,并写进呈现选项', async () => {
    makeFetch(baseDocument(), { quote: { funding: -0.012 } });
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await settleQuotes();
    await openSettingsTab(view, 'tableSettings.appearance');

    const sw = settingsSwitch(DICT_EN['tableSettings.redNegativeFunding']);
    expect(sw?.disabled).toBe(false);
    // 能用的时候注解不该还在:它只解释「为什么现在不可用」。
    expect(document.querySelector('[data-testid="settings-note-redNegativeFunding"]')).toBeNull();
    await click(sw);
    expect(readTablePrefs().redNegativeFunding).toBe(true);
    expect(presentationOf(view).redNegativeFunding).toBe(true);
    view.unmount();
  });

  it('按幅度分深浅:按涨跌上色关闭时禁用并注解,用户的选择不被悄悄清掉', async () => {
    // 先存一个 true:禁用只是「此刻不生效」,不是「把它改成 false」。
    seedTablePrefs({ colorStrength: true });
    makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await openSettingsTab(view, 'tableSettings.appearance');

    const strength = (): HTMLInputElement | null =>
      settingsSwitch(DICT_EN['tableSettings.colorStrength']);
    expect(strength()?.disabled).toBe(false);
    expect(document.querySelector('[data-testid="settings-note-colorStrength"]')).toBeNull();

    await click(settingsSwitch(DICT_EN['tableSettings.colorBySign']));
    expect(strength()?.disabled).toBe(true);
    expect(document.querySelector('[data-testid="settings-note-colorStrength"]')?.textContent)
      .toBe(DICT_EN['tableSettings.colorStrengthNeedsSign']);
    expect(readTablePrefs().colorStrength).toBe(true);

    // 重新打开上色:开关回到可用,存的 true 还在。
    await click(settingsSwitch(DICT_EN['tableSettings.colorBySign']));
    expect(strength()?.disabled).toBe(false);
    expect(strength()?.checked).toBe(true);
    view.unmount();
  });

  it('图标画法的分段控件真的落在主根上:hide → monochrome', async () => {
    makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await openSettingsTab(view, 'tableSettings.appearance');

    const segment = (label: string): HTMLElement | undefined =>
      [...document.querySelectorAll<HTMLElement>('.dsh-invest-watchlist-settings-segment button')]
        .find((one) => one.textContent === label);

    await click(segment(DICT_EN['tableSettings.hide']));
    const root = (): HTMLElement | undefined => part(view, 'watchlist-surface');
    expect(root()?.className).toContain('is-hide-icons');
    expect(root()?.className).not.toContain('is-monochrome-icons');
    expect(readTablePrefs().iconStyle).toBe('hide');

    await click(segment(DICT_EN['tableSettings.monochrome']));
    expect(root()?.className).toContain('is-monochrome-icons');
    expect(root()?.className).not.toContain('is-hide-icons');
    expect(readTablePrefs().iconStyle).toBe('monochrome');
    view.unmount();
  });

  it('汇总行也在外观里:关掉真的少一段、状态行补回只数与均值', async () => {
    makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await settleQuotes();
    expect(part(view, 'summary-row')).not.toBeUndefined();

    await openSettingsTab(view, 'tableSettings.appearance');
    await click(settingsSwitch(DICT_EN['tableSettings.summaryRow']));
    await click(document.querySelector('.dsh-invest-watchlist-settings-close'));

    expect(part(view, 'summary-row')).toBeUndefined();
    // 关掉汇总行时,状态行补回只数与均值,信息不会消失。
    expect(metaText(view)).toContain(interpolate(DICT_EN['surface.unique'], { n: 2 }));
    expect(part(view, 'meta-avg')).not.toBeUndefined();
    expect(readTablePrefs()).toMatchObject({ summaryRow: false });
    view.unmount();
  });
});

describe('表格设置:宿主设置状态', () => {
  /** 一份固定的宿主设置快照(状态/可写/值),写入记进 `writes`。 */
  function customSettings(
    snapshot: { status: 'loading' | 'ready' | 'unavailable'; value: Record<string, unknown>; writable: boolean },
    writes: Array<[string, unknown]> = [],
  ) {
    const settings = createWatchlistSettings();
    settings.attach({
      getSnapshot: () => snapshot,
      subscribe: () => () => undefined,
      async set(field, value) { writes.push([field, value]); },
    });
    return settings;
  }

  it('宿主设置还没到时,密度只说「正在读取」,不把默认值画成当前值', async () => {
    makeFetch();
    const { view } = render({
      settings: customSettings({ status: 'loading', value: { refreshSec: 300 }, writable: true }),
    });
    await flush(async () => { await Promise.resolve(); });
    await openSettingsTab(view, 'tableSettings.appearance');

    expect(document.querySelector('[data-testid="settings-density-loading"]')?.textContent)
      .toBe(DICT_EN['settings.loading']);
    // 两个分段按钮都不该出现:出现就说明界面在拿默认值冒充当前设置。
    expect(document.querySelector('[data-testid="settings-density-compact"]')).toBeNull();
    expect(document.querySelector('[data-testid="settings-density-comfortable"]')).toBeNull();
    view.unmount();
  });

  it('宿主设置不可写:密度标出真实值但禁用,点了不写', async () => {
    const writes: Array<[string, unknown]> = [];
    makeFetch();
    const { view } = render({
      settings: customSettings({
        status: 'ready',
        value: { refreshSec: 300, density: 'compact' },
        writable: false,
      }, writes),
    });
    await flush(async () => { await Promise.resolve(); });
    await openSettingsTab(view, 'tableSettings.appearance');

    const compact = document.querySelector('[data-testid="settings-density-compact"]') as HTMLButtonElement;
    const comfortable = document.querySelector('[data-testid="settings-density-comfortable"]') as HTMLButtonElement;
    // 读到的是真实值,所以标出当前项;不可写,所以不能再点。
    expect(compact.className).toContain('is-active');
    expect(compact.disabled).toBe(true);
    expect(comfortable.disabled).toBe(true);
    await click(compact);
    await click(comfortable);
    expect(writes).toEqual([]);
    expect(document.querySelector('[data-testid="settings-density-note"]')?.textContent)
      .toBe(DICT_EN['tableSettings.densityUnavailable']);
    view.unmount();
  });

  it('工具栏:写明隐藏搜索/筛选只藏控件,不会清掉已生效的条件', async () => {
    makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await openSettingsTab(view, 'tableSettings.hotbar');

    expect(document.querySelector('[data-testid="settings-hotbar-hidden-note"]')?.textContent)
      .toBe(DICT_EN['tableSettings.hiddenControls']);
    view.unmount();
  });
});

describe('表格设置:工具栏顺序', () => {
  it('列表与预览同源:六个键都在(含行模式),预览按 hotbarOrder 画', async () => {
    seedTablePrefs({ hotbarOrder: ['more', 'search', 'filter', 'rowmode', 'columns', 'group'] });
    makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await openSettingsTab(view, 'tableSettings.hotbar');

    const order = ['more', 'search', 'filter', 'rowmode', 'columns', 'group'];
    expect(previewKeys()).toEqual(order);
    // 预览不是另一份假清单:标签与工具栏同源(同一批字典 key)。
    expect([...document.querySelectorAll('[data-testid="hotbar-preview"] [data-hotbar-key]')]
      .map((one) => one.textContent)).toEqual([
      DICT_EN['chrome.more'],
      DICT_EN['surface.search'],
      DICT_EN['filter.title'],
      DICT_EN['rowMode.title'],
      DICT_EN['chrome.columns'],
      DICT_EN['surface.groups'],
    ]);
    // 设置列表也是这六个键、同一个顺序;行模式曾经漏在这里。
    expect(hotbarRowKeys()).toEqual(order);
    for (const key of order) expect(hotbarRow(key as HotbarKey)).not.toBeNull();
    view.unmount();
  });

  it('Alt+ArrowUp 在列表里上移:顺序落盘,预览与工具栏都跟着换', async () => {
    makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await openSettingsTab(view, 'tableSettings.hotbar');

    await flush(() => {
      hotbarRow('columns')?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true, bubbles: true }),
      );
    });

    const moved = ['group', 'search', 'filter', 'columns', 'rowmode', 'more'];
    expect(readTablePrefs().hotbarOrder).toEqual(moved);
    expect(previewKeys()).toEqual(moved);
    expect(hotbarRowKeys()).toEqual(moved);

    await click(document.querySelector('.dsh-invest-watchlist-settings-close'));
    // 关掉弹层后工具栏真的按新顺序画(不是只改了设置里的列表)。
    const nodes = (['search', 'filter', 'columns', 'rowmode', 'more'] as HotbarKey[])
      .map((key) => hotbarPart(view, key));
    expect(view.queryAll('[data-testid="group-tabs"]')).toHaveLength(1);
    for (const node of nodes) expect(node).not.toBeNull();
    for (let index = 1; index < nodes.length; index += 1) {
      expect((nodes[index - 1] as Node).compareDocumentPosition(nodes[index] as Node)
        & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    view.unmount();
  });

  it('Alt+ArrowDown 下移;两端不越界', async () => {
    seedTablePrefs({ hotbarOrder: ['more', 'columns', 'rowmode', 'filter', 'search', 'group'] });
    makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await openSettingsTab(view, 'tableSettings.hotbar');

    const nudge = async (key: HotbarKey, name: 'ArrowUp' | 'ArrowDown'): Promise<void> => {
      await flush(() => {
        hotbarRow(key)?.dispatchEvent(
          new KeyboardEvent('keydown', { key: name, altKey: true, bubbles: true }),
        );
      });
    };

    // 两端夹住:第一项再上移、最后一项再下移都不改变任何东西。
    await nudge('more', 'ArrowUp');
    await nudge('group', 'ArrowDown');
    expect(readTablePrefs().hotbarOrder)
      .toEqual(['more', 'columns', 'rowmode', 'filter', 'search', 'group']);

    await nudge('rowmode', 'ArrowDown');
    expect(readTablePrefs().hotbarOrder)
      .toEqual(['more', 'columns', 'filter', 'rowmode', 'search', 'group']);
    expect(previewKeys()).toEqual(['more', 'columns', 'filter', 'rowmode', 'search', 'group']);
    view.unmount();
  });

  it('拖动排序:把「更多」拖到搜索前面', async () => {
    makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await openSettingsTab(view, 'tableSettings.hotbar');

    const from = hotbarRow('more');
    const to = hotbarRow('search');
    expect(from).not.toBeNull();
    expect(to).not.toBeNull();
    /*
     * Firefox 只有在 dragstart 里 setData 过才真的开始拖;`new Event('dragstart')`
     * 没有 dataTransfer,所以这里显式塞一个替身,顺便钉住写入的载荷。
     */
    const dataTransfer = { effectAllowed: '', setData: vi.fn() };
    await flush(() => {
      const event = new Event('dragstart', { bubbles: true });
      Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
      from?.dispatchEvent(event);
    });
    expect(dataTransfer.setData).toHaveBeenCalledWith('text/plain', 'more');
    expect(dataTransfer.effectAllowed).toBe('move');
    await flush(() => {
      to?.dispatchEvent(new Event('dragover', { bubbles: true }));
      to?.dispatchEvent(new Event('drop', { bubbles: true }));
    });

    expect(readTablePrefs().hotbarOrder).toEqual(['group', 'more', 'search', 'filter', 'rowmode', 'columns']);
    expect(previewKeys()).toEqual(['group', 'more', 'search', 'filter', 'rowmode', 'columns']);
    view.unmount();
  });

  it('可重排的行带读屏提示:listitem + 键位 + 说明锚点', async () => {
    makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await openSettingsTab(view, 'tableSettings.hotbar');

    const row = hotbarRow('group') as HTMLElement;
    expect(row.getAttribute('role')).toBe('listitem');
    expect(row.getAttribute('aria-keyshortcuts')).toBe('Alt+ArrowUp Alt+ArrowDown');
    // 说明是列表下面那条 dragHint:aria-describedby 必须真的指到一段存在的文本。
    const describedBy = row.getAttribute('aria-describedby');
    expect(describedBy).not.toBeNull();
    expect(document.getElementById(describedBy as string)?.textContent)
      .toBe(DICT_EN['tableSettings.dragHint']);
    view.unmount();
  });

  it('行模式的显隐开关也在列表里;关掉后预览标记 is-off、工具栏藏掉', async () => {
    makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await openSettingsTab(view, 'tableSettings.hotbar');

    await click(hotbarRow('rowmode')?.querySelector('input'));
    const chip = () => document.querySelector(
      '[data-testid="hotbar-preview"] [data-hotbar-key="rowmode"]',
    );
    expect(chip()?.className).toContain('is-off');
    expect(readTablePrefs().hotbar.rowmode).toBe(false);

    await click(document.querySelector('.dsh-invest-watchlist-settings-close'));
    expect(part(view, 'watchlist-surface')?.className).toContain('hotbar-no-rowmode');
    view.unmount();
  });

  it('恢复默认工具栏:顺序与显隐一起回到默认', async () => {
    seedTablePrefs({
      hotbar: { ...DEFAULT_TABLE_PREFS.hotbar, rowmode: false },
      hotbarOrder: ['more', 'columns', 'rowmode', 'filter', 'search', 'group'],
    });
    makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await openSettingsTab(view, 'tableSettings.hotbar');

    await click(document.querySelector('.dsh-invest-watchlist-settings-reset'));
    expect(readTablePrefs().hotbarOrder).toEqual([...DEFAULT_TABLE_PREFS.hotbarOrder]);
    expect(readTablePrefs().hotbar).toEqual({ ...DEFAULT_TABLE_PREFS.hotbar });
    expect(previewKeys()).toEqual([...DEFAULT_TABLE_PREFS.hotbarOrder]);
    expect(
      document.querySelector('[data-testid="hotbar-preview"] [data-hotbar-key="rowmode"]')?.className,
    ).not.toContain('is-off');
    view.unmount();
  });
});

describe('汇总行', () => {
  it('汇总当前视图的行:只数、均涨跌与总额;筛选后跟着变', async () => {
    makeFetch(baseDocument(), {
      quoteById: {
        'cn:0': { pct: 2.5, amount: 1e8 },
        'cn:1': { pct: 1.01, amount: 3e8 },
      },
    });
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await settleQuotes();

    const summary = (): HTMLElement | undefined => part(view, 'summary-row');
    expect(summary()).not.toBeUndefined();
    expect(summary()?.textContent).toContain(
      interpolate(DICT_EN['summary.rows'], { n: 2 }),
    );
    // 状态行已经说过「N instruments」:汇总行不再把同一句说第二遍。
    expect(summary()?.textContent).not.toContain(
      interpolate(DICT_EN['surface.unique'], { n: 2 }),
    );
    expect(summary()?.textContent).toContain('$400M');

    // 只剩 g2 那一行:只数/均值/总额都换成视图里的这一只,而不是整个文档。
    await chooseGroup(view, 'g2');
    expect(summary()?.textContent).toContain(
      interpolate(DICT_EN['summary.row'], { n: 1 }),
    );
    expect(summary()?.textContent).toContain('+1.01%');
    expect(summary()?.textContent).toContain('$300M');
    view.unmount();
  });

  it('Aggregated:汇总按折后的数据行算(一行代表多个场所)', async () => {
    makeFetch(groupedDocument(), {
      quoteById: {
        'binance:BTCUSDT': { pct: 2, amount: 2e8 },
        'hyperliquid:BTC': { pct: 1, amount: 1e8 },
        'fx:EURUSD': { pct: 0.5, amount: 3e8 },
      },
    });
    localStorage.setItem(ROW_VIEW_STORAGE_KEY, JSON.stringify({ mode: 'aggregated', group: 'none' }));
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await settleQuotes();

    // 4 条 membership 折成 3 行:汇总跟着**画出来的行**走,不是文档条数。
    const summary = part(view, 'summary-row');
    expect(summary?.textContent).toContain(interpolate(DICT_EN['summary.rows'], { n: 3 }));
    expect(summary?.textContent).toContain('$600M');
    view.unmount();
  });

  it('summaryRow=false 不画汇总行', async () => {
    seedTablePrefs({ summaryRow: false });
    makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await settleQuotes();
    expect(part(view, 'summary-row')).toBeUndefined();
    // 状态行照旧:关掉汇总行不该连带藏掉已经有的事实。
    expect(metaText(view)).toContain(interpolate(DICT_EN['surface.unique'], { n: 2 }));
    view.unmount();
  });
});

/** 跨 venue 的同一代码 + 两个分组:聚合与分组用例的固定文档。 */
function groupedDocument(): WatchlistDocument {
  return {
    schemaVersion: 3,
    revision: 1,
    createdAt: 1,
    updatedAt: 1,
    groups: [
      { id: 'g1', name: '核心', parentId: null, order: 0 },
      { id: 'g2', name: '科技', parentId: null, order: 1 },
    ],
    items: [
      { id: 'btc-binance', venue: 'binance', ticker: 'BTCUSDT', groupId: 'g1', order: 0, addedAt: 1 },
      { id: 'btc-hl', venue: 'hyperliquid', ticker: 'BTC', groupId: 'g1', order: 1, addedAt: 1 },
      { id: 'eth', venue: 'binance', ticker: 'ETHUSDT', groupId: 'g2', order: 0, addedAt: 1 },
      { id: 'eur', venue: 'fx', ticker: 'EURUSD', groupId: 'g2', order: 1, addedAt: 1 },
    ],
  };
}

/** 打开行模式菜单。 */
async function openRowMode(view: ReturnType<typeof mount>): Promise<HTMLElement | undefined> {
  if (part(view, 'rowmode-menu') === undefined) await click(part(view, 'rowmode-button'));
  return part(view, 'rowmode-menu');
}

/** 行模式菜单里按文案找一项。 */
function rowModeItem(view: ReturnType<typeof mount>, label: string): HTMLElement | undefined {
  return menuItemByText(view, 'rowmode-menu', label);
}

/** 菜单里的分区标题(宿主 Menu 的 label 行)。 */
function rowModeSections(view: ReturnType<typeof mount>): Array<string | null> {
  return [...(part(view, 'rowmode-menu')?.querySelectorAll('[data-menu-label]') ?? [])]
    .map((one) => one.textContent);
}

/** 表格里的分组标题行文本。 */
function sectionLabels(view: ReturnType<typeof mount>): string[] {
  return view.queryAll('[data-section-label]').map((row) => row.getAttribute('data-section-label') ?? '');
}

/** 表格里的数据行(不含分组标题)。 */
function dataRows(view: ReturnType<typeof mount>): Element[] {
  return view.queryAll('tbody tr[data-id]');
}

/** 行模式用例的挂载(跨 venue 文档 + 等首帧)。 */
async function renderGrouped() {
  makeFetch(groupedDocument());
  const mounted = render();
  await flush(async () => { await Promise.resolve(); });
  return mounted;
}

describe('「全部」去重', () => {
  it('市场键缺席与带 market 的同一条票只画一行', async () => {
    makeFetch({
      ...groupedDocument(),
      items: [
        { id: 'a', venue: 'tencent', ticker: '600519', groupId: 'g1', order: 0, addedAt: 1 },
        { id: 'b', venue: 'tencent', ticker: '600519', market: 'stock', groupId: 'g2', order: 0, addedAt: 1 },
        { id: 'c', venue: 'tencent', ticker: '000001', market: 'stock', groupId: 'g2', order: 1, addedAt: 1 },
      ],
    });
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    expect(part(view, 'rows')?.textContent).toBe('2');
    expect(dataRows(view)).toHaveLength(2);
    view.unmount();
  });
});

describe('行模式菜单', () => {
  it('按钮在筛选旁;菜单有 Row mode / Group 两段、七个分组项、Normal 与 No grouping 选中', async () => {
    const { view } = await renderGrouped();
    expect(part(view, 'rowmode-button')?.getAttribute('aria-label')).toBe(DICT_EN['rowMode.title']);
    expect(part(view, 'rowmode-button')?.getAttribute('aria-expanded')).toBe('false');
    await openRowMode(view);
    const menu = part(view, 'rowmode-menu');
    expect(menu).not.toBeUndefined();
    expect(part(view, 'rowmode-button')?.getAttribute('aria-expanded')).toBe('true');
    expect(rowModeSections(view)).toEqual([DICT_EN['rowMode.rowMode'], DICT_EN['rowMode.group']]);
    expect([...(menu?.querySelectorAll('[role="menuitem"]') ?? [])].map((one) => one.textContent))
      .toEqual([
        DICT_EN['rowMode.normal'],
        DICT_EN['rowMode.aggregated'],
        DICT_EN['rowMode.noGrouping'],
        DICT_EN['rowMode.section'],
        DICT_EN['rowMode.assetType'],
        DICT_EN['rowMode.venue'],
        DICT_EN['rowMode.marketType'],
        DICT_EN['rowMode.sector'],
        DICT_EN['rowMode.manual'],
      ]);
    // 选中态交给宿主的 selectedIds:两组各一项。
    expect(rowModeItem(view, DICT_EN['rowMode.normal'])?.hasAttribute('data-selected')).toBe(true);
    expect(rowModeItem(view, DICT_EN['rowMode.aggregated'])?.hasAttribute('data-selected')).toBe(false);
    expect(rowModeItem(view, DICT_EN['rowMode.noGrouping'])?.hasAttribute('data-selected')).toBe(true);
    expect(rowModeItem(view, DICT_EN['rowMode.venue'])?.hasAttribute('data-selected')).toBe(false);
    // 没分组时不画「清除分组」。
    expect(menu?.textContent).not.toContain(DICT_EN['rowMode.clear']);
    view.unmount();
  });

  it('Esc 关闭菜单;外部 pointerdown 也关闭', async () => {
    const { view } = await renderGrouped();
    await openRowMode(view);
    await flush(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(part(view, 'rowmode-menu')).toBeUndefined();
    await openRowMode(view);
    await flush(async () => {
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    expect(part(view, 'rowmode-menu')).toBeUndefined();
    view.unmount();
  });

  it('Aggregated:同一代码跨 venue 折成一行,并带上真实场所数', async () => {
    const { view } = await renderGrouped();
    expect(part(view, 'rows')?.textContent).toBe('4');
    await openRowMode(view);
    await click(rowModeItem(view, DICT_EN['rowMode.aggregated']));
    // 选完就收起;再次打开能看到选中态。
    expect(part(view, 'rowmode-menu')).toBeUndefined();
    // BTCUSDT + hyperliquid BTC 折掉一条;ETH/EUR 各一条。
    expect(part(view, 'rows')?.textContent).toBe('3');
    expect(dataRows(view)).toHaveLength(3);
    const counts = JSON.parse(part(view, 'venue-counts')?.textContent ?? '[]') as Array<[string, number]>;
    expect(counts).toEqual([['btc-binance', 2]]);
    await openRowMode(view);
    expect(rowModeItem(view, DICT_EN['rowMode.aggregated'])?.hasAttribute('data-selected')).toBe(true);
    expect(rowModeItem(view, DICT_EN['rowMode.normal'])?.hasAttribute('data-selected')).toBe(false);
    // 切回 Normal 恢复平表。
    await click(rowModeItem(view, DICT_EN['rowMode.normal']));
    expect(part(view, 'rows')?.textContent).toBe('4');
    view.unmount();
  });

  it('Venue / Asset type / Market type 真的画出分组段;清除后回到平表', async () => {
    const { view } = await renderGrouped();
    await openRowMode(view);
    await click(rowModeItem(view, DICT_EN['rowMode.venue']));
    expect(part(view, 'rowmode-menu')).toBeUndefined();
    expect(sectionLabels(view)).toEqual(['BINANCE', 'FX', 'HYPERLIQUID']);
    expect(dataRows(view)).toHaveLength(4);
    // 分组段是标题行 + 数据行:行号随之变,但仍可选中(点单行只选中数据行)。
    expect(view.query('[data-section-label]')?.getAttribute('data-row-index')).toBe('0');

    await openRowMode(view);
    await click(rowModeItem(view, DICT_EN['rowMode.assetType']));
    expect(sectionLabels(view)).toEqual([DICT_EN['filter.crypto'], DICT_EN['filter.fx']]);

    await openRowMode(view);
    await click(rowModeItem(view, DICT_EN['rowMode.marketType']));
    expect(sectionLabels(view)).toEqual([DICT_EN['filter.spot'], DICT_EN['filter.perp']]);

    // 清除入口只在分组生效时出现,点了就回到平表。
    await openRowMode(view);
    expect(rowModeItem(view, DICT_EN['rowMode.clear'])).not.toBeUndefined();
    await click(rowModeItem(view, DICT_EN['rowMode.clear']));
    expect(sectionLabels(view)).toEqual([]);
    expect(dataRows(view)).toHaveLength(4);
    expect(part(view, 'rowmode-menu')).toBeUndefined();
    view.unmount();
  });

  it('Section / Sector 只落「未分类」;Manual order 按文档分组顺序', async () => {
    const { view } = await renderGrouped();
    await openRowMode(view);
    await click(rowModeItem(view, DICT_EN['rowMode.section']));
    expect(sectionLabels(view)).toEqual([DICT_EN['rowMode.unclassified']]);

    await openRowMode(view);
    await click(rowModeItem(view, DICT_EN['rowMode.sector']));
    expect(sectionLabels(view)).toEqual([DICT_EN['rowMode.unclassified']]);

    await openRowMode(view);
    await click(rowModeItem(view, DICT_EN['rowMode.manual']));
    expect(sectionLabels(view)).toEqual(['核心', '科技']);
    view.unmount();
  });

  it('选择写进 localStorage:重新挂载后仍是同一个分组,不用再开菜单', async () => {
    const first = await renderGrouped();
    await openRowMode(first.view);
    await click(rowModeItem(first.view, DICT_EN['rowMode.venue']));
    expect(JSON.parse(localStorage.getItem(ROW_VIEW_STORAGE_KEY) ?? '{}'))
      .toEqual({ mode: 'normal', group: 'venue' });
    first.view.unmount();

    const second = await renderGrouped();
    expect(sectionLabels(second.view)).toEqual(['BINANCE', 'FX', 'HYPERLIQUID']);
    second.view.unmount();
  });
});

describe('动态分组', () => {
  it('分组菜单有「新建动态分组」;动态组显示更新时间条并隐藏手动添加', async () => {
    const base = baseDocument();
    const doc = {
      ...base,
      groups: [{
        ...base.groups[0]!,
        dynamic: {
          prompt: '成交额前 5',
          provider: 'deepseek-account',
          model: 'deepseek-flash',
          lastRunAt: 1_700_000_000_000,
          lastStatus: 'ok' as const,
        },
      }, ...base.groups.slice(1)],
    };
    makeFetch(doc);
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await click(part(view, 'group-create'));
    expect(menuItemByText(view, 'group-create-menu', DICT_EN['group.createDynamic'])).not.toBeUndefined();
    await click(menuItemByText(view, 'group-create-menu', DICT_EN['group.createDynamic']));
    await chooseGroup(view, 'g1');
    await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    // 动态分组状态并进状态行,不再单占一行。
    const meta = part(view, 'watchlist-meta');
    expect(meta?.querySelector('[data-testid="dynamic-bar"]')).not.toBeNull();
    expect(meta?.querySelector('[data-testid="dynamic-refresh"]')?.textContent)
      .toBe(DICT_EN['dynamic.refresh']);
    expect(view.text()).toContain(DICT_EN['dynamic.bar']);
    expect(view.text()).toContain(DICT_EN['dynamic.lastUpdate']);
    expect(view.query('.dsh-invest-watchlist-add')).toBeNull();
    // 动态分组不允许手动加票;只保留动态条里的刷新。
    expect(part(view, 'batch-add-button')).toBeUndefined();
    view.unmount();
  });

  it('动态分组:工具栏的 + 换成设置按钮,点开带预填的编辑表单', async () => {
    const base = baseDocument();
    const doc = {
      ...base,
      groups: [{
        ...base.groups[0]!,
        name: '成交额前 5',
        dynamic: {
          prompt: '成交额前 5',
          provider: 'deepseek-account',
          model: 'deepseek-flash',
          lastStatus: 'ok' as const,
        },
      }, ...base.groups.slice(1)],
    };
    const mock = makeFetch(doc);
    const baseFetch = mock.fetch;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
      if (url.includes('/dynamic/models')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ models: [{ provider: 'deepseek-account', id: 'deepseek-flash', name: 'Flash' }] }),
        };
      }
      return baseFetch(url, init);
    }));
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await chooseGroup(view, 'g1');
    await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    // 分组栏末尾的 + 管的是新建分组,动态分组里照样留着。
    expect(part(view, 'group-create')).not.toBeUndefined();
    // 工具栏的 + 管的是手动加票,动态分组里换成这组定义的编辑入口。
    expect(part(view, 'batch-add-button')).toBeUndefined();
    const settings = part(view, 'dynamic-settings');
    expect(settings?.getAttribute('aria-label')).toBe(DICT_EN['dynamic.settings']);

    await click(settings);
    await flush(async () => { await Promise.resolve(); });
    const dialog = document.querySelector('[data-testid="dynamic-dialog"]')?.closest('[role="dialog"]');
    expect(dialog?.getAttribute('aria-label')).toBe(DICT_EN['dynamic.editTitle']);
    expect((document.querySelector('[data-testid="dynamic-prompt"]') as HTMLTextAreaElement | null)?.value)
      .toBe('成交额前 5');
    expect(document.querySelector('[data-testid="dynamic-create"]')?.textContent).toBe(DICT_EN['dynamic.update']);
    view.unmount();
  });

  it('动态分组不再要求先选数据源,自动刷新结束后刷新按钮可用', async () => {
    const base = baseDocument();
    const doc = {
      ...base,
      groups: [{
        ...base.groups[0]!,
        dynamic: {
          prompt: '成交额前 5', provider: 'deepseek-account', model: 'deepseek-flash',
          lastStatus: 'ok' as const,
        },
      }, ...base.groups.slice(1)],
    };
    makeFetch(doc);
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await chooseGroup(view, 'g1');
    await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    expect(part(view, 'dynamic-no-sources')).toBeUndefined();
    expect(part(view, 'dynamic-pick-sources')).toBeUndefined();
    expect((part(view, 'dynamic-refresh') as HTMLButtonElement).disabled).toBe(false);
    view.unmount();
  });

  it('每次进入动态分组都自动刷新一次', async () => {
    const base = baseDocument();
    const doc = {
      ...base,
      groups: [{
        ...base.groups[0]!,
        dynamic: {
          prompt: '成交额前 5', provider: 'deepseek-account', model: 'deepseek-flash',
          lastStatus: 'ok' as const,
        },
      }, ...base.groups.slice(1)],
    };
    const mock = makeFetch(doc);
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    const runCalls = (): number => mock.calls.filter((call) => call.url.includes('/dynamic/run')).length;

    await chooseGroup(view, 'g1');
    await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    expect(runCalls()).toBe(1);

    // 切走再回来算第二次进入。
    await chooseGroup(view, 'g2');
    await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    await chooseGroup(view, 'g1');
    await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    expect(runCalls()).toBe(2);
    view.unmount();
  });

  it('refreshMode=prompt 的分组进入时不自动刷新，只能手动刷新', async () => {
    const base = baseDocument();
    const doc = {
      ...base,
      groups: [{
        ...base.groups[0]!,
        dynamic: {
          prompt: '最新网页名单', provider: 'deepseek-account', model: 'deepseek-flash',
          refreshMode: 'prompt' as const, lastStatus: 'ok' as const,
        },
      }, ...base.groups.slice(1)],
    };
    const mock = makeFetch(doc);
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    const runCalls = (): number => mock.calls.filter((call) => call.url.includes('/dynamic/run')).length;

    await chooseGroup(view, 'g1');
    await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    expect(runCalls()).toBe(0);

    await click(part(view, 'dynamic-refresh'));
    await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    expect(runCalls()).toBe(1);

    // 切走再回来仍不会自动刷新。
    await chooseGroup(view, 'g2');
    await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    await chooseGroup(view, 'g1');
    await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    expect(runCalls()).toBe(1);
    view.unmount();
  });

  it('刷新按钮跑一次动态选股并重读文档', async () => {
    const base = baseDocument();
    const doc = {
      ...base,
      groups: [{
        ...base.groups[0]!,
        dynamic: {
          prompt: '成交额前 5', provider: 'deepseek-account', model: 'deepseek-flash',
          lastRunAt: 1, lastStatus: 'ok' as const,
        },
      }, ...base.groups.slice(1)],
    };
    const mock = makeFetch(doc);
    const baseFetch = mock.fetch;
    const dynamicFetch = vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
      if (url.includes('/dynamic/models')) {
        return { ok: true, status: 200, json: async () => ({ models: [{ provider: 'deepseek-account', id: 'deepseek-flash', name: 'Flash' }] }) };
      }
      if (url.includes('/dynamic/run')) {
        return { ok: true, status: 200, json: async () => ({ groupId: 'g1' }) };
      }
      if (url.includes('exchangeInfo')) {
        return { ok: true, status: 200, json: async () => ({ symbols: [{ symbol: 'BTCUSDT', baseAsset: 'BTC', quoteAsset: 'USDT', status: 'TRADING' }] }) };
      }
      return baseFetch(url, init);
    });
    vi.stubGlobal('fetch', dynamicFetch);
    const { view } = render({ scope: { kind: 'workspace', workspace: '/w', sessionId: 's' } });
    await flush(async () => { await Promise.resolve(); });
    await chooseGroup(view, 'g1');
    await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    await click(part(view, 'dynamic-refresh'));
    await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    expect(dynamicFetch.mock.calls.some(([url]) => String(url).includes('/dynamic/run'))).toBe(true);
    expect(part(view, 'dynamic-bar')).not.toBeUndefined();
    view.unmount();
  });



});

/**
 * 三个分组 + 每个分组一条 membership,其中 `g2` 是 `g1` 的子分组。分组排序用例
 * 要能证明:换的只是顺序,分组 id/名称/父级与每条自选都还是原来那条。
 *
 * 嵌套是刻意的:全都 `parentId: null` 的夹具里,「父级原样保留」这条断言是空的 ——
 * 把父级丢掉或按顺序重算都能让它通过。
 */
function orderingDocument(): WatchlistDocument {
  return {
    schemaVersion: 3,
    revision: 7,
    createdAt: 1,
    updatedAt: 1,
    groups: [
      { id: 'g1', name: '核心', parentId: null, order: 0 },
      { id: 'g2', name: '科技', parentId: 'g1', order: 1 },
      { id: 'g3', name: '能源', parentId: null, order: 2 },
    ],
    items: [
      { id: 'i-0', venue: 'cn', ticker: '0', groupId: 'g1', order: 0, addedAt: 1 },
      { id: 'i-1', venue: 'cn', ticker: '1', groupId: 'g2', order: 0, addedAt: 1 },
      { id: 'i-2', venue: 'cn', ticker: '2', groupId: 'g3', order: 0, addedAt: 1 },
    ],
  };
}

/** 设置面板里的分组行(顺序就是显示顺序)。 */
function groupRows(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('.dsh-invest-watchlist-settings-watchlist')];
}

/** 设置面板里某个分组的那一行。 */
function groupRow(id: string): HTMLElement | null {
  return groupRows().find((one) => one.getAttribute('data-group-id') === id) ?? null;
}

/** 分组行的 id 顺序。 */
function groupRowIds(): Array<string | null> {
  return groupRows().map((one) => one.getAttribute('data-group-id'));
}

/** 「首先打开」下拉。 */
function opensFirstSelect(): HTMLSelectElement | null {
  return document.querySelector('[data-testid="settings-open-group"]');
}

/**
 * 一次 HTML5 拖动。
 *
 * 与工具栏排序同款:Firefox 只有在 dragstart 里真写过数据才开始拖,所以替身
 * dataTransfer 必须存在,顺便把写入的载荷钉住。
 */
async function dragGroup(from: HTMLElement | null, to: HTMLElement | null) {
  const dataTransfer = { effectAllowed: '', setData: vi.fn() };
  await flush(() => {
    const event = new Event('dragstart', { bubbles: true });
    Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
    from?.dispatchEvent(event);
  });
  await flush(() => {
    to?.dispatchEvent(new Event('dragover', { bubbles: true }));
    to?.dispatchEvent(new Event('drop', { bubbles: true }));
  });
  return dataTransfer;
}

/** 最近一次 `patch` 写进服务端的字段(分组排序只该走这一条写路径)。 */
function lastPatchBody(
  fake: ReturnType<typeof makeFetch>,
): Partial<WatchlistDocument> | undefined {
  for (const call of [...fake.calls].reverse()) {
    if (call.method !== 'PUT') continue;
    const body = call.body as { patch?: Partial<WatchlistDocument> } | undefined;
    if (body?.patch !== undefined) return body.patch;
  }
  return undefined;
}

describe('自选分组:首先打开', () => {
  it('存着的分组存在时,挂着就选中它', async () => {
    seedTablePrefs({ openGroupId: 'g2' });
    makeFetch(baseDocument());
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });

    // 选中的是 g2:分组按钮显示它的名字,表格里只剩 g2 那一行。
    expect(view.query('[data-testid="group-tabs"] [role="tab"][aria-selected="true"]')?.textContent).toContain('科技');
    expect(part(view, 'rows')?.textContent).toBe('1');
    view.unmount();
  });

  it('存着的分组不在了就回到全部,但不改写存储里的 id', async () => {
    seedTablePrefs({ openGroupId: 'g-gone' });
    makeFetch(baseDocument());
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });

    expect(view.query('[data-testid="group-tabs"] [role="tab"][aria-selected="true"]')?.textContent).toContain(DICT_EN['group.all']);
    expect(part(view, 'rows')?.textContent).toBe('2');
    /*
     * 只回退,不写盘。偏好键是 origin 级共享的,而分组 id 只属于这一份文档:
     * 这个窗口里指不到它(全局窗口读到的文档不同、或这份文档刚被替换),不代表
     * 另一个窗口/另一次打开该丢掉自己的「首先打开」。
     */
    expect(readTablePrefs().openGroupId).toBe('g-gone');
    view.unmount();
  });

});

describe('自选分组:导航浮层切组', () => {
  it('页面还没挂载时收到的请求,挂载后直接落在那个分组上', async () => {
    // 「首先打开」存的是 g1:用户从浮层点的 g2 必须赢过它。
    seedTablePrefs({ openGroupId: 'g1' });
    makeFetch(baseDocument());
    const navGroups = createWatchlistNavGroups();
    navGroups.select('g2');
    const { view } = render({ navGroups });
    await flush(async () => { await Promise.resolve(); });

    expect(view.query('[data-testid="group-tabs"] [role="tab"][aria-selected="true"]')?.textContent).toContain('科技');
    expect(part(view, 'rows')?.textContent).toBe('1');
    view.unmount();
  });

  it('已经挂载时浮层的切组立刻生效;手动换组后回报给浮层', async () => {
    makeFetch(baseDocument());
    const navGroups = createWatchlistNavGroups();
    const { view } = render({ navGroups });
    await flush(async () => { await Promise.resolve(); });

    await flush(() => { navGroups.select('g2'); });
    expect(view.query('[data-testid="group-tabs"] [role="tab"][aria-selected="true"]')?.textContent).toContain('科技');

    await flush(() => {
      part(view, 'group-tab-g1')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(navGroups.activeGroup()).toBe('g1');
    view.unmount();
  });
});

describe('自选分组:设置面板', () => {
  it('「首先打开」下拉绑定 openGroupId,也可以选回全部;分组计数不变', async () => {
    makeFetch(baseDocument());
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await openSettingsTab(view, 'tableSettings.watchlists');

    const select = opensFirstSelect();
    expect(select).not.toBeNull();
    expect(select?.value).toBe('');
    // 第一项是「全部分组」,后面每个分组一项(显示顺序 = order/name)。
    expect([...(select?.options ?? [])].map((one) => one.textContent))
      .toEqual([DICT_EN['tableSettings.opensFirstAll'], '核心', '科技']);
    // 每个分组各有一条自选:计数照旧,排序与下拉都不该动它。
    for (const [index, name] of ['核心', '科技'].entries()) {
      expect(groupRows()[index]?.textContent).toContain(name);
      expect(groupRows()[index]?.textContent).toContain('1');
    }

    await choose(select as Element, 'g2');
    expect(readTablePrefs().openGroupId).toBe('g2');
    await choose(select as Element, '');
    expect(readTablePrefs().openGroupId).toBe('');
    view.unmount();
  });

  it('存着的分组已经没了:下拉显示「全部分组」,不画一个不存在的选中项', async () => {
    seedTablePrefs({ openGroupId: 'g-gone' });
    makeFetch(baseDocument());
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await openSettingsTab(view, 'tableSettings.watchlists');

    expect(opensFirstSelect()?.value).toBe('');
    view.unmount();
  });

  it('拖动分组行:只把分组按落点顺序 patch 写回,成员关系不随这次写发出', async () => {
    const fake = makeFetch(orderingDocument());
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await openSettingsTab(view, 'tableSettings.watchlists');
    expect(groupRowIds()).toEqual(['g1', 'g2', 'g3']);

    // 把「能源」拖到第一行:落点是目标的位置,不是目标前面/后面。
    const dataTransfer = await dragGroup(groupRow('g3'), groupRow('g1'));
    expect(dataTransfer.setData).toHaveBeenCalledWith('text/plain', 'g3');
    expect(dataTransfer.effectAllowed).toBe('move');
    await flush(async () => { await Promise.resolve(); await Promise.resolve(); });

    const written = lastPatchBody(fake);
    expect(written).not.toBeUndefined();
    // 只发 groups:items/view 由服务端保留,另一个窗口同时改的成员关系
    // 不会被这份旧文档盖回去。
    expect(Object.keys(written ?? {})).toEqual(['groups']);
    // 顺序 = 落点顺序,order = 下标。
    expect(written?.groups?.map((group) => group.id)).toEqual(['g3', 'g1', 'g2']);
    expect(written?.groups?.map((group) => group.order)).toEqual([0, 1, 2]);
    // 换的只是顺序:id/名称/父级都还是原来那条(g2 仍在 g1 下面,没有因为排序变成顶层)。
    expect(written?.groups?.map((group) => [group.id, group.name, group.parentId])).toEqual([
      ['g3', '能源', null],
      ['g1', '核心', null],
      ['g2', '科技', 'g1'],
    ]);

    // 面板跟着新顺序画。
    expect(groupRowIds()).toEqual(['g3', 'g1', 'g2']);
    view.unmount();
  });

  it('Alt+↑/↓ 也能排序;两端不越界', async () => {
    const fake = makeFetch(orderingDocument());
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await openSettingsTab(view, 'tableSettings.watchlists');

    const nudge = async (id: string, key: 'ArrowUp' | 'ArrowDown'): Promise<void> => {
      await flush(() => {
        groupRow(id)?.dispatchEvent(new KeyboardEvent('keydown', { key, altKey: true, bubbles: true }));
      });
    };

    // 第一项再上移、最后一项再下移都不写。
    await nudge('g1', 'ArrowUp');
    await nudge('g3', 'ArrowDown');
    expect(lastPatchBody(fake)).toBeUndefined();

    await nudge('g2', 'ArrowUp');
    await flush(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(lastPatchBody(fake)?.groups?.map((group) => group.id)).toEqual(['g2', 'g1', 'g3']);
    expect(groupRowIds()).toEqual(['g2', 'g1', 'g3']);
    view.unmount();
  });

  it('拖到原位不写;applyGroupOrder 忽略未知 id 与重复、顺序没变时返回 undefined', async () => {
    const fake = makeFetch(orderingDocument());
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await openSettingsTab(view, 'tableSettings.watchlists');

    await dragGroup(groupRow('g2'), groupRow('g2'));
    await flush(async () => { await Promise.resolve(); });
    expect(lastPatchBody(fake)).toBeUndefined();

    const groups: readonly WatchlistGroup[] = orderingDocument().groups;
    // 顺序没变(含重复 id)→ 不写:一次没改变任何东西的拖动不该产生一次写入。
    expect(applyGroupOrder(groups, ['g1', 'g2', 'g3'])).toBeUndefined();
    expect(applyGroupOrder(groups, ['g1', 'g2', 'g3', 'g3'])).toBeUndefined();
    // 未知 id 被丢掉,重复只认第一次出现。
    const reordered = applyGroupOrder(groups, ['g2', 'nope', 'g2', 'g1', 'g3']);
    expect(reordered?.map((group) => group.id)).toEqual(['g2', 'g1', 'g3']);
    expect(reordered?.map((group) => group.order)).toEqual([0, 1, 2]);
    // 只给一部分时,漏掉的分组按当前顺序补在后面:整组消失比顺序难看糟得多。
    expect(applyGroupOrder(groups, ['g3'])?.map((group) => group.id))
      .toEqual(['g3', 'g1', 'g2']);
    view.unmount();
  });
});


/*
 * 主从布局:宽屏右栏常驻详情、窄屏点行整页打开。
 * 详情页本身是核心组件,这里用一个替身记录它收到的 active/variant —— 主表要钉的
 * 是「把它放在哪、什么时候开」,不是盘口三段怎么画。
 */
function emptySnapshot(): InstrumentDetailSnapshot {
  return {
    id: 'fake',
    target: { ticker: '' },
    symbols: [],
    template: { id: 'default', resolvedBy: 'default', status: 'ready' },
    tab: 'core:depth',
    tabs: [],
    visible: false,
    sections: {
      news: { status: 'loading' },
      announcements: { status: 'loading' },
      profile: { status: 'loading' },
    },
    version: 0,
  };
}

function fakeDetailFace(): InstrumentDetailFace {
  const emptySlots = {
    registerTab: () => () => undefined,
    registerTabFilter: () => () => undefined,
    registerHeader: () => () => undefined,
    registerHeaderAction: () => () => undefined,
    registerFact: () => () => undefined,
    registerChart: () => () => undefined,
    registerChartOverlay: () => () => undefined,
    registerChartToolbar: () => () => undefined,
    snapshot: () => ({ tabs: [], filters: [], headers: [], headerActions: [], facts: [], charts: [], chartOverlays: [], chartToolbars: [] }),
    subscribe: () => () => undefined,
  };
  return {
    open: async () => ({ ok: false, code: 'ui-not-ready', message: 'test face' }),
    close: () => undefined,
    isOpen: () => false,
    getSnapshot: () => undefined,
    subscribe: () => () => undefined,
    templates: {
      register: () => () => undefined,
      get: () => undefined,
      list: () => [],
      subscribe: () => () => undefined,
      resolve: async () => ({ id: 'default', resolvedBy: 'default' }),
    },
    slots: emptySlots,
    focused: () => undefined,
    global: () => undefined,
    create(rawOptions) {
      const options = rawOptions ?? {};
      let state = emptySnapshot();
      const listeners = new Set<() => void>();
      const notify = (): void => { for (const listener of [...listeners]) listener(); };
      const controller: InstrumentDetailController = {
        id: 'fake',
        getSnapshot: () => state,
        subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
        setTarget: vi.fn((target, symbols) => {
          state = { ...state, target, ...(symbols === undefined ? {} : { symbols }) };
          notify();
        }),
        setQuoteHint() { /* 测试不关心 */ },
        setColors() { /* 测试不关心 */ },
        setChrome: vi.fn(),
        setTab: () => false,
        prefetchTabs: () => undefined,
        back: () => { options.onBack?.(); },
        search: () => { options.onSearch?.(); },
        pager: (delta) => { options.onSelect?.({ venue: 'cn', ticker: delta > 0 ? '1' : '0' }); },
        loadMore: async () => undefined,
        setTemplate: () => undefined,
        setVisible: vi.fn((visible: boolean) => { state = { ...state, visible }; notify(); }),
        setEnvironmentVisible: () => undefined,
        refresh: () => undefined,
        focus: () => options.onFocus?.(),
        attachChart: () => undefined,
        getChartPort: () => undefined,
        dispose: () => listeners.clear(),
      };
      const View = () => {
        const current = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
        return createElement('div', {
          'data-testid': 'fake-instrument-detail',
          'data-active': current.target.ticker,
          'data-variant': options.variant ?? 'page',
          'data-count': String(current.symbols.length),
        },
        createElement('button', { type: 'button', 'data-testid': 'fake-detail-back', onClick: () => controller.back() }, 'back'),
        createElement('button', { type: 'button', 'data-testid': 'fake-detail-search', onClick: () => controller.search() }, 'search'),
        createElement('button', { type: 'button', 'data-testid': 'fake-detail-next', onClick: () => controller.pager(1) }, 'next'));
      };
      return { id: 'fake', controller, View, mount: () => () => undefined, dispose: vi.fn() };
    },
  };
}

function detailInvest() {
  return {
    features: ['windowType', 'watchlist', 'instrumentDetail'],
    openWindow: vi.fn(),
    setActiveInstrument: vi.fn(),
    registerWindowType: vi.fn(),
    instrumentDetail: fakeDetailFace(),
    watchlist: {
      features: [],
      snapshot: () => ({ columns: [], rowActions: [], detailTabs: [] }),
      subscribe: () => () => undefined,
    },
  };
}

describe('主从布局:自选 + 标的详情', () => {
  function stubPanelWidth() {
    const callbacks: ResizeObserverCallback[] = [];
    class TestResizeObserver {
      constructor(callback: ResizeObserverCallback) { callbacks.push(callback); }
      observe(): void { /* jsdom 没有布局 */ }
      unobserve(): void { /* noop */ }
      disconnect(): void { /* noop */ }
    }
    vi.stubGlobal('ResizeObserver', TestResizeObserver);
    return {
      resize(width: number): void {
        for (const callback of [...callbacks]) {
          callback([{ contentRect: { width } } as ResizeObserverEntry], {} as never);
        }
      },
    };
  }

  it('宽屏右栏先空着,点行才挂详情并跟着换', async () => {
    makeFetch();
    const resize = stubPanelWidth();
    const { view } = render({ invest: detailInvest() });
    await flush(async () => { await Promise.resolve(); });
    await flush(() => { resize.resize(1000); });

    // 没选中就不占右栏:列表吃满宽度,也不建详情实例的 View。
    expect(part(view, 'watchlist-detail-pane')).toBeUndefined();
    expect(part(view, 'watchlist-splitter')).toBeUndefined();
    expect(part(view, 'fake-instrument-detail')).toBeUndefined();

    await click(view.query('[data-testid="select-second"]') as HTMLElement);
    expect(part(view, 'watchlist-detail-pane')).not.toBeUndefined();
    expect(part(view, 'watchlist-splitter')?.getAttribute('role')).toBe('separator');
    const detail = part(view, 'fake-instrument-detail');
    expect(detail?.getAttribute('data-variant')).toBe('pane');
    expect(detail?.getAttribute('data-active')).toBe('1');
    // 主表把自己拿到的名字/代码交下去,详情页首屏不必等接口。
    expect(detail?.getAttribute('data-count')).toBe('2');

    await click(view.query('[data-testid="select-first"]') as HTMLElement);
    expect(part(view, 'fake-instrument-detail')?.getAttribute('data-active')).toBe('0');
    // 宽屏点行不切整页。
    expect(part(view, 'watchlist-surface')?.classList.contains('is-detail-full')).toBe(false);
    view.unmount();
  });

  it('行点击把 target 交给实例；关闭只 setVisible(false)，实例不 dispose', async () => {
    makeFetch();
    const invest = detailInvest();
    const create = vi.spyOn(invest.instrumentDetail, 'create');
    const resize = stubPanelWidth();
    const { view } = render({ invest });
    await flush(async () => { await Promise.resolve(); });
    await flush(() => { resize.resize(1000); });
    const instance = create.mock.results[0]?.value as InstrumentDetailInstance;
    // 没选中时不挂详情:实例在,但从不 setVisible(true)。
    expect(instance.controller.setTarget).not.toHaveBeenCalled();
    expect(instance.controller.setVisible).not.toHaveBeenCalledWith(true);
    await click(view.query('[data-testid="select-first"]') as HTMLElement);
    expect(instance.controller.setTarget).toHaveBeenCalledWith(
      expect.objectContaining({ venue: 'cn', ticker: '0' }),
      expect.arrayContaining([expect.objectContaining({ venue: 'cn', ticker: '0' })]),
    );
    expect(instance.controller.setVisible).toHaveBeenLastCalledWith(true);
    await flush(() => { resize.resize(500); });
    // 窄栏里点行会压一页详情,所以仍然可见;返回之后才隐藏。
    await click(view.query('[data-testid="fake-detail-back"]') as HTMLElement);
    expect(instance.controller.setVisible).toHaveBeenLastCalledWith(false);
    expect(instance.dispose).not.toHaveBeenCalled();
    view.unmount();
  });

  it('宽窄切换复用同一个详情实例', async () => {
    makeFetch();
    const invest = detailInvest();
    const create = vi.spyOn(invest.instrumentDetail, 'create');
    const resize = stubPanelWidth();
    const { view } = render({ invest });
    await flush(async () => { await Promise.resolve(); });
    await flush(() => { resize.resize(1000); });
    expect(create).toHaveBeenCalledTimes(1);
    await flush(() => { resize.resize(500); });
    await click(view.query('[data-testid="select-first"]') as HTMLElement);
    expect(create).toHaveBeenCalledTimes(1);
    await flush(() => { resize.resize(1000); });
    expect(create).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  it('默认右侧栏宽度(647)就分栏,不必先全屏', async () => {
    makeFetch();
    const resize = stubPanelWidth();
    const { view } = render({ invest: detailInvest() });
    await flush(async () => { await Promise.resolve(); });
    await flush(() => { resize.resize(647); });
    expect(part(view, 'watchlist-detail-pane')).toBeUndefined();
    await click(view.query('[data-testid="select-first"]') as HTMLElement);
    expect(part(view, 'watchlist-detail-pane')).not.toBeUndefined();
    expect(part(view, 'fake-instrument-detail')?.getAttribute('data-variant')).toBe('pane');
    view.unmount();
  });

  it('窄屏点行打开整页详情,返回回到列表', async () => {
    makeFetch();
    const resize = stubPanelWidth();
    const { view } = render({ invest: detailInvest() });
    await flush(async () => { await Promise.resolve(); });
    await flush(() => { resize.resize(500); });
    expect(part(view, 'watchlist-detail-pane')).toBeUndefined();
    expect(part(view, 'watchlist-grid')).not.toBeUndefined();

    await click(view.query('[data-testid="select-first"]') as HTMLElement);
    const root = part(view, 'watchlist-surface');
    expect(root?.classList.contains('is-detail-full')).toBe(true);
    expect(root?.getAttribute('data-layout')).toBe('detail');
    expect(part(view, 'fake-instrument-detail')?.getAttribute('data-variant')).toBe('pane');
    expect(part(view, 'fake-instrument-detail')?.getAttribute('data-active')).toBe('0');
    // 列表还在（同一棵主树），只是被窄屏类隐藏；详情 pane 吃满。
    expect(view.query('[data-testid="watchlist-grid"]')).not.toBeNull();

    await click(view.query('[data-testid="fake-detail-back"]') as HTMLElement);
    expect(root?.classList.contains('is-detail-full')).toBe(false);
    expect(part(view, 'watchlist-grid')).not.toBeUndefined();
    expect(document.activeElement).toBe(part(view, 'watchlist-grid'));
    view.unmount();
  });

  it('详情页的搜索入口打开添加/搜索标的弹层', async () => {
    makeFetch();
    const resize = stubPanelWidth();
    const { view } = render({ invest: detailInvest() });
    await flush(async () => { await Promise.resolve(); });
    await flush(() => { resize.resize(500); });
    await click(view.query('[data-testid="select-first"]') as HTMLElement);
    await click(view.query('[data-testid="fake-detail-search"]') as HTMLElement);
    expect(document.querySelector('[data-testid="batch-dialog"]')).not.toBeNull();
    view.unmount();
    document.body.replaceChildren();
  });

  it('没有 instrumentDetail 能力的旧核心:不出现分栏,退回原来的底部详情', async () => {
    makeFetch();
    const resize = stubPanelWidth();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await flush(() => { resize.resize(1000); });
    expect(part(view, 'watchlist-detail-pane')).toBeUndefined();
    expect(part(view, 'watchlist-splitter')).toBeUndefined();
    view.unmount();
  });

  it('Vela 面板够宽时列表 + 详情分栏,详情自带的 Vela 图不挂', async () => {
    makeFetch();
    const invest = detailInvest();
    const create = vi.spyOn(invest.instrumentDetail, 'create');
    const resize = stubPanelWidth();
    const { view } = render({ velaPanel: true, invest });
    await flush(async () => { await Promise.resolve(); });
    await flush(() => { resize.resize(700); });
    expect(part(view, 'watchlist-detail-pane')).toBeUndefined();
    await click(view.query('[data-testid="select-first"]') as HTMLElement);
    expect(part(view, 'watchlist-detail-pane')).not.toBeUndefined();
    expect(part(view, 'watchlist-splitter')).not.toBeUndefined();
    expect(part(view, 'fake-instrument-detail')?.getAttribute('data-variant')).toBe('pane');
    const instance = create.mock.results[0]?.value as InstrumentDetailInstance;
    // 分栏里列表一直在:出口是关闭详情;旁边就是主图:详情不再挂自己的 Vela 图。
    expect(instance.controller.setChrome).toHaveBeenLastCalledWith({ back: true, backStyle: 'close', chart: false });
    view.unmount();
  });

  it('Vela 面板未最大化时详情整页也不挂自己的 Vela 图(主图在左侧)', async () => {
    makeFetch();
    const invest = detailInvest();
    const create = vi.spyOn(invest.instrumentDetail, 'create');
    const resize = stubPanelWidth();
    // 宽屏并排的 400px 面板:详情是面板内整页,但主图就在旁边。
    const { view } = render({ velaPanel: true, invest, panelMaximized: () => false });
    await flush(async () => { await Promise.resolve(); });
    await flush(() => { resize.resize(400); });
    const instance = create.mock.results[0]?.value as InstrumentDetailInstance;
    expect(instance.controller.setChrome).toHaveBeenLastCalledWith({ back: true, backStyle: 'back', chart: false });

    await click(view.query('[data-testid="select-first"]') as HTMLElement);
    expect(part(view, 'watchlist-surface')?.classList.contains('is-detail-full')).toBe(true);
    expect(instance.controller.setChrome).toHaveBeenLastCalledWith({ back: true, backStyle: 'back', chart: false });
    view.unmount();
  });

  it('宽屏 tab/窗口里详情保留自己的 Vela 图', async () => {
    makeFetch();
    const invest = detailInvest();
    const create = vi.spyOn(invest.instrumentDetail, 'create');
    const resize = stubPanelWidth();
    const { view } = render({ invest });
    await flush(async () => { await Promise.resolve(); });
    await flush(() => { resize.resize(1000); });
    const instance = create.mock.results[0]?.value as InstrumentDetailInstance;
    // tab/窗口里详情是唯一一张图,不能跟着图表页侧栏一起省掉。
    expect(instance.controller.setChrome).toHaveBeenLastCalledWith({ back: true, backStyle: 'close', chart: true });
    view.unmount();
  });

  it('Vela 面板窄时点行压栈到整页详情,翻页换页,返回弹出', async () => {
    makeFetch();
    const invest = detailInvest();
    const create = vi.spyOn(invest.instrumentDetail, 'create');
    const resize = stubPanelWidth();
    // 窄屏首次打开会被核心最大化:主图被盖住,详情该用自己的图。
    const { view } = render({ velaPanel: true, invest, panelMaximized: () => true });
    await flush(async () => { await Promise.resolve(); });
    await flush(() => { resize.resize(400); });
    expect(part(view, 'watchlist-detail-pane')).toBeUndefined();
    const instance = create.mock.results[0]?.value as InstrumentDetailInstance;
    expect(instance.controller.setChrome).toHaveBeenLastCalledWith({ back: true, backStyle: 'back', chart: true });

    await click(view.query('[data-testid="select-first"]') as HTMLElement);
    const root = part(view, 'watchlist-surface');
    expect(root?.classList.contains('is-detail-full')).toBe(true);
    expect(part(view, 'fake-instrument-detail')?.getAttribute('data-active')).toBe('0');
    expect(instance.controller.setChrome).toHaveBeenLastCalledWith({ back: true, backStyle: 'back', chart: true });

    // 详情里的左右翻页也换栈里的那一页,不会还记着旧 membership。
    await click(view.query('[data-testid="fake-detail-next"]') as HTMLElement);
    await flush(async () => { await Promise.resolve(); });
    expect(part(view, 'fake-instrument-detail')?.getAttribute('data-active')).toBe('1');

    await click(view.query('[data-testid="fake-detail-back"]') as HTMLElement);
    expect(root?.classList.contains('is-detail-full')).toBe(false);
    expect(part(view, 'watchlist-grid')).not.toBeUndefined();
    expect(instance.controller.setChrome).toHaveBeenLastCalledWith({ back: true, backStyle: 'back', chart: true });
    view.unmount();
  });

describe('自选分组 tablist 与管理', () => {
  it('分组名过长时只截断显示,title 保留完整名称', async () => {
    const doc = baseDocument();
    const longName = '消费电子与半导体设备材料供应链观察清单';
    makeFetch({
      ...doc,
      groups: doc.groups.map((group) => (group.id === 'g2' ? { ...group, name: longName } : group)),
    });
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });

    const tab = part(view, 'group-tab-g2');
    expect(tab?.getAttribute('title')).toBe(longName);
    expect(tab?.querySelector('.dsh-invest-watchlist-group-tab-label')?.textContent).toBe(longName);
    // 截断交给 CSS:标签有最大宽度与省略号,tab 本身不换行。
    expect(WATCHLIST_CSS).toMatch(/\.dsh-invest-watchlist-group-tab-label \{[^}]*max-width: 168px/);
    expect(WATCHLIST_CSS).toMatch(/\.dsh-invest-watchlist-group-tab-label \{[^}]*text-overflow: ellipsis/);
    view.unmount();
  });

  it('点分组 tab 记录当天的浏览计数并写回 hosts 文档', async () => {
    const fake = makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await click(part(view, 'group-tab-g2'));
    await flush(async () => { await Promise.resolve(); });
    expect(part(view, 'group-tab-g2')?.getAttribute('aria-selected')).toBe('true');
    const key = (() => {
      const date = new Date();
      return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    })();
    const put = fake.calls.filter((call) => call.method === 'PUT')
      .map((call) => JSON.stringify(call.body))
      .find((body) => body.includes('"views"'));
    expect(put).toBeDefined();
    expect(put).toContain(key);
    expect(put).toContain('"g2"');
    view.unmount();
  });

  it('管理按钮打开分组管理:显示描述/动态标签/浏览天数,可按浏览天数排序', async () => {
    const doc = baseDocument();
    const fake = makeFetch({
      ...doc,
      groups: [
        { ...doc.groups[0]!, description: '核心持仓', views: { '2024-01-01': 3, '2024-01-02': 1 } },
        { ...doc.groups[1]!, dynamic: {
          prompt: '成交额前 5', provider: 'deepseek-account', model: 'deepseek-flash',
          lastStatus: 'ok' as const,
        } },
      ],
    });
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await click(part(view, 'group-manage'));
    await flush(async () => { await Promise.resolve(); });
    const manager = document.querySelector('[data-testid="group-manager"]');
    expect(manager).not.toBeNull();
    expect(manager?.textContent).toContain('核心持仓');
    expect(manager?.textContent).toContain(DICT_EN['group.dynamicTag']);
    expect(manager?.textContent).toContain(DICT_EN['group.views'].replace('{n}', '2'));

    const auto = [...(manager?.querySelectorAll('button') ?? [])]
      .find((one) => one.textContent?.includes(DICT_EN['group.sortAuto']));
    await click(auto);
    await flush(async () => { await Promise.resolve(); });
    const put = fake.calls.filter((call) => call.method === 'PUT')
      .map((call) => JSON.stringify(call.body))
      .find((body) => body.includes('"order":0'));
    expect(put).toBeDefined();
    await click(document.querySelector('[data-testid="group-manager-close"]'));
    expect(document.querySelector('[data-testid="group-manager"]')).toBeNull();
    view.unmount();
  });

  it('创建分组菜单打开宿主弹窗', async () => {
    makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await click(part(view, 'group-create'));
    expect(part(view, 'group-create-menu')).not.toBeUndefined();
    await click(menuItemByText(view, 'group-create-menu', DICT_EN['group.new']));
    const dialog = document.querySelector('[data-testid="group-dialog-input"]')?.closest('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.getAttribute('aria-label')).toBe(DICT_EN['group.new']);
    // tab 栏里不再就地展开输入行。
    expect(part(view, 'group-draft-input')).toBeUndefined();
    view.unmount();
  });
});
});

describe('行情窗口接线', () => {
  it('可见行与可见列交给 subscribeRows', async () => {
    const calls: Array<{ rows: readonly { venue: string; ticker: string; market?: string }[]; fields: readonly string[] }> = [];
    const quotes = {
      subscribeRows: vi.fn((window: { rows: readonly { venue: string; ticker: string; market?: string }[]; fields: readonly string[] }) => {
        calls.push(window);
        return () => {};
      }),
    };
    makeFetch();
    render({}, { features: ['windowType', 'watchlist', 'quoteFields'], quotes });
    await flush(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(calls.length).toBeGreaterThan(0);
    const window = calls.at(-1)!;
    expect(window.rows.map((row) => `${row.venue}:${row.ticker}`)).toEqual(['cn:0', 'cn:1']);
    expect(window.fields).toEqual(['amount', 'pct', 'price', 'spark']);
  });
});

describe('持仓页签', () => {
  /** 资产包服务面的最小替身（订阅即推首帧）。 */
  function positionsStore(portfolios: readonly Record<string, unknown>[]) {
    const source = {
      subscribe: vi.fn((
        _options: unknown,
        handlers: { onPortfolios(frame: unknown, meta: unknown): void },
      ) => {
        handlers.onPortfolios({ portfolios, failures: [] }, { asOf: 1_700_000_000_000 });
        return { stop: vi.fn(), refresh: vi.fn() };
      }),
    };
    return {
      source,
      store: {
        subscribe: () => () => undefined,
        getSnapshot: () => source,
      },
    };
  }

  /** 两个组合各持有一份 BTC:允许跨组合重复。 */
  const portfolios = [
    {
      id: 'acct:paper',
      label: 'Paper · Main',
      scope: { kind: 'account', accountId: 'paper' },
      asOf: 1,
      positions: [
        { venue: 'binance', ticker: 'BTCUSDT', market: 'spot', qty: 1, avgPrice: 60_000, markPrice: 65_000, notional: 65_000, unrealizedPnl: 5_000, weight: 1 },
        { venue: 'eth', ticker: 'ETHUSDT', market: 'spot', qty: 2, avgPrice: 3_000, markPrice: 2_800, notional: 5_600, unrealizedPnl: -400, weight: 0.2 },
      ],
    },
    {
      id: 'strat:btc',
      label: 'BTC 动量',
      scope: { kind: 'strategy', strategyId: 'btc' },
      asOf: 1,
      positions: [
        { venue: 'binance', ticker: 'BTCUSDT', market: 'spot', qty: 0.5, avgPrice: 61_000, markPrice: 65_000, notional: 32_500, unrealizedPnl: 2_000, weight: 1 },
      ],
    },
  ];

  it('第二个固定页签是持仓;点了之后按组合分段、同一标的跨组合各占一行', async () => {
    makeFetch();
    const { store } = positionsStore(portfolios);
    const { view } = render({ positionsService: store });
    await flush(async () => { await Promise.resolve(); });
    const tabs = view.queryAll('[data-testid="group-tabs"] [role="tab"]');
    expect(tabs.map((one) => one.getAttribute('data-group-id'))).toEqual([GROUP_ALL, GROUP_POSITIONS, 'g1', 'g2']);
    expect(part(view, 'group-tab-positions')?.textContent).toContain(DICT_EN['group.positions']);

    await chooseGroup(view, GROUP_POSITIONS);
    await flush(async () => { await Promise.resolve(); });

    expect(part(view, 'group-tab-positions')?.getAttribute('aria-selected')).toBe('true');
    expect(sectionLabels(view)).toEqual(['Paper · Main', 'BTC 动量']);
    expect(part(view, 'rows')?.textContent).toBe('3');
    const ids = view.queryAll('[data-id]').map((row) => row.getAttribute('data-id'));
    expect(ids).toEqual([
      'positions:acct:paper:0',
      'positions:acct:paper:1',
      'positions:strat:btc:0',
    ]);
    view.unmount();
  });

  it('先用上次缓存的持仓画表,推送回来再覆盖', async () => {
    makeFetch();
    const cached = [
      {
        id: 'acct:cached',
        label: 'Cached · Main',
        scope: { kind: 'account', accountId: 'cached' },
        asOf: 1,
        positions: [
          { venue: 'binance', ticker: 'BTCUSDT', market: 'spot', qty: 1, avgPrice: 60_000, markPrice: 65_000, notional: 65_000, unrealizedPnl: 5_000, weight: 1 },
        ],
      },
    ];
    const fresh = [
      {
        id: 'acct:fresh',
        label: 'Fresh · Main',
        scope: { kind: 'account', accountId: 'fresh' },
        asOf: 2,
        positions: [
          { venue: 'binance', ticker: 'ETHUSDT', market: 'spot', qty: 2, avgPrice: 3_000, markPrice: 3_100, notional: 6_200, unrealizedPnl: 200, weight: 1 },
        ],
      },
    ];
    const cacheKey = 'dsh-invest-watchlist:positions:v2:workspace:/work/demo';
    localStorage.setItem(cacheKey, JSON.stringify({ portfolios: cached, updatedAt: 1_700_000_000_000 }));
    let handlers: { onPortfolios(frame: unknown, meta: unknown): void } | undefined;
    const source = {
      subscribe: vi.fn((_options: unknown, next: typeof handlers) => {
        handlers = next;
        return { stop: vi.fn(), refresh: vi.fn() };
      }),
    };
    const store = { subscribe: () => () => undefined, getSnapshot: () => source };
    const { view } = render({
      positionsService: store,
      scope: { kind: 'workspace', workspaceId: null, sessionId: null },
      workspace: '/work/demo',
    });
    await flush(async () => { await Promise.resolve(); });
    await chooseGroup(view, GROUP_POSITIONS);
    await flush(async () => { await Promise.resolve(); });

    // 订阅还一帧都没回:表上已经是缓存行,不是一片「正在读取持仓…」。
    expect(part(view, 'rows')?.textContent).toBe('1');
    expect(view.text()).not.toContain(DICT_EN['positions.loading']);
    expect(view.queryAll('[data-id]').map((row) => row.getAttribute('data-id')))
      .toEqual(['positions:acct:cached:0']);
    expect(source.subscribe).toHaveBeenCalledTimes(1);

    await flush(() => { handlers?.onPortfolios({ portfolios: fresh, failures: [] }, { asOf: 2 }); });
    expect(part(view, 'rows')?.textContent).toBe('1');
    expect(view.queryAll('[data-id]').map((row) => row.getAttribute('data-id')))
      .toEqual(['positions:acct:fresh:0']);
    // 新的一帧也落缓存:下一次打开先画它。
    const stored = JSON.parse(localStorage.getItem(cacheKey) ?? 'null') as
      { updatedAt?: number; portfolios?: Array<{ id: string }> };
    expect(stored.updatedAt).toBe(2);
    expect(stored.portfolios?.map((one) => one.id)).toEqual(['acct:fresh']);
    localStorage.removeItem(cacheKey);
    view.unmount();
  });

  it('组合增量 base 对不上时重新订阅', async () => {
    makeFetch();
    let handlers: {
      onPortfolios(frame: unknown, meta: unknown): void;
      onDelta?(delta: unknown, meta: unknown): void;
    } | undefined;
    const source = {
      subscribe: vi.fn((_options: unknown, next: typeof handlers) => {
        handlers = next;
        return { stop: vi.fn(), refresh: vi.fn() };
      }),
    };
    const store = { subscribe: () => () => undefined, getSnapshot: () => source };
    const { view } = render({ positionsService: store });
    await flush(async () => { await Promise.resolve(); });
    await chooseGroup(view, GROUP_POSITIONS);
    await flush(async () => { await Promise.resolve(); });
    expect(source.subscribe).toHaveBeenCalledTimes(1);

    handlers?.onPortfolios({ portfolios: [], failures: [] }, { asOf: 1 });
    handlers?.onDelta?.({
      upsert: [],
      remove: [],
      failures: [],
      base: 99,
      seq: 100,
    }, { asOf: 2 });
    await flush(async () => { await Promise.resolve(); });
    expect(source.subscribe).toHaveBeenCalledTimes(2);
    view.unmount();
  });

  it('持仓页的搜索只筛持仓', async () => {
    makeFetch();
    const { store } = positionsStore(portfolios);
    const { view } = render({ positionsService: store });
    await flush(async () => { await Promise.resolve(); });
    await chooseGroup(view, GROUP_POSITIONS);
    await flush(async () => { await Promise.resolve(); });
    const search = view.query('input[type="search"]');
    if (!search) throw new Error('search input missing');
    await typeInto(search, 'ETH');
    await flush(async () => { await Promise.resolve(); });
    expect(part(view, 'rows')?.textContent).toBe('1');
    expect(view.queryAll('[data-id]').map((row) => row.getAttribute('data-id')))
      .toEqual(['positions:acct:paper:1']);
    expect(sectionLabels(view)).toEqual(['Paper · Main']);
    view.unmount();
  });

  it('没有资产插件时不画持仓页签', async () => {
    makeFetch();
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    expect(part(view, 'group-tab-positions')).toBeUndefined();
    expect(view.queryAll('[data-testid="group-tabs"] [role="tab"]').map((one) => one.getAttribute('data-group-id')))
      .not.toContain(GROUP_POSITIONS);
    view.unmount();
  });
});

describe('窄屏动态分组', () => {
  it('面板 < 640 时压进核心页面栈,不画弹窗', async () => {
    makeFetch();
    const resize = stubResizeObserver();
    const opened: Array<{ kind: string }> = [];
    const back = vi.fn();
    const pages = {
      open: vi.fn((args: { kind: string }) => {
        opened.push(args);
        return 'page:1';
      }),
      top: vi.fn(() => ({ id: 'page:1', kind: WATCHLIST_DYNAMIC_PAGE, params: {}, title: '动态分组' })),
      back,
    } as never;
    const { view } = render({ pages });
    await flush(async () => { await Promise.resolve(); });
    await flush(() => { resize.resize(390); });
    await click(part(view, 'group-create'));
    await click(menuItemByText(view, 'group-create-menu', DICT_EN['group.createDynamic']));

    expect(opened.map((one) => one.kind)).toEqual([WATCHLIST_DYNAMIC_PAGE]);
    // 弹窗不画；表单面已交给页面栈。
    expect(view.query('[data-testid="dynamic-dialog"]')).toBeNull();
    expect(dynamicPageFace()).toBeDefined();

    const page = mount(createElement(WatchlistDynamicPage));
    expect(page.query('[data-testid="dynamic-page"]')).not.toBeNull();
    expect(page.text()).toContain(DICT_EN['dynamic.title']);
    await flush(() => {
      const cancel = [...(page.queryAll('button'))]
        .find((one) => one.textContent === DICT_EN['dynamic.cancel']);
      (cancel as HTMLElement | undefined)?.click();
    });
    expect(back).toHaveBeenCalled();
    page.unmount();
    view.unmount();
    clearDynamicPageFace(dynamicPageFace());
  });
});

describe('源清单缓存', () => {
  it('Source list from localStorage is already there when the add dialog opens', async () => {
    resetSourcesStore();
    localStorage.setItem(INVEST_SOURCES_STORAGE_KEY, JSON.stringify({
      at: Date.now(),
      sources: [{
        id: 'zzz-cached',
        label: { zh: '缓存源', en: 'ZZZ-Cached-Source' },
        venue: { capabilities: { enumerate: true } },
      }],
    }));
    const fake = makeFetch();
    const base = fake.fetch;
    vi.stubGlobal('fetch', vi.fn((url: string, init?: { method?: string }) => (
      url.includes('/dsh-invest/sources') ? new Promise(() => { /* 永远不回来 */ }) : base(url, init)
    )));
    const { view } = render();
    await flush(async () => { await Promise.resolve(); });
    await click(part(view, 'batch-add-button'));
    await flush(async () => { await Promise.resolve(); });
    const options = [...document.querySelectorAll('[data-testid="batch-dialog"] option')]
      .map((one) => one.textContent ?? '');
    expect(options).toContain('ZZZ-Cached-Source');
    view.unmount();
  });

  it('两个表面同时挂载时只读一次 /sources', async () => {
    const fake = makeFetch();
    const first = render();
    const second = render();
    await flush(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(fake.calls.filter((call) => call.url.includes('/dsh-invest/sources'))).toHaveLength(1);
    first.view.unmount();
    second.view.unmount();
  });
});

/* ───────────────────────── 分组页签右键菜单 ───────────────────────── */

/** 两个分组、一条 membership 的画布。 */
function tabMenuDocument(): WatchlistDocument {
  return {
    schemaVersion: 3,
    revision: 1,
    createdAt: 1,
    updatedAt: 1,
    groups: [
      { id: 'g1', name: '核心', parentId: null, order: 0 },
      { id: 'g2', name: '科技', parentId: null, order: 1 },
    ],
    items: [
      { id: 'btc', venue: 'binance', ticker: 'BTCUSDT', groupId: 'g1', order: 0, addedAt: 1 },
      { id: 'eth', venue: 'binance', ticker: 'ETHUSDT', groupId: 'g2', order: 0, addedAt: 1 },
    ],
  };
}

/** 挂载 + 等首帧。 */
async function renderTabMenu(doc: WatchlistDocument = tabMenuDocument()) {
  const api = makeFetch(doc);
  const mounted = render();
  await flush(async () => { await Promise.resolve(); });
  return { ...mounted, api };
}

/** 右键一个分组页签，返回菜单根。 */
async function openGroupTabMenu(
  view: ReturnType<typeof mount>,
  groupId: string,
): Promise<HTMLElement | undefined> {
  const testId = groupId === GROUP_ALL
    ? 'group-tab-all'
    : groupId === GROUP_POSITIONS
      ? 'group-tab-positions'
      : `group-tab-${groupId}`;
  const tab = part(view, testId);
  if (tab === undefined) throw new Error(`missing tab ${groupId}`);
  await flush(() => {
    tab.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 30 }));
  });
  return part(view, 'group-menu');
}

/** 菜单里按文案找一项。 */
function groupMenuItem(view: ReturnType<typeof mount>, text: string): HTMLElement | undefined {
  return [...(part(view, 'group-menu')?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])]
    .find((one) => one.textContent === text);
}

/** 等一拍（焦点回收用的是 setTimeout 0）。 */
async function nextTick(): Promise<void> {
  await flush(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
}

describe('分组页签右键菜单', () => {
  it('右键只开菜单、不切组；菜单有组名与成员数，动作齐全', async () => {
    const { view } = await renderTabMenu();
    const menu = await openGroupTabMenu(view, 'g2');
    expect(menu).not.toBeUndefined();
    expect(part(view, 'group-tab-g2')?.getAttribute('data-tab-menu-target')).toBe('true');
    // 当前选中仍是「全部」。
    expect(part(view, 'group-tab-all')?.getAttribute('aria-selected')).toBe('true');
    expect(menu?.querySelector('[data-menu-label]')?.textContent).toBe('科技 · 1 symbols');
    expect([...menu!.querySelectorAll('[role="menuitem"]')].map((one) => one.textContent)).toEqual([
      DICT_EN['group.rename'],
      DICT_EN['group.color'],
      DICT_EN['group.moveUp'],
      DICT_EN['group.moveDown'],
      DICT_EN['group.share'],
      DICT_EN['group.delete'],
      DICT_EN['group.manage'],
    ]);
    expect(menu?.querySelectorAll('[role="separator"]')).toHaveLength(2);
    view.unmount();
  });

  it('重命名提交到正确分组；与其它分组同名时禁用提交', async () => {
    const { view, api } = await renderTabMenu();
    await openGroupTabMenu(view, 'g2');
    await click(groupMenuItem(view, DICT_EN['group.rename']));
    const input = document.querySelector('[data-testid="group-dialog-input"]') as HTMLInputElement;
    expect(input.value).toBe('科技');
    await typeInto(input, '科技成长');
    await click(document.querySelector('[data-testid="group-dialog-create"]'));
    expect(api.document.groups.find((one) => one.id === 'g2')?.name).toBe('科技成长');
    expect(part(view, 'group-tab-g2')?.textContent).toContain('科技成长');

    await openGroupTabMenu(view, 'g1');
    await click(groupMenuItem(view, DICT_EN['group.rename']));
    const again = document.querySelector('[data-testid="group-dialog-input"]') as HTMLInputElement;
    await typeInto(again, '科技成长');
    expect((document.querySelector('[data-testid="group-dialog-create"]') as HTMLButtonElement).disabled).toBe(true);
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(DICT_EN['group.nameTaken']);
    view.unmount();
  });

  it('上移 / 下移按同层写回 order；端点禁用', async () => {
    const { view, api } = await renderTabMenu();
    await openGroupTabMenu(view, 'g2');
    await click(groupMenuItem(view, DICT_EN['group.moveUp']));
    expect(api.document.groups.map((one) => [one.id, one.order])).toEqual([['g1', 1], ['g2', 0]]);
    expect(view.queryAll('[data-testid="group-tabs"] [role="tab"]').map((one) => one.getAttribute('data-group-id')))
      .toEqual([GROUP_ALL, 'g2', 'g1']);

    await openGroupTabMenu(view, 'g2');
    expect(groupMenuItem(view, DICT_EN['group.moveUp'])?.hasAttribute('disabled')).toBe(true);
    view.unmount();
  });

  it('颜色子菜单写回颜色', async () => {
    const { view, api } = await renderTabMenu();
    await openGroupTabMenu(view, 'g2');
    await click(groupMenuItem(view, DICT_EN['group.color']));
    const red = [...(part(view, 'group-menu')?.querySelectorAll<HTMLElement>('[data-submenu] [role="menuitem"]') ?? [])]
      .find((one) => one.textContent === 'Red');
    await click(red);
    expect(api.document.groups.find((one) => one.id === 'g2')?.color).toBe('red');
    view.unmount();
  });

  it('删除前确认，写明标的数；确认后分组与成员一起消失', async () => {
    const { view, api } = await renderTabMenu();
    await openGroupTabMenu(view, 'g2');
    await click(groupMenuItem(view, DICT_EN['group.delete']));
    expect(document.querySelector('[data-testid="group-delete-confirm"]')).not.toBeNull();
    expect(document.querySelector('[role="dialog"]')?.textContent)
      .toContain('科技有限公司'.slice(0, 2));
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('1 instruments');
    await click(document.querySelector('[data-testid="group-delete-confirm"]'));
    await nextTick();
    expect(api.document.groups.map((one) => one.id)).toEqual(['g1']);
    expect(api.document.items.map((one) => one.id)).toEqual(['btc']);
    expect(part(view, 'group-tab-g2')).toBeUndefined();
    view.unmount();
  });

  it('删除父分组时文案带子分组数，删完焦点落到仍存在的页签', async () => {
    const doc: WatchlistDocument = {
      ...tabMenuDocument(),
      groups: [
        { id: 'g1', name: '核心', parentId: null, order: 0 },
        { id: 'g1a', name: '半导体', parentId: 'g1', order: 0 },
        { id: 'g2', name: '科技', parentId: null, order: 1 },
      ],
      items: [
        { id: 'btc', venue: 'binance', ticker: 'BTCUSDT', groupId: 'g1', order: 0, addedAt: 1 },
        { id: 'eth', venue: 'binance', ticker: 'ETHUSDT', groupId: 'g1a', order: 0, addedAt: 1 },
      ],
    };
    const { view, api } = await renderTabMenu(doc);
    // 先切到 g2，删 g1 后焦点应落回当前选中页签。
    await chooseGroup(view, 'g2');
    await openGroupTabMenu(view, 'g1');
    await click(groupMenuItem(view, DICT_EN['group.delete']));
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('1 sub-groups');
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('2 instruments');
    await click(document.querySelector('[data-testid="group-delete-confirm"]'));
    await nextTick();
    expect(api.document.groups.map((one) => one.id)).toEqual(['g2']);
    expect(document.activeElement).toBe(part(view, 'group-tab-g2'));
    view.unmount();
  });

  it('分享 Markdown 复制整组，并给出复制结果提示', async () => {
    const writeText = vi.fn(async (text: string) => { void text; });
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const { view, onNotify } = await renderTabMenu();
    await openGroupTabMenu(view, 'g2');
    await click(groupMenuItem(view, DICT_EN['group.share']));
    const copy = [...(part(view, 'group-menu')?.querySelectorAll<HTMLElement>('[data-submenu] [role="menuitem"]') ?? [])]
      .find((one) => one.textContent === DICT_EN['group.copyMarkdown']);
    await click(copy);
    await flush(async () => { await Promise.resolve(); });
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(String(writeText.mock.calls[0]?.[0])).toContain('# 科技');
    expect(onNotify).toHaveBeenCalledWith(DICT_EN['group.copied']);
    view.unmount();
  });

  it('分享图片打开浮层，关闭后焦点回页签', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const { view } = await renderTabMenu();
    await openGroupTabMenu(view, 'g2');
    await click(groupMenuItem(view, DICT_EN['group.share']));
    const image = [...(part(view, 'group-menu')?.querySelectorAll<HTMLElement>('[data-submenu] [role="menuitem"]') ?? [])]
      .find((one) => one.textContent === DICT_EN['group.shareImage']);
    await click(image);
    expect(document.querySelector('[data-testid="group-share-image"]')).not.toBeNull();
    expect(document.activeElement).toBe(document.querySelector('[data-testid="group-share-close"]'));
    await click(document.querySelector('[data-testid="group-share-close"]'));
    await nextTick();
    expect(document.querySelector('[data-testid="group-share-image"]')).toBeNull();
    expect(document.activeElement).toBe(part(view, 'group-tab-g2'));
    view.unmount();
  });

  it('动态分组：刷新不切组，用 toast 报结果；编辑条件指向被点的分组', async () => {
    const doc: WatchlistDocument = {
      ...tabMenuDocument(),
      groups: [...tabMenuDocument().groups, {
        id: 'gd',
        name: '动量',
        parentId: null,
        order: 2,
        dynamic: { prompt: '成交额前 10', provider: 'p', model: 'm', refreshMode: 'sql' },
      }],
    };
    const { view, api, onNotify } = await renderTabMenu(doc);
    await openGroupTabMenu(view, 'gd');
    await click(groupMenuItem(view, DICT_EN['dynamic.refresh']));
    await flush(async () => { await Promise.resolve(); });
    expect(api.calls.some((call) => call.method === 'POST'
      && call.url.includes('watchlist/dynamic/run')
      && JSON.stringify(call.body) === JSON.stringify({ groupId: 'gd', persistResult: true }))).toBe(true);
    expect(onNotify).toHaveBeenCalledWith('动量 refreshed');
    expect(part(view, 'group-tab-all')?.getAttribute('aria-selected')).toBe('true');

    await openGroupTabMenu(view, 'gd');
    await click(groupMenuItem(view, DICT_EN['group.dynamicEdit']));
    expect((document.querySelector('[data-testid="dynamic-name"]') as HTMLInputElement).value).toBe('动量');
    expect((document.querySelector('[data-testid="dynamic-prompt"]') as HTMLTextAreaElement).value).toBe('成交额前 10');
    view.unmount();
  });

  it('文档未就绪时不开自定义菜单，也不吞原生右键', async () => {
    makeFetch(tabMenuDocument());
    const view = render().view;
    const tab = part(view, 'group-tab-all');
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 1, clientY: 2 });
    tab?.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(part(view, 'group-menu')).toBeUndefined();
    view.unmount();
  });
});

describe('分组页签右键菜单：关闭与哨兵页签', () => {
  it('Esc 关闭菜单，焦点回目标页签', async () => {
    const { view } = await renderTabMenu();
    await openGroupTabMenu(view, 'g2');
    await flush(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(part(view, 'group-menu')).toBeUndefined();
    await nextTick();
    expect(document.activeElement).toBe(part(view, 'group-tab-g2'));
    view.unmount();
  });

  it('「全部」页签给新建 / 动态 / 导入 / 管理，新建打开名称弹窗', async () => {
    const { view } = await renderTabMenu();
    const menu = await openGroupTabMenu(view, GROUP_ALL);
    expect([...(menu?.querySelectorAll('[role="menuitem"]') ?? [])].map((one) => one.textContent))
      .toEqual([
        DICT_EN['group.new'],
        DICT_EN['group.createDynamic'],
        DICT_EN['group.import'],
        DICT_EN['group.manage'],
      ]);
    await click(groupMenuItem(view, DICT_EN['group.new']));
    expect(document.querySelector('[data-testid="group-dialog-input"]')).not.toBeNull();
    view.unmount();
  });

  it('删除确认的取消不写文档，焦点回页签', async () => {
    const { view, api } = await renderTabMenu();
    const before = JSON.stringify(api.document);
    await openGroupTabMenu(view, 'g2');
    await click(groupMenuItem(view, DICT_EN['group.delete']));
    const cancel = [...document.querySelectorAll('[role="dialog"] button')]
      .find((one) => one.textContent === DICT_EN['group.cancel']);
    await click(cancel);
    await nextTick();
    expect(JSON.stringify(api.document)).toBe(before);
    expect(document.activeElement).toBe(part(view, 'group-tab-g2'));
    view.unmount();
  });
});

describe('分组名唯一：设置面板的新建入口', () => {
  it('与已有分组同名时禁用创建并提示', async () => {
    const { view } = await renderTabMenu();
    await openSettingsTab(view, 'tableSettings.watchlists');
    const input = document.querySelector('[data-testid="settings-new-group-name"]') as HTMLInputElement;
    await typeInto(input, '科技');
    const create = document.querySelector('[data-testid="settings-create-group"]') as HTMLButtonElement;
    expect(create.disabled).toBe(true);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect([...document.querySelectorAll('[role="alert"]')].map((node) => node.textContent))
      .toContain(DICT_EN['group.nameTaken']);
    view.unmount();
  });
});
