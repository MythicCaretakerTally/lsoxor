// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 席位读取的 priority 语义:tab / 发现面 / 卡片三处共用同一条「最小 priority 赢」。
 *
 * 规则来自宿主的席位置换(同 cell 不同 priority 并存、最低的渲染),但首页是自己画
 * 页面的,所以读取面在这一层再实现一次;这里钉住的就是那次实现。
 */

import { describe, expect, it } from 'vitest';
import { readComponents, readSurface, readTabs } from '../../../src/client/slots.ts';
import {
  HOME_CARD_DETAILS_SLOT,
  HOME_CARDS_SLOT,
  HOME_DISCOVER_SLOT,
  HOME_TABS_SLOT,
} from '../../../src/client/constants.ts';
import type {
  HomeCardDetailsSlotName,
  HomeCardsSlotName,
  HomeDiscoverSlotName,
  HomeTabsSlotName,
} from '../../../src/client/service.ts';

/** 一个假组件:只比对身份,不关心 props。 */
function FakeA(): null {
  return null;
}

/** 第二个假组件。 */
function FakeB(): null {
  return null;
}

/** 账本里的一条(形状与宿主 `entries(name)` 的投影一致)。 */
function entry(
  options: Record<string, unknown>,
  component: unknown = FakeA,
): { options: Record<string, unknown>; component: unknown } {
  return { options, component };
}

describe('tab 席位', () => {
  it('同一 id 取 priority 最小的那条:内建 -1 遮蔽旧 viben 0', () => {
    const tabs = readTabs([
      entry({ id: 'discover', priority: 0, order: 20, label: 'viben' }, FakeA),
      entry({ id: 'discover', priority: -1, order: 20, label: 'home' }, FakeB),
      entry({ id: 'hot', priority: 0, order: 40, label: 'hot' }, FakeA),
    ]);
    expect(tabs).toMatchObject([
      { id: 'discover', title: 'home' },
      { id: 'hot', title: 'hot' },
    ]);
    expect(tabs[0]?.component).toBe(FakeB);
  });

  it('priority 相同取先注册的那条(后注册的不能悄悄顶掉)', () => {
    const tabs = readTabs([
      entry({ id: 'discover', priority: 0, label: 'first' }, FakeA),
      entry({ id: 'discover', priority: 0, label: 'second' }, FakeB),
    ]);
    expect(tabs).toHaveLength(1);
    expect(tabs[0]?.title).toBe('first');
    expect(tabs[0]?.component).toBe(FakeA);
  });

  it('缺省或非法的 priority 按 0 处理', () => {
    // 三条都是「0」:先注册的赢,而不是 NaN/字符串把它们排到别处。
    const tabs = readTabs([
      entry({ id: 'discover', label: 'first', priority: 'high' }, FakeA),
      entry({ id: 'discover', label: 'second', priority: Number.NaN }, FakeB),
      entry({ id: 'discover', label: 'third', priority: 0 }, FakeA),
    ]);
    expect(tabs).toHaveLength(1);
    expect(tabs[0]?.title).toBe('first');
  });

  it('按 order 升序;order 相同的保留注册顺序', () => {
    const tabs = readTabs([
      entry({ id: 'b', label: 'B', order: 20 }),
      entry({ id: 'a', label: 'A', order: 10 }),
      entry({ id: 'c', label: 'C', order: 20 }),
    ]);
    expect(tabs.map((tab) => tab.title)).toEqual(['A', 'B', 'C']);
  });

  it('读不出来的条目跳过,不让一条坏条目挡住其余 tab', () => {
    const tabs = readTabs([
      entry({ order: 10 }, FakeA),
      entry({ id: 'ok', label: 'OK' }, FakeA),
      { options: { id: 'no-component' }, component: undefined },
    ]);
    expect(tabs.map((tab) => tab.id)).toEqual(['ok']);
  });

  it('排序用的是赢家自己的 order,不是被遮蔽条目的 order', () => {
    const tabs = readTabs([
      entry({ id: 'discover', priority: 0, order: 10, label: 'viben' }, FakeA),
      entry({ id: 'hot', order: 20, label: 'hot' }, FakeA),
      entry({ id: 'discover', priority: -1, order: 50, label: 'home' }, FakeB),
    ]);
    // 若错用被遮蔽条目的 order(10),discover 会排第一;赢家的 order 是 50。
    expect(tabs.map((tab) => tab.id)).toEqual(['hot', 'discover']);
    expect(tabs[1]?.title).toBe('home');
    expect(tabs[1]?.component).toBe(FakeB);
  });
});

