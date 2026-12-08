/**
 * 标的搜索:目录 provider 的 wire 映射、provider 注册表、浮层的防抖/取消/键盘/五态,
 * 以及首页头部打开浮层的接线。
 *
 * 断言的是行为:调用形状、AbortSignal、可断言的五态文本、DOM 的 combobox 契约,
 * 不碰宿主 `fetch` 的真实网络,也不伪造目录结果。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import type { InvestPagesApi } from 'dsh-invest/client/service';
import { HomePage } from '../../../src/client/components/home-page.tsx';
import { createInvestHomeRegistry } from '../../../src/client/account.ts';
import { HOME_TABS_SLOT } from '../../../src/client/constants.ts';
import { SYMBOL_SEARCH_PAGE_KIND } from 'dsh-invest/client';
import {
  createCatalogSearchProvider,
  createSearchHub,
  registerCatalogSearch,
  SearchUnavailable,
  type HomeSearchResult,
  type InvestHomeSearchProvider,
} from '../../../src/client/discover/search.ts';
import {
  SearchOverlay,
  SEARCH_DEBOUNCE_MS,
} from '../../../src/client/discover/search-overlay.tsx';
import { createLocaleSource, interpolate } from '../../../src/client/i18n.ts';
import { DICT_ZH } from '../../../src/client/i18nZh.ts';
import type { SlotsLike } from '../../../src/client/types.ts';
import { flush, mount, type Mounted } from '../helpers/kit.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  vi.useRealTimers();
  mounted?.unmount();
  mounted = undefined;
  document.body.innerHTML = '';
});

/** 中文翻译(浮层自己收 `t`,首页传的是语言面绑定的那一份)。 */
function zh(key: string, params?: Record<string, string | number>): string {
  return interpolate((DICT_ZH as Record<string, string>)[key] ?? key, params);
}

/** 在 act 里推进假时钟。 */
async function advance(ms: number): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

/** 浮层 portal 到 document.body。 */
function dialog(): HTMLElement | null {
  return document.querySelector('[role="dialog"]');
}

/** combobox 输入框。 */
function combobox(): HTMLInputElement | null {
  return document.querySelector('[role="combobox"]');
}

/** 结果行。 */
function options(): HTMLElement[] {
  return [...(dialog()?.querySelectorAll('[role="option"]') ?? [])] as HTMLElement[];
}

