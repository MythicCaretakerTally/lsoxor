// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { act } from 'react';
import { expect, it, vi } from 'vitest';
import { ApprovalRequest } from '../src/ApprovalRequest.tsx';
import { ACTION_UI_CSS } from '../src/styles.ts';
import { approval, mount } from './helpers.ts';

it('accepts exactly one decision per request and disables both actions while busy', () => {
  const onDecide = vi.fn();
  const allowView = mount(<ApprovalRequest view={approval()} onDecide={onDecide} />);
  expect(allowView.text()).toContain('剩余 05:00');
  expect(allowView.text()).toContain('自动拒绝');
  (allowView.query('[data-approval-action="allow"]') as HTMLButtonElement).click();
  expect(onDecide).toHaveBeenLastCalledWith('approved');
  allowView.unmount();

  const rejectView = mount(<ApprovalRequest view={approval()} onDecide={onDecide} />);
  (rejectView.query('[data-approval-action="reject"]') as HTMLButtonElement).click();
  expect(onDecide).toHaveBeenLastCalledWith('rejected');
  rejectView.rerender(<ApprovalRequest view={approval()} onDecide={onDecide} busy />);
  expect((rejectView.query('[data-approval-action="allow"]') as HTMLButtonElement).disabled).toBe(true);
  expect((rejectView.query('[data-approval-action="reject"]') as HTMLButtonElement).disabled).toBe(true);
  rejectView.unmount();
});

it('removes the buttons once a decision exists and keeps the result visible', () => {
  const html = mount(<ApprovalRequest view={approval({ outcome: 'rejected', decidedBy: 'u-1', decisionSource: 'timeout' })} onDecide={() => {}} />);
  expect(html.query('[data-approval-action]')).toBeNull();
  expect(html.text()).toContain('已拒绝');
  expect(html.text()).toContain('timeout');
});

it('switches the timeout policy and simulates a timeout only before a decision', () => {
  const onPolicyChange = vi.fn();
  const onSimulateTimeout = vi.fn();
  const view = mount(<ApprovalRequest view={approval()} onDecide={() => {}} onPolicyChange={onPolicyChange} onSimulateTimeout={onSimulateTimeout} />);
  (view.query('[data-approval-policy="accept"]') as HTMLButtonElement).click();
  expect(onPolicyChange).toHaveBeenCalledWith('auto-accept');
  expect((view.query('[data-approval-policy="reject"]') as HTMLElement).getAttribute('aria-pressed')).toBe('true');
  (view.query('[data-approval-timeout-now]') as HTMLButtonElement).click();
  expect(onSimulateTimeout).toHaveBeenCalledOnce();

  view.rerender(<ApprovalRequest view={approval({ outcome: 'timeout' })} onDecide={() => {}} onPolicyChange={onPolicyChange} onSimulateTimeout={onSimulateTimeout} />);
  expect(view.query('[data-approval-timeout-now]')).toBeNull();
});

it('answers with Enter/Escape without touching the controls', () => {
  const enter = vi.fn();
  const first = mount(<ApprovalRequest view={approval()} onDecide={enter} />);
  const panel = first.query('[data-approval-panel]') as HTMLElement;
  panel.focus();
  panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  expect(enter).toHaveBeenLastCalledWith('approved');
  first.unmount();

  const escape = vi.fn();
  const second = mount(<ApprovalRequest view={approval()} onDecide={escape} />);
  const next = second.query('[data-approval-panel]') as HTMLElement;
  next.focus();
  next.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  expect(escape).toHaveBeenLastCalledWith('rejected');
  second.unmount();
});

it('renders the composer strip, queue position and settings disclosure', () => {
  const onPolicyChange = vi.fn();
  const onSimulateTimeout = vi.fn();
  const view = mount(
    <ApprovalRequest
      variant="composer"
      queue={{ index: 1, total: 3 }}
      view={approval()}
      onDecide={() => {}}
      onPolicyChange={onPolicyChange}
      onSimulateTimeout={onSimulateTimeout}
    />,
  );
  expect(view.query('[data-approval-variant="composer"]')).not.toBeNull();
  expect(view.query('[data-approval-queue]')?.textContent).toContain('1 / 3');
  const settings = view.query('[data-approval-settings]') as HTMLDetailsElement;
  expect(settings).not.toBeNull();
  expect(settings.open).toBe(false);
  expect(settings.querySelector('[data-approval-policy="accept"]')).not.toBeNull();
  expect(settings.querySelector('[data-approval-timeout-now]')).not.toBeNull();
  expect(view.text()).toContain('剩余 05:00');
});

