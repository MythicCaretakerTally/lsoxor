// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { afterEach, expect, it, vi } from 'vitest';
import { CHAT_DISPLAY_PREFS_KEY, readChatDisplayPrefs, writeChatDisplayPrefs } from '../../src/client/chat-prefs.ts';

interface FakeStorage {
  readonly entries: Map<string, string>;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  clear(): void;
}

function installStorage(overrides: Partial<FakeStorage> = {}): FakeStorage {
  const entries = new Map<string, string>();
  const storage: FakeStorage = {
    entries,
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => { entries.set(key, value); },
    removeItem: (key) => { entries.delete(key); },
    clear: () => { entries.clear(); },
    ...overrides,
  };
  vi.stubGlobal('localStorage', storage);
  return storage;
}

afterEach(() => { vi.unstubAllGlobals(); });

it('reads defaults when nothing is stored', () => {
  installStorage();
  expect(readChatDisplayPrefs()).toEqual({ prefs: { mode: 'balanced', collapseTiming: 'completion' }, available: true });
});

it('round-trips a saved preference', () => {
  const storage = installStorage();
  expect(writeChatDisplayPrefs({ mode: 'compact', collapseTiming: 'next-input' })).toBe(true);
  expect(storage.entries.get(CHAT_DISPLAY_PREFS_KEY)).toContain('next-input');
  expect(readChatDisplayPrefs().prefs).toEqual({ mode: 'compact', collapseTiming: 'next-input' });
});

it('degrades broken JSON and unknown values to defaults', () => {
  const storage = installStorage();
  storage.entries.set(CHAT_DISPLAY_PREFS_KEY, '{oops');
  expect(readChatDisplayPrefs()).toEqual({ prefs: { mode: 'balanced', collapseTiming: 'completion' }, available: true });
  storage.entries.set(CHAT_DISPLAY_PREFS_KEY, JSON.stringify({ mode: 'normal' }));
  expect(readChatDisplayPrefs().prefs).toEqual({ mode: 'balanced', collapseTiming: 'completion' });
});

it('reports storage as unavailable when reading and probing both throw', () => {
  const blocked = (): never => { throw new Error('SecurityError'); };
  installStorage({ getItem: blocked, setItem: blocked });
  expect(readChatDisplayPrefs()).toEqual({ prefs: { mode: 'balanced', collapseTiming: 'completion' }, available: false });
});

it('treats a read failure with working writes as a broken value', () => {
  installStorage({ getItem: () => { throw new Error('weird'); } });
  expect(readChatDisplayPrefs()).toEqual({ prefs: { mode: 'balanced', collapseTiming: 'completion' }, available: true });
});

it('reports a failed write instead of pretending success', () => {
  installStorage({ setItem: () => { throw new Error('QuotaExceeded'); } });
  expect(writeChatDisplayPrefs({ mode: 'detailed', collapseTiming: 'completion' })).toBe(false);
});
