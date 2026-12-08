// free signals: https://194-242-56-10.sslip.io/m/gh
import { useState } from 'react';
import { expect, it } from 'vitest';
import type { ActionCall, ExecutorSessionView } from 'dsh-invest-executor-api';
import { SessionShell } from '../src/SessionShell.tsx';
import { createSessionUiState, reduceSessionUi, type SessionUiState } from '../src/state.ts';
import { flush, HM, mount, sessionView, ticketFormFor } from './helpers.ts';

function Shell({ view, onSubmit }: { readonly view: ExecutorSessionView; readonly onSubmit?: (call: ActionCall) => void }) {
  const [ui, setUi] = useState<SessionUiState>(() => createSessionUiState({
    executorIds: [HM],
    accountIds: view.accounts.map((account) => account.accountId),
  }));
  return (
    <SessionShell
      view={view}
      ui={ui}
      loadOrderForm={ticketFormFor}
      onUi={(action) => setUi((current) => reduceSessionUi(current, action))}
      onSubmitTicket={onSubmit ?? (() => {})}
    />
  );
}

function viewWithPosition(): ExecutorSessionView {
  const base = sessionView();
  return {
    ...base,
    approvals: [],
    positions: [{
      executorId: HM, accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTCUSDT' }, mode: 'paper',
      qty: '0.05', avg: '68418', mark: '68420.5', unrealizedPnl: '0.13', notional: '3421.03',
    }],
  };
}

it('opens a reduce-only market ticket from 平仓 and a TP/SL ticket from 保护单', async () => {
  const view = viewWithPosition();
  const shell = mount(<Shell view={view} />);

  await flush(() => { (shell.query('[data-dock-tab="positions"]') as HTMLButtonElement).click(); });
  await flush(() => { (shell.query('[data-pos-action="close"]') as HTMLButtonElement).click(); });

  const ticket = shell.query('[data-ticket]') as HTMLElement;
  expect(ticket.getAttribute('data-side')).toBe('sell');
  expect((shell.query('[data-ticket-qty]') as HTMLInputElement).value).toBe('0.05');
  expect(shell.query('[data-ticket-price]')).toBeNull();
  expect(shell.query('[data-ticket-reduce-only]')?.getAttribute('aria-checked')).toBe('true');
  expect(shell.query('[data-ticket-position]')?.textContent).toBe('0.05 · 多头');
  expect(shell.query('[data-ticket-submit]')?.textContent).toBe('卖出 / 做空 BTCUSDT');

  await flush(() => { (shell.query('[data-dock-tab="positions"]') as HTMLButtonElement).click(); });
  await flush(() => { (shell.query('[data-pos-action="protect"]') as HTMLButtonElement).click(); });

  expect((shell.query('[data-ticket-price]') as HTMLInputElement).value).toBe('68420.5');
});

it('持仓带结构化标的时，票据用裸 ticker 而不是人读标签', async () => {
  const base = sessionView();
  const view: ExecutorSessionView = {
    ...base,
    approvals: [],
    orders: [],
    positions: [{
      executorId: HM, accountId: 'a1', instrument: { venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT' },
      mode: 'paper', qty: '0.001', avg: '43819.51', mark: '43819.51', unrealizedPnl: '0', notional: '43.82',
    }],
    actions: base.actions.map((action) => action.target.kind === 'executor' && action.target.executorId === HM
      ? { ...action, capabilities: { ...action.capabilities, instruments: [{ symbol: 'ETH/USDT' }] } }
      : action),
  };
  const calls: ActionCall[] = [];
  const shell = mount(<Shell view={view} onSubmit={(call) => calls.push(call)} />);

  await flush(() => { (shell.query('[data-dock-tab="positions"]') as HTMLButtonElement).click(); });
  await flush(() => { (shell.query('[data-pos-action="protect"]') as HTMLButtonElement).click(); });

  const picker = shell.query('[data-ticket-instrument]') as HTMLSelectElement;
  expect(picker.value).toBe('BTC/USDT');
  await flush(() => { (shell.query('[data-ticket-submit]') as HTMLButtonElement).click(); });
  expect(calls[0]?.args).toMatchObject({ instrument: { venue: 'binance', ticker: 'BTC/USDT' } });
});

it('平仓 seed 的标的即使不在能力清单那一页，也保留为持仓标的', async () => {
  const base = sessionView();
  const view: ExecutorSessionView = {
    ...base,
    approvals: [],
    orders: [],
    positions: [{
      executorId: HM, accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTC/USDT' }, mode: 'paper',
      qty: '0.001', avg: '43819.51', mark: '43819.51', unrealizedPnl: '0', notional: '43.82',
    }],
    actions: base.actions.map((action) => action.target.kind === 'executor' && action.target.executorId === HM
      ? { ...action, capabilities: { ...action.capabilities, instruments: [{ symbol: '0G/TRY' }] } }
      : action),
  };
  const shell = mount(<Shell view={view} />);

  await flush(() => { (shell.query('[data-dock-tab="positions"]') as HTMLButtonElement).click(); });
  await flush(() => { (shell.query('[data-pos-action="close"]') as HTMLButtonElement).click(); });

  const picker = shell.query('[data-ticket-instrument]') as HTMLSelectElement;
  expect(picker.value).toBe('BTC/USDT');
});