/** 输入(React 的 onChange 走原生 setter + input 事件)。 */
async function setQuery(value: string): Promise<void> {
  const input = combobox();
  expect(input).not.toBeNull();
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  await flush(() => {
    setter?.call(input, value);
    input!.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** 键盘事件(浮层的 ↑↓/Enter/Esc/Tab 都挂在输入框上)。 */
async function press(key: string): Promise<void> {
  const input = combobox();
  expect(input).not.toBeNull();
  await flush(() => {
    input!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  });
}

/** 一个最小 provider。 */
function providerOf(
  search: InvestHomeSearchProvider['search'],
  id = 'p',
): InvestHomeSearchProvider {
  return { id, label: () => id, search };
}

/** 一条结果。 */
function result(id: string, title: string, extra: Partial<HomeSearchResult> = {}): HomeSearchResult {
  return { id, title, open: vi.fn(), ...extra };
}

/** 挂一个打开的浮层。 */
async function renderOverlay(
  provider: InvestHomeSearchProvider | undefined,
  onClose: () => void = () => undefined,
): Promise<void> {
  mounted = mount(createElement(SearchOverlay, {
    open: true,
    onClose,
    ...(provider === undefined ? {} : { provider }),
    t: zh,
  }));
  await flush();
}

/** 一个假的 JSON 响应(不依赖 jsdom 有没有 Response)。 */
function jsonResponse(payload: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  } as unknown as Response;
}

/** 一条目录行。 */
function catalogRow(): Record<string, unknown> {
  return {
    venue: 'sse',
    market: 'stock',
    ticker: '600519',
    name: '贵州茅台',
    description: '贵州茅台 / CNY',
  };
}

describe('目录 provider(wire 映射)', () => {
  it('打一次 catalog/search,把行映射成结果,open 用 venue:ticker', async () => {
    const fetch = vi.fn(async () => jsonResponse({
      ok: true, q: '茅台', total: 1, limit: 20, rows: [catalogRow()],
    }));
    const openInstrument = vi.fn(() => true);
    const provider = createCatalogSearchProvider({
      fetch: fetch as unknown as typeof globalThis.fetch,
      openInstrument,
    });

    const rows = await provider.search('茅台', new AbortController().signal);

    expect(fetch).toHaveBeenCalledTimes(1);
    const [url] = fetch.mock.calls[0] as unknown as [string];
    expect(url).toBe('/dsh-invest/catalog/search?q=%E8%8C%85%E5%8F%B0&limit=20');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: expect.any(String), title: '贵州茅台' });
    expect(rows[0]?.subtitle).toContain('600519');
    expect(rows[0]?.subtitle).toContain('sse');
    rows[0]?.open();
    expect(openInstrument).toHaveBeenCalledTimes(1);
    // 命中行自带名字,直接带进详情 header。
    expect(openInstrument).toHaveBeenCalledWith(expect.objectContaining({ venue: 'sse', ticker: '600519' }), undefined, '贵州茅台');
  });

  it('503 折成 warming 的 SearchUnavailable,而不是普通错误', async () => {
    const fetch = vi.fn(async () => jsonResponse({ code: 'unavailable' }, 503));
    const provider = createCatalogSearchProvider({
      fetch: fetch as unknown as typeof globalThis.fetch,
      openInstrument: () => true,
    });
    await expect(provider.search('x', new AbortController().signal))
      .rejects.toBeInstanceOf(SearchUnavailable);
    await expect(provider.search('x', new AbortController().signal))
      .rejects.toMatchObject({ code: 'warming' });
  });

  it('索引可用但预热中且没有命中时同样是 warming,不是空结果', async () => {
    const fetch = vi.fn(async () => jsonResponse({
      ok: true, rows: [], warming: { running: true, done: 1, total: 5 },
    }));
    const provider = createCatalogSearchProvider({
      fetch: fetch as unknown as typeof globalThis.fetch,
      openInstrument: () => true,
    });
    await expect(provider.search('x', new AbortController().signal))
      .rejects.toMatchObject({ code: 'warming' });
  });

  it('没有详情面时结果是 disabled,open 是空操作', async () => {
    const fetch = vi.fn(async () => jsonResponse({ ok: true, rows: [catalogRow()] }));
    const provider = createCatalogSearchProvider({ fetch: fetch as unknown as typeof globalThis.fetch });
    const rows = await provider.search('茅台', new AbortController().signal);
    expect(rows[0]?.disabled).toBe(true);
    expect(() => rows[0]?.open()).not.toThrow();
  });

  it('行形状不对时说清楚,而不是当空结果', async () => {
    const fetch = vi.fn(async () => jsonResponse({ ok: true, rows: 'nope' }));
    const provider = createCatalogSearchProvider({
      fetch: fetch as unknown as typeof globalThis.fetch,
      openInstrument: () => true,
    });
    await expect(provider.search('x', new AbortController().signal)).rejects.toThrow(/形状/);
  });
});

describe('搜索 provider 注册表', () => {
  it('order 小的赢,平手保持注册顺序,撤销后回到原 provider', async () => {
    const hub = createSearchHub();
    const first = providerOf(async () => [], 'first');
    const second = providerOf(async () => [], 'second');
    const small = { ...providerOf(async () => [], 'small'), order: -1 };
    const disposeFirst = hub.register(first);
    hub.register(second);
    expect(hub.active()?.id).toBe('first');
    const disposeSmall = hub.register(small);
    expect(hub.active()?.id).toBe('small');
    disposeSmall();
    expect(hub.active()?.id).toBe('first');
    disposeFirst();
    expect(hub.active()?.id).toBe('second');
    // 撤销之后同一个 id 可以重新注册;仍注册着的 id 重复注册被拒。
    expect(() => hub.register(first)).not.toThrow();
    expect(() => hub.register(second)).toThrow(/已经注册/);
  });

  it('首页的默认目录 provider 是兜底,替换 provider 赢', async () => {
    const hub = createSearchHub();
    const fetch = vi.fn(async () => jsonResponse({ ok: true, rows: [catalogRow()] }));
    registerCatalogSearch(hub, {
      fetch: fetch as unknown as typeof globalThis.fetch,
      openInstrument: () => true,
    });
    expect(hub.active()?.id).toBe('catalog');
    const dispose = hub.register({ ...providerOf(async () => [], 'viben'), order: 0 });
    expect(hub.active()?.id).toBe('viben');
    dispose();
    expect(hub.active()?.id).toBe('catalog');
  });

  it('迟到或撤销 provider 都会通知订阅者(头部据此换源)', () => {
    const hub = createSearchHub();
    const listener = vi.fn();
    hub.subscribe(listener);
    const dispose = hub.register(providerOf(async () => [], 'late'));
    expect(listener).toHaveBeenCalledTimes(1);
    dispose();
    expect(listener).toHaveBeenCalledTimes(2);
  });
});

