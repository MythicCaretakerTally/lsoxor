// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { flush, mount } from './helpers/kit.ts';
import { translatorFor } from '../../src/client/i18n.ts';
import type { ChartApi, IndicatorHandleView, NativeIndicatorMeta } from 'dsh-invest/client/service';
import { IndicatorPicker } from '../../src/client/picker/picker.tsx';

const t = translatorFor('zh');

const metas: readonly NativeIndicatorMeta[] = [
  { type: 'moving-average', title: 'Moving Average', supported: true, present: false, multiInstance: true },
  { type: 'bollinger-bands', title: 'Bollinger Bands', supported: true, present: false },
  { type: 'rsi', title: 'Relative Strength Index', supported: true, present: false },
];

function makeApi() {
  let handles: IndicatorHandleView[] = [];
  const remove = vi.fn((id: string) => { handles = handles.filter((handle) => handle.id !== id); });
  const add = vi.fn(async (input: { kind: string; type?: string; id?: string; title?: string; script?: string }) => {
    const handle = input.kind === 'script'
      ? { id: input.id ?? `s${handles.length + 1}`, title: input.title ?? 'x', source: input.script, visible: true, inputs: {} }
      : { id: `h${handles.length + 1}`, title: input.type ?? 'x', nativeType: input.type, visible: true, inputs: {} };
    handles = [...handles, handle];
    return handle.id;
  });
  const api = {
    indicators: {
      supported: true,
      native: async () => metas,
      handles: () => handles,
      add,
      remove,
    },
    toast: vi.fn(),
    locale: 'zh',
    onMarketChange: () => () => {},
  } as unknown as ChartApi;
  return { api, remove, add };
}

afterEach(() => {
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  localStorage.clear();
});

beforeEach(() => { localStorage.clear(); });

function officialItem(key: string, title: string, family = 'trend') {
  return {
    id: `uuid-${key.replaceAll('/', '-')}`,
    sourceId: 'src-official',
    sourceSlug: 'dsh-invest-official-indicators',
    sourceName: '官方指标库',
    externalKey: key,
    ownership: 'official',
    scope: 'global',
    title,
    nameZh: title,
    family,
    overlay: true,
    description: `${title}说明`,
    descriptionZh: `${title}说明`,
    descriptionEn: `${title} description`,
    origin: 'mihakralj/pinescript',
    license: 'MIT',
    version: '1.0.0',
    sourceHash: 'a'.repeat(64),
    updatedAt: '2026-12-12T00:00:00Z',
    plots: [{ id: 'main', title: { zh: '主', en: 'Main' } }],
  };
}

function thirdItem() {
  return {
    ...officialItem('acme/supertrend', '超级趋势'),
    id: 'uuid-acme-supertrend',
    sourceId: 'src-third',
    sourceSlug: 'acme-indicators',
    sourceName: 'Acme 指标库',
    ownership: 'thirdparty',
    sourceHash: 'b'.repeat(64),
  };
}