describe('发现面(single slot)', () => {
  it('取最低 priority 的条目,空账本返回 undefined', () => {
    expect(readSurface([])).toBeUndefined();
    const surface = readSurface([
      entry({ id: 'default', priority: 1000 }, FakeA),
      entry({ id: 'viben:feed', priority: 0 }, FakeB),
    ]);
    expect(surface).toMatchObject({ id: 'viben:feed' });
    expect(surface?.component).toBe(FakeB);
  });

  it('读取面不要求 id:single 席位 options 只有 priority', () => {
    // 宿主的 single 席位只定义 priority;默认发现面可以完全不带 id/key。
    expect(readSurface([{ options: {}, component: FakeA }])?.component).toBe(FakeA);
    expect(readSurface([{ options: {}, component: FakeA }])?.id).toBe('');

    const surface = readSurface([
      { options: {}, component: FakeA },
      { options: { priority: -1 }, component: FakeB },
    ]);
    expect(surface?.component).toBe(FakeB);
    expect(surface?.id).toBe('');

    // 有 key 时拿它当诊断用的 id(仍然不参与遮蔽)。
    expect(readSurface([{ options: { key: 'viben:feed' }, component: FakeA }])?.id).toBe('viben:feed');
  });

  it('priority 相同取先注册的那条', () => {
    const surface = readSurface([
      entry({ id: 'first', priority: 0 }, FakeA),
      entry({ id: 'second', priority: 0 }, FakeB),
    ]);
    expect(surface?.id).toBe('first');
    expect(surface?.component).toBe(FakeA);
  });

  it('读不出来的单条不算候选', () => {
    const surface = readSurface([
      { options: { id: 'broken' }, component: undefined },
      entry({ id: 'ok', priority: 1000 }, FakeA),
    ]);
    expect(surface?.id).toBe('ok');
  });
});

describe('卡片(list slot)', () => {
  it('按 id 取最低 priority,每个 id 只有一个组件', () => {
    const components = readComponents([
      entry({ id: 'hot-stocks', priority: 0 }, FakeA),
      entry({ id: 'hot-stocks', priority: -1 }, FakeB),
      entry({ id: 'sectors' }, FakeA),
    ]);
    expect([...components.values()]).toEqual([FakeB, FakeA]);
    expect(components.get('hot-stocks')).toBe(FakeB);
    expect(components.size).toBe(2);
  });

  it('空账本给空 Map,坏条目不占位', () => {
    expect(readComponents([]).size).toBe(0);
    const components = readComponents([
      { options: { id: 'broken' }, component: null },
      entry({ id: 'ok' }, FakeA),
    ]);
    expect([...components.keys()]).toEqual(['ok']);
  });
});

describe('席位常量', () => {
  it('席位名与契约里的字面量类型一致', () => {
    const names: [
      HomeTabsSlotName,
      HomeDiscoverSlotName,
      HomeCardsSlotName,
      HomeCardDetailsSlotName,
    ] = [
      HOME_TABS_SLOT,
      HOME_DISCOVER_SLOT,
      HOME_CARDS_SLOT,
      HOME_CARD_DETAILS_SLOT,
    ];
    expect(names).toEqual([
      'dsh-invest-home.tabs',
      'dsh-invest-home.discover',
      'dsh-invest-home.cards',
      'dsh-invest-home.card-details',
    ]);
  });
});
