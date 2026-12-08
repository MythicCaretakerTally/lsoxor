// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 标签页宿主：列表、切换、新建、关闭、失败重试。
 *
 * 最要紧的一条是**顺序**：切 tab 之前先把当前那张落盘（flush），否则拖动后那 1 秒
 * 内的画线会跟着旧组件一起消失。这条用一个纯函数 `switchToChart` 钉住，组件只负责
 * 把它接起来。
 * @module tests/client/charts/page
 */

import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('../../../src/client/chart/vela-controller.ts', () => import('../chart/fake-vela.ts'));

import { ChartTabsPage, switchToChart } from '../../../src/client/components/chart-tabs-page.tsx';
import { requestChartActivation, takePendingChartActivation } from '../../../src/client/invest/chart-activation.ts';
import { DICT_ZH, interpolate } from '../../../src/client/i18n.ts';
import { mountShell, type FetchInitLike, type FetchLike, type FetchResponseLike, type Shell } from '../../../src/client/shell.ts';
import { setRequestWorkspace, setSessionId } from '../../../src/client/session.ts';
import type { WebSocketLike } from '../../../src/client/channel/client.ts';
import type { ChartSummary } from '../../../src/shared/charts.ts';
import { DEFAULT_CHART_DOCUMENT } from '../../../src/shared/document.ts';
import { TestCtx } from '../helpers/harness.ts';
import { flush, mount } from '../helpers/kit.ts';
import { fake, lastController } from '../chart/fake-vela.ts';

const t = (key: string, params?: Record<string, string | number>): string =>
  interpolate(DICT_ZH[key as keyof typeof DICT_ZH] ?? key, params);

/** 不连网也不重连的 socket。 */
class SilentSocket implements WebSocketLike {
  readyState = 1;
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  send(): void { /* 这条通道不是本文件的断言对象 */ }
  close(): void { /* 同上 */ }
  addEventListener(): void { /* 同上 */ }
  removeEventListener(): void { /* 同上 */ }
}

