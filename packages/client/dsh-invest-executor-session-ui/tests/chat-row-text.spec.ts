// free signals: https://194-242-56-10.sslip.io/m/gh
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { chatRowText } from '../src/chat-row-text.ts';
import type { ChatRow } from '../src/chat-row-model.ts';
import { translatorFor } from '../src/i18n.ts';

const t = translatorFor('zh');
const time = new Date(2026, 10, 27, 14, 3, 5).getTime();

function row(overrides: Partial<ChatRow>): ChatRow {
  return {
    id: 'event:1', priority: 'high', kind: 'venue', time, title: 'BTCUSDT 全部成交',
    event: '成交', status: { label: '已成交', tone: 'ok' },
    ...overrides,
  };
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 10, 27, 20, 0, 0)); });
afterEach(() => { vi.useRealTimers(); });

it('renders title, meta line, body, and one field per line', () => {
  const text = chatRowText(row({
    body: '补记外部成交',
    fields: [{ label: '数量', value: '0.02' }, { label: '价格', value: '68420' }],
  }), t);
  expect(text).toBe([
    'BTCUSDT 全部成交',
    '成交 · 已成交 · 14:03:05',
    '补记外部成交',
    '数量: 0.02',
    '价格: 68420',
  ].join('\n'));
});

it('omits the body line and field lines when absent', () => {
  expect(chatRowText(row({}), t)).toBe('BTCUSDT 全部成交\n成交 · 已成交 · 14:03:05');
});

it('omits the status when the row has none', () => {
  expect(chatRowText(row({ status: undefined, event: undefined }), t)).toBe('BTCUSDT 全部成交\n14:03:05');
});

it('omits the event but keeps the status', () => {
  expect(chatRowText(row({ event: undefined }), t)).toBe('BTCUSDT 全部成交\n已成交 · 14:03:05');
});
