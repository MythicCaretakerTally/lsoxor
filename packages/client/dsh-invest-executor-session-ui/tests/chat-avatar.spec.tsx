import { expect, it } from 'vitest';
import { ChatAvatar } from '../src/chat-avatar.tsx';
import { ChatRowView } from '../src/chat-row-view.tsx';
import { translatorFor } from '../src/i18n.ts';
import { mount, sessionView } from './helpers.ts';

const t = translatorFor('zh');

it('renders one role mark per actor without text glyphs', () => {
  for (const role of ['executor', 'agent', 'approval', 'reconcile', 'venue', 'session', 'user'] as const) {
    const view = mount(<ChatAvatar role={role} />);
    const avatar = view.query('[data-chat-avatar]') as HTMLElement;
    expect(avatar.getAttribute('data-role')).toBe(role);
    expect(avatar.querySelector('svg')).not.toBeNull();
    expect(avatar.textContent).toBe('');
    view.unmount();
  }
});

it('puts the avatar in the chat row', () => {
  const view = mount(<ChatRowView row={{ id: 'row:1', kind: 'executor', priority: 'normal', time: Date.now(), title: '买入 BTCUSDT', body: '已成交' }} view={sessionView()} t={t} mode="balanced" />);
  expect(view.query('[data-chat-avatar][data-role="executor"]')).not.toBeNull();
  view.unmount();
});
