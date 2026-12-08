// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import { formatChatClock } from '../src/chat-clock.ts';
import { translatorFor } from '../src/i18n.ts';

const zh = translatorFor('zh');
const en = translatorFor('en');

function at(year: number, month: number, day: number, hour: number, minute: number, second: number): number {
  return new Date(year, month - 1, day, hour, minute, second).getTime();
}

it('renders the same local day as a bare clock', () => {
  const now = at(2026, 11, 27, 20, 0, 0);
  expect(formatChatClock(at(2026, 11, 27, 14, 3, 5), zh, now)).toBe('14:03:05');
  expect(formatChatClock(at(2026, 11, 27, 14, 3, 5), en, now)).toBe('14:03:05');
});

it('adds the month and day earlier in the same year', () => {
  const now = at(2026, 11, 27, 0, 30, 0);
  expect(formatChatClock(at(2026, 1, 2, 9, 4, 7), zh, now)).toBe('1月2日 09:04:07');
  expect(formatChatClock(at(2026, 1, 2, 9, 4, 7), en, now)).toBe('1/2 09:04:07');
});

it('adds the year across a year boundary', () => {
  const now = at(2026, 1, 1, 0, 0, 1);
  expect(formatChatClock(at(2025, 12, 31, 23, 59, 0), zh, now)).toBe('2025年12月31日 23:59:00');
  expect(formatChatClock(at(2025, 12, 31, 23, 59, 0), en, now)).toBe('2025/12/31 23:59:00');
});

it('treats the midnight boundary as a new day', () => {
  expect(formatChatClock(at(2026, 11, 26, 23, 59, 59), zh, at(2026, 11, 27, 0, 0, 1))).toBe('11月26日 23:59:59');
  expect(formatChatClock(at(2026, 11, 27, 0, 0, 0), zh, at(2026, 11, 27, 0, 0, 1))).toBe('00:00:00');
});

it('falls back to the dash for a non-finite time', () => {
  expect(formatChatClock(Number.NaN, zh, at(2026, 11, 27, 0, 0, 0))).toBe('—');
});
