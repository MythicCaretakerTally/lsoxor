// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import type {
  Executor, ExecutorAccount, ExecutorAccountEvent, PendingExecutorEvent, RecoveryOrder,
} from 'dsh-invest-executor';
import type { ClockSchedule } from 'dsh-invest-executor-clock';
import {
  parseExecutorSessionHeader, type ExecutorSessionHeader,
} from 'dsh-invest-executor-session-format';
import type { ExecutorSessionPersistence } from 'dsh-invest-executor-session-persistence';
import { createJsonlExecutorSessionPersistence } from 'dsh-invest-executor-session-persistence-jsonl';
import {
  createExecutorSessionHost, type ExecutorSessionHost,
} from '../../../src/host/trading/executor-session-host.ts';

const NOW = 1762596181000;
const SESSION = 'exs_watch_push';
const EXEC = 'testnet:alpaca:stock';
const EVERY_MINUTE: ClockSchedule = { kind: 'every', everyMs: 60_000 };
const ACCOUNT: ExecutorAccount = {
  accountId: 'acc-1', mode: 'testnet', venue: 'alpaca', accountRef: 'vault:alpaca-paper',
};
const ACCOUNT2: ExecutorAccount = {
  accountId: 'acc-2', mode: 'testnet', venue: 'alpaca', accountRef: 'vault:alpaca-paper-2',
};
const EXEC2 = 'testnet:alpaca:stock:two';

function rawHeader() {
  return {
    v: 4 as const,
    kind: 'header' as const,
    sessionId: SESSION,
    seq: 0,
    createdAt: NOW - 1_000,
    by: 'human:lxy',
    timezone: 'Asia/Shanghai',
    restore: 'auto' as const,
    agents: [],
    accounts: [{
      executorId: EXEC,
      pluginId: 'alpaca',
      kind: 'stock',
      mode: 'testnet' as const,
      venue: 'alpaca',
      accountId: ACCOUNT.accountId,
      accountRef: ACCOUNT.accountRef,
      instruments: [{ venue: 'alpaca', ticker: 'AAPL' }],
    }],
    policies: {},
    generation: 1,
  };
}

function header(): ExecutorSessionHeader {
  return parseExecutorSessionHeader(rawHeader());
}

function twoAccountHeader(): ExecutorSessionHeader {
  const raw = rawHeader();
  raw.accounts.push({
    executorId: EXEC2,
    pluginId: 'alpaca',
    kind: 'stock',
    mode: 'testnet',
    venue: 'alpaca',
    accountId: ACCOUNT2.accountId,
    accountRef: ACCOUNT2.accountRef,
    instruments: [{ venue: 'alpaca', ticker: 'MSFT' }],
  });
  return parseExecutorSessionHeader(raw);
}

interface FakeWatchExecutor {
  readonly executor: Executor;
  readonly callbacks: ((event: ExecutorAccountEvent) => void)[];
  readonly syncs: {
    readonly orders: readonly RecoveryOrder[];
    readonly knownOrderIds?: readonly string[];
  }[];
  primeCount: number;
  stopCount: number;
}

function fakeWatchExecutor(options: {
  syncOrders?: (input: {
    readonly orders: readonly RecoveryOrder[];
    readonly knownOrderIds?: readonly string[];
  }) => Promise<void>;
  prime?: () => Promise<void>;
  watch?: (onEvent: (event: ExecutorAccountEvent) => void) => () => void;
  account?: ExecutorAccount;
  executorId?: string;
} = {}): FakeWatchExecutor {
  const callbacks: ((event: ExecutorAccountEvent) => void)[] = [];
  const syncs: FakeWatchExecutor['syncs'][number][] = [];
  const fake: FakeWatchExecutor = {
    callbacks,
    syncs,
    primeCount: 0,
    stopCount: 0,
    executor: {
      executorId: options.executorId ?? EXEC,
      pluginId: 'alpaca',
      kind: 'stock',
      account: options.account ?? ACCOUNT,
      actions: () => [],
      inbox: () => [],
      claim: () => [],
      async submit() { throw new Error('fake executor does not execute actions'); },
      async pumpOne() { return undefined; },
      async close() {},
      syncOrders: async (input) => {
        syncs.push(input);
        await options.syncOrders?.(input);
      },
      prime: async () => {
        fake.primeCount += 1;
        await options.prime?.();
      },
      watch: options.watch === undefined
        ? (onEvent) => {
          callbacks.push(onEvent);
          return () => { fake.stopCount += 1; };
        }
        : (onEvent) => {
          callbacks.push(onEvent);
          const stop = options.watch!(onEvent);
          return () => { fake.stopCount += 1; stop(); };
        },
    },
  };
  return fake;
}

const roots: string[] = [];
const hosts: ExecutorSessionHost[] = [];
afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.dispose().catch(() => undefined)));
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

