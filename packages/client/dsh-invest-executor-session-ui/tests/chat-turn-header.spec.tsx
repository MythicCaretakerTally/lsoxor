// free signals: https://194-242-56-10.sslip.io/m/gh
import { expect, it, vi } from 'vitest';
import { act } from 'react-dom/test-utils';
import { ChatTurnHeader } from '../src/chat-turn-header.tsx';
import { translatorFor } from '../src/i18n.ts';
import { mount } from './helpers.ts';

const t = translatorFor('zh');
const now = Date.now();
const row = {
  id: 'turn:1', kind: 'turn' as const, priority: 'high' as const, time: now - 68_000, title: '第 1 轮',
  turnKey: '1', turnCause: 'bar', turnBars: 12, turnClosed: true, turnEndTime: now,
};

it('renders trigger and state/time, not the turn number', () => {
  const view = mount(<ChatTurnHeader t={t} row={row} status="closed" open collapsible={false} mode="balanced" />);
  const text = view.text();
  expect(text).toContain('触发');
  expect(text).toContain('定时 tick');
  expect(text).toContain('12 根 bar');
  expect(text).toContain('已完成');
  expect(text).toContain('用时');
  expect(text).not.toContain('第 1 轮');
  expect(view.query('[data-chat-turn]')).not.toBeNull();
  view.unmount();
});

it('shows pending badges and no duration while open', () => {
  const view = mount(<ChatTurnHeader t={t} row={row} status="open" open collapsible mode="balanced" pending={{ approvals: 1, reconciles: 2 }} onToggle={() => {}} />);
  expect(view.text()).toContain('进行中');
  expect(view.text()).toContain('审批 1');
  expect(view.text()).toContain('对账 2');
  expect(view.text()).not.toContain('用时');
  expect(view.query('[data-chat-turn-control]')).not.toBeNull();
  view.unmount();
});

it('fires the fold callback from the header control', () => {
  const onToggle = vi.fn();
  const view = mount(<ChatTurnHeader t={t} row={row} status="closed" open collapsible mode="balanced" onToggle={onToggle} />);
  const button = view.query('[data-chat-turn-control]') as HTMLButtonElement;
  act(() => { button.click(); });
  expect(onToggle).toHaveBeenCalledTimes(1);
  view.unmount();
});

it('uses the session outcome for the closing turn', () => {
  const stopped = mount(<ChatTurnHeader t={t} row={row} status="closed" outcome="stopped" open collapsible={false} mode="balanced" />);
  expect(stopped.text()).toContain('已停止');
  expect(stopped.text()).not.toContain('已完成');
  stopped.unmount();
  const failed = mount(<ChatTurnHeader t={t} row={row} status="closed" outcome="failed" open collapsible={false} mode="balanced" />);
  expect(failed.text()).toContain('失败');
  expect(failed.text()).not.toContain('已完成');
  failed.unmount();
  const reconcile = mount(<ChatTurnHeader t={t} row={row} status="closed" outcome="reconcile" open collapsible={false} mode="balanced" />);
  expect(reconcile.text()).toContain('对账差异');
  expect(reconcile.text()).not.toContain('已完成');
  reconcile.unmount();
});

it('labels a failed turn with the connection cause', () => {
  const failedRow = { ...row, turnCause: 'error' };
  const view = mount(<ChatTurnHeader t={t} row={failedRow} status="closed" outcome="failed" open collapsible={false} mode="balanced" />);
  expect(view.text()).toContain('执行器连接中断');
  expect(view.text()).toContain('失败');
  view.unmount();
});
