// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import type { ChatRow } from '../src/chat-row-model.ts';
import { afterEach, expect, it, vi } from 'vitest';
import { act } from 'react-dom/test-utils';
import { ChatRowActions } from '../src/chat-row-actions.tsx';
import { translatorFor } from '../src/i18n.ts';
import { mount } from './helpers.ts';

const t = translatorFor('zh');
const row: ChatRow = {
  id: 'event:7', priority: 'high', kind: 'venue', time: Date.now(), title: 'BTCUSDT 全部成交',
  event: '成交', status: { label: '已成交', tone: 'ok' },
};

function installClipboard(writeText: (text: string) => Promise<void>): void {
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
}

afterEach(() => {
  Reflect.deleteProperty(navigator, 'clipboard');
});

it('copies the row text and flips the label', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 10, 27, 20, 0, 0));
  const written: string[] = [];
  installClipboard(async (text) => { written.push(text); });
  const view = mount(<ChatRowActions row={{ ...row, time: new Date(2026, 10, 27, 14, 3, 5).getTime() }} t={t} />);
  const button = view.query('[data-chat-row-action]') as HTMLButtonElement;
  expect(button.getAttribute('aria-label')).toBe('复制这一条');
  await act(async () => { button.click(); await Promise.resolve(); });
  expect(written[0]).toBe('BTCUSDT 全部成交\n成交 · 已成交 · 14:03:05');
  expect(button.getAttribute('aria-label')).toBe('已复制');
  view.unmount();
  vi.useRealTimers();
});

it('stays quiet when the clipboard rejects', async () => {
  installClipboard(async () => { throw new Error('denied'); });
  const view = mount(<ChatRowActions row={row} t={t} />);
  const button = view.query('[data-chat-row-action]') as HTMLButtonElement;
  await act(async () => { button.click(); await Promise.resolve(); });
  expect(button.getAttribute('aria-label')).toBe('复制这一条');
  view.unmount();
});

it('does nothing when the clipboard is unavailable', () => {
  const view = mount(<ChatRowActions row={row} t={t} />);
  const button = view.query('[data-chat-row-action]') as HTMLButtonElement;
  expect(() => { act(() => { button.click(); }); }).not.toThrow();
  expect(button.getAttribute('aria-label')).toBe('复制这一条');
  view.unmount();
});
