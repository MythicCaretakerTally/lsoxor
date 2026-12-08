/**
 * 动作注册表的纪律。
 *
 * 钉两件事:**同名重复注册必须抛**(静默覆盖会让两个插件都以为自己注册成功),
 * 以及 **disposer 幂等**(热重载时清理晚于新注册是常态)。
 * @module tests/host/actions/registry
 */

import { describe, expect, test } from 'vitest';
import { createActionRegistry } from '../../../src/host/actions/registry.ts';
import type { InvestAction } from '../../../src/shared/actions.ts';

/** 造一个最小动作;只关心注册表纪律,不关心 `run` 做什么。 */
function action(name: string): InvestAction {
  return {
    name,
    side: 'host',
    title: name,
    args: { type: 'object' },
    idempotency: 'pure',
    run: async () => name,
  };
}

describe('动作注册表', () => {
  test('重复注册同名动作抛错', () => {
    const registry = createActionRegistry();
    registry.register(action('chart.ping'));
    expect(() => registry.register(action('chart.ping'))).toThrow(/已经注册过/);
  });

  test('disposer 幂等,第二次调用不报错', () => {
    const registry = createActionRegistry();
    const off = registry.register(action('a'));
    off();
    expect(() => off()).not.toThrow();
  });

  test('注销后 list 与 get 都不再看见它', () => {
    const registry = createActionRegistry();
    const off = registry.register(action('a'));
    off();
    expect(registry.get('a')).toBeUndefined();
    expect(registry.list()).toHaveLength(0);
  });

  test('list 返回元数据,不含 run', () => {
    const registry = createActionRegistry();
    registry.register(action('chart.get_state'));
    const [info] = registry.list();
    expect(info).toMatchObject({ name: 'chart.get_state', side: 'host', idempotency: 'pure' });
    expect('run' in (info as object)).toBe(false);
  });

  test('describe 注入工具描述说明,按注册顺序去重,disposer 撤销', () => {
    const registry = createActionRegistry();
    const offA = registry.describe('a', '  A  ');
    registry.describe('b', 'B');
    registry.describe('c', 'A');
    expect(registry.descriptions()).toEqual(['A', 'B']);
    offA();
    // 还有一条同文的 c 注册在;去重只发生在投影,不会替注册方删除
    expect(registry.descriptions()).toEqual(['B', 'A']);
    expect(() => registry.describe('b', '另一个')).toThrow(/已经注册过/);
  });

  test('空说明被忽略,subscribe 跟着说明变化', () => {
    const registry = createActionRegistry();
    let calls = 0;
    const off = registry.subscribe(() => { calls += 1; });
    registry.describe('empty', '   ');
    expect(registry.descriptions()).toEqual([]);
    registry.describe('one', '说明');
    expect(registry.descriptions()).toEqual(['说明']);
    expect(calls).toBeGreaterThan(0);
    off();
  });

  test('旧 disposer 不会删掉后来注册的同名项', () => {
    const registry = createActionRegistry();
    const off = registry.register(action('a'));
    off();
    const second = action('a');
    registry.register(second);
    off(); // 迟到的清理
    expect(registry.get('a')).toBe(second);
  });
});
