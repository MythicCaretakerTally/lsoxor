import { describe, expect, it } from 'vitest';
import {
  createExecutorRegistry,
  createLazyExecutorRegistry,
  type ExecutorFactory,
  type TradingExecutor,
} from '../../../src/host/trading/executors.ts';

const executor = (id: string): TradingExecutor => ({
  id,
  modes: ['paper'],
  async place() { return { id }; },
});

describe('executor registry', () => {
  it('registers, lists and disposes executors', () => {
    const registry = createExecutorRegistry();
    const dispose = registry.register(executor('paper'));
    expect(registry.get('paper')?.id).toBe('paper');
    expect(registry.list()).toHaveLength(1);
    dispose();
    expect(registry.get('paper')).toBeUndefined();
  });

  it('rejects empty and duplicate ids', () => {
    const registry = createExecutorRegistry();
    expect(() => registry.register(executor(''))).toThrow('id is required');
    registry.register(executor('paper'));
    expect(() => registry.register(executor('paper'))).toThrow('duplicate');
  });
});


describe('lazy executor registry', () => {
  const scope = {
    root: '/tmp/dsh-invest-lazy',
    egress: async () => { throw new Error('unused'); },
    now: () => 0,
    credentialStore: () => ({ read: async () => undefined, write: async () => {}, remove: async () => {} }),
  };
  const factory = (id: string, create: () => TradingExecutor = () => executor(id)): ExecutorFactory => ({ id, create });

  it('instantiates factories that arrive after the registry is built', () => {
    let factories: ExecutorFactory[] = [];
    const registry = createLazyExecutorRegistry({ scope, factories: () => factories });
    expect(registry.get('sim')).toBeUndefined();
    factories = [factory('sim')];
    expect(registry.get('sim')?.id).toBe('sim');
    expect(registry.list().map((one) => one.id)).toContain('sim');
  });

  it('records a failure and retries a re-registered factory object with the same id', () => {
    const failures = new Map<string, string>();
    let factories: ExecutorFactory[] = [factory('sim', () => { throw new Error('boom'); })];
    const registry = createLazyExecutorRegistry({ scope, factories: () => factories, failures });
    expect(registry.get('sim')).toBeUndefined();
    expect(failures.get('sim')).toBe('boom');
    // 同一个工厂对象:不反复实例化,也不反复刷日志。
    expect(registry.get('sim')).toBeUndefined();
    // provider 重新 apply 会注册一个新的工厂对象,即使 id 不变也要重试。
    factories = [factory('sim')];
    expect(registry.get('sim')?.id).toBe('sim');
    expect(failures.has('sim')).toBe(false);
  });
});
