// free signals: https://194-242-56-10.sslip.io/m/gh
import { expect, it, vi } from 'vitest';
import { ExecutorSessionSurface } from '../../src/client/executor-session.tsx';
import { createSessionUiState } from 'dsh-invest-executor-session-ui';
import { mount } from './helpers/kit.ts';

const view = {
  executorSessionId: 'es_1', asOfSeq: 2, status: 'running', title: '多市场组合',
  clock: { status: 'running', scheduleKind: 'every', nextAt: 60_000, lastTickAt: 59_000, lastCause: 'bar', coalescedCount: 1, barCount: 2 },
  executors: [{ executorId: 'paper:binance:linear-usdt', pluginId: 'binance', kind: 'perp', mode: 'paper', accountId: 'a1', venue: 'binance', health: 'ok' }],
  accounts: [{ accountId: 'a1', executorId: 'paper:binance:linear-usdt', label: 'Binance Perp', mode: 'paper', venue: 'binance', equity: '1000', currency: 'USDT' }],
  actions: [], inbox: [], orders: [], fills: [], positions: [],
  portfolio: { asOfSeq: 2, currency: 'USDT', equity: '1000', unrealizedPnl: '0', exposure: '0', openOrders: 0, pendingApprovals: 0, byAccount: [] },
  approvals: [], reconcile: [],
} as never;

it('hands the page exits to the render-error state', () => {
  vi.spyOn(console, 'error').mockImplementation(() => { /* 静音 React 的二次上报 */ });
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
  const ui = createSessionUiState({ executorIds: ['paper:binance:linear-usdt'], accountIds: ['a1'] });
  // 缺 instrument 的持仓会在 Shell 里抛错；这里只验证 boundary 拿到了页面的退出口。
  const broken = {
    ...(view as unknown as Record<string, unknown>),
    positions: [{ executorId: 'paper:binance:linear-usdt', accountId: 'a1', mode: 'paper', qty: '1', avg: '1' }],
  } as never;
  const home = vi.fn();
  const surface = mount(
    <ExecutorSessionSurface view={broken} ui={ui} onUi={() => {}} onBack={() => {}} onHome={home} />,
  );
  const homeButton = surface.query('[data-session-render-error] [data-executor-session-error-home]') as HTMLButtonElement | null;
  expect(homeButton).not.toBeNull();
  homeButton?.click();
  expect(home).toHaveBeenCalledTimes(1);
  surface.unmount();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('renders the five-tab shell and injects the three stylesheets once', () => {
  const ui = createSessionUiState({ executorIds: ['e1'], accountIds: ['a1'] });
  const surface = mount(<ExecutorSessionSurface view={view} ui={ui} onUi={() => {}} />);
  for (const label of ['对话', '轨迹', '交易详情', '订单历史', '成交历史']) expect(surface.text()).toContain(label);
  expect(surface.query('[data-session-header]')).not.toBeNull();
  expect(document.querySelectorAll('style[data-dsh-invest-executor="ticket"]')).toHaveLength(1);
  expect(document.querySelectorAll('style[data-dsh-invest-executor="action-ui"]')).toHaveLength(1);
  expect(document.querySelectorAll('style[data-dsh-invest-executor="session-ui"]')).toHaveLength(1);
  surface.rerender(<ExecutorSessionSurface view={view} ui={ui} onUi={() => {}} />);
  expect(document.querySelectorAll('style[data-dsh-invest-executor="session-ui"]')).toHaveLength(1);
});
