// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 下单 dock 的走势图槽：宽屏三栏、收起/切 tab/审批时不占位、标的跟随 ticket。
 *
 * @module tests/order-chart-slot
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { ExecutorSessionView } from 'dsh-invest-executor-api';
import { SESSION_UI_CSS, SessionShell } from '../src/index.ts';
import { createSessionUiState, reduceSessionUi } from '../src/state.ts';
import { flush, mount, sessionView, ticketFormFor, withPendingApproval, HM } from './helpers.ts';

function noApproval(): ExecutorSessionView {
  const base = sessionView();
  return { ...base, approvals: [], portfolio: { ...base.portfolio, pendingApprovals: 0 } } as ExecutorSessionView;
}

function openUi(view: ExecutorSessionView) {
  return reduceSessionUi(createSessionUiState({
    executorIds: view.executors.map((entry) => entry.executorId),
    accountIds: view.accounts.map((entry) => entry.accountId),
  }), { type: 'open' });
}

it('宽屏下单页把图放在 ticket 左侧', () => {
  const view = noApproval();
  const html = renderToStaticMarkup(
    <SessionShell loadOrderForm={ticketFormFor} view={view} ui={openUi(view)} onUi={() => {}} renderOrderChart={() => <div data-order-chart-probe />} />,
  );
  expect(html).toContain('data-order-wide');
  expect(html).toContain('data-order-chart');
  expect(html).toContain('data-order-main');
  expect(html).toContain('data-order-split');
  expect(html).toContain('data-order-chart-probe');
  const wide = /@container \(min-width: 900px\) \{[\s\S]*?\.dsh-invest-executor-session-order-wide \{[^}]*\}/.exec(SESSION_UI_CSS)?.[0] ?? '';
  expect(wide).toContain('grid-template-columns');
  expect(SESSION_UI_CSS).toContain('.dsh-invest-executor-session-order-chart { display: none;');
});

it('收起 dock、切到持仓/挂单、审批接管时不挂图', () => {
  const view = noApproval();
  const collapsed = createSessionUiState({
    executorIds: view.executors.map((entry) => entry.executorId),
    accountIds: view.accounts.map((entry) => entry.accountId),
  });
  const collapsedHtml = renderToStaticMarkup(
    <SessionShell loadOrderForm={ticketFormFor} view={view} ui={collapsed} onUi={() => {}} renderOrderChart={() => <div data-order-chart-probe />} />,
  );
  expect(collapsedHtml).not.toContain('data-order-chart-probe');

  const positionsUi = reduceSessionUi(openUi(view), { type: 'select-tab', tab: 'positions' });
  const positionsHtml = renderToStaticMarkup(
    <SessionShell loadOrderForm={ticketFormFor} view={view} ui={positionsUi} onUi={() => {}} renderOrderChart={() => <div data-order-chart-probe />} />,
  );
  expect(positionsHtml).not.toContain('data-order-chart-probe');

  const pending = withPendingApproval(view);
  const pendingHtml = renderToStaticMarkup(
    <SessionShell loadOrderForm={ticketFormFor} view={pending} ui={openUi(pending)} onUi={() => {}} renderOrderChart={() => <div data-order-chart-probe />} />,
  );
  expect(pendingHtml).not.toContain('data-order-chart-probe');
});

it('ticket 换标的时把新标的交给图', async () => {
  const base = noApproval();
  const view = {
    ...base,
    actions: base.actions.map((action) => action.name === 'order.place' && action.target.kind === 'executor' && action.target.executorId === HM
      ? { ...action, capabilities: { ...action.capabilities, instruments: [{ symbol: 'BTCUSDT' }, { symbol: 'ETHUSDT' }] } }
      : action),
  } as ExecutorSessionView;
  const subjects: string[] = [];
  const shell = mount(
    <SessionShell
      view={view}
      ui={openUi(view)}
      onUi={() => {}}
      renderOrderChart={(subject) => { subjects.push(subject.instrument); return <div data-order-chart-probe data-instrument={subject.instrument} />; }}
    />,
  );
  await flush(() => {});
  expect(shell.query('[data-order-chart-probe]')?.getAttribute('data-instrument')).toBe('BTCUSDT');
  const select = shell.query('[data-ticket-instrument]') as HTMLSelectElement;
  await flush(() => {
    select.value = 'ETHUSDT';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(subjects).toContain('ETHUSDT');
  expect(shell.query('[data-order-chart-probe]')?.getAttribute('data-instrument')).toBe('ETHUSDT');
  shell.unmount();
});


it('分栏把手用键盘调宽，Home 复位', async () => {
  const view = noApproval();
  const shell = mount(
    <SessionShell loadOrderForm={ticketFormFor} view={view} ui={openUi(view)} onUi={() => {}} renderOrderChart={() => <div data-order-chart-probe />} />,
  );
  await flush(() => {});
  const wide = shell.query('[data-order-wide]') as HTMLElement;
  const chart = shell.query('[data-order-chart]') as HTMLElement;
  const split = shell.query('[data-order-split]') as HTMLElement;
  wide.getBoundingClientRect = () => ({ x: 0, y: 0, width: 1000, height: 500, top: 0, right: 1000, bottom: 500, left: 0, toJSON: () => ({}) } as DOMRect);
  chart.getBoundingClientRect = () => ({ x: 0, y: 0, width: 300, height: 500, top: 0, right: 300, bottom: 500, left: 0, toJSON: () => ({}) } as DOMRect);
  await flush(() => { split.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); });
  expect(wide.style.getPropertyValue('--ex-order-chart-width')).toBe('316px');
  await flush(() => { split.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true })); });
  expect(wide.style.getPropertyValue('--ex-order-chart-width')).toBe('');
  shell.unmount();
});

it('标的右侧的详情按钮把当前 subject 交给宿主', async () => {
  const view = noApproval();
  const onOpenInstrument = vi.fn();
  const shell = mount(
    <SessionShell loadOrderForm={ticketFormFor} view={view} ui={openUi(view)} onUi={() => {}} onOpenInstrument={onOpenInstrument} />,
  );
  await flush(() => {});
  const button = shell.query('[data-ticket-open-instrument]') as HTMLButtonElement;
  expect(button).not.toBeNull();
  await flush(() => { button.click(); });
  expect(onOpenInstrument).toHaveBeenCalledWith(expect.objectContaining({ executorId: HM, instrument: 'BTCUSDT' }));
  shell.unmount();
});