describe('搜索浮层', () => {
  it('250ms 防抖:到点才查,新查询取消旧查询的 AbortSignal,结果可断言', async () => {
    vi.useFakeTimers();
    const search = vi.fn((query: string) => (query === '茅'
      ? new Promise<readonly HomeSearchResult[]>(() => { /* 永不落定 */ })
      : Promise.resolve([result('1', '贵州茅台')])));
    await renderOverlay(providerOf(search));

    await setQuery('茅');
    await advance(SEARCH_DEBOUNCE_MS - 1);
    expect(search).not.toHaveBeenCalled();
    await advance(1);
    expect(search).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledWith('茅', expect.any(AbortSignal));
    expect(dialog()?.textContent).toContain(zh('search.loading'));

    const oldSignal = (search.mock.calls[0] as unknown as [string, AbortSignal])[1];
    expect(oldSignal.aborted).toBe(false);
    await setQuery('茅台');
    expect(oldSignal.aborted).toBe(true);

    await advance(SEARCH_DEBOUNCE_MS);
    expect(search).toHaveBeenCalledTimes(2);
    expect(search).toHaveBeenLastCalledWith('茅台', expect.any(AbortSignal));
    expect(dialog()?.textContent).toContain('贵州茅台');
  });

  it('结果就绪后不再发请求(一次性查询,不轮询)', async () => {
    vi.useFakeTimers();
    const search = vi.fn(async () => [result('1', '贵州茅台')]);
    await renderOverlay(providerOf(search));
    await setQuery('茅台');
    await advance(SEARCH_DEBOUNCE_MS);
    expect(search).toHaveBeenCalledTimes(1);
    await advance(60_000);
    expect(search).toHaveBeenCalledTimes(1);
  });

  it('列表是 combobox/listbox/option,↑↓ 跳过 disabled,Enter 打开', async () => {
    vi.useFakeTimers();
    const first = result('1', 'A');
    const disabled = result('2', 'B', { disabled: true });
    const third = result('3', 'C');
    await renderOverlay(providerOf(async () => [first, disabled, third]));
    await setQuery('a');
    await advance(SEARCH_DEBOUNCE_MS);

    const input = combobox();
    expect(input?.getAttribute('aria-expanded')).toBe('true');
    const list = dialog()?.querySelector('[role="listbox"]');
    expect(list).not.toBeNull();
    expect(input?.getAttribute('aria-controls')).toBe(list?.id);
    expect(options().map((one) => one.textContent)).toEqual(['A', 'B', 'C']);
    expect(input?.getAttribute('aria-activedescendant')).toBe(options()[0]?.id);

    await press('ArrowDown');
    // B 是 disabled:跳过它落到 C。
    expect(input?.getAttribute('aria-activedescendant')).toBe(options()[2]?.id);
    await press('Enter');
    expect(first.open).not.toHaveBeenCalled();
    expect(third.open).toHaveBeenCalledTimes(1);
  });

  it('Esc 与 Tab 都关闭浮层', async () => {
    vi.useFakeTimers();
    const onClose = vi.fn();
    await renderOverlay(providerOf(async () => [result('1', 'A')]), onClose);
    await press('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
    await press('Tab');
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('输入法组合期间的 Enter 不会打开第一条结果', async () => {
    vi.useFakeTimers();
    const first = result('1', 'A');
    const onClose = vi.fn();
    await renderOverlay(providerOf(async () => [first]), onClose);
    await setQuery('mao');
    await advance(SEARCH_DEBOUNCE_MS);
    expect(options()).toHaveLength(1);

    const input = combobox();
    await flush(() => {
      input!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, isComposing: true }));
    });
    expect(first.open).not.toHaveBeenCalled();

    // keyCode 229 是部分浏览器/输入法在组合阶段只给的线索。
    await flush(() => {
      input!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, keyCode: 229 }));
    });
    expect(first.open).not.toHaveBeenCalled();

    // 组合结束后同一个键照常工作。
    await press('Enter');
    expect(first.open).toHaveBeenCalledTimes(1);
  });

  it('warming 与「没有找到」是两种可断言的态,前者不是空结果', async () => {
    vi.useFakeTimers();
    await renderOverlay(providerOf(async () => {
      throw Object.assign(new Error('warming'), { code: 'warming' });
    }));
    await setQuery('x');
    await advance(SEARCH_DEBOUNCE_MS);
    expect(dialog()?.textContent).toContain(zh('search.warming'));
    expect(dialog()?.textContent).not.toContain(zh('search.empty'));

    mounted?.unmount();
    document.body.innerHTML = '';
    await renderOverlay(providerOf(async () => []));
    await setQuery('没有这只');
    await advance(SEARCH_DEBOUNCE_MS);
    expect(dialog()?.textContent).toContain(zh('search.empty'));
    expect(dialog()?.textContent).not.toContain(zh('search.warming'));
  });

  it('失败给原因和重试,重点跟着失败点走', async () => {
    vi.useFakeTimers();
    let attempt = 0;
    const search = vi.fn(async () => {
      attempt += 1;
      if (attempt === 1) throw new Error('catalog down');
      return [result('1', '贵州茅台')];
    });
    await renderOverlay(providerOf(search));
    await setQuery('茅台');
    await advance(SEARCH_DEBOUNCE_MS);
    expect(dialog()?.textContent).toContain('catalog down');
    const retry = dialog()?.querySelector('.dsh-invest-home-search-retry') as HTMLButtonElement | null;
    expect(retry).not.toBeNull();
    await flush(() => { retry!.click(); });
    expect(search).toHaveBeenCalledTimes(2);
    expect(dialog()?.textContent).toContain('贵州茅台');
  });

  it('没有 provider 时说明不可用(不落进永恒转圈)', async () => {
    await renderOverlay(undefined);
    expect(dialog()?.textContent).toContain(zh('search.unavailable'));
  });

  it('触屏不自动聚焦输入框(避免弹键盘)', async () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: true,
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
    try {
      await renderOverlay(providerOf(async () => []));
      expect(document.activeElement).not.toBe(combobox());
    } finally {
      window.matchMedia = original;
    }
  });
});

