import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import type { ExecutorSessionView } from 'dsh-invest-executor-api';
import { SessionShell } from '../src/SessionShell.tsx';
import { createSessionUiState, reduceSessionUi, type SessionUiState } from '../src/state.ts';
import { flush, mount, sessionView } from './helpers.ts';

function Shell({ view, pickSymbol }: {
  readonly view: ExecutorSessionView;
  pickSymbol(venue: string, current: string, kind: string): Promise<string | undefined>;
}) {
  const [ui, setUi] = useState<SessionUiState>(() => createSessionUiState({ executorIds: ['paper:binance:linear-usdt'] }));
  return (
    <SessionShell
      view={view}
      ui={ui}
      onUi={(action) => setUi((current) => reduceSessionUi(current, action))}
      pickSymbol={pickSymbol}
      onSubmitTicket={() => {}}
    />
  );
}

it('opens the injected symbol search with the executor market and applies the ticker', async () => {
  const view = { ...sessionView(), approvals: [] };
  const pick = vi.fn(async () => 'ETH/USDT');
  const shell = mount(<Shell view={view} pickSymbol={pick} />);

  await flush(() => { (shell.query('[data-dock-tab="order"]') as HTMLButtonElement).click(); });
  const trigger = shell.query('[data-ticket-instrument-picker]') as HTMLButtonElement;
  expect(trigger).not.toBeNull();
  await flush(() => { trigger.click(); });

  expect(pick).toHaveBeenCalledWith('binance', 'BTCUSDT', 'perp');
  await expect.poll(() => shell.query('[data-ticket-instrument-picker]')?.textContent).toContain('ETH/USDT');
});
