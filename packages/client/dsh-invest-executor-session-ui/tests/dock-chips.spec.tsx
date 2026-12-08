// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import { ensureSessionUiStyles } from '../src/index.ts';
import { SessionShell } from '../src/SessionShell.tsx';
import { createSessionUiState } from '../src/state.ts';
import { mount, sessionView } from './helpers.ts';

it('makes the three dock chips 42px tall with 12px labels and an underline', () => {
  ensureSessionUiStyles(document);
  const view = sessionView();
  const ui = createSessionUiState({ executorIds: view.executors.map((entry) => entry.executorId), accountIds: view.accounts.map((entry) => entry.accountId) });
  const shell = mount(<SessionShell view={view} ui={ui} onUi={() => {}} />);
  for (const tab of ['order', 'positions', 'orders']) {
    const chip = shell.query(`[data-dock-tab="${tab}"]`) as HTMLButtonElement;
    const style = getComputedStyle(chip);
    expect(style.height).toBe('42px');
    expect(style.fontSize).toBe('12px');
    expect(parseFloat(style.paddingLeft)).toBe(0);
    expect(parseFloat(style.paddingRight)).toBe(0);
    expect(parseFloat(style.borderRadius)).toBe(0);
    // 按钮是 flex 容器里的 flex 项，按计算值规则被 blockify 成 flex。
    expect(style.display).toBe('flex');
    expect(style.alignItems).toBe('center');
    expect(style.lineHeight).toBe('12px');
  }
  shell.unmount();
});

it('keeps the dock fold as a 26px icon button', () => {
  ensureSessionUiStyles(document);
  const view = sessionView();
  const ui = createSessionUiState({ executorIds: view.executors.map((entry) => entry.executorId), accountIds: view.accounts.map((entry) => entry.accountId) });
  const shell = mount(<SessionShell view={view} ui={ui} onUi={() => {}} />);
  const fold = shell.query('[data-dock-fold]') as HTMLButtonElement;
  const style = getComputedStyle(fold);
  expect(style.borderTopWidth).toBe('0px');
  expect(style.width).toBe('26px');
  shell.unmount();
});
