import { expect, it, vi } from 'vitest';
import { SessionShell } from '../src/SessionShell.tsx';
import { createSessionUiState } from '../src/state.ts';
import { flush, mount, sessionView, ticketFormFor, withPendingApproval } from './helpers.ts';

it('takes over the composer, hides the dock and keeps top tabs usable', async () => {
  const view = withPendingApproval(sessionView());
  const ui = createSessionUiState({ executorIds: view.executors.map((entry) => entry.executorId), accountIds: view.accounts.map((entry) => entry.accountId) });
  const onUi = vi.fn();
  const shell = mount(<SessionShell loadOrderForm={ticketFormFor} view={view} ui={ui} onUi={onUi} />);
  expect(shell.query('[data-approval-composer]')).not.toBeNull();
  expect(shell.query('[data-session-foot]')).not.toBeNull();
  expect(shell.query('[data-composer-dock]')?.hasAttribute('hidden')).toBe(true);
  await flush(() => { (shell.query('[data-view-tab="trade"]') as HTMLButtonElement).click(); });
  expect(onUi).toHaveBeenCalledWith({ type: 'select-view', view: 'trade' });
  expect(shell.query('[data-approval-composer]')).not.toBeNull();
  shell.unmount();
});

it('keeps the dock collapsed state when the pending approval clears', async () => {
  const view = withPendingApproval(sessionView());
  const ui = createSessionUiState({ executorIds: view.executors.map((entry) => entry.executorId), accountIds: view.accounts.map((entry) => entry.accountId) });
  const collapsed = { ...ui, collapsed: true };
  const shell = mount(<SessionShell loadOrderForm={ticketFormFor} view={view} ui={collapsed} onUi={() => {}} />);
  expect(shell.query('[data-approval-composer]')).not.toBeNull();
  shell.rerender(<SessionShell loadOrderForm={ticketFormFor} view={{ ...view, approvals: [] }} ui={collapsed} onUi={() => {}} />);
  await flush(() => {});
  expect(shell.query('[data-composer-dock]')?.hasAttribute('hidden')).toBe(false);
  expect(shell.query('[data-dock]')?.getAttribute('data-collapsed')).toBe('true');
  shell.unmount();
});

it('keeps the hidden ticket mounted with its draft across the takeover', async () => {
  const view = sessionView();
  const ui = { ...createSessionUiState({ executorIds: view.executors.map((entry) => entry.executorId), accountIds: view.accounts.map((entry) => entry.accountId) }), collapsed: false };
  const shell = mount(<SessionShell loadOrderForm={ticketFormFor} view={view} ui={ui} onUi={() => {}} />);
  await flush(() => {});
  const qty = shell.query('[data-ticket-qty]') as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await flush(() => {
    setter.call(qty, '0.42');
    qty.dispatchEvent(new Event('input', { bubbles: true }));
  });
  shell.rerender(<SessionShell loadOrderForm={ticketFormFor} view={withPendingApproval(view)} ui={ui} onUi={() => {}} />);
  await flush(() => {});
  expect(shell.query('[data-composer-dock]')?.hasAttribute('hidden')).toBe(true);
  expect((shell.query('[data-ticket-qty]') as HTMLInputElement).value).toBe('0.42');
  shell.rerender(<SessionShell loadOrderForm={ticketFormFor} view={view} ui={ui} onUi={() => {}} />);
  await flush(() => {});
  expect((shell.query('[data-ticket-qty]') as HTMLInputElement).value).toBe('0.42');
  shell.unmount();
});

it('keeps the timeout policy per approval across the queue', async () => {
  const view = withPendingApproval(sessionView());
  const first = view.approvals[0]!;
  const second = { ...first, actionId: 'act-3', remainingMs: 30_000 };
  const two = { ...view, approvals: [second, first] };
  const ui = createSessionUiState({ executorIds: view.executors.map((entry) => entry.executorId), accountIds: view.accounts.map((entry) => entry.accountId) });
  const onPolicy = vi.fn(async () => {});
  const shell = mount(<SessionShell loadOrderForm={ticketFormFor} view={two} ui={ui} onUi={() => {}} onApprovalPolicy={onPolicy} />);
  await flush(() => {});
  await flush(() => { (shell.query('[data-approval-policy="accept"]') as HTMLButtonElement).click(); });
  expect(onPolicy).toHaveBeenCalledWith('act-3', 'auto-accept');
  expect(shell.query('[data-approval-policy-line]')?.textContent).toContain('自动接受');
  shell.rerender(<SessionShell loadOrderForm={ticketFormFor} view={{ ...two, approvals: [first] }} ui={ui} onUi={() => {}} onApprovalPolicy={onPolicy} />);
  await flush(() => {});
  expect(shell.query('[data-approval-policy-line]')?.textContent).toContain('自动拒绝');
  shell.unmount();
});