/** 等到条件成立；watch 的合并计时器与文件读都是真实的异步链路。 */
async function until(ready: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 400; attempt += 1) {
    if (ready()) return;
    await new Promise<void>((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('timed out waiting for the watch sync');
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 350));

async function rig(build: () => Executor | readonly Executor[]): Promise<{
  host: ExecutorSessionHost;
  persistence: ExecutorSessionPersistence;
  warnings: string[];
}> {
  const root = await mkdtemp(join(tmpdir(), 'executor-session-watch-'));
  roots.push(root);
  const persistence = createJsonlExecutorSessionPersistence({ root });
  const warnings: string[] = [];
  const host = createExecutorSessionHost({
    persistence,
    buildExecutors: () => {
      const built = build();
      return Array.isArray(built) ? [...built] : [built as Executor];
    },
    scheduleOf: () => EVERY_MINUTE,
    now: () => NOW,
    warn: (message) => { warnings.push(message); },
  });
  hosts.push(host);
  return { host, persistence, warnings };
}

async function appendAck(host: ExecutorSessionHost): Promise<void> {
  await host.composeOf(SESSION)!.append({
    v: 2,
    type: 'order/ack',
    data: {
      clientOrderId: 'c1', executorId: EXEC, accountId: ACCOUNT.accountId, status: 'ack',
    },
  } satisfies PendingExecutorEvent);
}

test('私有推送的一批事件合并成一次 syncOrders 与一次快照', async () => {
  const fake = fakeWatchExecutor();
  const { host } = await rig(() => fake.executor);

  await host.create(header(), 'human:lxy');
  expect(fake.callbacks).toHaveLength(1);
  await appendAck(host);

  fake.callbacks[0]!({ kind: 'order', at: NOW, clientOrderId: 'c1' });
  fake.callbacks[0]!({ kind: 'order', at: NOW, clientOrderId: 'c1' });
  await until(() => fake.syncs.length === 1);
  await new Promise<void>((resolve) => setTimeout(resolve, 100));
  expect(fake.syncs).toHaveLength(1);
  expect(fake.syncs[0]!.orders.map((order) => order.clientOrderId)).toEqual(['c1']);
  expect(fake.syncs[0]!.knownOrderIds).toEqual(['c1']);
  expect(fake.primeCount).toBe(1);
});

test('同步在途时来的事件不会重入，结算后再排一次', async () => {
  let release: (() => void) | undefined;
  let gate = new Promise<void>((resolve) => { release = resolve; });
  const fake = fakeWatchExecutor({
    syncOrders: async () => { await gate; },
  });
  const { host } = await rig(() => fake.executor);
  await host.create(header(), 'human:lxy');
  await appendAck(host);

  fake.callbacks[0]!({ kind: 'order', at: NOW, clientOrderId: 'c1' });
  await until(() => fake.syncs.length === 1);

  fake.callbacks[0]!({ kind: 'account', at: NOW });
  await settle();
  expect(fake.syncs).toHaveLength(1);

  gate = Promise.resolve();
  release?.();
  await until(() => fake.syncs.length === 2);
});

test('stop 时退订并清掉尚未触发的合并计时器', async () => {
  const fake = fakeWatchExecutor();
  const { host } = await rig(() => fake.executor);
  await host.create(header(), 'human:lxy');

  fake.callbacks[0]!({ kind: 'account', at: NOW });
  await host.stop(SESSION);
  expect(fake.stopCount).toBe(1);
  await settle();
  expect(fake.syncs).toHaveLength(0);

  fake.callbacks[0]!({ kind: 'account', at: NOW });
  await settle();
  expect(fake.syncs).toHaveLength(0);
});

test('私有推送只同步来源账户，不连带刷新同会话的其它账户', async () => {
  const first = fakeWatchExecutor();
  const second = fakeWatchExecutor({ executorId: EXEC2, account: ACCOUNT2 });
  const { host } = await rig(() => [first.executor, second.executor]);
  await host.create(twoAccountHeader(), 'human:lxy');
  expect(first.callbacks).toHaveLength(1);
  expect(second.callbacks).toHaveLength(1);

  first.callbacks[0]!({ kind: 'account', at: NOW });
  await until(() => first.syncs.length === 1);
  await settle();
  expect(first.syncs).toHaveLength(1);
  expect(first.primeCount).toBe(1);
  expect(second.syncs).toHaveLength(0);
  expect(second.primeCount).toBe(0);

  second.callbacks[0]!({ kind: 'order', at: NOW, clientOrderId: 'c2' });
  await until(() => second.syncs.length === 1);
  expect(first.syncs).toHaveLength(1);
});

test('syncOrders 失败只 warn，仍然刷新快照', async () => {
  const fake = fakeWatchExecutor({
    syncOrders: async () => { throw new Error('venue down'); },
  });
  const { host, warnings } = await rig(() => fake.executor);
  await host.create(header(), 'human:lxy');

  fake.callbacks[0]!({ kind: 'order', at: NOW });
  await until(() => fake.primeCount === 1);
  expect(warnings.some((message) => message.includes('push order sync failed'))).toBe(true);
});

test('watch 启动失败不阻断 attach，只记一条 warn', async () => {
  const fake = fakeWatchExecutor({
    watch: () => { throw new Error('stream unavailable'); },
  });
  const { host, warnings } = await rig(() => fake.executor);
  const handle = await host.create(header(), 'human:lxy');
  expect(handle.state).toBe('running');
  expect(warnings.some((message) => message.includes('account watch failed to start'))).toBe(true);
});
