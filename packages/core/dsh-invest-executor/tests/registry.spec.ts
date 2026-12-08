// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import type { RestoredInboxItem } from '../src/contract.ts';
import { expect, it } from 'vitest';
import { ExecutorRegistry } from '../src/registry.ts';
import type { ExecutorFactory } from '../src/contract.ts';
import { account, fakeExecutor, item } from './helpers/fixtures.ts';

const EXEC = 'paper:binance:linear-usdt';
const SPOT = 'paper:binance:spot';
const HK = 'live:longbridge:stock';
const E1 = { kind: 'executor', executorId: EXEC, accountId: 'a1' } as const;

function factory(pluginId = 'binance', kind = 'perp'): ExecutorFactory {
  return {
    kind,
    create: ({ executorId, account: accountValue }) => fakeExecutor(executorId, accountValue, { pluginId, kind }),
  };
}

it('registers one provider kind, creates an executor, and disposes idempotently', () => {
  const registry = new ExecutorRegistry();
  const dispose = registry.register({ pluginId: 'binance', kind: 'perp', factory: factory() });
  expect(registry.list()).toEqual(['binance/perp']);
  expect(registry.create(EXEC, 'binance', 'perp', 'paper', account('a1')).executorId).toBe(EXEC);
  expect(() => registry.create(SPOT, 'binance', 'spot', 'paper', account('a2'))).toThrow('unknown-provider');
  dispose();
  dispose();
  expect(registry.list()).toEqual([]);
  expect(() => registry.create(HK, 'binance', 'perp', 'paper', account('a3'))).toThrow('unknown-provider');
});

it('rejects a duplicate provider kind and a duplicate executor id', () => {
  const registry = new ExecutorRegistry();
  registry.register({ pluginId: 'binance', kind: 'perp', factory: factory() });
  expect(() => registry.register({ pluginId: 'binance', kind: 'perp', factory: factory() })).toThrow('duplicate');
  registry.create(EXEC, 'binance', 'perp', 'paper', account('a1'));
  expect(() => registry.create(EXEC, 'binance', 'perp', 'paper', account('a1'))).toThrow('duplicate');
});

it('rejects a factory that returns a foreign executor identity', () => {
  const registry = new ExecutorRegistry();
  registry.register({ pluginId: 'binance', kind: 'perp', factory: { kind: 'perp', create: () => fakeExecutor('wrong', account('a1')) } });
  expect(() => registry.create(EXEC, 'binance', 'perp', 'paper', account('a1'))).toThrow('bad-factory');
});

it('closes every created executor once and refuses later creates', async () => {
  const registry = new ExecutorRegistry();
  registry.register({ pluginId: 'binance', kind: 'perp', factory: factory() });
  const executor = registry.create(EXEC, 'binance', 'perp', 'paper', account('a1'));
  await Promise.all([registry.close(), registry.close()]);
  expect((executor as ReturnType<typeof fakeExecutor>).closed).toBe(1);
  expect(() => registry.create(SPOT, 'binance', 'perp', 'paper', account('a2'))).toThrow('closed');
});

it('forwards restore to the factory so the executor can rebuild its own inbox', () => {
  const seen: Array<readonly RestoredInboxItem[] | undefined> = [];
  const registry = new ExecutorRegistry();
  registry.register({
    pluginId: 'binance', kind: 'perp',
    factory: { kind: 'perp', create: (config) => { seen.push(config.restore); return fakeExecutor(config.executorId, config.account, { restore: config.restore }); } },
  });
  const restore = [item('a', E1)];
  const created = registry.create(EXEC, 'binance', 'perp', 'paper', account('a1'), restore);
  expect(seen).toEqual([restore]);
  expect(created.inbox().map((entry) => entry.actionId)).toEqual(['a']);
});

it('lists registered kinds in registration order', () => {
  const registry = new ExecutorRegistry();
  registry.register({ pluginId: 'binance', kind: 'spot', factory: factory('binance', 'spot') });
  registry.register({ pluginId: 'binance', kind: 'perp', factory: factory() });
  expect(registry.list()).toEqual(['binance/spot', 'binance/perp']);
});

it('forks an independent instance table for another session and releases an id', () => {
  const registry = new ExecutorRegistry();
  registry.register({ pluginId: 'binance', kind: 'perp', factory: factory() });
  registry.create(EXEC, 'binance', 'perp', 'paper', account('a1'));
  const fork = registry.fork();
  expect(fork.list()).toEqual(['binance/perp']);
  expect(fork.create(EXEC, 'binance', 'perp', 'paper', account('a2')).executorId).toBe(EXEC);
  fork.release(EXEC);
  expect(fork.create(EXEC, 'binance', 'perp', 'paper', account('a3')).executorId).toBe(EXEC);
  expect(() => registry.create(EXEC, 'binance', 'perp', 'paper', account('a4'))).toThrow('duplicate');
});
