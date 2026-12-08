// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 详情实例的持久化：tab 按模板记忆、最后标的、坏值与不可用存储。
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { createDetailPersistence } from '../../src/client/instrument/persistence.ts';
import { setSessionId } from '../../src/client/session.ts';

afterEach(() => { setSessionId(undefined); });

function memoryStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value); },
  };
}

describe('createDetailPersistence', () => {
  test('tab 按 persistKey + template 记忆', () => {
    const store = createDetailPersistence({ storage: memoryStorage() });
    store.writeTab('global', 'stock', 'core:news');
    expect(store.readTab('global', 'stock')).toBe('core:news');
    expect(store.readTab('global', 'index')).toBeUndefined();
    expect(store.readTab('watchlist', 'stock')).toBeUndefined();
  });

  test('坏 JSON / 坏形状的最后标的被丢掉', () => {
    const storage = memoryStorage({ 'dsh-invest:detail:last': '{bad json' });
    expect(createDetailPersistence({ storage }).readLast()).toBeUndefined();
    storage.setItem('dsh-invest:detail:last', JSON.stringify({ nope: true }));
    expect(createDetailPersistence({ storage }).readLast()).toBeUndefined();
    // 旧记录只有 instrumentId、没有 ticker：完全迁移后不再兜底解析。
    storage.setItem('dsh-invest:detail:last', JSON.stringify({ instrumentId: 'binance:BTCUSDT' }));
    expect(createDetailPersistence({ storage }).readLast()).toBeUndefined();
  });

  test('最后标的往返，只保留已知字段', () => {
    const store = createDetailPersistence({ storage: memoryStorage() });
    store.writeLast({ venue: 'binance', ticker: 'BTCUSDT', assetClass: 'crypto', market: 'spot', name: 'BTC', code: 'BTCUSDT' });
    expect(store.readLast()).toEqual({
      venue: 'binance', ticker: 'BTCUSDT',
      assetClass: 'crypto',
      market: 'spot',
      name: 'BTC',
      code: 'BTCUSDT',
    });
  });

  test('存储抛错时读 undefined、写静默', () => {
    const storage = {
      getItem: vi.fn(() => { throw new Error('nope'); }),
      setItem: vi.fn(() => { throw new Error('nope'); }),
    };
    const store = createDetailPersistence({ storage });
    expect(store.readTab('global', 'stock')).toBeUndefined();
    expect(store.readLast()).toBeUndefined();
    expect(() => store.writeTab('global', 'stock', 'core:news')).not.toThrow();
    expect(() => store.writeLast({ venue: 'x', ticker: '1' })).not.toThrow();
  });

  test('tab 与最后标的按 agent session 分片，不跨会话泄漏', () => {
    const storage = memoryStorage();
    const session = { current: 'agent-a' };
    const a = createDetailPersistence({ storage, sessionId: () => session.current });
    a.writeTab('global', 'stock', 'core:news');
    a.writeLast({ venue: 'binance', ticker: 'BTCUSDT' });

    session.current = 'agent-b';
    expect(a.readTab('global', 'stock')).toBeUndefined();
    expect(a.readLast()).toBeUndefined();

    session.current = 'agent-a';
    expect(a.readTab('global', 'stock')).toBe('core:news');
    expect(a.readLast()).toEqual({ venue: 'binance', ticker: 'BTCUSDT' });
    // 有会话的键不写进无后缀的兜底键。
    expect(storage.getItem('dsh-invest:detail:tab:global:stock')).toBeNull();
    expect(storage.getItem('dsh-invest:detail:last')).toBeNull();
  });

  test('会话 id 在读写时才求值：晚到的 id 也生效', () => {
    const storage = memoryStorage();
    let sessionId: string | undefined;
    const store = createDetailPersistence({ storage, sessionId: () => sessionId });
    store.writeTab('global', 'stock', 'core:news');
    expect(storage.getItem('dsh-invest:detail:tab:global:stock')).toBe('core:news');
    // 会话 id 到了之后读到的是自己的分片，不是刚写进兜底键的那份。
    sessionId = 'agent-a';
    expect(store.readTab('global', 'stock')).toBeUndefined();
    store.writeTab('global', 'stock', 'core:quote');
    sessionId = undefined;
    expect(store.readTab('global', 'stock')).toBe('core:news');
  });
});
