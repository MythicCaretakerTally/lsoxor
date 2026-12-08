// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { expect, it, vi } from 'vitest';
import {
  executorSessionTabs,
  registerExecutorSessionTab,
  subscribeExecutorSessionTabs,
  type ExecutorSessionTabContribution,
} from '../src/index.ts';

/** 组件身份不重要，测试只关心注册表的账。 */
function Body(): null {
  return null;
}

function tab(id: string, order?: number): ExecutorSessionTabContribution {
  return { id, label: id, ...(order === undefined ? {} : { order }), component: Body };
}

it('sorts by order, keeps registration order on ties, and puts the default last', () => {
  const disposeLate = registerExecutorSessionTab(tab('sort:late'));
  const disposeSecond = registerExecutorSessionTab(tab('sort:second', 10));
  const disposeFirst = registerExecutorSessionTab(tab('sort:first', 10));
  try {
    const ids = () => executorSessionTabs().map((entry) => entry.id).filter((id) => id.startsWith('sort:'));
    expect(ids()).toEqual(['sort:second', 'sort:first', 'sort:late']);
    // 两次变更之间同一个引用：useSyncExternalStore 依赖这一点。
    expect(executorSessionTabs()).toBe(executorSessionTabs());
    const before = executorSessionTabs();
    disposeSecond();
    expect(executorSessionTabs()).not.toBe(before);
    expect(ids()).toEqual(['sort:first', 'sort:late']);
  } finally {
    disposeFirst();
    disposeLate();
    disposeSecond();
  }
});

it('rejects a duplicate id, a missing namespace, an empty label, and a missing component', () => {
  const dispose = registerExecutorSessionTab(tab('guard:unique'));
  try {
    expect(() => registerExecutorSessionTab(tab('guard:unique'))).toThrow(/duplicate-executor-session-tab/);
    expect(() => registerExecutorSessionTab(tab('plain'))).toThrow(/没有命名空间/);
    expect(() => registerExecutorSessionTab({ ...tab('guard:label'), label: '' })).toThrow(/非空 label/);
    expect(() => registerExecutorSessionTab({ id: 'guard:component', label: 'x', component: undefined as never })).toThrow(/需要 component/);
  } finally {
    dispose();
  }
});

it('notifies on register and dispose, and stops after unsubscribe', () => {
  const listener = vi.fn();
  const unsubscribe = subscribeExecutorSessionTabs(listener);
  const dispose = registerExecutorSessionTab(tab('notify:one'));
  expect(listener).toHaveBeenCalledTimes(1);
  dispose();
  expect(listener).toHaveBeenCalledTimes(2);
  unsubscribe();
  const disposeAgain = registerExecutorSessionTab(tab('notify:two'));
  expect(listener).toHaveBeenCalledTimes(2);
  disposeAgain();
});

it('keeps a later registration when an older disposer runs', () => {
  const first = registerExecutorSessionTab(tab('identity:one'));
  const disposeFirst = first;
  disposeFirst();
  const second = registerExecutorSessionTab(tab('identity:one'));
  try {
    // 旧实例的清理晚于新实例的注册：不许删掉新实例。
    disposeFirst();
    expect(executorSessionTabs().map((entry) => entry.id)).toContain('identity:one');
  } finally {
    second();
  }
});

it('isolates a throwing subscriber from the others', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const healthy = vi.fn();
  const offBad = subscribeExecutorSessionTabs(() => { throw new Error('bad subscriber'); });
  const offGood = subscribeExecutorSessionTabs(healthy);
  try {
    const dispose = registerExecutorSessionTab(tab('isolation:one'));
    // 坏订阅被隔离后，正常订阅仍然收到通知、注册本身也不抛。
    expect(healthy).toHaveBeenCalledTimes(1);
    dispose();
  } finally {
    offBad();
    offGood();
    warn.mockRestore();
  }
});
