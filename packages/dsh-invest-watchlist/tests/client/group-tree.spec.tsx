// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 分组树:两级、计数、选中。
 */

import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { GroupTree } from '../../src/client/components/group-tree.tsx';
import { GROUP_ALL } from '../../src/client/query.ts';
import { DICT_ZH } from '../../src/client/i18nZh.ts';
import { mount } from './helpers/kit.ts';

const t = (key: string, params?: Record<string, string | number>): string =>
  (DICT_ZH[key as keyof typeof DICT_ZH] ?? key).replace(/\{n\}/g, String(params?.['n'] ?? ''));

const groups = [
  { id: 'g2', name: '科技', parentId: null, order: 1 },
  { id: 'g1', name: '核心', parentId: null, order: 0 },
  { id: 'g1a', name: '半导体', parentId: 'g1', order: 0 },
];

describe('GroupTree', () => {
  it('全部 + 两层分组,按 order 排,子组有缩进类', () => {
    const view = mount(createElement(GroupTree, {
      groups,
      stats: new Map([
        [GROUP_ALL, { count: 3, avgPct: 1.2 }],
        ['g1', { count: 2, avgPct: 0.5 }],
        ['g1a', { count: 1 }],
      ]),
      activeGroup: 'g1',
      t,
      onSelect: () => undefined,
    }));
    const buttons = view.queryAll('.dsh-invest-watchlist-group');
    expect(buttons).toHaveLength(4);
    expect(buttons[0]?.textContent).toBe(DICT_ZH['group.all']);
    expect(buttons[1]?.textContent).toContain('核心');
    expect(buttons[2]?.textContent).toContain('半导体');
    expect(buttons[2]?.className).toContain('is-child');
    expect(buttons[1]?.getAttribute('aria-pressed')).toBe('true');
    // 「全部」不写计数:顶上状态行已经写了总数;分组自己的行才有计数/均值。
    expect(buttons[1]?.textContent).toContain('2 只');
    expect(buttons[1]?.textContent).toContain('+0.50%');
    view.unmount();
  });

  it('只有一个分组:不写计数/均值(它就是「全部」)', () => {
    const view = mount(createElement(GroupTree, {
      groups: [{ id: 'g1', name: '核心', parentId: null, order: 0 }],
      stats: new Map([['g1', { count: 2, avgPct: 0.5 }]]),
      activeGroup: 'g1',
      t,
      onSelect: () => undefined,
    }));
    const buttons = view.queryAll('.dsh-invest-watchlist-group');
    expect(buttons).toHaveLength(1);
    expect(buttons[0]?.textContent).toBe('核心');
    view.unmount();
  });

  it('点击回调 groupId;没有统计时显示 —', () => {
    const seen: string[] = [];
    const view = mount(createElement(GroupTree, {
      groups,
      stats: new Map(),
      activeGroup: GROUP_ALL,
      t,
      onSelect: (id) => seen.push(id),
    }));
    view.queryAll('.dsh-invest-watchlist-group')[1]?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(seen).toEqual(['g1']);
    expect(view.text()).toContain('—');
    view.unmount();
  });
});