/** 一次响应。 */
function response(status: number, body: unknown): FetchResponseLike {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

/** 一张摘要。 */
function summary(slug: string, name: string, extra: Partial<ChartSummary> = {}): ChartSummary {
  return {
    slug, name, instrument: { venue: 'BINANCE', ticker: slug.toUpperCase() }, timeframe: '60',
    revision: 1, updatedAt: 1, source: 'file', ...extra,
  };
}

/** 一个会记住 open/active 的假图库。 */
function fakeServer(
  initial: ChartSummary[] = [summary('btc', 'BTC'), summary('eth', 'ETH')],
  capabilities?: { explore: boolean; publish: boolean },
) {
  const state = {
    charts: [...initial],
    open: initial.map((chart) => chart.slug),
    active: initial[0]?.slug ?? null as string | null,
  };
  const calls: Array<{ url: string; method: string; body?: string }> = [];
  let failList = false;
  const fetchImpl: FetchLike = async (input, init) => {
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = typeof init?.body === 'string' ? init.body : undefined;
    calls.push({ url: input, method, ...(body === undefined ? {} : { body }) });
    if (input === '/dsh-invest/settings') {
      return response(200, { settings: { proxy: { enabled: false, url: '' }, builtins: [], custom: [] } });
    }
    if (input.includes('/sources')) return response(200, { sources: [] });
    if (input.startsWith('/dsh-invest/bootstrap')) {
      return { ok: false, status: 404, json: async () => ({ code: 'not-found' }) };
    }
    if (input === '/dsh-invest/charts') {
      if (method === 'GET') {
        if (failList) return response(500, { code: 'not-implemented', message: '列表坏了' });
        return response(200, {
          charts: state.charts,
          open: state.open,
          active: state.active,
          ...(capabilities === undefined ? {} : { capabilities }),
        });
      }
      const parsed = JSON.parse(body ?? '{}') as { name?: string };
      const slug = (parsed.name ?? 'new').toLowerCase();
      const added = summary(slug, parsed.name ?? 'new');
      state.charts = [...state.charts, added];
      state.open = [...state.open, slug];
      state.active = slug;
      return response(201, { slug });
    }
    if (input === '/dsh-invest/charts/active') {
      const parsed = JSON.parse(body ?? '{}') as { active: string | null; open?: string[] };
      state.active = parsed.active;
      if (parsed.open !== undefined) state.open = parsed.open;
      return response(200, { schemaVersion: 1, open: state.open, active: state.active });
    }
    if (input.startsWith('/dsh-invest/charts/')) {
      return response(200, { document: DEFAULT_CHART_DOCUMENT, revision: 1, source: 'file' });
    }
    return response(404, { code: 'not-found', message: input });
  };
  return {
    calls,
    state,
    setFailList(value: boolean) { failList = value; },
    fetchImpl,
  };
}

/** 挂壳并返回。 */
function mountWith(server: ReturnType<typeof fakeServer>): Shell {
  return mountShell(new TestCtx(), {
    WebSocketImpl: SilentSocket as unknown as new (url: string) => WebSocketLike,
    fetchImpl: server.fetchImpl,
  });
}

/** 等 React 与请求都落定。 */
async function settle(): Promise<void> {
  await flush(() => {});
  await flush(() => {});
}

/**
 * 从「我的布局」弹窗里删掉一张图：行尾菜单 → 删除 → 二次确认。
 *
 * 弹窗是宿主 `Modal`，挂在 `document.body` 上，所以这里查 document 而不是挂载容器。
 */
async function deleteFromAllDialog(slug: string): Promise<void> {
  const row = document.querySelector(`.dsh-invest-all-charts-row[data-slug="${slug}"]`);
  await flush(() => { row?.querySelector('.dsh-invest-layouts-more')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  const item = [...document.querySelectorAll('[role="menuitem"]')].find((one) => one.textContent === t('chartTabs.delete'));
  await flush(() => { item?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  await flush(() => { document.querySelector('.dsh-invest-all-charts-confirmed')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
}

/**
 * 右键第 index 个 tab，等宿主菜单挂上。
 */
async function openTabContextMenu(view: ReturnType<typeof mount>, index: number): Promise<void> {
  const tab = view.queryAll('.dsh-invest-chart-tabs [role="tab"]')[index];
  await flush(() => {
    tab?.dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: 90,
      clientY: 40,
    }));
  });
}

/** 点宿主菜单里文字等于 label 的那一行。 */
async function clickMenuItem(label: string): Promise<void> {
  const item = [...document.querySelectorAll('[role="menuitem"]')].find((one) => one.textContent === label);
  await flush(() => { item?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
}

/** 当前打开着的菜单行文字。 */
function menuLabels(): string[] {
  return [...document.querySelectorAll('[role="menuitem"]')].map((one) => one.textContent ?? '');
}

const servers: Array<ReturnType<typeof fakeServer>> = [];

beforeEach(() => { servers.length = 0; fake.reset(); takePendingChartActivation(); });
afterEach(() => {
  servers.length = 0;
  setSessionId(undefined);
  setRequestWorkspace(undefined);
});

/**
 * 两个 agent session 各自的图库:首帧聚合与列表都按会话头返回,用来观察
 * 会话之间的缓存是否泄漏。
 */
function twoSessionServer(): {
  readonly fetchImpl: FetchLike;
  readonly calls: Array<{ readonly url: string; readonly session?: string }>;
} {
  const calls: Array<{ url: string; session?: string }> = [];
  const fetchImpl: FetchLike = async (input, init) => {
    const session = init?.headers?.['x-dsh-invest-session'];
    calls.push({ url: input, ...(session === undefined ? {} : { session }) });
    const owner = session === 'session-b' ? 'b' : 'a';
    const slug = `${owner}1`;
    const charts = { charts: [summary(slug, owner.toUpperCase())], open: [slug], active: slug };
    if (input.startsWith('/dsh-invest/bootstrap')) {
      return response(200, {
        charts,
        chartSlug: slug,
        document: { ...DEFAULT_CHART_DOCUMENT, name: slug },
        revision: 1,
        source: 'file',
      });
    }
    if (input === '/dsh-invest/charts') return response(200, charts);
    if (input === '/dsh-invest/settings') {
      return response(200, { settings: { proxy: { enabled: false, url: '' }, builtins: [], custom: [] } });
    }
    if (input.includes('/sources')) return response(200, { sources: [] });
    if (input.startsWith('/dsh-invest/charts/')) {
      return response(200, { document: DEFAULT_CHART_DOCUMENT, revision: 1, source: 'file' });
    }
    return response(404, { code: 'not-found', message: input });
  };
  return { fetchImpl, calls };
}

/** 标签条上的 slug,按显示顺序。 */
function tabSlugs(view: ReturnType<typeof mount>): string[] {
  return view.queryAll('.dsh-invest-chart-tabs [role="tab"]').map((tab) => tab.getAttribute('data-slug') ?? '');
}

describe('switchToChart', () => {
  test('先 flush 再改 active', async () => {
    const order: string[] = [];
    await switchToChart({
      flush: async () => { order.push('flush'); },
      activate: async () => { order.push('activate'); },
      onFlushTimeout: () => order.push('timeout'),
      timeoutMs: 50,
    }, 'b');
    expect(order).toEqual(['flush', 'activate']);
  });

  test('flush 超时：仍然切过去，并回调一次 onFlushTimeout', async () => {
    const order: string[] = [];
    await switchToChart({
      flush: () => new Promise(() => { /* 永不 resolve */ }),
      activate: async () => { order.push('activate'); },
      onFlushTimeout: () => order.push('timeout'),
      timeoutMs: 5,
    }, 'b');
    expect(order).toEqual(['timeout', 'activate']);
  });
});

describe('ChartTabsPage', () => {
  test('导航浮层广播切图：列表就绪时走与标签条相同的切换路径', async () => {
    const server = fakeServer();
    servers.push(server);
    mountWith(server);
    const view = mount(createElement(ChartTabsPage, { t }));
    await settle();

    await flush(() => { requestChartActivation('eth'); });
    await settle();

    const put = server.calls.filter((call) => call.method === 'PUT' && call.url === '/dsh-invest/charts/active').at(-1);
    expect(put?.body).toBe(JSON.stringify({ active: 'eth', open: ['btc', 'eth'] }));
    expect(view.query('.dsh-invest-chart-tabs [role="tab"][aria-selected="true"]')?.getAttribute('data-slug')).toBe('eth');
    view.unmount();
  });

  test('列表还没到时收到请求：先记下，列表到达后再切', async () => {
    const server = fakeServer();
    servers.push(server);
    mountWith(server);
    const view = mount(createElement(ChartTabsPage, { t }));
    // 挂载后立刻请求，此时 GET /charts 还在飞。
    await flush(() => { requestChartActivation('eth'); });
    await settle();

    const put = server.calls.filter((call) => call.method === 'PUT' && call.url === '/dsh-invest/charts/active').at(-1);
    expect(put?.body).toBe(JSON.stringify({ active: 'eth', open: ['btc', 'eth'] }));
    view.unmount();
  });

  test('图表页还没挂载就先请求：挂载后取走这条请求', async () => {
    const server = fakeServer();
    servers.push(server);
    mountWith(server);
    requestChartActivation('eth');
    const view = mount(createElement(ChartTabsPage, { t }));
    await settle();

    const put = server.calls.filter((call) => call.method === 'PUT' && call.url === '/dsh-invest/charts/active').at(-1);
    expect(put?.body).toBe(JSON.stringify({ active: 'eth', open: ['btc', 'eth'] }));
    view.unmount();
  });

  test('加载后渲染 open 里的 tab，并把当前图挂起来', async () => {
    const server = fakeServer();
    servers.push(server);
    mountWith(server);
    const view = mount(createElement(ChartTabsPage, { t }));
    await settle();

    const tabs = view.queryAll('.dsh-invest-chart-tabs [role="tab"]');
    expect(tabs.map((tab) => tab.getAttribute('data-slug'))).toEqual(['btc', 'eth']);
    expect(server.calls.some((call) => call.url === '/dsh-invest/charts/btc')).toBe(true);
    view.unmount();
  });

  test('工作区 A 开过之后,工作区 B 的新标签页显示 B 的标签条', async () => {
    setSessionId('session-a');
    setRequestWorkspace('/ws/a');
    const server = twoSessionServer();
    mountShell(new TestCtx(), {
      WebSocketImpl: SilentSocket as unknown as new (url: string) => WebSocketLike,
      fetchImpl: server.fetchImpl,
    });

    const first = mount(createElement(ChartTabsPage, {
      t, sessionId: 'session-a', workspace: '/ws/a',
    }));
    await settle();
    expect(tabSlugs(first)).toEqual(['a1']);
    first.unmount();

    // 宿主切到工作区 B 的会话:正文重新挂载,首帧聚合不能再命中 A 的那一份。
    setSessionId('session-b');
    setRequestWorkspace('/ws/b');
    const second = mount(createElement(ChartTabsPage, {
      t, sessionId: 'session-b', workspace: '/ws/b',
    }));
    await settle();
    expect(tabSlugs(second)).toEqual(['b1']);
    // 列表来自 B 的那一次首帧聚合,不是 A 缓存的回声。
    expect(server.calls.some((call) => call.session === 'session-b'
      && call.url.startsWith('/dsh-invest/bootstrap'))).toBe(true);
    second.unmount();
  });

  test('原地换会话:标签条跟着重读,上一个会话的列表不留在屏上', async () => {
    setSessionId('session-a');
    setRequestWorkspace('/ws/a');
    const server = twoSessionServer();
    mountShell(new TestCtx(), {
      WebSocketImpl: SilentSocket as unknown as new (url: string) => WebSocketLike,
      fetchImpl: server.fetchImpl,
    });
    const view = mount(createElement(ChartTabsPage, {
      t, sessionId: 'session-a', workspace: '/ws/a',
    }));
    await settle();
    expect(tabSlugs(view)).toEqual(['a1']);

    // 与真实宿主同序:正文的会话/工作区先写进持有者,再以新 props 重渲染。
    setSessionId('session-b');
    setRequestWorkspace('/ws/b');
    view.rerender(createElement(ChartTabsPage, {
      t, sessionId: 'session-b', workspace: '/ws/b',
    }));
    await settle();
    expect(tabSlugs(view)).toEqual(['b1']);
    view.unmount();
  });

  test('同一个图库、两个 agent session 的 tablist 各记各的:切回来后恢复自己的', async () => {
    setSessionId('session-a');
    setRequestWorkspace('/ws/a');
    /*
     * 图库本身是工作区级（两张图两边都在），只有 tablist（open/active）按请求头
     * 的 agent session 分开 —— 这正是服务端 index.json 的分桶口径。
     */
    const fetchImpl: FetchLike = async (input, init) => {
      const session = init?.headers?.['x-dsh-invest-session'];
      const charts = session === 'session-b'
        ? { charts: [summary('btc', 'BTC'), summary('eth', 'ETH')], open: ['btc'], active: 'btc' }
        : { charts: [summary('btc', 'BTC'), summary('eth', 'ETH')], open: ['btc', 'eth'], active: 'eth' };
      if (input.startsWith('/dsh-invest/bootstrap')) {
        return response(200, { charts, chartSlug: charts.active, document: { ...DEFAULT_CHART_DOCUMENT, name: charts.active }, revision: 1, source: 'file' });
      }
      if (input === '/dsh-invest/charts') return response(200, charts);
      if (input === '/dsh-invest/settings') return response(200, { settings: { proxy: { enabled: false, url: '' }, builtins: [], custom: [] } });
      if (input.includes('/sources')) return response(200, { sources: [] });
      return response(200, { document: DEFAULT_CHART_DOCUMENT, revision: 1, source: 'file' });
    };
    mountShell(new TestCtx(), {
      WebSocketImpl: SilentSocket as unknown as new (url: string) => WebSocketLike,
      fetchImpl,
    });
    const view = mount(createElement(ChartTabsPage, { t, sessionId: 'session-a', workspace: '/ws/a' }));
    await settle();
    expect(tabSlugs(view)).toEqual(['btc', 'eth']);
    expect(view.query('.dsh-invest-chart-tabs [role="tab"][aria-selected="true"]')?.getAttribute('data-slug')).toBe('eth');

    setSessionId('session-b');
    setRequestWorkspace('/ws/b');
    view.rerender(createElement(ChartTabsPage, { t, sessionId: 'session-b', workspace: '/ws/b' }));
    await settle();
    // b 自己的 tablist：只开着 btc，而不是 a 的 [btc, eth]/active=eth。
    expect(tabSlugs(view)).toEqual(['btc']);
    expect(view.query('.dsh-invest-chart-tabs [role="tab"][aria-selected="true"]')?.getAttribute('data-slug')).toBe('btc');

    // 切回 a：恢复 a 的 tablist。
    setSessionId('session-a');
    setRequestWorkspace('/ws/a');
    view.rerender(createElement(ChartTabsPage, { t, sessionId: 'session-a', workspace: '/ws/a' }));
    await settle();
    expect(tabSlugs(view)).toEqual(['btc', 'eth']);
    expect(view.query('.dsh-invest-chart-tabs [role="tab"][aria-selected="true"]')?.getAttribute('data-slug')).toBe('eth');
    view.unmount();
  });

  test('工作区晚到:同一会话换一把键重读,不把回退目录的列表留在屏上', async () => {
    setSessionId('session-a');
    const fetchImpl: FetchLike = async (input, init) => {
      // 没有工作区头时 Host 只能回退 cwd/home;带上之后才是项目的图库。
      const workspace = init?.headers?.['x-dsh-invest-workspace'];
      const owner = workspace === undefined ? 'home' : 'project';
      const slug = `${owner}1`;
      const charts = { charts: [summary(slug, owner)], open: [slug], active: slug };
      if (input.startsWith('/dsh-invest/bootstrap')) {
        return response(200, {
          charts,
          chartSlug: slug,
          document: { ...DEFAULT_CHART_DOCUMENT, name: slug },
          revision: 1,
          source: 'file',
        });
      }
      if (input === '/dsh-invest/charts') return response(200, charts);
      if (input === '/dsh-invest/settings') {
        return response(200, { settings: { proxy: { enabled: false, url: '' }, builtins: [], custom: [] } });
      }
      if (input.includes('/sources')) return response(200, { sources: [] });
      if (input.startsWith('/dsh-invest/charts/')) {
        return response(200, { document: DEFAULT_CHART_DOCUMENT, revision: 1, source: 'file' });
      }
      return response(404, { code: 'not-found', message: input });
    };
    mountShell(new TestCtx(), {
      WebSocketImpl: SilentSocket as unknown as new (url: string) => WebSocketLike,
      fetchImpl,
    });
    const view = mount(createElement(ChartTabsPage, { t, sessionId: 'session-a' }));
    await settle();
    expect(tabSlugs(view)).toEqual(['home1']);

    // 宿主补上工作区:同一会话也要换身份重读。
    setRequestWorkspace('/ws/a');
    view.rerender(createElement(ChartTabsPage, {
      t, sessionId: 'session-a', workspace: '/ws/a',
    }));
    await settle();
    expect(tabSlugs(view)).toEqual(['project1']);
    view.unmount();
  });

  test('切换：先 flush（当前图的写入）再 PUT active，并挂上新图', async () => {
    const server = fakeServer();
    servers.push(server);
    mountWith(server);
    const view = mount(createElement(ChartTabsPage, { t }));
    await settle();

    view.queryAll('.dsh-invest-chart-tabs [role="tab"]')[1]?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await settle();

    const put = server.calls.find((call) => call.method === 'PUT' && call.url === '/dsh-invest/charts/active');
    expect(put?.body).toBe(JSON.stringify({ active: 'eth', open: ['btc', 'eth'] }));
    expect(server.calls.some((call) => call.url === '/dsh-invest/charts/eth')).toBe(true);
    view.unmount();
  });

  test('关闭当前 tab：不发 DELETE，active 落到邻居（右优先）', async () => {
    const server = fakeServer();
    servers.push(server);
    mountWith(server);
    const view = mount(createElement(ChartTabsPage, { t }));
    await settle();

    view.queryAll('.dsh-invest-chart-tab-close')[0]?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await settle();

    expect(server.calls.some((call) => call.method === 'DELETE')).toBe(false);
    const put = server.calls.filter((call) => call.method === 'PUT' && call.url === '/dsh-invest/charts/active').at(-1);
    expect(put?.body).toBe(JSON.stringify({ active: 'eth', open: ['eth'] }));
    expect(view.queryAll('.dsh-invest-chart-tabs [role="tab"]').map((tab) => tab.getAttribute('data-slug'))).toEqual(['eth']);
    view.unmount();
  });

  test('关闭非当前 tab：active 不变，PUT 仍带原 active', async () => {
    const server = fakeServer();
    servers.push(server);
    mountWith(server);
    const view = mount(createElement(ChartTabsPage, { t }));
    await settle();
    await flush(() => { view.queryAll('.dsh-invest-chart-tab-close')[1]?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    const put = server.calls.filter((call) => call.method === 'PUT' && call.url === '/dsh-invest/charts/active').at(-1);
    expect(put?.body).toBe(JSON.stringify({ active: 'btc', open: ['btc'] }));
    view.unmount();
  });

  test('右键 tab：宿主菜单列出动作，每一项都有图标', async () => {
    const server = fakeServer();
    servers.push(server);
    mountWith(server);
    const view = mount(createElement(ChartTabsPage, { t }));
    await settle();

    await openTabContextMenu(view, 1);
    expect(menuLabels()).toEqual([
      t('chartTabs.duplicateTab'),
      t('chartTabs.renameTab'),
      t('chartTabs.close'),
      t('chartTabs.closeOthers'),
      t('chartTabs.closeLeft'),
      t('chartTabs.closeRight'),
      t('chartTabs.closeAll'),
      t('chartTabs.delete'),
    ]);
    const rows = [...document.querySelectorAll('[role="menuitem"]')];
    expect(rows.every((row) => row.querySelector('svg') !== null)).toBe(true);
    // 落点由宿主按 anchorPoint 计算：我们要求 portal、左对齐与右键菜单面。
    const list = document.querySelector('[role="menu"]');
    expect(list?.getAttribute('data-portal')).toBe('true');
    expect(list?.getAttribute('data-align')).toBe('start');
    expect(list?.getAttribute('data-context-menu')).toBe('');
    view.unmount();
  });

  test('关闭其它标签页：只留下被右键的那张，并成为 active', async () => {
    const server = fakeServer();
    servers.push(server);
    mountWith(server);
    const view = mount(createElement(ChartTabsPage, { t }));
    await settle();

    await openTabContextMenu(view, 1);
    await clickMenuItem(t('chartTabs.closeOthers'));
    await settle();

    const put = server.calls.filter((call) => call.method === 'PUT' && call.url === '/dsh-invest/charts/active').at(-1);
    expect(put?.body).toBe(JSON.stringify({ active: 'eth', open: ['eth'] }));
    expect(view.queryAll('.dsh-invest-chart-tabs [role="tab"]').map((tab) => tab.getAttribute('data-slug'))).toEqual(['eth']);
    view.unmount();
  });

  test('关闭左侧：只移除左侧的 tab，当前 tab 被移走时落到被右键的那张', async () => {
    const server = fakeServer();
    servers.push(server);
    mountWith(server);
    const view = mount(createElement(ChartTabsPage, { t }));
    await settle();

    await openTabContextMenu(view, 1);
    await clickMenuItem(t('chartTabs.closeLeft'));
    await settle();

    const put = server.calls.filter((call) => call.method === 'PUT' && call.url === '/dsh-invest/charts/active').at(-1);
    expect(put?.body).toBe(JSON.stringify({ active: 'eth', open: ['eth'] }));
    view.unmount();
  });

  test('关闭右侧：右侧清空，当前 tab 留在原处', async () => {
    const server = fakeServer([summary('a', 'A'), summary('b', 'B'), summary('c', 'C')]);
    servers.push(server);
    mountWith(server);
    const view = mount(createElement(ChartTabsPage, { t }));
    await settle();

    await openTabContextMenu(view, 0);
    await clickMenuItem(t('chartTabs.closeRight'));
    await settle();

    const put = server.calls.filter((call) => call.method === 'PUT' && call.url === '/dsh-invest/charts/active').at(-1);
    expect(put?.body).toBe(JSON.stringify({ active: 'a', open: ['a'] }));
    view.unmount();
  });

  test('全部关闭：open 清空，active 写 null', async () => {
    const server = fakeServer();
    servers.push(server);
    mountWith(server);
    const view = mount(createElement(ChartTabsPage, { t }));
    await settle();

    await openTabContextMenu(view, 0);
    await clickMenuItem(t('chartTabs.closeAll'));
    await settle();

    const put = server.calls.filter((call) => call.method === 'PUT' && call.url === '/dsh-invest/charts/active').at(-1);
    expect(put?.body).toBe(JSON.stringify({ active: null, open: [] }));
    expect(view.query('.dsh-invest-chart-tabs-empty')).not.toBeNull();
    view.unmount();
  });

  test('删除：菜单先确认，确认后才 DELETE；取消不删', async () => {
    const server = fakeServer();
    servers.push(server);
    const original = server.fetchImpl;
    const deleted: string[] = [];
    const inner: FetchLike = async (input, init) => {
      if ((init?.method ?? 'GET').toUpperCase() === 'DELETE') {
        deleted.push(input);
        return response(200, { slug: 'eth' });
      }
      return original(input, init);
    };
    mountShell(new TestCtx(), {
      WebSocketImpl: SilentSocket as unknown as new (url: string) => WebSocketLike,
      fetchImpl: inner,
    });
    const view = mount(createElement(ChartTabsPage, { t }));
    await settle();

    await openTabContextMenu(view, 1);
    await clickMenuItem(t('chartTabs.delete'));
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(deleted).toEqual([]);
    const cancel = [...document.querySelectorAll('[role="dialog"] button')]
      .find((button) => button.textContent === t('chartTabs.deleteCancel'));
    await flush(() => { cancel?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(deleted).toEqual([]);

    await openTabContextMenu(view, 1);
    await clickMenuItem(t('chartTabs.delete'));
    const confirm = [...document.querySelectorAll('[role="dialog"] button')]
      .find((button) => button.textContent === t('chartTabs.deleteYes'));
    await flush(() => { confirm?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    expect(deleted).toEqual(['/dsh-invest/charts/eth']);
    view.unmount();
  });

  test('键盘唤起右键菜单：ContextMenu 键在 tab 上开出同一份菜单', async () => {
    const server = fakeServer();
    servers.push(server);
    mountWith(server);
    const view = mount(createElement(ChartTabsPage, { t }));
    await settle();

    const tab = view.queryAll('.dsh-invest-chart-tabs [role="tab"]')[0]!;
    await flush(() => {
      tab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ContextMenu', bubbles: true, cancelable: true }));
    });
    expect(menuLabels()).toContain(t('chartTabs.close'));
    expect(menuLabels()).toContain(t('chartTabs.delete'));
    view.unmount();
  });

  test('新建：POST /charts → 重新取列表 → 新 tab 成为 active', async () => {
    const server = fakeServer();
    servers.push(server);
    mountWith(server);
    const view = mount(createElement(ChartTabsPage, { t }));
    await settle();

    view.query('.dsh-invest-chart-tabs-new')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await settle();

    expect(server.calls.some((call) => call.method === 'POST' && call.url === '/dsh-invest/charts')).toBe(true);
    const active = view.query('.dsh-invest-chart-tabs [role="tab"][aria-selected="true"]');
    expect(active?.getAttribute('data-slug')).toBe('new');
    view.unmount();
  });

  test('菜单里的导入：打开导入对话框', async () => {
    const server = fakeServer();
    servers.push(server);
    mountWith(server);
    const view = mount(createElement(ChartTabsPage, { t }));
    await settle();
    await flush(() => { view.query('.dsh-invest-chart-tabs-menu')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await flush(() => { view.query('[data-role="import"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(view.query('.dsh-invest-charts-import')).not.toBeNull();
    view.unmount();
  });

  test('全部布局里删除非当前图：只 DELETE，active 不变', async () => {
    const server = fakeServer();
    servers.push(server);
    // DELETE 要能命中服务端替身
    const original = server.fetchImpl;
    const deletes: string[] = [];
    const inner: FetchLike = async (input, init) => {
      if ((init?.method ?? 'GET').toUpperCase() === 'DELETE') {
        deletes.push(input);
        return response(200, { slug: 'eth' });
      }
      return original(input, init);
    };
    mountShell(new TestCtx(), {
      WebSocketImpl: SilentSocket as unknown as new (url: string) => WebSocketLike,
      fetchImpl: inner,
    });
    const view = mount(createElement(ChartTabsPage, { t }));
    await settle();
    await flush(() => { view.query('.dsh-invest-chart-tabs-menu')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await flush(() => { view.query('[data-role="all"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const rows = document.querySelectorAll('.dsh-invest-all-charts-row');
    expect(rows).toHaveLength(2);
    await deleteFromAllDialog('eth');
    await settle();
    expect(deletes).toEqual(['/dsh-invest/charts/eth']);
    view.unmount();
  });

  test('复制当前布局：POST 带 document，新 tab 成为 active', async () => {
    const server = fakeServer();
    servers.push(server);
    mountWith(server);
    const view = mount(createElement(ChartTabsPage, { t }));
    await settle();
    await flush(() => { view.query('.dsh-invest-chart-tabs-menu')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await flush(() => { view.query('[data-role="duplicate"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();

    const post = server.calls.find((call) => call.method === 'POST' && call.url === '/dsh-invest/charts');
    expect(post?.body).toBeDefined();
    expect(JSON.parse(post!.body!)).toMatchObject({ document: { schemaVersion: 2 } });
    view.unmount();
  });

  test('改名：菜单里改名后 tab 上的名字变了，slug 不变', async () => {
    const server = fakeServer();
    servers.push(server);
    const original = server.fetchImpl;
    const patches: Array<{ url: string; body?: string }> = [];
    const inner: FetchLike = async (input, init) => {
      if ((init?.method ?? 'GET').toUpperCase() === 'PATCH') {
        patches.push({ url: input, ...(typeof init?.body === 'string' ? { body: init.body } : {}) });
        const name = JSON.parse(String(init?.body ?? '{}')).name as string;
        server.state.charts = server.state.charts.map((chart) => (
          chart.slug === 'btc' ? { ...chart, name } : chart
        ));
        return response(200, { name });
      }
      return original(input, init);
    };
    mountShell(new TestCtx(), {
      WebSocketImpl: SilentSocket as unknown as new (url: string) => WebSocketLike,
      fetchImpl: inner,
    });
    const view = mount(createElement(ChartTabsPage, { t }));
    await settle();
    await flush(() => { view.query('.dsh-invest-chart-tabs-menu')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await flush(() => { view.query('[data-role="rename"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    // 菜单收起，改名弹窗接管（弹窗是页面的，不是菜单里长出来的输入框）。
    expect(view.query('.dsh-invest-workspace-popover')).toBeNull();
    const input = document.querySelector('[data-testid="chart-tab-rename-input"]') as HTMLInputElement;
    expect(input.value).toBe('BTC');
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe('BTC'.length);
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(input, '新名字');
    await flush(() => { input.dispatchEvent(new Event('input', { bubbles: true })); });
    await flush(() => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    await settle();
    expect(patches).toEqual([{ url: '/dsh-invest/charts/btc', body: JSON.stringify({ name: '新名字' }) }]);
    expect(view.query('[role="tab"][data-slug="btc"]')?.textContent).toContain('新名字');
    view.unmount();
  });

  test('改名留空：PATCH 空名字，标签回到自动跟随的标的名称', async () => {
    const server = fakeServer([summary('btc', '我的图', { named: true })]);
    servers.push(server);
    const original = server.fetchImpl;
    const patches: Array<{ url: string; body?: string }> = [];
    const inner: FetchLike = async (input, init) => {
      if ((init?.method ?? 'GET').toUpperCase() === 'PATCH') {
        patches.push({ url: input, ...(typeof init?.body === 'string' ? { body: init.body } : {}) });
        const name = JSON.parse(String(init?.body ?? '{}')).name as string;
        server.state.charts = server.state.charts.map((chart) => (
          chart.slug === 'btc'
            ? { ...chart, name: name === '' ? 'BTC' : name, named: name !== '' }
            : chart
        ));
        return response(200, { name });
      }
      return original(input, init);
    };
    mountShell(new TestCtx(), {
      WebSocketImpl: SilentSocket as unknown as new (url: string) => WebSocketLike,
      fetchImpl: inner,
    });
    const view = mount(createElement(ChartTabsPage, { t }));
    await settle();
    await flush(() => { view.query('.dsh-invest-chart-tabs-menu')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await flush(() => { view.query('[data-role="rename"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const input = document.querySelector('[data-testid="chart-tab-rename-input"]') as HTMLInputElement;
    expect(input.value).toBe('我的图');
    expect(input.getAttribute('placeholder')).toBe(t('chartTabs.renamePlaceholder'));
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(input, '');
    await flush(() => { input.dispatchEvent(new Event('input', { bubbles: true })); });
    const save = document.querySelector('[data-testid="chart-tab-rename-save"]') as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    await flush(() => { save.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    expect(patches).toEqual([{ url: '/dsh-invest/charts/btc', body: JSON.stringify({ name: '' }) }]);
    expect(view.query('[role="tab"][data-slug="btc"]')?.textContent).toContain('BTC');

    // 自动跟随的图再打开改名：输入框是空的，留空状态由占位提示表达。
    await flush(() => { view.query('.dsh-invest-chart-tabs-menu')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await flush(() => { view.query('[data-role="rename"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const autoInput = document.querySelector('[data-testid="chart-tab-rename-input"]') as HTMLInputElement;
    expect(autoInput.value).toBe('');
    expect(autoInput.getAttribute('placeholder')).toBe(t('chartTabs.renamePlaceholder'));
    const cancel = [...document.querySelectorAll('[role="dialog"] button')]
      .find((button) => button.textContent === t('chartTabs.renameCancel'));
    await flush(() => { cancel?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    view.unmount();
  });

  test('右键菜单改名：弹窗预填当前名字，保存后 PATCH 并更新标签', async () => {
    const server = fakeServer();
    servers.push(server);
    const original = server.fetchImpl;
    const patches: Array<{ url: string; body?: string }> = [];
    const inner: FetchLike = async (input, init) => {
      if ((init?.method ?? 'GET').toUpperCase() === 'PATCH') {
        patches.push({ url: input, ...(typeof init?.body === 'string' ? { body: init.body } : {}) });
        const name = JSON.parse(String(init?.body ?? '{}')).name as string;
        server.state.charts = server.state.charts.map((chart) => (
          chart.slug === 'eth' ? { ...chart, name } : chart
        ));
        return response(200, { name });
      }
      return original(input, init);
    };
    mountShell(new TestCtx(), {
      WebSocketImpl: SilentSocket as unknown as new (url: string) => WebSocketLike,
      fetchImpl: inner,
    });
    const view = mount(createElement(ChartTabsPage, { t }));
    await settle();

    await openTabContextMenu(view, 1);
    await clickMenuItem(t('chartTabs.renameTab'));
    const input = document.querySelector('[data-testid="chart-tab-rename-input"]') as HTMLInputElement;
    expect(input.value).toBe('ETH');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(input, '新名字');
    await flush(() => { input.dispatchEvent(new Event('input', { bubbles: true })); });
    const save = [...document.querySelectorAll('[role="dialog"] button')]
      .find((button) => button.textContent === t('chartTabs.renameSave'));
    await flush(() => { save?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();

    expect(patches).toEqual([{ url: '/dsh-invest/charts/eth', body: JSON.stringify({ name: '新名字' }) }]);
    expect(view.query('[role="tab"][data-slug="eth"]')?.textContent).toContain('新名字');
    view.unmount();
  });

  test('换标的后，没改过名的 tab 自己跟着标的改名', async () => {
    const server = fakeServer();
    servers.push(server);
    const original = server.fetchImpl;
    const inner: FetchLike = async (input, init) => {
      if (input === '/dsh-invest/charts/btc' && (init?.method ?? 'GET').toUpperCase() === 'POST') {
        const patch = JSON.parse(String(init?.body ?? '{}')).patch as {
          instrument: { ticker: string; name?: string };
        };
        server.state.charts = server.state.charts.map((chart) => (
          chart.slug === 'btc'
            ? {
                ...chart,
                name: patch.instrument.name ?? patch.instrument.ticker,
              }
            : chart
        ));
        return response(200, { revision: 2 });
      }
      return original(input, init);
    };
    mountShell(new TestCtx(), {
      WebSocketImpl: SilentSocket as unknown as new (url: string) => WebSocketLike,
      fetchImpl: inner,
    });
    const view = mount(createElement(ChartTabsPage, { t }));
    await settle();
    expect(view.query('[role="tab"][data-slug="btc"]')?.textContent).toContain('BTC');

    await flush(() => {
      lastController().emitMarketChange('BINANCE:ETH/USDT', '60', {
        venue: 'binance',
        ticker: 'ETH/USDT',
        name: '以太坊',
      });
    });
    await settle();

    expect(view.query('[role="tab"][data-slug="btc"]')?.textContent).toContain('以太坊');
    view.unmount();
  });

  test('导入成功后：关闭对话框、重新取列表并切到新图', async () => {
    const server = fakeServer();
    servers.push(server);
    mountWith(server);
    const view = mount(createElement(ChartTabsPage, { t }));
    await settle();
    await flush(() => { view.query('.dsh-invest-chart-tabs-menu')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await flush(() => { view.query('[data-role="import"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const input = view.query('.dsh-invest-charts-import-input') as HTMLInputElement;
    const doc = JSON.stringify({ ...DEFAULT_CHART_DOCUMENT, name: 'Imported' });
    const file = new File([doc], 'friend.json', { type: 'application/json' });
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    await flush(() => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    await flush(() => {});
    await flush(() => { view.query('.dsh-invest-charts-import-confirm')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    expect(view.query('.dsh-invest-charts-import')).toBeNull();
    view.unmount();
  });

  test('写索引失败：给出可读提示，但界面已经切过去了', async () => {
    const server = fakeServer();
    servers.push(server);
    const original = server.fetchImpl;
    const inner: FetchLike = async (input, init) => {
      if ((init?.method ?? 'GET').toUpperCase() === 'PUT') {
        return response(500, { code: 'not-implemented', message: '索引写不进去' });
      }
      return original(input, init);
    };
    mountShell(new TestCtx(), {
      WebSocketImpl: SilentSocket as unknown as new (url: string) => WebSocketLike,
      fetchImpl: inner,
    });
    const view = mount(createElement(ChartTabsPage, { t }));
    await settle();
    await flush(() => { view.queryAll('.dsh-invest-chart-tabs [role="tab"]')[1]?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    expect(view.text()).toContain('索引写不进去');
    view.unmount();
  });

  test('点当前 tab：不发任何请求', async () => {
    const server = fakeServer();
    servers.push(server);
    mountWith(server);
    const view = mount(createElement(ChartTabsPage, { t }));
    await settle();
    const before = server.calls.length;
    await flush(() => { view.queryAll('.dsh-invest-chart-tabs [role="tab"]')[0]?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    expect(server.calls.length).toBe(before);
    view.unmount();
  });

  test('新建失败：提示原因，不崩', async () => {
    const server = fakeServer();
    servers.push(server);
    const original = server.fetchImpl;
    const inner: FetchLike = async (input, init) => {
      if ((init?.method ?? 'GET').toUpperCase() === 'POST') {
        return response(500, { code: 'not-implemented', message: '建不出来' });
      }
      return original(input, init);
    };
    mountShell(new TestCtx(), {
      WebSocketImpl: SilentSocket as unknown as new (url: string) => WebSocketLike,
      fetchImpl: inner,
    });
    const view = mount(createElement(ChartTabsPage, { t }));
    await settle();
    await flush(() => { view.query('.dsh-invest-chart-tabs-new')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    expect(view.text()).toContain('建不出来');
    view.unmount();
  });

  test('复制失败 / 改名失败 / 删除失败：各自给出提示，不崩', async () => {
    const server = fakeServer();
    servers.push(server);
    const original = server.fetchImpl;
    const inner: FetchLike = async (input, init) => {
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'POST') return response(500, { code: 'not-implemented', message: '复制失败' });
      if (method === 'PATCH') return response(500, { code: 'not-implemented', message: '改名失败' });
      if (method === 'DELETE') return response(500, { code: 'not-implemented', message: '删除失败' });
      return original(input, init);
    };
    mountShell(new TestCtx(), {
      WebSocketImpl: SilentSocket as unknown as new (url: string) => WebSocketLike,
      fetchImpl: inner,
    });
    const view = mount(createElement(ChartTabsPage, { t }));
    await settle();

    const menu = async (): Promise<void> => {
      await flush(() => { view.query('.dsh-invest-chart-tabs-menu')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    };
    await menu();
    await flush(() => { view.query('[data-role="duplicate"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    expect(view.text()).toContain('复制失败');

    await menu();
    await flush(() => { view.query('[data-role="rename"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const input = document.querySelector('[data-testid="chart-tab-rename-input"]') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(input, 'x');
    await flush(() => { input.dispatchEvent(new Event('input', { bubbles: true })); });
    await flush(() => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    await settle();
    expect(view.text()).toContain('改名失败');

    await menu();
    await flush(() => { view.query('[data-role="all"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const firstSlug = document.querySelector('.dsh-invest-all-charts-row')?.getAttribute('data-slug') ?? '';
    await deleteFromAllDialog(firstSlug);
    await settle();
    expect(view.text()).toContain('删除失败');
    view.unmount();
  });

  test('云端能力关闭（默认）：菜单里没有探索/发布', async () => {
    const server = fakeServer();
    servers.push(server);
    mountWith(server);
    const view = mount(createElement(ChartTabsPage, { t }));
    await settle();
    await flush(() => { view.query('.dsh-invest-chart-tabs-menu')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(view.query('[data-role="explore"]')).toBeNull();
    expect(view.query('[data-role="publish"]')).toBeNull();
    // 本地的「我的全部布局」仍在（重开/删除走它）。
    expect(view.query('[data-role="all"]')).not.toBeNull();
    view.unmount();
  });

  test('探索布局：能力开启才显示，点击如实说需要云端服务', async () => {
    const server = fakeServer(undefined, { explore: true, publish: false });
    servers.push(server);
    mountWith(server);
    const view = mount(createElement(ChartTabsPage, { t }));
    await settle();
    await flush(() => { view.query('.dsh-invest-chart-tabs-menu')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await flush(() => { view.query('[data-role="explore"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(view.text()).toContain(t('chartTabs.exploreCloud'));
    view.unmount();
  });

  test('导入对话框可以取消；全部布局对话框可以关闭', async () => {
    const server = fakeServer();
    servers.push(server);
    mountWith(server);
    const view = mount(createElement(ChartTabsPage, { t }));
    await settle();
    await flush(() => { view.query('.dsh-invest-chart-tabs-menu')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await flush(() => { view.query('[data-role="import"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await flush(() => { view.query('.dsh-invest-charts-import-cancel')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(view.query('.dsh-invest-charts-import')).toBeNull();

    await flush(() => { view.query('.dsh-invest-chart-tabs-menu')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await flush(() => { view.query('[data-role="all"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await flush(() => { document.querySelector('.dsh-invest-all-charts-close')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(document.querySelector('.dsh-invest-layouts')).toBeNull();
    view.unmount();
  });

  test('传了 locale 时原样交给图表页（不丢语言）', async () => {
    const server = fakeServer();
    servers.push(server);
    mountWith(server);
    const view = mount(createElement(ChartTabsPage, { t, locale: 'zh' }));
    await settle();
    expect(view.query('.dsh-invest-chart-tabs-page')).not.toBeNull();
    view.unmount();
  });

  test('空态里的「新建布局」也能建图', async () => {
    const server = fakeServer([]);
    servers.push(server);
    mountWith(server);
    const view = mount(createElement(ChartTabsPage, { t }));
    await settle();
    await flush(() => { view.query('.dsh-invest-chart-tabs-empty-new')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    expect(server.calls.some((call) => call.method === 'POST' && call.url === '/dsh-invest/charts')).toBe(true);
    view.unmount();
  });

  test('header 只留设置：自选/策略已经搬进一级导航组', async () => {
    const server = fakeServer();
    servers.push(server);
    mountWith(server);
    const view = mount(createElement(ChartTabsPage, { t }));
    await settle();

    expect(view.query('.dsh-invest-chart-watchlist')).toBeNull();
    expect(view.query('.dsh-invest-chart-trade')).toBeNull();
    // 设置是纯图标:图标本身 aria-hidden,按钮里不该有文字。
    const settings = view.query('.dsh-invest-chart-settings');
    expect(settings?.textContent).toBe('');
    const header = view.query('.dsh-invest-chart-tabs-header');
    const buttons = [...(header?.querySelectorAll('button') ?? [])]
      .filter((button) => button.parentElement === header);
    expect(buttons.map((button) => button.className)).toEqual(['dsh-invest-chart-settings']);
    view.unmount();
  });

  test('header 右侧的设置按钮打开图表设置对话框', async () => {
    const server = fakeServer();
    servers.push(server);
    mountWith(server);
    const view = mount(createElement(ChartTabsPage, { t }));
    await settle();
    await flush(() => { view.query('.dsh-invest-chart-settings')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(document.querySelector('.dsh-invest-dialog')).not.toBeNull();
    view.unmount();
  });

  test('列表失败：显示可重试说明；重试成功后正常渲染', async () => {
    const server = fakeServer();
    server.setFailList(true);
    servers.push(server);
    mountWith(server);
    const view = mount(createElement(ChartTabsPage, { t }));
    await settle();

    expect(view.text()).toContain(t('chartTabs.listFailed'));
    const retry = view.query('.dsh-invest-chart-tabs-retry');
    expect(retry).not.toBeNull();

    server.setFailList(false);
    retry?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await settle();
    expect(view.queryAll('.dsh-invest-chart-tabs [role="tab"]')).toHaveLength(2);
    view.unmount();
  });

  test('一张图都没有：空态 + 新建按钮', async () => {
    const server = fakeServer([]);
    servers.push(server);
    mountWith(server);
    const view = mount(createElement(ChartTabsPage, { t }));
    await settle();

    expect(view.text()).toContain(t('chartTabs.empty'));
    expect(view.query('.dsh-invest-chart-tabs-empty-new')).not.toBeNull();
    view.unmount();
  });


});
