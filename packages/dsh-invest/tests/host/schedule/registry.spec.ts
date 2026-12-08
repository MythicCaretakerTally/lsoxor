// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import { createScheduleRegistry } from '../../../src/host/schedule/registry.ts';
import type { ScheduleProjection } from '../../../src/host/schedule/types.ts';

const text = (zh: string) => ({ zh, en: zh });
const T = 1_000_000;

function projection(overrides: Partial<ScheduleProjection> = {}): ScheduleProjection {
  return {
    id: 'core:test',
    owner: 'dsh-invest',
    origin: 'built-in',
    title: text('测试'),
    cadence: text('每分钟'),
    status: () => 'active',
    nextAt: () => new Date(T + 60_000).toISOString(),
    ...overrides,
  };
}

describe('schedule registry', () => {
  it('declare 后 list/view/detail 给出摘要与子项', () => {
    const registry = createScheduleRegistry();
    registry.declare(projection({
      children: () => [{ id: 'slot', title: text('slot'), status: 'active', nextAt: new Date(T).toISOString() }],
    }));
    const [view] = registry.list();
    expect(view).toMatchObject({
      id: 'core:test', origin: 'built-in', status: 'active',
      nextAt: new Date(T + 60_000).toISOString(), childrenCount: 1,
      canPause: false, canRunNow: false,
    });
    expect(registry.detail('core:test')?.children.map((child) => child.id)).toEqual(['slot']);
  });

  it('重复 id 抛错；撤销按身份检查', () => {
    const registry = createScheduleRegistry();
    const first = projection();
    const dispose = registry.declare(first);
    expect(() => registry.declare(projection())).toThrow(/already/);
    dispose();
    expect(registry.list()).toEqual([]);
    registry.declare(first);
  });

  it('方法抛错只降级该字段', () => {
    const warn = vi.fn();
    const registry = createScheduleRegistry({ warn });
    registry.declare(projection({
      status: () => { throw new Error('boom'); },
      nextAt: () => { throw new Error('boom'); },
    }));
    const [view] = registry.list();
    expect(view).toMatchObject({ status: 'error' });
    expect(view?.nextAt).toBeUndefined();
    expect(warn).toHaveBeenCalled();
  });

  it('define 进 driven 表；list 里 origin/task 可见', () => {
    const registry = createScheduleRegistry();
    registry.define({
      id: 'task:1', owner: 'dsh-invest-schedule', origin: 'task',
      title: text('任务'), cadence: text('每天'),
      dueAt: () => T, run: async () => ({ ok: true }),
    });
    expect(registry.driven().map((one) => one.id)).toEqual(['task:1']);
    expect(registry.list()[0]).toMatchObject({ id: 'task:1', origin: 'task', canRunNow: true });
  });
});
