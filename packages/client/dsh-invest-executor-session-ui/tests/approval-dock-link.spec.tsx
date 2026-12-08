import { expect, it, vi } from 'vitest';
import { act } from 'react-dom/test-utils';
import { ChatView } from '../src/ChatView.tsx';
import { mount, sessionView } from './helpers.ts';

it('opens the dock approval composer from the chat approval summary', () => {
  const onFocusApproval = vi.fn();
  const view = mount(<ChatView view={sessionView()} mode="balanced" onMode={() => {}} onFocusApproval={onFocusApproval} />);
  const link = view.query('[data-chat-dock-link="approval"]') as HTMLButtonElement;
  expect(link).not.toBeNull();
  act(() => { link.click(); });
  expect(onFocusApproval).toHaveBeenCalledTimes(1);
  view.unmount();
});

it('does not render the dock link for a decided approval', () => {
  const base = sessionView();
  const decided = { ...base, approvals: base.approvals.map((entry) => ({ ...entry, outcome: 'approved' as const, decidedBy: 'you' })) };
  const view = mount(<ChatView view={decided} mode="balanced" onMode={() => {}} onFocusApproval={() => {}} />);
  expect(view.query('[data-chat-dock-link="approval"]')).toBeNull();
  view.unmount();
});
