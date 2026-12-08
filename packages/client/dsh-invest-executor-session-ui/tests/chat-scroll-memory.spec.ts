// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { clearChatScrollPosition, readChatScrollPosition, saveChatScrollPosition } from '../src/chat-scroll-memory.ts';

describe('chat scroll memory', () => {
  it('keeps semantic anchors per executor session', () => {
    saveChatScrollPosition('es1', { anchorKey: 'fold:turn:2', anchorOffset: -18, following: false, at: 1 });
    expect(readChatScrollPosition('es1')).toMatchObject({ anchorKey: 'fold:turn:2', anchorOffset: -18, following: false });
    clearChatScrollPosition('es1');
    expect(readChatScrollPosition('es1')).toBeUndefined();
  });
});
