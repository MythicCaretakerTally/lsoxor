// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 无头 controller 的数据/可见性：当前 tab 的 section、隐藏退订、恢复重取。
 */

import { describe, expect, test, vi } from 'vitest';
import type { DetailResponse, DetailSection, NewsFeed, ProfileDocument } from '../../src/shared/detail.ts';
import type { DetailStream, DetailStreamQuery } from '../../src/client/detail-stream.ts';
import type { DetailApi, DetailClientQuery } from '../../src/client/detail-api.ts';
import { createInstrumentDetailController } from '../../src/client/instrument/controller.ts';
import { createSlotRegistry, createTemplateRegistry } from '../../src/client/instrument/registry.ts';
import { createDetailPersistence } from '../../src/client/instrument/persistence.ts';
import type { InstrumentDetailPersistence, InstrumentDetailTarget } from '../../src/client/instrument/types.ts';

function ok<T>(section: DetailSection, data: T): DetailResponse<T> {
  return {
    ok: true,
    section,
    source: { id: 'test', label: { zh: '测试', en: 'Test' } },
    asOf: 1_700_000_000_000,
    fetchedAt: 1_700_000_000_500,
    data,
  };
}

function fakeApi() {
  const news = vi.fn<DetailApi['news']>(async () => ok('news', { items: [] } satisfies NewsFeed));
  const announcements = vi.fn<DetailApi['announcements']>(async () => ok('announcements', { items: [] } satisfies NewsFeed));
  const profile = vi.fn<DetailApi['profile']>(async () => ok('profile', { title: 'T', sections: [] } satisfies ProfileDocument));
  return { api: { news, announcements, profile } satisfies DetailApi, news, announcements, profile };
}

function fakeStream() {
  const active = new Map<DetailSection, () => void>();
  const snapshots = new Map<DetailSection, (response: DetailResponse<unknown>) => void>();
  const subscribe = vi.fn((query: DetailStreamQuery, onSnapshot: (response: DetailResponse<unknown>) => void, _onError?: unknown) => {
    const off = (): void => { active.delete(query.section); snapshots.delete(query.section); };
    active.set(query.section, off);
    snapshots.set(query.section, onSnapshot);
    return off;
  });
  const stream = {
    subscribe,
    onStatus: () => () => undefined,
    connected: true,
    dispose: () => undefined,
  } satisfies DetailStream;
  return { stream, subscribe, active, snapshots };
}

function fakeChart() {
  return {
    getState: vi.fn(() => ({})),
    screenshot: vi.fn(() => null),
    getTimeframe: vi.fn(() => 'D'),
    setTimeframe: vi.fn(async () => undefined),
    resize: vi.fn(),
    setPaused: vi.fn(),
    openSettings: vi.fn(),
  };
}

interface SetupOptions {
  readonly now?: () => number;
  readonly indexTemplate?: boolean;
  readonly persistence?: InstrumentDetailPersistence;
  readonly persistKey?: string;
  readonly onBack?: () => void;
  readonly onSearch?: () => void;
  readonly onSelect?: (target: InstrumentDetailTarget) => void;
}