describe('首页头部', () => {
  /** 一条能读出 props.search 的 tab。 */
  function headerSlots(): SlotsLike {
    return {
      inject(_name, fn) {
        const off = fn();
        return () => { if (typeof off === 'function') off(); };
      },
      register() { return () => undefined; },
      entries: (name: string) => (name === HOME_TABS_SLOT
        ? [{
          options: { id: 'a', order: 0, label: 'Alpha' },
          component: (props: { readonly search: string }) =>
            createElement('div', { 'data-probe': 'true' }, `search=${props.search};`),
        }]
        : []),
      subscribe: () => () => undefined,
    };
  }

  /** 一个只记录 open 的页面栈替身。 */
  function fakePages(): { pages: InvestPagesApi; opened: Array<{ kind: string; params: unknown }> } {
    const opened: Array<{ kind: string; params: unknown }> = [];
    const pages = {
      register: () => () => undefined,
      open(args: { kind: string; params: unknown }) { opened.push(args); return `page:${opened.length}`; },
      back: () => false,
      closeAll: () => undefined,
      top: () => undefined,
      stack: () => [],
      subscribe: () => () => undefined,
      registration: () => undefined,
      retainSeat: () => () => undefined,
      setSeat: () => undefined,
      seat: () => 'tab' as const,
      hasSeat: () => true,
    } as unknown as InvestPagesApi;
    return { pages, opened };
  }

  it('宽屏:开 symbol search 弹窗,tab 仍拿到空串', async () => {
    const { pages, opened } = fakePages();
    mounted = mount(createElement(HomePage, {
      slots: headerSlots(),
      registry: createInvestHomeRegistry(),
      localeSource: createLocaleSource(),
      locale: 'en',
      symbolT: (key: string) => key,
      pages,
    }));
    await flush();
    expect(mounted.text()).toContain('search=;');
    const button = mounted.query('[aria-label="Search"]');
    await flush(() => { (button as HTMLElement).click(); });
    expect(document.querySelector('[data-testid="batch-dialog"]')).not.toBeNull();
    expect(opened).toEqual([]);
    expect(mounted.query('[aria-label="Messages"]')).not.toBeNull();
    expect(mounted.query('.dsh-invest-home-search-row')).toBeNull();
    expect(mounted.text()).toContain('search=;');
  });

  it('窄屏:压 home-search 页面,不开弹窗', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(window, 'innerWidth');
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    try {
      const { pages, opened } = fakePages();
      mounted = mount(createElement(HomePage, {
        slots: headerSlots(),
        registry: createInvestHomeRegistry(),
        localeSource: createLocaleSource(),
        locale: 'en',
        symbolT: (key: string) => key,
        pages,
      }));
      await flush();
      const button = mounted.query('[aria-label="Search"]');
      await flush(() => { (button as HTMLElement).click(); });
      expect(opened).toEqual([{ kind: SYMBOL_SEARCH_PAGE_KIND, params: expect.any(Object), title: 'pick.title' }]);
      expect(document.querySelector('[data-testid="batch-dialog"]')).toBeNull();
    } finally {
      if (descriptor === undefined) delete (window as { innerWidth?: number }).innerWidth;
      else Object.defineProperty(window, 'innerWidth', descriptor);
    }
  });
});
