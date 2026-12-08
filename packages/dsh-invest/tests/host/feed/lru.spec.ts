// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 内存 LRU 的单测。
 *
 * 这一层只有一个职责:**缓存满时淘汰最久未用,而不是最旧**。两条用例分别钉住
 * `get` 与 `set` 都会刷新顺序 —— 只测插入顺序的话,`get` 不刷新的实现照样能过,
 * 而那正是「缓存看似在跑、命中率却按插入顺序塌」的那类故障。
 * @module tests/host/feed/lru
 */

import { describe, expect, it } from 'vitest';
import { createLru } from '../../../src/host/feed/lru.ts';

describe('createLru', () => {
  it('容量满时淘汰最久未用的一条', () => {
    const lru = createLru<string, number>({ capacity: 2 });
    lru.set('a', 1);
    lru.set('b', 2);
    lru.set('c', 3);
    expect(lru.get('a')).toBeUndefined();
    expect(lru.get('b')).toBe(2);
    expect(lru.get('c')).toBe(3);
    expect(lru.size()).toBe(2);
  });

  it('get 刷新顺序:被读过的条目不会被接下来的一次插入淘汰', () => {
    const lru = createLru<string, number>({ capacity: 2 });
    lru.set('a', 1);
    lru.set('b', 2);
    expect(lru.get('a')).toBe(1);
    lru.set('c', 3);
    expect(lru.get('b')).toBeUndefined();
    expect(lru.get('a')).toBe(1);
    expect(lru.get('c')).toBe(3);
  });

  it('set 已有 key 只更新值并刷新顺序,不增长', () => {
    const lru = createLru<string, number>({ capacity: 2 });
    lru.set('a', 1);
    lru.set('b', 2);
    lru.set('a', 10);
    expect(lru.size()).toBe(2);
    expect(lru.get('a')).toBe(10);
    lru.set('c', 3);
    expect(lru.get('b')).toBeUndefined();
    expect(lru.get('a')).toBe(10);
  });

  it('size 随插入/更新/淘汰如实变化', () => {
    const lru = createLru<string, number>({ capacity: 3 });
    expect(lru.size()).toBe(0);
    lru.set('a', 1);
    lru.set('b', 2);
    expect(lru.size()).toBe(2);
    lru.set('b', 20);
    expect(lru.size()).toBe(2);
    lru.set('c', 3);
    lru.set('d', 4);
    expect(lru.size()).toBe(3);
  });

  it('容量必须是正整数:0、负数、小数、NaN 都抛错', () => {
    expect(() => createLru({ capacity: 0 })).toThrow(RangeError);
    expect(() => createLru({ capacity: -1 })).toThrow(RangeError);
    expect(() => createLru({ capacity: 1.5 })).toThrow(RangeError);
    expect(() => createLru({ capacity: Number.NaN })).toThrow(RangeError);
  });
});
