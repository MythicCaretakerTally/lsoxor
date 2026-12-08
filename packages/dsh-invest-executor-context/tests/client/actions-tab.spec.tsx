// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 「动作」页签：三块卡片、取数状态、痕迹轮询与刷新。
 * @module tests/client/actions-tab
 */
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActionsTab } from '../../src/client/components/actions-tab.tsx';
import { resetActionsViewStateForTests } from '../../src/client/actions-view-state.ts';
import { createLocaleHub } from '../../src/client/i18n.ts';
import type { FetchLike } from '../../src/client/action-catalog.ts';
import { mount, sessionView } from './helpers.tsx';

const CATALOG = {
  ok: true,
  apiVersion: 1,
  generatedAt: 1,
  host: { version: '1', build: 'b' },
  client: { connected: true, paths: ['chart', 'watchlist'], path: 'chart' },
  actions: [
    {
      name: 'chart.run_script', side: 'host', title: '跑脚本',
      args: { type: 'object', required: ['script'], properties: { script: { type: 'string' } } },
      idempotency: 'mutable', example: { name: 'chart.run_script', args: { script: '<string>' } },
    },
    {
      name: 'page.screenshot', side: 'client', title: '截图',
      args: { type: 'object' }, idempotency: 'pure',
    },
    {
      name: 'executor.submit', side: 'host', class: 'display', title: '提交一个执行会话 action',
      args: { type: 'object', required: ['executorSessionId', 'name', 'target'], properties: { executorSessionId: { type: 'string' }, name: { type: 'string' }, target: { type: 'object' } } },
      idempotency: 'mutable',
    },
  ],
};

const NOW = Date.now();
const TRACES = {
  ok: true,
  apiVersion: 1,
  since: NOW - 60_000,
  total: 4,
  traces: [
    { at: NOW - 1_000, action: 'chart.run_script', meta: false, outcome: 'ok', ms: 12, sessionId: 'agent-1', argKeys: ['script'], payload: '{"script":"chart.run"}' },
    { at: NOW - 2_000, action: 'order.place', meta: false, outcome: 'rejected', code: 'bad-args', ms: 5, argKeys: ['qty'] },
    { at: NOW - 3_000, action: 'page.screenshot', meta: false, outcome: 'failed', code: 'timeout', ms: 3000, argKeys: [] },
    { at: NOW - 4_000, action: 'list_actions', meta: true, outcome: 'ok', ms: 1, argKeys: ['query'] },
  ],
};

type Reply = { ok: boolean; status: number; body: unknown };

function client(replies: { catalog?: Reply[]; traces?: Reply[] } = {}) {
  const calls: string[] = [];
  const catalogQueue = [...(replies.catalog ?? [])];
  const traceQueue = [...(replies.traces ?? [])];
  const fetchImpl: FetchLike = async (url) => {
    calls.push(url);
    const queue = url.includes('/action-traces') ? traceQueue : catalogQueue;
    const reply = queue.shift() ?? (url.includes('/action-traces')
      ? { ok: true, status: 200, body: TRACES }
      : { ok: true, status: 200, body: CATALOG });
    return { ok: reply.ok, status: reply.status, json: async () => reply.body };
  };
  return { calls, fetchImpl };
}

function render(fetchImpl: FetchLike, view = sessionView()) {
  return mount(<ActionsTab view={view} selectedAccountIds={[]} hub={createLocaleHub('zh')} fetchImpl={fetchImpl} />);
}

async function click(element: HTMLElement): Promise<void> {
  await act(async () => { element.click(); });
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
  });
}

/** 等一帧：useSurfaceWindow 的滚动/焦点调度在 rAF 里。 */
async function nextFrame(): Promise<void> {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 80)); });
}

afterEach(() => { vi.useRealTimers(); });

