/**
 * 详情 tab 预热计划：相邻判定与回绕。
 */

import { describe, expect, test } from 'vitest';
import { adjacentTabIds } from '../../src/client/instrument/preload.ts';

const tabs = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];

describe('adjacentTabIds', () => {
  test('当前 tab 的左右各一个', () => {
    expect(adjacentTabIds(tabs, 'b')).toEqual(['a', 'c']);
  });

  test('首尾回绕', () => {
    expect(adjacentTabIds(tabs, 'a')).toEqual(['d', 'b']);
    expect(adjacentTabIds(tabs, 'd')).toEqual(['c', 'a']);
  });

  test('两个 tab 时邻居就是另一个，不去重成空', () => {
    expect(adjacentTabIds([{ id: 'a' }, { id: 'b' }], 'a')).toEqual(['b']);
  });

  test('单个 tab 或当前 tab 不在列表里时没有邻居', () => {
    expect(adjacentTabIds([{ id: 'a' }], 'a')).toEqual([]);
    expect(adjacentTabIds([], 'a')).toEqual([]);
    expect(adjacentTabIds(tabs, 'missing')).toEqual([]);
  });
});