it('shows the inline decision error and keeps both actions enabled', () => {
  const view = mount(<ApprovalRequest variant="composer" view={approval()} error="server down" onDecide={() => {}} />);
  expect(view.query('[data-approval-error]')?.textContent).toContain('server down');
  expect((view.query('[data-approval-action="allow"]') as HTMLButtonElement).disabled).toBe(false);
  expect((view.query('[data-approval-action="reject"]') as HTMLButtonElement).disabled).toBe(false);
});

it('autofocuses the composer card and ignores Enter on the settings summary', () => {
  const onDecide = vi.fn();
  const view = mount(<ApprovalRequest variant="composer" autoFocus view={approval()} onDecide={onDecide} />);
  const panel = view.query('[data-approval-panel]') as HTMLElement;
  expect(document.activeElement).toBe(panel);
  const summary = view.query('[data-approval-settings] summary') as HTMLElement;
  summary.focus();
  summary.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  expect(onDecide).not.toHaveBeenCalled();
  panel.focus();
  panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true }));
  panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true }));
  expect(onDecide).not.toHaveBeenCalled();
  panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  expect(onDecide).toHaveBeenCalledTimes(1);
  expect(onDecide).toHaveBeenLastCalledWith('approved');
});

it('keeps the one-shot guard after a successful request settles', () => {
  const onDecide = vi.fn();
  const view = mount(<ApprovalRequest variant="composer" view={approval()} onDecide={onDecide} />);
  const allow = (): HTMLButtonElement => view.query('[data-approval-action="allow"]') as HTMLButtonElement;
  allow().click();
  expect(onDecide).toHaveBeenCalledTimes(1);
  view.rerender(<ApprovalRequest variant="composer" view={approval()} onDecide={onDecide} busy />);
  view.rerender(<ApprovalRequest variant="composer" view={approval()} onDecide={onDecide} busy={false} />);
  allow().click();
  expect(onDecide).toHaveBeenCalledTimes(1);
});

it('does not steal focus from an editable field', () => {
  const input = document.createElement('input');
  document.body.appendChild(input);
  input.focus();
  const view = mount(<ApprovalRequest variant="composer" autoFocus view={approval()} onDecide={() => {}} />);
  expect(document.activeElement).toBe(input);
  view.unmount();
  input.remove();
});

it('ticks the remaining approval time locally', () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
  vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
  const view = mount(<ApprovalRequest view={approval()} onDecide={() => {}} />);
  expect(view.text()).toContain('剩余 05:00');
  act(() => { vi.advanceTimersByTime(1_000); });
  expect(view.text()).toContain('剩余 04:59');
  act(() => { vi.advanceTimersByTime(59_000); });
  expect(view.text()).toContain('剩余 04:00');
  view.unmount();
  vi.useRealTimers();
});

it('uses the injected executor order card instead of drawing the order string', () => {
  const view = mount(<ApprovalRequest variant="composer" view={approval()} orderCard={<div data-test-order-card>executor card</div>} onDecide={() => {}} />);
  expect(view.query('[data-test-order-card]')).not.toBeNull();
  expect(view.query('[data-approval-order]')).toBeNull();
  expect(view.text()).not.toContain('名义金额');
});


it('uses the DSH approval-card radius for the composer variant', () => {
  expect(ACTION_UI_CSS).toContain('--act-radius-xl: var(--dsw-radius-xl, 20px)');
  const composerRule = /\[data-approval-variant="composer"\] \{[^}]*\}/.exec(ACTION_UI_CSS)?.[0] ?? '';
  expect(composerRule).toContain('border-radius: var(--act-radius-xl)');
});