describe('动作页签', () => {
  beforeEach(() => { resetActionsViewStateForTests(); });

  it('一次画全 Compose 分组、目录与调试三块', async () => {
    const { calls, fetchImpl } = client();
    const tree = render(fetchImpl);
    await settle();
    expect(tree.query('[data-actions-tab]')).not.toBeNull();
    expect(calls.some((url) => url.includes('/action-catalog?sessionId=agent-1'))).toBe(true);
    expect(calls.some((url) => url.includes('/action-traces?sessionId=agent-1'))).toBe(true);
    for (const text of ['动作', 'Compose 动作', 'invest_action 目录', '动作事件', '数据统计', '耗时统计', 'Binance Perp', 'Longbridge']) {
      expect(tree.text()).toContain(text);
    }
    expect(tree.query('[data-compose-action="order.place"]')).not.toBeNull();
    expect(tree.query('[data-compose-action="session.status"]')).not.toBeNull();
    expect(tree.query('[data-catalog-row="chart.run_script"]')).not.toBeNull();
    expect(tree.query('[data-catalog-row="executor.submit"]')).not.toBeNull();
    expect(tree.query('[data-section="kpi"]')).not.toBeNull();
    expect(tree.queryAll('[data-section="kpi"] [data-kpi]')).toHaveLength(4);
    expect(tree.query('[data-section="stats"]')).not.toBeNull();
    // 卡片落在 masonry 网格里：宽卡 2 列、统计/耗时是窄卡 1 列。
    expect(tree.query('.dsh-invest-executor-context-act-masonry')).not.toBeNull();
    expect(tree.queryAll('.dsh-invest-executor-context-act-masonry-item').map((slot) => slot.getAttribute('data-span')))
      .toEqual(['2', '2', '1', '1', '2', 'all']);
    expect(tree.query('[data-section="stats"]')?.closest('[data-span="1"]')).not.toBeNull();
    expect(tree.query('[data-section="latency"]')?.closest('[data-span="1"]')).not.toBeNull();
    expect(tree.query('[data-section="actions-events"]')).not.toBeNull();
    expect(tree.query('[data-section="latency"]')).not.toBeNull();
    expect(tree.query('[data-section="trend"]')).not.toBeNull();
    expect(tree.queryAll('[data-trend-chart] button')).toHaveLength(16);
    expect(tree.queryAll('[data-donut]')).toHaveLength(4);
    expect(tree.query('[data-donut="耗时统计"]')).not.toBeNull();
    expect(tree.queryAll('[data-latency-buckets] i')).toHaveLength(16);
    expect(tree.text()).toContain('数据统计');
    expect(tree.query('[data-catalog-group]')).toBeNull();
    expect(tree.text()).toContain('{"script":"chart.run"}');
    expect(tree.query('[data-trace="order.place"]')?.getAttribute('data-outcome')).toBe('rejected');
    expect(tree.query('[data-trace="page.screenshot"]')?.getAttribute('data-outcome')).toBe('failed');
    expect(tree.text()).toContain('未完成');
    expect(tree.text()).toContain('失败');
    expect(tree.query('[data-ready-path]')).toBeNull();
    expect(tree.text()).not.toContain('痕迹只保留');
    tree.unmount();
  });

  it('耗时图例 hover 跨卡高亮、tooltip、点击筛动作并可排序', async () => {
    const { fetchImpl } = client();
    const tree = render(fetchImpl);
    await settle();
    const latency = tree.query('[data-section="latency"]')!;
    const slice = [...latency.querySelectorAll('.dsh-invest-executor-context-act-slice')].find((row) => row.textContent?.includes('page.screenshot')) as HTMLElement;
    await act(async () => { slice.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); });
    await settle();
    expect(tree.query('[data-trace="page.screenshot"]')?.getAttribute('data-highlight')).toBe('true');
    expect(tree.query('[data-catalog-row="page.screenshot"]')?.getAttribute('data-highlight')).toBe('true');

    const block = latency.querySelector('.dsh-invest-executor-context-act-pie-block') as HTMLElement;
    await act(async () => { block.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 40, clientY: 40 })); });
    await settle();
    const tip = tree.query('.dsh-invest-executor-context-act-tip');
    expect(tip?.textContent).toContain('page.screenshot');
    expect(tip?.getAttribute('role')).toBe('tooltip');
    expect(slice.getAttribute('aria-describedby')).toBe(tip?.id);

    const colorBefore = (slice.querySelector('.dsh-invest-executor-context-act-slice-dot') as HTMLElement).style.background;
    await click(slice);
    expect(slice.getAttribute('aria-pressed')).toBe('true');
    expect(tree.query('[data-action-filter-clear]')).not.toBeNull();
    expect(tree.queryAll('[data-section="actions-events"] [data-trace]').every((row) => row.getAttribute('data-trace') === 'page.screenshot')).toBe(true);
    await click(tree.query('[data-action-filter-clear]') as HTMLElement);
    expect(tree.queryAll('[data-section="actions-events"] [data-trace]').length).toBeGreaterThan(1);

    await click(tree.query('[data-latency-sort="name"]') as HTMLElement);
    expect(tree.query('[data-section="latency"] .dsh-invest-executor-context-act-slice')?.textContent).toContain('chart.run_script');
    const afterSort = [...tree.queryAll('[data-section="latency"] .dsh-invest-executor-context-act-slice')]
      .find((row) => row.textContent?.includes('page.screenshot'));
    expect((afterSort?.querySelector('.dsh-invest-executor-context-act-slice-dot') as HTMLElement).style.background).toBe(colorBefore);
    tree.unmount();
  });

  it('动作事件列表支持方向键 roving 焦点', async () => {
    const { fetchImpl } = client();
    const tree = render(fetchImpl);
    await settle();
    const traceRows = (): HTMLElement[] => tree.queryAll('[data-trace-row]');
    await act(async () => { traceRows()[0]!.focus(); });
    await act(async () => {
      traceRows()[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 120));
    });
    expect(document.activeElement).toBe(traceRows()[1]);
    tree.unmount();
  });

  it('时间范围可切换，复制按钮复制当前事件', async () => {
    const writeText = vi.fn(async (_text: string) => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const { fetchImpl } = client();
    const tree = render(fetchImpl);
    await settle();
    await click(tree.query('[data-range="5m"]') as HTMLElement);
    expect(tree.query('[data-range="5m"]')?.getAttribute('aria-pressed')).toBe('true');
    await click(tree.query('[data-events-copy]') as HTMLElement);
    expect(writeText).toHaveBeenCalledOnce();
    expect(String(writeText.mock.calls[0]?.[0])).toContain('chart.run_script');
    tree.unmount();
  });

  it('动作事件超过窗口时只渲染可视窗口', async () => {
    const traces = Array.from({ length: 35 }, (_, index) => ({
      at: NOW - index * 1_000, action: `a.${index}`, meta: false,
      outcome: 'ok' as const, ms: index + 1, argKeys: [],
    }));
    const { fetchImpl } = client({
      traces: [{ ok: true, status: 200, body: { ok: true, apiVersion: 1, since: NOW - 60_000, total: traces.length, traces } }],
    });
    const tree = render(fetchImpl);
    await settle();
    const rendered = tree.queryAll('[data-section="actions-events"] [data-trace]');
    expect(rendered.length).toBeGreaterThan(0);
    expect(rendered.length).toBeLessThan(35);
    expect(tree.query('[data-events-more]')).toBeNull();
    const body = tree.query('[data-section="actions-events"] .dsh-invest-executor-context-act-card-body') as HTMLElement;
    await act(async () => {
      body.scrollTop = 600;
      body.dispatchEvent(new Event('scroll'));
    });
    await nextFrame();
    expect(tree.query('[data-section="actions-events"] [data-trace]')?.getAttribute('data-trace')).not.toBe('a.0');
    tree.unmount();
  });

  it('执行器图例与环段共用 key，hover 能联动', async () => {
    const { fetchImpl } = client();
    const tree = render(fetchImpl);
    await settle();
    const stats = tree.query('[data-section="stats"]')!;
    const first = stats.querySelector('.dsh-invest-executor-context-act-slice') as HTMLElement;
    await act(async () => { first.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); });
    await settle();
    const donut = stats.querySelector('[data-donut="执行器可用性"]')!;
    expect(donut.querySelector('.dsh-invest-executor-context-act-donut-seg[data-on="true"]')?.getAttribute('aria-label')).toBe('Binance Perp');
    tree.unmount();
  });

  it('图例 focus 也显示 tooltip', async () => {
    const { fetchImpl } = client();
    const tree = render(fetchImpl);
    await settle();
    const slice = [...tree.queryAll('[data-section="latency"] .dsh-invest-executor-context-act-slice')]
      .find((row) => row.textContent?.includes('page.screenshot')) as HTMLElement;
    await act(async () => { slice.focus(); });
    await settle();
    expect(slice.getAttribute('aria-describedby')).not.toBeNull();
    expect(tree.query('.dsh-invest-executor-context-act-tip')?.textContent).toContain('page.screenshot');
    tree.unmount();
  });

  it('Compose 行可展开 schema；目录可搜索、看详情与示例', async () => {
    const { fetchImpl } = client();
    const tree = render(fetchImpl);
    await settle();
    const row = tree.query('[data-compose-action="order.place"]')!;
    await click(row);
    await settle();
    expect(tree.query('[data-compose-detail]')?.textContent).toContain('inputSchema');
    expect(tree.query('[data-compose-detail]')?.textContent).toContain('qty');

    const search = tree.query('[data-catalog-search]') as HTMLInputElement;
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setValue.call(search, 'CHAR');
    await act(async () => { search.dispatchEvent(new Event('input', { bubbles: true })); });
    await settle();
    expect(tree.queryAll('[data-catalog-row]')).toHaveLength(1);
    await click(tree.query('[data-catalog-row="chart.run_script"]')!);
    await settle();
    expect(tree.query('[data-catalog-row="chart.run_script"]')?.getAttribute('aria-expanded')).toBe('true');
    expect(tree.query('[data-catalog-detail]')?.textContent).toContain('跑脚本');
    expect(tree.query('[data-catalog-param="script"]')?.textContent).toContain('script');
    expect(tree.query('[data-catalog-param="script"]')?.textContent).toContain('string');
    expect(tree.query('[data-catalog-example]')?.textContent).toContain('<string>');
    expect(tree.query('[data-catalog-schema]')).toBeNull();
    await click(tree.query('[data-schema-toggle]') as HTMLButtonElement);
    await settle();
    expect(tree.query('[data-catalog-schema]')?.textContent).toContain('"type": "object"');

    const side = tree.query('[data-side="client"]')!;
    await click(side);
    await settle();
    expect(tree.queryAll('[data-catalog-row]')).toHaveLength(0);
    expect(tree.text()).toContain('没有匹配的动作');
    tree.unmount();
  });

  it('KPI shows loading and trace failure states', async () => {
    const pending = (() => new Promise(() => {})) as unknown as FetchLike;
    const loadingTree = render(pending);
    expect(loadingTree.query('[data-kpi-skeleton]')).not.toBeNull();
    loadingTree.unmount();

    const { fetchImpl } = client({ traces: [{ ok: false, status: 503, body: {} }] });
    const tree = render(fetchImpl);
    await settle();
    expect(tree.query('[data-section="kpi"] [data-card-error]')).not.toBeNull();
    expect(tree.query('[data-section="kpi"]')?.textContent).toContain('读不到该会话的调用痕迹');
    expect(tree.query('[data-section="kpi"]')?.textContent).not.toContain('0%');
    tree.unmount();
  });

  it('windows the catalog instead of rendering every action', async () => {
    const actions = Array.from({ length: 60 }, (_, index) => ({
      name: `demo.action.${String(index).padStart(2, '0')}`,
      side: 'host', title: `Action ${index}`,
      args: { type: 'object' }, idempotency: 'pure',
    }));
    const { fetchImpl } = client({
      catalog: [{ ok: true, status: 200, body: { ...CATALOG, actions } }],
    });
    const tree = render(fetchImpl);
    await settle();
    expect(tree.queryAll('[data-catalog-row]').length).toBeGreaterThan(0);
    expect(tree.queryAll('[data-catalog-row]').length).toBeLessThan(60);
    const scroller = tree.query('[data-catalog-scroll]') as HTMLElement;
    await act(async () => {
      scroller.scrollTop = 900;
      scroller.dispatchEvent(new Event('scroll'));
    });
    await nextFrame();
    expect(tree.query('[data-catalog-row]')?.getAttribute('data-catalog-row')).not.toBe('demo.action.00');
    tree.unmount();
  });

  it('keeps selection, range and outcome across tab remounts and isolates sessions', async () => {
    const { fetchImpl } = client();
    const first = render(fetchImpl);
    await settle();
    const slice = [...first.queryAll('[data-section="latency"] .dsh-invest-executor-context-act-slice')]
      .find((row) => row.textContent?.includes('page.screenshot')) as HTMLElement;
    const actionScroller = first.query('[data-section="actions-events"] .dsh-invest-executor-context-act-card-body') as HTMLElement;
    actionScroller.scrollTop = 120;
    await act(async () => { slice.click(); });
    await settle();
    expect(actionScroller.scrollTop).toBe(0);
    await click(first.query('[data-range="5m"]') as HTMLElement);
    await click(first.query('[data-trace-filter="failed"]') as HTMLElement);
    await click(first.query('[data-catalog-sort="calls"]') as HTMLElement);
    first.unmount();

    const second = render(fetchImpl);
    await settle();
    expect(second.query('[data-action-filter-clear]')).not.toBeNull();
    expect(second.query('[data-range="5m"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(second.query('[data-trace-filter="failed"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(second.query('[data-catalog-sort="calls"]')?.getAttribute('aria-pressed')).toBe('true');
    second.unmount();

    const other = render(fetchImpl, { ...sessionView(), link: { status: 'linked', sessionIds: ['agent-2'] } });
    await settle();
    expect(other.query('[data-action-filter-clear]')).toBeNull();
    expect(other.query('[data-range="all"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(other.query('[data-trace-filter="all"]')?.getAttribute('aria-pressed')).toBe('true');
    other.unmount();
  });

  it('趋势卡可切粒度，耗时卡可展开全部', async () => {
    const { fetchImpl } = client();
    const tree = render(fetchImpl);
    await settle();
    await click(tree.query('[data-trend-buckets="24"]') as HTMLElement);
    expect(tree.queryAll('[data-trend-chart] button')).toHaveLength(24);
    await click(tree.query('[data-latency-expand]') as HTMLElement);
    expect(tree.query('[data-section="latency"]')?.getAttribute('data-expanded')).toBe('true');
    await click(tree.query('[data-trace-filter="failed"]') as HTMLElement);
    await click(tree.query('[data-actions-reset]') as HTMLElement);
    expect(tree.query('[data-trace-filter="all"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(tree.query('[data-actions-reset]')).toBeNull();
    tree.unmount();
  });

  it('KPI 成功率可筛动作事件，带回 delta 与 tooltip', async () => {
    const { fetchImpl } = client();
    const tree = render(fetchImpl);
    await settle();
    expect(tree.query('[data-kpi="okRate"]')?.getAttribute('title')).toBeTruthy();
    await click(tree.query('[data-kpi="okRate"]') as HTMLElement);
    await settle();
    expect(tree.query('[data-trace-filter="ok"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(tree.queryAll('[data-section="actions-events"] [data-trace]').every((row) => row.getAttribute('data-outcome') === 'ok')).toBe(true);
    tree.unmount();
  });

  it('动作事件可搜索并按天分组', async () => {
    const { fetchImpl } = client();
    const tree = render(fetchImpl);
    await settle();
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    const traceSearch = tree.query('[data-trace-search]') as HTMLInputElement;
    setValue.call(traceSearch, 'timeout');
    await act(async () => { traceSearch.dispatchEvent(new Event('input', { bubbles: true })); });
    await settle();
    expect(tree.queryAll('[data-section="actions-events"] [data-trace]')).toHaveLength(1);
    expect(tree.query('[data-section="actions-events"] [data-trace]')?.getAttribute('data-trace')).toBe('page.screenshot');
    tree.unmount();
  });

  it('目录详情可反向筛选动作事件', async () => {
    const { fetchImpl } = client();
    const tree = render(fetchImpl);
    await settle();
    await click(tree.query('[data-catalog-row="page.screenshot"]') as HTMLElement);
    await settle();
    await click(tree.query('[data-catalog-filter]') as HTMLElement);
    await settle();
    expect(tree.query('[data-action-filter-clear]')).not.toBeNull();
    expect(tree.queryAll('[data-section="actions-events"] [data-trace]').every((row) => row.getAttribute('data-trace') === 'page.screenshot')).toBe(true);
    tree.unmount();
  });

  it('未绑定会话只读 host-only 目录，不请求痕迹', async () => {
    const { calls, fetchImpl } = client();
    const view = { ...sessionView(), link: { status: 'none' as const } };
    const tree = render(fetchImpl, view);
    await settle();
    expect(calls.filter((url) => url.includes('/action-catalog'))).toHaveLength(1);
    expect(calls[0]).toBe('/dsh-invest/action-catalog');
    expect(calls.some((url) => url.includes('/action-traces'))).toBe(false);
    expect(tree.query('[data-debug-unlinked]')).not.toBeNull();
    expect(tree.text()).not.toContain('已绑定 agent 会话');
    tree.unmount();
  });

  it('读取失败可重试；痕迹失败保留旧数据并标 stale', async () => {
    const { fetchImpl } = client({
      catalog: [{ ok: false, status: 503, body: {} }],
      traces: [{ ok: true, status: 200, body: TRACES }, { ok: false, status: 503, body: {} }, { ok: false, status: 503, body: {} }],
    });
    const tree = render(fetchImpl);
    await settle();
    expect(tree.query('[data-card-error]')).not.toBeNull();
    expect(tree.text()).toContain('读不到动作清单');
    expect(tree.text()).not.toContain('没有可展示的动作');
    expect(tree.text()).not.toContain('选择一个动作查看定义');
    await click(tree.query('[data-card-retry]') as HTMLButtonElement);
    await settle();
    expect(tree.query('[data-card-error]')).toBeNull();
    expect(tree.queryAll('[data-trace]').length).toBeGreaterThan(0);
    await click(tree.query('[data-actions-refresh]') as HTMLButtonElement);
    await settle();
    expect(tree.query('[data-stale]')).not.toBeNull();
    expect(tree.queryAll('[data-trace]').length).toBeGreaterThan(0);
    tree.unmount();
  });

  it('搜索可由清除按钮重置', async () => {
    const { fetchImpl } = client();
    const tree = render(fetchImpl);
    await settle();
    const search = tree.query('[data-catalog-search]') as HTMLInputElement;
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setValue.call(search, 'executor');
    await act(async () => { search.dispatchEvent(new Event('input', { bubbles: true })); });
    await settle();
    expect(tree.queryAll('[data-catalog-row]').length).toBe(1);
    await click(tree.query('[data-catalog-clear]') as HTMLButtonElement);
    await settle();
    expect(tree.queryAll('[data-catalog-row]').length).toBeGreaterThan(1);
    tree.unmount();
  });

  it('目录显示命中数，Escape 清空搜索，并按调用排序', async () => {
    const { fetchImpl } = client();
    const tree = render(fetchImpl);
    await settle();
    const search = tree.query('[data-catalog-search]') as HTMLInputElement;
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setValue.call(search, 'chart');
    await act(async () => { search.dispatchEvent(new Event('input', { bubbles: true })); });
    await settle();
    expect(tree.query('[data-section="catalog"]')?.textContent).toContain('1/3');
    await act(async () => {
      search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await settle();
    expect(search.value).toBe('');
    expect(tree.queryAll('[data-catalog-row]').length).toBeGreaterThan(1);
    await click(tree.query('[data-catalog-sort="calls"]') as HTMLElement);
    expect(tree.query('[data-catalog-sort="calls"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(tree.query('[data-trace-filter="all"]')?.textContent).toContain('4');
    tree.unmount();
  });

  it('全成功时点「失败」说没有匹配，而不是说没有调用', async () => {
    const okTrace = { at: NOW - 1_000, action: 'chart.run_script', meta: false, outcome: 'ok', ms: 5, argKeys: [] };
    const { fetchImpl } = client({ traces: [{ ok: true, status: 200, body: { ...TRACES, traces: [okTrace], total: 1 } }] });
    const tree = render(fetchImpl);
    await settle();
    await click(tree.query('[data-trace-filter="failed"]')!);
    expect(tree.queryAll('[data-trace]')).toHaveLength(0);
    expect(tree.text()).toContain('没有匹配的调用');
    expect(tree.text()).not.toContain('没有该会话的调用');
    tree.unmount();
  });

  it('首次痕迹读取失败时不说「没有该会话的调用」', async () => {
    const { fetchImpl } = client({ traces: [{ ok: false, status: 503, body: {} }] });
    const tree = render(fetchImpl);
    await settle();
    expect(tree.text()).toContain('读不到该会话的调用痕迹');
    expect(tree.text()).not.toContain('没有该会话的调用');
    tree.unmount();
  });

  it('没有调用时用 since 说明只覆盖本次宿主启动', async () => {
    const { fetchImpl } = client({ traces: [{ ok: true, status: 200, body: { ...TRACES, traces: [], total: 0 } }] });
    const tree = render(fetchImpl);
    await settle();
    expect(tree.text()).toContain('本次宿主启动以来没有 invest_action 调用');
    tree.unmount();
  });

  it('痕迹每 5 秒轮询，卸载后停', async () => {
    vi.useFakeTimers();
    const { calls, fetchImpl } = client();
    const tree = render(fetchImpl);
    await settle();
    const before = calls.filter((url) => url.includes('/action-traces')).length;
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(calls.filter((url) => url.includes('/action-traces')).length).toBe(before + 1);
    tree.unmount();
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(calls.filter((url) => url.includes('/action-traces')).length).toBe(before + 1);
  });

  it('会话切换后按新 session 重新取数', async () => {
    const { calls, fetchImpl } = client();
    const tree = render(fetchImpl);
    await settle();
    tree.rerender(
      <ActionsTab
        view={{ ...sessionView(), link: { status: 'linked', sessionIds: ['agent-2'] } }}
        selectedAccountIds={[]}
        hub={createLocaleHub('zh')}
        fetchImpl={fetchImpl}
      />,
    );
    await settle();
    expect(calls.some((url) => url.includes('sessionId=agent-2'))).toBe(true);
    tree.unmount();
  });
});
