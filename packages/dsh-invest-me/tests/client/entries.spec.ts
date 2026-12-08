// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 条目契约:账本投影、优先级、排序与状态归一化。
 */

import { describe, expect, it, vi } from 'vitest';
import {
  meEntry,
  meEntryOf,
  meStatusSourceOf,
  meTextOf,
  readEntries,
  readMeEntries,
  readMeStatus,
} from '../../src/entries.ts';

/** 造一条账本记录。 */
function row(id: unknown, options: Record<string, unknown>, component: unknown): unknown {
  return { options: { id, ...options }, component };
}

/** 一条最简条目。 */
const simple = meEntry({
  title: '自动任务',
  target: { kind: 'page', pageKind: 'me:automation' },
});

describe('条目契约', () => {
  it('从组件上读回描述符;任意函数不算', () => {
    expect(meEntryOf(simple)?.title).toBe('自动任务');
    expect(meEntryOf(() => null)).toBeUndefined();
    expect(meEntryOf({})).toBeUndefined();
  });

  it('同 id 取 priority 最小的一条;平手取先注册的', () => {
    const low = meEntry({ title: '低优先级', target: { kind: 'nav', navId: 'assets' } });
    const high = meEntry({ title: '高优先级', target: { kind: 'nav', navId: 'assets' } });
    const entries = readMeEntries([
      row('wallet', { priority: 1000, order: 1 }, high),
      row('wallet', { priority: 0, order: 2 }, low),
    ]);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.title).toBe('低优先级');
    expect(entries[0]?.order).toBe(2);

    const first = meEntry({ title: '先', target: { kind: 'nav', navId: 'assets' } });
    const second = meEntry({ title: '后', target: { kind: 'nav', navId: 'assets' } });
    expect(readMeEntries([
      row('x', { priority: 0 }, first),
      row('x', { priority: 0 }, second),
    ])[0]?.title).toBe('先');
  });

  it('按 order 升序;order 相同的保持账本顺序', () => {
    const a = meEntry({ title: 'A', order: 2, target: { kind: 'nav', navId: 'assets' } });
    const b = meEntry({ title: 'B', order: 1, target: { kind: 'nav', navId: 'assets' } });
    const c = meEntry({ title: 'C', order: 2, target: { kind: 'nav', navId: 'assets' } });
    const entries = readMeEntries([
      row('a', { order: 2 }, a),
      row('b', { order: 1 }, b),
      row('c', { order: 2 }, c),
    ]);
    expect(entries.map((entry) => entry.id)).toEqual(['b', 'a', 'c']);
  });

  it('缺 id / 缺描述符 / 去处读不出来的条目在入口丢掉', () => {
    const badTarget = meEntry({ title: '坏去处', target: { kind: 'page', pageKind: '' } as never });
    expect(readMeEntries([
      row(undefined, {}, simple),
      row('', {}, simple),
      row('plain', {}, () => null),
      row('bad', {}, badTarget),
      row('ok', {}, simple),
    ]).map((entry) => entry.id)).toEqual(['ok']);
  });

  it('插件条目在上、自带条目在下;组内仍按 order', () => {
    const builtin = meEntry({
      title: '设置',
      section: 'builtin',
      target: { kind: 'plugin', packageName: 'dsh-invest-workbench' },
    });
    const tokenPlan = meEntry({ title: 'Token Plan', target: { kind: 'page', pageKind: 'me:token-plan' } });
    const schedule = meEntry({ title: '自动化任务', target: { kind: 'page', pageKind: 'invest:schedule' } });
    const priceAlert = meEntry({ title: '价格预警', target: { kind: 'page', pageKind: 'invest:price-alerts' } });
    const entries = readMeEntries([
      row('settings', { order: 0 }, builtin),
      row('token-plan', { order: 15 }, tokenPlan),
      row('schedule', { order: 25 }, schedule),
      row('price-alerts', { order: 26 }, priceAlert),
    ]);
    expect(entries.map((entry) => entry.id)).toEqual(['token-plan', 'schedule', 'price-alerts', 'settings']);
    expect(entries.map((entry) => entry.section)).toEqual(['plugin', 'plugin', 'plugin', 'builtin']);
  });

  it('标题回落 options.label;label 可以是 thunk', () => {
    const noTitle = meEntry({ title: '', target: { kind: 'nav', navId: 'assets' } });
    const entries = readMeEntries([row('x', { label: () => '来自 label' }, noTitle)]);
    expect(entries[0]?.title).toBe('来自 label');
    expect(entries[0]?.title).not.toBe('x');
  });

  it('文本 thunk 抛错只退回 fallback', () => {
    expect(meTextOf(() => { throw new Error('boom'); }, 'fallback')).toBe('fallback');
    expect(meTextOf(42, 'fallback')).toBe('fallback');
  });

  it('状态:字符串归一化、thunk 求值、读取抛错视为没有状态', () => {
    expect(readMeStatus('3 个任务在跑')).toEqual({ text: '3 个任务在跑' });
    expect(readMeStatus({ text: '7 条待判定', tone: 'accent' })).toEqual({ text: '7 条待判定', tone: 'accent' });
    expect(readMeStatus(() => ({ text: '可更新至 0.2.1', tone: 'warn' }))).toEqual({ text: '可更新至 0.2.1', tone: 'warn' });
    expect(readMeStatus(() => { throw new Error('boom'); })).toBeUndefined();
    expect(readMeStatus('   ')).toBeUndefined();
    expect(readMeStatus(undefined)).toBeUndefined();
  });

  it('可订阅状态源:通知订阅者,并允许取消', () => {
    let value = '1 个';
    const listeners = new Set<() => void>();
    const source = {
      read: () => value,
      subscribe(listener: () => void) {
        listeners.add(listener);
        return () => { listeners.delete(listener); };
      },
    };
    const wrapped = meStatusSourceOf(source);
    expect(wrapped).toBe(source);
    const listener = vi.fn();
    const off = source.subscribe(listener);
    value = '2 个';
    for (const one of [...listeners]) one();
    expect(listener).toHaveBeenCalledTimes(1);
    off();
    expect(listeners.size).toBe(0);
    expect(readMeStatus(source)).toEqual({ text: '2 个' });
  });

  it('账本读取失败开放', () => {
    expect(readEntries(undefined)).toEqual([]);
    expect(readEntries({ entries: () => { throw new Error('boom'); } })).toEqual([]);
    expect(readEntries({ entries: () => 'nope' })).toEqual([]);
  });
});
