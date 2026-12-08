// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ExecutorSessionPageView, type ExecutorSessionPageParams } from '../../src/client/pages/executor-session-page.tsx';
import { ALL_DICT_EN, ALL_DICT_ZH, interpolate } from '../../src/client/i18n.ts';
import { flush, mount } from './helpers/kit.ts';
import { installSilentExecutorPort } from './helpers/executor-stream.ts';

const t = (key: string, params?: Record<string, string | number>) => interpolate(ALL_DICT_ZH[key] ?? key, params);

/** 迁移后 surface 要的最小 wire view。 */
const sessionView = {
  executorSessionId: 'r1', asOfSeq: 0, status: 'running', title: 'Executor Session 1',
  clock: { status: 'idle', scheduleKind: null, nextAt: null, lastTickAt: null, lastCause: null, coalescedCount: 0, barCount: 0 },
  executors: [{ executorId: 'paper:binance:spot', pluginId: 'binance', kind: 'spot', mode: 'paper', accountId: 'a1', venue: 'binance', health: 'ok' }],
  accounts: [{ accountId: 'a1', executorId: 'paper:binance:spot', label: 'Paper', mode: 'paper', venue: 'binance', equity: '1000', currency: 'USDT' }],
  actions: [], inbox: [], orders: [], fills: [], positions: [],
  portfolio: { asOfSeq: 0, currency: 'USDT', equity: '1000', unrealizedPnl: '0', exposure: '0', openOrders: 0, pendingApprovals: 0, byAccount: [] },
  approvals: [], reconcile: [],
  link: { status: 'none' },
  activity: [],
  history: { firstSeq: 0, hasMore: false, totalEvents: 0, loadedEvents: 0 },
};

function params(overrides: Partial<ExecutorSessionPageParams> = {}): ExecutorSessionPageParams {
  return { executorSessionId: 'r1', name: 'Executor Session 1', ...overrides };
}

let removeExecutorPort: (() => void) | undefined;
beforeEach(() => {
  removeExecutorPort = installSilentExecutorPort();
});
afterEach(() => {
  removeExecutorPort?.();
  removeExecutorPort = undefined;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

describe('ExecutorSessionPageView', () => {
  test('页面只有执行会话标题行，返回键在标题开头，不复用工作区面包屑/菜单/徽标', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(sessionView), { status: 200, headers: { 'content-type': 'application/json' } })));
    const view = mount(<ExecutorSessionPageView params={params()} back={() => {}} t={t} />);
    await flush(async () => { await Promise.resolve(); await Promise.resolve(); });

    // 只有执行会话自己的标题行；返回键在标题行开头，不再有第一行 PageHeader。
    expect(view.query('.dsh-invest-page-header')).toBeNull();
    expect(view.query('[data-session-back]')).not.toBeNull();
    expect(view.query('.dsh-invest-executor-session-title-copy h1')?.textContent).toBe('Executor Session 1');
    // 明确不要工作区 Header 的三样东西。
    expect(view.query('[data-testid="trading-breadcrumb-root"]')).toBeNull();
    expect(view.query('[data-testid="trading-strategy-segment"]')).toBeNull();
    expect(view.query('[data-testid="trading-session-segment"]')).toBeNull();
    expect(view.query('[data-testid="trading-inbox"]')).toBeNull();

    // 正文是迁移后的 surface，带会话自己的标题与五个 tab。
    expect(view.query('[data-session-shell]')).not.toBeNull();
    expect(view.text()).toContain('Executor Session 1');
    for (const label of ['对话', '轨迹', '交易详情', '订单历史', '成交历史']) expect(view.text()).toContain(label);
    view.unmount();
  });

  test('首屏加载是带返回键的会话骨架，不是白底白字', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => { /* keep loading */ })));
    const back = vi.fn();
    const view = mount(<ExecutorSessionPageView params={params()} back={back} t={t} />);
    await flush(async () => { await Promise.resolve(); await Promise.resolve(); });

    const loading = view.query('[data-executor-session-loading]');
    expect(loading).not.toBeNull();
    expect(loading?.getAttribute('aria-busy')).toBe('true');
    expect(view.text()).toContain('正在加载执行会话…');
    expect(view.query('[data-loading-back]')).not.toBeNull();
    expect(view.query('.dsh-invest-executor-session-loading-dock')).not.toBeNull();

    await flush(() => { (view.query('[data-loading-back]') as HTMLButtonElement).click(); });
    expect(back).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  test('标题行开头的返回键退栈', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(sessionView), { status: 200, headers: { 'content-type': 'application/json' } })));
    const back = vi.fn();
    const view = mount(<ExecutorSessionPageView params={params()} back={back} t={t} />);
    await flush(async () => { await Promise.resolve(); await Promise.resolve(); });
    await flush(() => { (view.query('[data-session-back]') as HTMLButtonElement).click(); });
    expect(back).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  test('renders the page history window, not a local 8-row slice, and keeps it across remount', async () => {
    const activity = Array.from({ length: 51 }, (_, i) => ({
      seq: i + 1, time: i + 1, type: 'clock/tick', data: { barCount: 1, coalescedCount: 0 },
    }));
    const paged = {
      ...sessionView,
      asOfSeq: 51,
      activity,
      history: { firstSeq: 1, hasMore: false, totalEvents: 51, loadedEvents: 51 },
    };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(paged), { status: 200, headers: { 'content-type': 'application/json' } })));
    const view = mount(<ExecutorSessionPageView params={params()} back={() => {}} t={t} />);
    await flush(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(view.queryAll('[data-chat-row]').length).toBeGreaterThan(50);
    view.unmount();
    const again = mount(<ExecutorSessionPageView params={params()} back={() => {}} t={t} />);
    await flush(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(again.queryAll('[data-chat-row]').length).toBeGreaterThan(50);
  });

  test('英文界面下正文不出现原始 key', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(sessionView), { status: 200, headers: { 'content-type': 'application/json' } })));
    const tEn = (key: string, params?: Record<string, string | number>) => interpolate(ALL_DICT_EN[key] ?? key, params);
    const view = mount(<ExecutorSessionPageView params={params()} back={() => {}} t={tEn} />);
    await flush(async () => { await Promise.resolve(); await Promise.resolve(); });
    // 真字典被用了:tab 是英文文案而不是 key。
    expect(view.text()).toContain(ALL_DICT_EN['executor.tab.chat']);
    expect(view.text()).not.toMatch(/\b(?:trading|executor)\.[a-z]/);
    view.unmount();
  });
});
