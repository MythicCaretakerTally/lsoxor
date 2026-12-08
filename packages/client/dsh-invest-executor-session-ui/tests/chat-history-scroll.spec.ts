// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { afterEach, describe, expect, it } from 'vitest';
import { captureChatAnchor, restoreChatAnchor, shouldPrefetchHistory } from '../src/chat-history-scroll.ts';

afterEach(() => { document.body.innerHTML = ''; });

describe('chat history scroll helpers', () => {
  it('prefetches only inside two viewports', () => {
    expect(shouldPrefetchHistory(180, 100)).toBe(true);
    expect(shouldPrefetchHistory(200, 100)).toBe(true);
    expect(shouldPrefetchHistory(201, 100)).toBe(false);
  });

  it('captures and restores the first visible row below the control', () => {
    document.body.innerHTML = `
      <div data-chat=""><div data-chat-history=""></div>
        <div data-chat-anchor-key="row:a"></div>
        <div data-chat-anchor-key="row:b"></div>
      </div>`;
    const scroller = document.querySelector('[data-chat]') as HTMLElement;
    const a = document.querySelector('[data-chat-anchor-key="row:a"]') as HTMLElement;
    const b = document.querySelector('[data-chat-anchor-key="row:b"]') as HTMLElement;
    scroller.getBoundingClientRect = () => ({ top: 0, bottom: 400, left: 0, right: 300, width: 300, height: 400, x: 0, y: 0, toJSON: () => ({}) });
    a.getBoundingClientRect = () => ({ top: 40, bottom: 60, left: 0, right: 300, width: 300, height: 20, x: 0, y: 40, toJSON: () => ({}) });
    b.getBoundingClientRect = () => ({ top: 80, bottom: 100, left: 0, right: 300, width: 300, height: 20, x: 0, y: 80, toJSON: () => ({}) });
    scroller.scrollTop = 10;
    const anchor = captureChatAnchor(scroller);
    expect(anchor?.key).toBe('row:a');
    expect(anchor?.offset).toBe(40);
    a.getBoundingClientRect = () => ({ top: 120, bottom: 140, left: 0, right: 300, width: 300, height: 20, x: 0, y: 120, toJSON: () => ({}) });
    expect(restoreChatAnchor(scroller, anchor!)).toBe(true);
    expect(scroller.scrollTop).toBe(90);
  });
});
