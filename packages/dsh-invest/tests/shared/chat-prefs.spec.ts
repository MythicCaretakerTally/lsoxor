// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import { DEFAULT_CHAT_DISPLAY_PREFS, normalizeChatDisplayPrefs } from '../../src/shared/chat-prefs.ts';

it('keeps a complete valid preference', () => {
  expect(normalizeChatDisplayPrefs({ mode: 'compact', collapseTiming: 'next-input' }))
    .toEqual({ mode: 'compact', collapseTiming: 'next-input' });
});

it('falls back to defaults for missing or invalid fields', () => {
  expect(normalizeChatDisplayPrefs(undefined)).toEqual(DEFAULT_CHAT_DISPLAY_PREFS);
  expect(normalizeChatDisplayPrefs(null)).toEqual(DEFAULT_CHAT_DISPLAY_PREFS);
  expect(normalizeChatDisplayPrefs([])).toEqual(DEFAULT_CHAT_DISPLAY_PREFS);
  expect(normalizeChatDisplayPrefs({ mode: 'verbose' })).toEqual(DEFAULT_CHAT_DISPLAY_PREFS);
  expect(normalizeChatDisplayPrefs({ mode: 'compact', collapseTiming: 'never' }))
    .toEqual({ mode: 'compact', collapseTiming: 'completion' });
});

it('ignores extra keys', () => {
  expect(normalizeChatDisplayPrefs({ mode: 'detailed', collapseTiming: 'completion', extra: 1 }))
    .toEqual({ mode: 'detailed', collapseTiming: 'completion' });
});
