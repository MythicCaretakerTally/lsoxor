// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { expect, it, vi } from 'vitest';
import { ComposerDock } from '../src/ComposerDock.tsx';
import { ExecutorPicker } from '../src/ExecutorPicker.tsx';
import { createSessionUiState } from '../src/state.ts';
import { executor, flush, mount } from './helpers.ts';

const HM = 'paper:binance:linear-usdt';
const SPOT = 'live:binance:spot';
const HK = 'live:longbridge:stock';
const executors = [executor(HM, 'binance', 'perp', 'a1'), executor(SPOT, 'binance', 'spot', 'a2'), executor(HK, 'longbridge', 'hk', 'a3')];

it('puts the body before the bar and never lets the body toggle the dock', () => {
  const onUi = vi.fn();
  const ui = createSessionUiState({ executorIds: [HM, SPOT, HK], accountIds: ['a1'] });
  const dock = mount(
    <ComposerDock executors={executors} ui={ui} pendingApproval={false} onUi={onUi}
      onToggleExecutor={() => {}} onAllExecutors={() => {}} onClearExecutors={() => {}}>
      <div data-dock-pane>ticket</div>
    </ComposerDock>,
  );
  const html = dock.container.innerHTML;
  expect(html.indexOf('data-dock-body')).toBeLessThan(html.indexOf('data-dock-bar'));
  (dock.query('[data-dock-pane]') as HTMLElement).click();
  expect(onUi).not.toHaveBeenCalled();
  (dock.query('[data-dock-bar]') as HTMLElement).click();
  expect(onUi).toHaveBeenCalledWith({ type: 'toggle-collapse' });
});

it('toggles once from the fold button and switches tabs from the bar', () => {
  const onUi = vi.fn();
  const ui = createSessionUiState({ executorIds: [HM] });
  const dock = mount(
    <ComposerDock executors={[executors[0]!]} ui={{ ...ui, collapsed: true }} pendingApproval onUi={onUi}
      onToggleExecutor={() => {}} onAllExecutors={() => {}} onClearExecutors={() => {}}><div /></ComposerDock>,
  );
  (dock.query('[data-dock-fold]') as HTMLButtonElement).click();
  expect(onUi.mock.calls).toEqual([[{ type: 'toggle-collapse' }]]);
  onUi.mockClear();
  (dock.query('[data-dock-tab="positions"]') as HTMLButtonElement).click();
  expect(onUi).toHaveBeenCalledWith({ type: 'select-tab', tab: 'positions' });
  expect(dock.query('[data-dock-alert]')).not.toBeNull();
});

it('never lets the executor picker or its trigger toggle the dock', async () => {
  const onUi = vi.fn();
  const ui = createSessionUiState({ executorIds: [HM, SPOT] });
  const dock = mount(
    <ComposerDock executors={executors.slice(0, 2)} ui={ui} pendingApproval={false} onUi={onUi}
      onToggleExecutor={() => {}} onAllExecutors={() => {}} onClearExecutors={() => {}}><div /></ComposerDock>,
  );
  await flush(() => { (dock.query('[data-executor-trigger]') as HTMLButtonElement).click(); });
  (dock.query('[data-executor-all]') as HTMLInputElement).click();
  expect(onUi).not.toHaveBeenCalled();
});

it('marks select-all indeterminate for a partial selection and disables the last checked row', async () => {
  const picker = mount(<ExecutorPicker executors={executors} selected={[HM]} onToggle={() => {}} onAll={() => {}} onClear={() => {}} />);
  await flush(() => { (picker.query('[data-executor-trigger]') as HTMLButtonElement).click(); });
  expect((picker.query('[role="menu"]') as HTMLElement).getAttribute('data-side')).toBe('top');
  const all = picker.query('[data-executor-all]') as HTMLInputElement;
  expect(all.indeterminate).toBe(true);
  expect(all.checked).toBe(false);
  expect((picker.query(`[data-executor-toggle="${HM}"]`) as HTMLInputElement).disabled).toBe(true);
  picker.rerender(<ExecutorPicker executors={executors} selected={[HM, SPOT, HK]} onToggle={() => {}} onAll={() => {}} onClear={() => {}} />);
  expect((picker.query('[data-executor-all]') as HTMLInputElement).checked).toBe(true);
  expect((picker.query('[data-executor-all]') as HTMLInputElement).indeterminate).toBe(false);
});