function stubIndicatorFetch() {
  const sources = [
    { id: 'src-official', slug: 'dsh-invest-official-indicators', kind: 'official', url: 'https://example.com/official.json', title: { zh: '官方指标库', en: 'Official indicators' }, version: '1.0.0', revision: 1, trusted: true, fetchedAt: '', count: 143 },
    { id: 'src-third', slug: 'acme-indicators', kind: 'thirdparty', url: 'https://example.com/acme.json', title: { zh: 'Acme 指标库', en: 'Acme' }, version: '1.0.0', revision: 1, trusted: true, fetchedAt: '', count: 1 },
  ];
  const items = [officialItem('filters/kalman', '卡尔曼滤波'), officialItem('trends-fir/hma', '赫尔均线'), officialItem('cycles/ht_sine', '希尔伯特正弦波'), officialItem('numerics/standardize', '滚动标准化'), thirdItem()];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/search?')) {
      const refs = new URL(url, 'http://local').searchParams.getAll('refs');
      const rows = refs.length === 0 ? items : items.filter((item) => refs.includes(`${item.sourceSlug}:${item.externalKey}`));
      return new Response(JSON.stringify({
        ok: true, revision: 'r1', corpusRevision: 'r1', workspaceKey: '',
        total: rows.length, offset: 0, limit: 50, hasMore: false, items: rows,
      }));
    }
    if (url.includes('/source?')) {
      return new Response(JSON.stringify({ ok: true, id: 'uuid-acme-supertrend', language: 'pine', sourceHash: 'b'.repeat(64), source: '//@version=6\nplot(close)', plots: [] }));
    }
    if (url.includes('/sources') && (init?.method ?? 'GET') === 'GET') {
      return new Response(JSON.stringify({ ok: true, sources }));
    }
    if (url.includes('/sources') && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { url: string };
      sources.push({ id: 'src-new', slug: 'new-indicators', kind: 'thirdparty', url: body.url, title: { zh: '新指标库', en: 'New' }, version: '1.0.0', revision: 1, trusted: true, fetchedAt: '', count: 1 });
      return new Response(JSON.stringify({ ok: true, source: sources.at(-1) }));
    }
    if (url.includes('/sources') && init?.method === 'DELETE') {
      return new Response(JSON.stringify({ ok: true }));
    }
    if (url.includes('/sources/refresh')) return new Response(JSON.stringify({ ok: true, results: [] }));
    return new Response(JSON.stringify({ ok: false, message: `unexpected ${url}` }), { status: 500 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return { fetchMock, sources };
}

describe('native 指标选择器', () => {
  it('默认热门；双击添加后行状态和 tab 计数更新', async () => {
    const { api } = makeApi();
    const view = mount(createElement(IndicatorPicker, { api, t, close: () => {} }));
    await flush(() => {});
    expect(document.querySelectorAll('.dsh-invest-indicator-row')).toHaveLength(3);
    const row = [...document.querySelectorAll<HTMLElement>('.dsh-invest-indicator-row')]
      .find((element) => element.textContent?.includes('Moving Average'));
    await flush(() => { row?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); });
    expect(document.querySelector('.dsh-invest-indicator-tab')?.textContent).toContain('1');
    expect(document.body.textContent).toContain('已在图上');
    view.unmount();
  });

  it('热门里已在图上的指标，右下角改成移除', async () => {
    const { api, remove } = makeApi();
    const view = mount(createElement(IndicatorPicker, { api, t, close: () => {} }));
    await flush(() => {});
    const row = [...document.querySelectorAll<HTMLElement>('.dsh-invest-indicator-row')]
      .find((element) => element.textContent?.includes('Moving Average'));
    await flush(() => { row?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); });
    const button = row?.querySelector<HTMLButtonElement>('[data-action="remove"]');
    expect(button?.getAttribute('aria-label')).toBe('从图中移除');
    const primary = [...document.querySelectorAll<HTMLButtonElement>('.dsh-invest-indicator-btn')].at(-1);
    expect(primary?.textContent).toBe('从图中移除');
    await flush(() => { button?.click(); });
    expect(remove).toHaveBeenCalledWith('h1');
    expect(row?.textContent).not.toContain('已在图上');
    expect([...document.querySelectorAll<HTMLButtonElement>('.dsh-invest-indicator-btn')].at(-1)?.textContent).toBe('添加到图表');
    view.unmount();
  });

  it('图上脚本的详情展示源码、运行参数和移除', async () => {
    const { api, remove } = makeApi();
    await api.indicators.add({ kind: 'script', id: 'direct-script', title: 'Indicator', script: '//@version=6\nplot(close)' });
    const view = mount(createElement(IndicatorPicker, { api, t, close: () => {} }));
    await flush(() => {});
    const onChart = document.querySelector<HTMLButtonElement>('[role="tab"]');
    await flush(() => { onChart?.click(); });
    const row = [...document.querySelectorAll<HTMLElement>('.dsh-invest-indicator-row')]
      .find((element) => element.textContent?.includes('Indicator'));
    await flush(() => { row?.click(); });
    expect(document.body.textContent).toContain('plot(close)');
    expect(document.body.textContent).toContain('从图中移除');
    const button = [...document.querySelectorAll<HTMLButtonElement>('.dsh-invest-indicator-btn.is-danger')].at(-1);
    await flush(() => { button?.click(); });
    expect(remove).toHaveBeenCalledWith('direct-script');
    view.unmount();
  });

  it('已在图上按实例列出，主按钮移除', async () => {
    const { api, remove } = makeApi();
    const view = mount(createElement(IndicatorPicker, { api, t, close: () => {} }));
    await flush(() => {});
    const row = [...document.querySelectorAll<HTMLElement>('.dsh-invest-indicator-row')]
      .find((element) => element.textContent?.includes('Moving Average'));
    await flush(() => { row?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); });
    const tabs = [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    await flush(() => tabs[0]?.click());
    expect(document.querySelectorAll('.dsh-invest-indicator-row')).toHaveLength(1);
    const primary = [...document.querySelectorAll<HTMLButtonElement>('.dsh-invest-indicator-btn')].at(-1);
    await flush(() => primary?.click());
    expect(remove).toHaveBeenCalledWith('h1');
    view.unmount();
  });

  it('默认热门合并 4 条官方源，来源 chip 过滤后为空', async () => {
    stubIndicatorFetch();
    const { api } = makeApi();
    const view = mount(createElement(IndicatorPicker, { api, t, close: () => {} }));
    await flush(() => new Promise((resolve) => setTimeout(resolve, 10)));
    expect(document.body.textContent).toContain('卡尔曼滤波');
    expect(document.body.textContent).toContain('Acme 指标库');
    const chip = [...document.querySelectorAll<HTMLButtonElement>('.dsh-invest-indicator-source-chip')]
      .find((button) => button.textContent?.includes('Acme'));
    await flush(() => { chip?.click(); });
    await flush(() => new Promise((resolve) => setTimeout(resolve, 10)));
    expect(document.querySelectorAll('.dsh-invest-indicator-row')).toHaveLength(0);
    expect(document.body.textContent).toContain('没有匹配的指标');
    view.unmount();
  });

  it('全部按来源分组；官方脚本添加前读取源码并调用脚本端口', async () => {
    stubIndicatorFetch();
    const { api, add } = makeApi();
    const view = mount(createElement(IndicatorPicker, { api, t, close: () => {} }));
    await flush(() => new Promise((resolve) => setTimeout(resolve, 10)));
    const allTab = [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')].at(-1);
    await flush(() => { allTab?.click(); });
    await flush(() => new Promise((resolve) => setTimeout(resolve, 10)));
    expect(document.body.textContent).toContain('第三方');
    const row = [...document.querySelectorAll<HTMLElement>('.dsh-invest-indicator-row')]
      .find((element) => element.textContent?.includes('卡尔曼滤波'));
    expect(row).toBeDefined();
    await flush(() => { row?.click(); });
    expect(document.querySelector('.dsh-invest-indicator-preview')).not.toBeNull();
    const addButton = row?.querySelector<HTMLButtonElement>('.dsh-invest-indicator-add');
    await flush(() => { addButton?.click(); });
    await flush(() => new Promise((resolve) => setTimeout(resolve, 10)));
    expect(add).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'script', id: 'uuid-filters-kalman', script: '//@version=6\nplot(close)',
    }));
    expect(document.body.textContent).toContain('已在图上');
    view.unmount();
  });

  it('第三方首次添加先确认，确认后调用添加', async () => {
    stubIndicatorFetch();
    const { api, add } = makeApi();
    const view = mount(createElement(IndicatorPicker, { api, t, close: () => {} }));
    await flush(() => new Promise((resolve) => setTimeout(resolve, 10)));
    const allTab = [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')].at(-1);
    await flush(() => { allTab?.click(); });
    await flush(() => new Promise((resolve) => setTimeout(resolve, 10)));
    const row = [...document.querySelectorAll<HTMLElement>('.dsh-invest-indicator-row')]
      .find((element) => element.textContent?.includes('超级趋势'));
    const addButton = row?.querySelector<HTMLButtonElement>('.dsh-invest-indicator-add');
    await flush(() => { addButton?.click(); });
    expect(document.body.textContent).toContain('添加第三方指标？');
    expect(add).not.toHaveBeenCalled();
    const trust = [...document.querySelectorAll<HTMLButtonElement>('.dsh-invest-indicator-confirm .dsh-invest-indicator-btn')]
      .find((button) => button.textContent?.includes('信任并添加'));
    await flush(() => { trust?.click(); });
    await flush(() => new Promise((resolve) => setTimeout(resolve, 10)));
    expect(add).toHaveBeenCalledWith(expect.objectContaining({ kind: 'script', id: 'uuid-acme-supertrend' }));
    view.unmount();
  });

  it('来源管理弹窗添加 URL 后刷新来源列表', async () => {
    const { fetchMock } = stubIndicatorFetch();
    const { api } = makeApi();
    const view = mount(createElement(IndicatorPicker, { api, t, close: () => {} }));
    await flush(() => new Promise((resolve) => setTimeout(resolve, 10)));
    const addSource = document.querySelector<HTMLButtonElement>('.dsh-invest-indicator-source-add');
    await flush(() => { addSource?.click(); });
    expect(document.body.textContent).toContain('指标库管理');
    expect(document.body.textContent).toContain('内置来源');
    expect(document.body.textContent).toContain('第三方来源');
    expect(document.body.textContent).toContain('添加来源');
    const form = document.querySelector<HTMLFormElement>('.dsh-invest-source-form');
    expect(form?.querySelectorAll('input')).toHaveLength(1);
    const git = [...document.querySelectorAll<HTMLButtonElement>('.dsh-invest-source-transport button')]
      .find((button) => button.textContent?.includes('Git'));
    await flush(() => { git?.click(); });
    expect(form?.querySelectorAll('input')).toHaveLength(3);
    const https = [...document.querySelectorAll<HTMLButtonElement>('.dsh-invest-source-transport button')]
      .find((button) => button.textContent?.includes('HTTPS'));
    await flush(() => { https?.click(); });
    expect(form?.querySelectorAll('input')).toHaveLength(1);
    const urlInput = form?.querySelector<HTMLInputElement>('input');
    if (urlInput !== null && urlInput !== undefined) {
      urlInput.value = 'https://example.com/new.json';
      urlInput.dispatchEvent(new Event('input', { bubbles: true }));
    }
    await flush(() => { form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    await flush(() => new Promise((resolve) => setTimeout(resolve, 10)));
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes('/sources'))).toBe(true);
    view.unmount();
  });
});
