// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { expect, it, vi } from 'vitest';
import { SessionShell } from '../src/SessionShell.tsx';
import { createSessionUiState } from '../src/state.ts';
import { flush, mount, sessionView } from './helpers.ts';

function uiOf(view: ReturnType<typeof sessionView>): ReturnType<typeof createSessionUiState> {
  return createSessionUiState({
    executorIds: view.executors.map((entry) => entry.executorId),
    accountIds: view.accounts.map((entry) => entry.accountId),
  });
}

it('draws the Stop command only when the host can accept it', () => {
  const view = sessionView();
  const without = mount(<SessionShell view={view} ui={uiOf(view)} onUi={() => {}} />);
  expect(without.query('[data-session-stop]')).toBeNull();
  without.unmount();

  const onStop = vi.fn();
  const shell = mount(<SessionShell view={view} ui={uiOf(view)} onUi={() => {}} onStop={onStop} />);
  const stop = shell.query('[data-session-stop]') as HTMLButtonElement;
  expect(stop).not.toBeNull();
  expect(stop.disabled).toBe(false);
  stop.click();
  expect(onStop).toHaveBeenCalledTimes(1);
  shell.unmount();
});

it('disables Stop while the stop request is in flight', () => {
  const view = sessionView();
  const shell = mount(<SessionShell view={view} ui={uiOf(view)} onUi={() => {}} onStop={() => {}} busy />);
  expect((shell.query('[data-session-stop]') as HTMLButtonElement).disabled).toBe(true);
  shell.unmount();
});

it('drops the Stop command once the session is terminal', async () => {
  const view = sessionView();
  const shell = mount(<SessionShell view={view} ui={uiOf(view)} onUi={() => {}} onStop={() => {}} />);
  expect(shell.query('[data-session-stop]')).not.toBeNull();
  shell.rerender(<SessionShell view={{ ...view, status: 'stopped' }} ui={uiOf(view)} onUi={() => {}} />);
  await flush(() => { /* 等终态重渲染落地 */ });
  expect(shell.query('[data-session-stop]')).toBeNull();
  shell.unmount();
});
