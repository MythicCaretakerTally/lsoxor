// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 导航浮层里的图表快捷切换：异步读列表、点一行先落索引再广播切图请求。
 *
 * 这里钉两件容易接错的事：切图请求不能替图表页落盘（否则两条切换路径会有两套
 * 顺序），以及列表失败必须给可重试的出口而不是一直转圈。
 */

import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { ChartQuickSwitch } from '../../../src/client/components/chart-quick-switch.tsx';
import { DICT_ZH, interpolate } from '../../../src/client/i18n.ts';
import { subscribeChartActivation, takePendingChartActivation } from '../../../src/client/invest/chart-activation.ts';
import { getShell, mountShell } from '../../../src/client/shell.ts';
import type { FetchLike, FetchResponseLike, Shell } from '../../../src/client/shell.ts';
import type { WebSocketLike } from '../../../src/client/channel/client.ts';
import type { ChartSummary } from '../../../src/shared/charts.ts';
import { TestCtx } from '../helpers/harness.ts';
import { flush, mount } from '../helpers/kit.ts';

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

function response(status: number, body: unknown): FetchResponseLike {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

function summary(slug: string, name: string): ChartSummary {
  return {
    slug, name, instrument: { venue: 'BINANCE', ticker: slug.toUpperCase() }, timeframe: '60',
    revision: 1, updatedAt: 1, source: 'file',
  };
}

function fakeServer(
  initial: ChartSummary[] = [summary('btc', 'BTC'), summary('eth', 'ETH')],
  open: string[] = initial.map((chart) => chart.slug),
) {
  const state = {
    charts: [...initial],
    open: [...open],
    active: open[0] ?? null as string | null,
  };
  const calls: Array<{ url: string; method: string; body?: string }> = [];
  let failList = false;
  let failActive = false;
  const fetchImpl: FetchLike = async (input, init) => {
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = typeof init?.body === 'string' ? init.body : undefined;
    calls.push({ url: input, method, ...(body === undefined ? {} : { body }) });
    if (input === '/dsh-invest/charts') {
      if (failList) return response(500, { code: 'not-implemented', message: '列表坏了' });
      return response(200, { charts: state.charts, open: state.open, active: state.active });
    }
    if (input === '/dsh-invest/charts/active') {
      if (failActive) return response(500, { code: 'not-implemented', message: '写索引失败' });
      const parsed = JSON.parse(body ?? '{}') as { active: string | null; open?: string[] };
      state.active = parsed.active;
      if (parsed.open !== undefined) state.open = parsed.open;
      return response(200, { schemaVersion: 1, open: state.open, active: state.active });
    }
    return response(404, { code: 'not-found', message: input });
  };
  return {
    calls,
    state,
    setFailList(value: boolean) { failList = value; },
    setFailActive(value: boolean) { failActive = value; },
    fetchImpl,
  };
}

function mountWith(server: ReturnType<typeof fakeServer>): Shell {
  return mountShell(new TestCtx(), {
    WebSocketImpl: SilentSocket as unknown as new (url: string) => WebSocketLike,
    fetchImpl: server.fetchImpl,
  });
}

async function settle(): Promise<void> {
  await flush(() => {});
  await flush(() => {});
}

beforeEach(() => {
  takePendingChartActivation();
});

afterEach(() => {
  getShell()?.dispose();
  takePendingChartActivation();
  vi.restoreAllMocks();
});

describe('ChartQuickSwitch', () => {
  test('挂载后异步读图库，列出打开着的图并标出当前图', async () => {
    const server = fakeServer();
    mountWith(server);
    const view = mount(createElement(ChartQuickSwitch, {
      t, active: true, close: () => { /* 不见 */ }, navigate: () => { /* 不见 */ },
    }));
    expect(view.query('.dsh-invest-nav-popover-state')?.textContent).toBe(t('chartTabs.loading'));
    await settle();
    const rows = view.queryAll('.dsh-invest-nav-popover-item');
    expect(rows.map((row) => row.getAttribute('data-slug'))).toEqual(['btc', 'eth']);
    expect(rows.map((row) => row.getAttribute('data-active'))).toEqual(['true', 'false']);
    view.unmount();
  });

  test('只列打开着的图：磁盘上有、但没打开的不进悬停列表，个数与标签条同源', async () => {
    const server = fakeServer(
      [summary('btc', 'BTC'), summary('eth', 'ETH'), summary('sol', 'SOL')],
      ['btc', 'eth'],
    );
    mountWith(server);
    const view = mount(createElement(ChartQuickSwitch, {
      t, active: true, close: () => { /* 不见 */ }, navigate: () => { /* 不见 */ },
    }));
    await settle();
    expect(view.queryAll('.dsh-invest-nav-popover-item').map((row) => row.getAttribute('data-slug')))
      .toEqual(['btc', 'eth']);
    expect(view.query('.dsh-invest-nav-popover-count')?.textContent).toBe('2');
    expect(view.text()).not.toContain('SOL');
    view.unmount();
  });

  test('有布局但一个都没打开：说没有打开的图表，而不是「还没有图表」', async () => {
    const server = fakeServer([summary('btc', 'BTC')], []);
    mountWith(server);
    const view = mount(createElement(ChartQuickSwitch, {
      t, active: true, close: () => { /* 不见 */ }, navigate: () => { /* 不见 */ },
    }));
    await settle();
    expect(view.text()).toContain(t('nav.chartQuickNoOpen'));
    expect(view.text()).not.toContain(t('chartTabs.empty'));
    view.unmount();
  });

  test('点一行：先把 active 写进索引（带 open），再广播切图，不越权自己 flush', async () => {
    const server = fakeServer();
    mountWith(server);
    const activated: string[] = [];
    const off = subscribeChartActivation((slug) => { activated.push(slug); });
    const close = vi.fn();
    const navigate = vi.fn();
    const view = mount(createElement(ChartQuickSwitch, {
      t, active: true, close, navigate,
    }));
    await settle();
    await flush(() => {
      view.queryAll('.dsh-invest-nav-popover-item')[1]?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      return new Promise((resolve) => setTimeout(resolve, 0));
    });
    const put = server.calls.find((call) => call.method === 'PUT' && call.url === '/dsh-invest/charts/active');
    expect(put?.body).toBe(JSON.stringify({ active: 'eth', open: ['btc', 'eth'] }));
    expect(activated).toEqual(['eth']);
    expect(close).toHaveBeenCalledTimes(1);
    // 已经在图表页时不再重复导航。
    expect(navigate).not.toHaveBeenCalled();
    off();
    view.unmount();
  });

  test('不在图表页时切完图再导航过去；点当前图只关闭浮层', async () => {
    const server = fakeServer();
    mountWith(server);
    const navigate = vi.fn();
    const close = vi.fn();
    const view = mount(createElement(ChartQuickSwitch, {
      t, active: false, close, navigate,
    }));
    await settle();
    await flush(() => {
      view.queryAll('.dsh-invest-nav-popover-item')[1]?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      return new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(navigate).toHaveBeenCalledTimes(1);

    await flush(() => {
      view.queryAll('.dsh-invest-nav-popover-item')[0]?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(close).toHaveBeenCalledTimes(2);
    view.unmount();
  });

  test('写索引失败：浮层不关，给出可读原因', async () => {
    const server = fakeServer();
    server.setFailActive(true);
    mountWith(server);
    const close = vi.fn();
    const view = mount(createElement(ChartQuickSwitch, {
      t, active: true, close, navigate: () => { /* 不见 */ },
    }));
    await settle();
    await flush(() => {
      view.queryAll('.dsh-invest-nav-popover-item')[1]?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      return new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(close).not.toHaveBeenCalled();
    expect(view.text()).toContain('写索引失败');
    view.unmount();
  });

  test('没有图表页时广播的请求先存着，等页面来取', async () => {
    const server = fakeServer();
    mountWith(server);
    const view = mount(createElement(ChartQuickSwitch, {
      t, active: true, close: () => { /* 不见 */ }, navigate: () => { /* 不见 */ },
    }));
    await settle();
    await flush(() => {
      view.queryAll('.dsh-invest-nav-popover-item')[1]?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      return new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(takePendingChartActivation()).toBe('eth');
    view.unmount();
  });

  test('列表失败：给出重试，重试成功后画出来', async () => {
    const server = fakeServer();
    server.setFailList(true);
    mountWith(server);
    const view = mount(createElement(ChartQuickSwitch, {
      t, active: true, close: () => { /* 不见 */ }, navigate: () => { /* 不见 */ },
    }));
    await settle();
    expect(view.text()).toContain(t('chartTabs.listFailed'));
    server.setFailList(false);
    await flush(async () => {
      view.query('.dsh-invest-nav-popover-retry')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await settle();
    expect(view.queryAll('.dsh-invest-nav-popover-item')).toHaveLength(2);
    view.unmount();
  });
});
