/**
 * 「上次停在哪个页面」的落盘：**按 agent session 分片**。
 *
 * 这一支钉三件事：两个会话各读各的、没有会话时退回无后缀的兜底键、隐私模式下
 * 读写都不抛。
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  PATH_STORAGE_KEY,
  pathStorageKey,
  readLastPath,
  writeLastPath,
} from '../../src/client/path-storage.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('path-storage', () => {
  test('两个 agent session 各记各的页面', () => {
    writeLastPath('watchlist', 'agent-a');
    writeLastPath('strategy', 'agent-b');

    expect(readLastPath('agent-a')).toBe('watchlist');
    expect(readLastPath('agent-b')).toBe('strategy');
    expect(pathStorageKey('agent-a')).toBe(`${PATH_STORAGE_KEY}:agent-a`);
    expect(localStorage.getItem(`${PATH_STORAGE_KEY}:agent-a`)).toBe('watchlist');
    expect(localStorage.getItem(`${PATH_STORAGE_KEY}:agent-b`)).toBe('strategy');
  });

  test('一个会话的页面不会漏给另一个会话', () => {
    writeLastPath('watchlist', 'agent-a');
    expect(readLastPath('agent-b')).toBeUndefined();
  });

  test('没有会话 id 时退回无后缀的兜底键；有 id 的会话不读兜底键', () => {
    writeLastPath('chart');
    expect(pathStorageKey()).toBe(PATH_STORAGE_KEY);
    expect(readLastPath()).toBe('chart');
    // 兜底键是给旧宿主/服务晚到的，不被有 id 的会话继承 —— 否则就是跨会话泄漏。
    expect(readLastPath('agent-a')).toBeUndefined();
  });

  test('空白路径按没有记录处理', () => {
    localStorage.setItem(pathStorageKey('agent-a'), '   ');
    expect(readLastPath('agent-a')).toBeUndefined();
  });

  test('隐私模式下读失败返回 undefined、写失败不抛', () => {
    vi.stubGlobal('localStorage', {
      getItem() { throw new Error('SecurityError'); },
      setItem() { throw new Error('SecurityError'); },
    });
    expect(readLastPath('agent-a')).toBeUndefined();
    expect(() => writeLastPath('chart', 'agent-a')).not.toThrow();
  });
});