function setup(options: SetupOptions = {}) {
  const api = fakeApi();
  const stream = fakeStream();
  const templates = createTemplateRegistry({ warn: () => { /* 静音 */ }, features: [] });
  templates.register({
    id: 'default',
    title: 'Default',
    defaults: { tabs: ['core:depth', 'core:news', 'core:profile'] },
    render: () => null,
  });
  if (options.indexTemplate === true) {
    templates.register({
      id: 'index',
      title: 'Index',
      defaults: { tabs: ['core:news', 'core:profile'] },
      render: () => null,
    });
  }
  const slots = createSlotRegistry({ warn: () => { /* 静音 */ }, features: [] });
  slots.registerTab({ id: 'core:depth', core: true, title: '盘口', order: 10, render: () => null });
  slots.registerTab({ id: 'core:news', core: true, title: '资讯', order: 20, render: () => null });
  slots.registerTab({ id: 'core:profile', core: true, title: '简况', order: 30, render: () => null });
  let now = options.now ?? (() => 1_000);
  const controller = createInstrumentDetailController({
    id: 'detail:1',
    api: api.api,
    stream: stream.stream,
    locale: () => 'zh',
    templates,
    slots,
    now,
    ...(options.persistence === undefined ? {} : { persistence: options.persistence }),
    ...(options.persistKey === undefined ? {} : { persistKey: options.persistKey }),
    ...(options.onBack === undefined ? {} : { onBack: options.onBack }),
    ...(options.onSearch === undefined ? {} : { onSearch: options.onSearch }),
    ...(options.onSelect === undefined ? {} : { onSelect: options.onSelect }),
  });
  const chart = fakeChart();
  controller.attachChart(chart);
  return {
    controller, api, stream, chart, templates, slots,
    setNow: (next: () => number) => { now = next; },
  };
}

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value); },
  };
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('InstrumentDetailController: data + visibility', () => {
  test('setTarget + setVisible 只订当前 tab；盘口 tab 不产生 section 请求', async () => {
    const { controller, api, stream } = setup();
    controller.setTarget({ venue: 'binance', ticker: 'BTCUSDT' });
    controller.setVisible(true);
    await settle();
    expect(api.news).not.toHaveBeenCalled();
    expect(api.announcements).not.toHaveBeenCalled();
    expect(api.profile).not.toHaveBeenCalled();
    expect(stream.subscribe).not.toHaveBeenCalled();
    const snapshot = controller.getSnapshot();
    expect(snapshot.template).toMatchObject({ id: 'default', status: 'ready' });
    expect(snapshot.tab).toBe('core:depth');
    expect(Object.keys(snapshot.sections).sort()).toEqual(['announcements', 'news', 'profile']);
    expect(stream.active.size).toBe(0);
  });

  test('流帧更新第一页时保留已加载的更多资讯', async () => {
    const { controller, api, stream } = setup();
    const page1 = {
      items: [
        { id: 'a', title: 'A', source: 's', publishedAt: 1 },
        { id: 'b', title: 'B', source: 's', publishedAt: 2 },
      ],
      nextCursor: 'p2',
    } satisfies NewsFeed;
    const page2 = {
      items: [
        { id: 'c', title: 'C', source: 's', publishedAt: 3 },
        { id: 'd', title: 'D', source: 's', publishedAt: 4 },
      ],
    } satisfies NewsFeed;
    api.news.mockImplementation((async (query: DetailClientQuery) => (
      ok('news', query.cursor === 'p2' ? page2 : page1)
    )) as DetailApi['news']);
    controller.setTarget({ venue: 'binance', ticker: 'BTCUSDT' });
    controller.setVisible(true);
    await settle();
    controller.setTab('core:news');
    await settle();
    expect((controller.getSnapshot().sections.news.data as NewsFeed).items).toHaveLength(2);

    await controller.loadMore();
    await settle();
    expect((controller.getSnapshot().sections.news.data as NewsFeed).items).toHaveLength(4);

    stream.snapshots.get('news')?.(ok('news', page1));
    await settle();
    const news = controller.getSnapshot().sections.news.data as NewsFeed;
    expect(news.items.map((item) => item.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(controller.getSnapshot().sections.news.nextCursor).toBeUndefined();
  });

  test('切到 news 才订阅 news；切回盘口退订 news', async () => {
    const { controller, api, stream } = setup();
    controller.setTarget({ venue: 'binance', ticker: 'BTCUSDT' });
    controller.setVisible(true);
    await settle();
    controller.setTab('core:news');
    await settle();
    expect(api.news).toHaveBeenCalledTimes(1);
    expect([...stream.active.keys()]).toEqual(['news']);
    controller.setTab('core:depth');
    await settle();
    expect(stream.active.size).toBe(0);
  });

  test('隐藏：退订、暂停 chart、中止在飞请求', async () => {
    const { controller, api, stream, chart } = setup();
    let signal: AbortSignal | undefined;
    api.news.mockImplementation(((query: DetailClientQuery) => {
      signal = query.signal;
      return new Promise<DetailResponse<NewsFeed>>(() => { /* 永不 resolve */ });
    }) as DetailApi['news']);
    controller.setTarget({ venue: 'binance', ticker: 'BTCUSDT' });
    controller.setVisible(true);
    await settle();
    controller.setTab('core:news');
    await settle();
    expect(stream.active.size).toBeGreaterThan(0);
    controller.setVisible(false);
    expect(stream.active.size).toBe(0);
    expect(chart.setPaused).toHaveBeenLastCalledWith(true);
    expect(signal?.aborted).toBe(true);
  });

  test('恢复：按 TTL 重取当前 section、resize、setPaused(false)', async () => {
    let nowMs = 1_000;
    const { controller, api, chart } = setup({ now: () => nowMs });
    controller.setTarget({ venue: 'binance', ticker: 'BTCUSDT' });
    controller.setVisible(true);
    await settle();
    controller.setTab('core:news');
    await settle();
    expect(api.news).toHaveBeenCalledTimes(1);
    controller.setVisible(false);
    nowMs += 61_000;
    controller.setVisible(true);
    await settle();
    expect(api.news).toHaveBeenCalledTimes(2);
    expect(chart.resize).toHaveBeenCalled();
    expect(chart.setPaused).toHaveBeenLastCalledWith(false);
  });

  test('换标的：清空 sections、旧请求中止、取新标的 section', async () => {
    const { controller, api } = setup();
    let firstSignal: AbortSignal | undefined;
    api.news.mockImplementationOnce(((query: DetailClientQuery) => {
      firstSignal = query.signal;
      return new Promise<DetailResponse<NewsFeed>>(() => { /* 永不 resolve */ });
    }) as DetailApi['news']);
    controller.setTarget({ venue: 'binance', ticker: 'BTCUSDT' });
    controller.setVisible(true);
    await settle();
    controller.setTab('core:news');
    await settle();
    controller.setTarget({ venue: 'binance', ticker: 'ETHUSDT' });
    await settle();
    expect(firstSignal?.aborted).toBe(true);
    expect(api.news).toHaveBeenCalledTimes(2);
    expect(api.news.mock.calls[1]?.[0]).toMatchObject({ ticker: 'ETHUSDT' });
    expect(controller.getSnapshot().target).toMatchObject({ venue: 'binance', ticker: 'ETHUSDT' });
  });

  test('dispose 幂等：退订、暂停、再调不抛', async () => {
    const { controller, stream, chart } = setup();
    controller.setTarget({ venue: 'binance', ticker: 'BTCUSDT' });
    controller.setVisible(true);
    await settle();
    controller.dispose();
    controller.dispose();
    expect(stream.active.size).toBe(0);
    expect(chart.setPaused).toHaveBeenLastCalledWith(true);
  });

  test('快照在两次变更之间保持同一引用', async () => {
    const { controller } = setup();
    const first = controller.getSnapshot();
    expect(controller.getSnapshot()).toBe(first);
    controller.setTarget({ venue: 'binance', ticker: 'BTCUSDT' });
    expect(controller.getSnapshot()).not.toBe(first);
  });
});


describe('InstrumentDetailController: templates + tabs', () => {
  test('default 模板的 core tab 按 order 排列', async () => {
    const { controller } = setup();
    controller.setTarget({ venue: 'binance', ticker: 'BTCUSDT' });
    await settle();
    expect(controller.getSnapshot().tabs.map((one) => one.id)).toEqual(['core:depth', 'core:news', 'core:profile']);
  });

  test('index 模板默认没有盘口；切模板后回退到第一个 tab', async () => {
    const { controller } = setup({ indexTemplate: true });
    controller.setTarget({ venue: 'tencent', ticker: '000001' });
    await settle();
    expect(controller.getSnapshot().tab).toBe('core:depth');
    controller.setTemplate('index');
    await settle();
    expect(controller.getSnapshot().tabs.map((one) => one.id)).toEqual(['core:news', 'core:profile']);
    expect(controller.getSnapshot().tab).toBe('core:news');
  });

  test('插件 tab 按 templates 过滤，order 生效，注册后立即重算', async () => {
    const { controller, slots } = setup({ indexTemplate: true });
    controller.setTarget({ venue: 'tencent', ticker: '000001' });
    await settle();
    slots.registerTab({ id: 'demo:extra', title: 'Extra', order: 25, templates: ['index'], render: () => null });
    await settle();
    expect(controller.getSnapshot().tabs.map((one) => one.id)).not.toContain('demo:extra');
    controller.setTemplate('index');
    await settle();
    expect(controller.getSnapshot().tabs.map((one) => one.id)).toEqual(['core:news', 'demo:extra', 'core:profile']);
  });

  test('tab filter 可以隐藏核心 tab', async () => {
    const { controller, slots } = setup();
    controller.setTarget({ venue: 'binance', ticker: 'BTCUSDT' });
    await settle();
    slots.registerTabFilter({ id: 'demo:hide-depth', hide: (tab) => tab.id === 'core:depth' });
    await settle();
    expect(controller.getSnapshot().tabs.map((one) => one.id)).toEqual(['core:news', 'core:profile']);
    expect(controller.getSnapshot().tab).not.toBe('core:depth');
  });

  test('when=false 的 tab 不出现', async () => {
    const { controller, slots } = setup();
    controller.setTarget({ venue: 'binance', ticker: 'BTCUSDT' });
    await settle();
    slots.registerTab({ id: 'demo:cond', title: 'Cond', order: 5, when: () => false, render: () => null });
    await settle();
    expect(controller.getSnapshot().tabs.map((one) => one.id)).not.toContain('demo:cond');
  });

  test('setTab 未知 id 返回 false 且不改变状态', async () => {
    const { controller } = setup();
    controller.setTarget({ venue: 'binance', ticker: 'BTCUSDT' });
    await settle();
    const before = controller.getSnapshot().tab;
    expect(controller.setTab('nope')).toBe(false);
    expect(controller.getSnapshot().tab).toBe(before);
  });

  test('tab 按 persistKey + template 记忆', async () => {
    const persistence = createDetailPersistence({ storage: memoryStorage() });
    const first = setup({ persistence, persistKey: 'test' });
    first.controller.setTarget({ venue: 'binance', ticker: 'BTCUSDT' });
    await settle();
    expect(first.controller.setTab('core:news')).toBe(true);
    const second = setup({ persistence, persistKey: 'test' });
    second.controller.setTarget({ venue: 'binance', ticker: 'BTCUSDT' });
    await settle();
    expect(second.controller.getSnapshot().tab).toBe('core:news');
  });
});


describe('InstrumentDetailController: header 与 loadMore', () => {
  test('pager 在 symbols 里回绕并通知 onSelect', async () => {
    const onSelect = vi.fn();
    const { controller } = setup({ onSelect });
    const symbols = [{ venue: 'cn', ticker: '1' }, { venue: 'cn', ticker: '2' }, { venue: 'cn', ticker: '3' }];
    controller.setTarget({ venue: 'cn', ticker: '1' }, symbols);
    await settle();
    controller.pager(-1);
    expect(controller.getSnapshot().target).toMatchObject({ venue: 'cn', ticker: '3' });
    controller.pager(1);
    expect(controller.getSnapshot().target).toMatchObject({ venue: 'cn', ticker: '1' });
    expect(onSelect).toHaveBeenCalled();
  });

  test('setChrome 合并开关;无变化不通知', () => {
    const { controller } = setup();
    expect(controller.getSnapshot().chrome).toEqual({
      back: false, search: false, pager: true, chart: true,
    });
    const listener = vi.fn();
    const off = controller.subscribe(listener);
    controller.setChrome({ back: true, chart: false });
    expect(controller.getSnapshot().chrome).toMatchObject({ back: true, chart: false });
    expect(listener).toHaveBeenCalledTimes(1);
    controller.setChrome({ back: true, chart: false });
    expect(listener).toHaveBeenCalledTimes(1);
    off();
  });

  test('setChrome 的 backStyle 跟着分栏语义走', () => {
    const { controller } = setup();
    const listener = vi.fn();
    const off = controller.subscribe(listener);
    controller.setChrome({ backStyle: 'close' });
    expect(controller.getSnapshot().chrome).toMatchObject({ backStyle: 'close' });
    expect(listener).toHaveBeenCalledTimes(1);
    controller.setChrome({ backStyle: 'close' });
    expect(listener).toHaveBeenCalledTimes(1);
    controller.setChrome({ backStyle: 'back' });
    expect(controller.getSnapshot().chrome).toMatchObject({ backStyle: 'back' });
    off();
  });

  test('back/search 转发宿主回调', () => {
    const onBack = vi.fn();
    const onSearch = vi.fn();
    const { controller } = setup({ onBack, onSearch });
    controller.back();
    controller.search();
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(onSearch).toHaveBeenCalledTimes(1);
  });

  test('loadMore 用 nextCursor 拉下一页，不重复发', async () => {
    const { controller, api } = setup();
    controller.setTarget({ venue: 'binance', ticker: 'BTCUSDT' });
    controller.setVisible(true);
    await settle();
    api.news.mockResolvedValueOnce(ok('news', { items: [], nextCursor: 'c1' } satisfies NewsFeed));
    controller.setTab('core:news');
    await settle();
    expect(controller.getSnapshot().sections.news.nextCursor).toBe('c1');
    api.news.mockResolvedValueOnce(ok('news', { items: [] } satisfies NewsFeed));
    await controller.loadMore();
    expect(api.news).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: 'c1' }));
    api.news.mockClear();
    await controller.loadMore();
    expect(api.news).not.toHaveBeenCalled();
  });

  test('prefetchTabs 预取相邻 section：不切 tab、不订流、TTL 内不重复', async () => {
    const { controller, api, stream } = setup();
    controller.setTarget({ venue: 'binance', ticker: 'BTCUSDT' });
    controller.setVisible(true);
    await settle();
    expect(controller.getSnapshot().tab).toBe('core:depth');
    expect(api.news).not.toHaveBeenCalled();

    controller.prefetchTabs(['core:news', 'core:profile']);
    await settle();
    expect(api.news).toHaveBeenCalledTimes(1);
    expect(api.profile).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot().tab).toBe('core:depth');
    expect(controller.getSnapshot().sections.news.status).toBe('ready');
    expect(stream.subscribe).not.toHaveBeenCalled();

    // TTL 内再预取不重发。
    controller.prefetchTabs(['core:news', 'core:profile']);
    await settle();
    expect(api.news).toHaveBeenCalledTimes(1);

    // 切过去时数据已经在，不重新请求；这时才建立流订阅。
    controller.setTab('core:news');
    await settle();
    expect(api.news).toHaveBeenCalledTimes(1);
    expect(stream.subscribe).toHaveBeenCalledTimes(1);
  });

  test('prefetchTabs 在详情隐藏时什么都不做', async () => {
    const { controller, api } = setup();
    controller.setTarget({ venue: 'binance', ticker: 'BTCUSDT' });
    await settle();
    controller.prefetchTabs(['core:news', 'core:profile']);
    await settle();
    expect(api.news).not.toHaveBeenCalled();
    expect(api.profile).not.toHaveBeenCalled();
  });
});
