/**
 * 存储门面(`InvestStore`)的单测。
 *
 * 替身刻意**不模拟宿主的真实实现**,只模拟它对外承诺的那几个行为 —— 于是这一层
 * 测的是"我们在契约上做对了吗",而"宿主的实现符不符合它自己的契约"不是我们的事。
 * 真正需要证明"我们能和宿主对上"的那一步,是一条能拿真 domain + 临时目录跑的
 * 探针(排在 M1 的验收里),不是这里。
 *
 * 最值钱的两个用例:
 * - **往返**:写进 store A → 用同一个假 domain 建 store B → open → 读回原值。
 *   它是"落盘不丢字段"的代理验证(配合 `selfCheckDomain` 的模块加载期自检)。
 * - **写失败**:断言 `persisted: false` 且**内存保留** —— 这正是界面要据以说
 *   "改了但没存住"的那条信息。
 */

import { describe, expect, it, vi } from 'vitest';
import { epochMs } from '../../src/shared/market/time.ts';
import { instrumentId } from '../../src/shared/market/ids.ts';
import {
  INVEST_DOMAIN,
  InvestStore,
  domainLikeOf,
  storageDomainFaceOf,
  watchlistKey,
  type DomainLike,
  type KvTableLike,
  type PersistOutcome,
  type StorageDomainFace,
  type WatchlistEntry,
} from '../../src/host/storage/index.ts';

/** 一个真实可用的自选记录。 */
function entry(note = 'probe'): WatchlistEntry {
  return {
    instrumentId: instrumentId('inst-1'),
    venue: 'SSE',
    group: 'core',
    order: 1,
    note,
    addedAt: epochMs(1_700_000_000_000),
  };
}

/** 假 domain 的行为开关。`undefined` 一律表示"不抛/不覆盖"。 */
interface FakeOptions {
  readonly seed?: Record<string, Record<string, unknown>>;
  readonly openThrows?: unknown;
  readonly openReturns?: unknown;
  readonly putThrows?: unknown;
  readonly deleteThrows?: unknown;
  readonly tableThrows?: unknown;
  readonly closeThrows?: unknown;
}

/** 造一个假的服务面 + 它背后的表,并记录调用次数。 */
function fakeDomain(options: FakeOptions = {}): {
  readonly face: StorageDomainFace;
  readonly tables: Map<string, Map<string, unknown>>;
  readonly calls: { opens: number; closes: number; puts: string[]; deletes: string[] };
} {
  const tables = new Map<string, Map<string, unknown>>();
  for (const [name, records] of Object.entries(options.seed ?? {})) {
    tables.set(name, new Map(Object.entries(records)));
  }
  const calls = { opens: 0, closes: 0, puts: [] as string[], deletes: [] as string[] };

  const domain: DomainLike = {
    name: 'dsh_invest',
    table(name): KvTableLike<unknown> {
      if (options.tableThrows !== undefined) throw options.tableThrows;
      let store = tables.get(name);
      if (store === undefined) {
        store = new Map();
        tables.set(name, store);
      }
      const self = store;
      return {
        get: (key) => self.get(key),
        entries: () => self.entries(),
        put: async (key, value) => {
          if (options.putThrows !== undefined) throw options.putThrows;
          calls.puts.push(`${name}:${key}`);
          self.set(key, value);
        },
        delete: async (key) => {
          if (options.deleteThrows !== undefined) throw options.deleteThrows;
          calls.deletes.push(`${name}:${key}`);
          return self.delete(key);
        },
      };
    },
    close: async () => {
      calls.closes += 1;
      if (options.closeThrows !== undefined) throw options.closeThrows;
    },
  };

  return {
    tables,
    calls,
    face: {
      open: async () => {
        calls.opens += 1;
        if (options.openThrows !== undefined) throw options.openThrows;
        return options.openReturns ?? domain;
      },
    },
  };
}

/** 造一个把 warn 收进数组的 store。 */
function makeStore(warnings: string[] = []): InvestStore {
  return new InvestStore({ warn: (message) => { warnings.push(message); } });
}

describe('宿主面的形状再证', () => {
  it('storageDomain 面:非对象或没有 open 都不算', () => {
    expect(storageDomainFaceOf(undefined)).toBeUndefined();
    expect(storageDomainFaceOf(null)).toBeUndefined();
    expect(storageDomainFaceOf('open')).toBeUndefined();
    expect(storageDomainFaceOf({ open: 1 })).toBeUndefined();
    const face = { open: async () => undefined };
    expect(storageDomainFaceOf(face)).toBe(face);
  });

  it('open 的返回值:table 与 close 缺一不可', () => {
    expect(domainLikeOf(null)).toBeUndefined();
    expect(domainLikeOf('domain')).toBeUndefined();
    expect(domainLikeOf({})).toBeUndefined();
    expect(domainLikeOf({ table: () => undefined })).toBeUndefined();
    expect(domainLikeOf({ close: async () => undefined })).toBeUndefined();
    const domain = { table: () => undefined, close: async () => undefined, name: 'x' };
    expect(domainLikeOf(domain)).toBe(domain);
  });
});

describe('打开与降级', () => {
  it('服务缺席 ⇒ 降级到内存态,而不是抛错', async () => {
    const warnings: string[] = [];
    const store = makeStore(warnings);
    expect(await store.open(undefined)).toBe(false);
    expect(store.status).toEqual({
      state: 'unavailable',
      persistent: false,
      storageError: 'storageDomain 服务缺席',
      lastWriteError: null,
    });
    expect(warnings[0]).toContain('只存在内存里');
  });

  it('降级之后仍然可读可写 —— 只是写不出持久化承诺', async () => {
    const store = makeStore();
    await store.open(undefined);
    const watchlist = store.table('watchlist');
    const key = watchlistKey(entry().instrumentId, 'SSE');
    const written = await watchlist.put(key, entry());
    expect(written).toEqual({ changed: true, persisted: false, error: 'storageDomain 服务缺席' });
    expect(watchlist.list()).toHaveLength(1);
    // 删掉一条真的存在的记录:内存里删掉了,介质那边同样没得承诺。
    expect(await watchlist.remove(key)).toEqual({
      changed: true, persisted: false, error: 'storageDomain 服务缺席',
    });
    expect(watchlist.list()).toEqual([]);
    // 删掉一个不存在的键:内存没变,介质也没什么要写的 ⇒ persisted 为真。
    expect(await watchlist.remove('nope')).toEqual({ changed: false, persisted: true, error: null });
  });

  it('打开成功 ⇒ ready,并把已有记录读进内存镜像', async () => {
    const key = watchlistKey(entry().instrumentId, 'SSE');
    const { face } = fakeDomain({ seed: { watchlist: { [key]: entry('seeded') } } });
    const store = makeStore();
    expect(await store.open(face)).toBe(true);
    expect(store.status).toEqual({
      state: 'ready', persistent: true, storageError: null, lastWriteError: null,
    });
    expect(store.table('watchlist').get(key)?.note).toBe('seeded');
  });

  it('重复打开是幂等的 —— ctx.inject 的回调会被重放', async () => {
    const { face, calls } = fakeDomain();
    const store = makeStore();
    await store.open(face);
    expect(await store.open(face)).toBe(true);
    expect(calls.opens).toBe(1);
  });

  it('open 返回的形状不对 ⇒ 降级(而不是等到第一次读写才炸)', async () => {
    const warnings: string[] = [];
    const store = makeStore(warnings);
    expect(await store.open(fakeDomain({ openReturns: { table: 1 } }).face)).toBe(false);
    expect(store.status.storageError).toBe('storageDomain.open 返回的形状不符');
    expect(warnings).toHaveLength(1);
  });

  it('open 抛错与抛非 Error 都能折成一句话', async () => {
    const first = makeStore();
    expect(await first.open(fakeDomain({ openThrows: new Error('磁盘满了') }).face)).toBe(false);
    expect(first.status.storageError).toBe('打开 storage domain 失败: 磁盘满了');

    const second = makeStore();
    expect(await second.open(fakeDomain({ openThrows: 'boom' }).face)).toBe(false);
    expect(second.status.storageError).toBe('打开 storage domain 失败: boom');
  });

  it('读已有记录时炸 ⇒ 同样降级(半开的 domain 不许把插件带下去)', async () => {
    const store = makeStore();
    expect(await store.open(fakeDomain({ tableThrows: new Error('坏介质') }).face)).toBe(false);
    expect(store.status.storageError).toContain('坏介质');
  });
});

describe('读写', () => {
  it('写成功:内存与介质一致', async () => {
    const { face, calls } = fakeDomain();
    const store = makeStore();
    await store.open(face);
    const key = watchlistKey(entry().instrumentId, 'SSE');
    expect(await store.table('watchlist').put(key, entry())).toEqual<PersistOutcome>({
      changed: true, persisted: true, error: null,
    });
    expect(calls.puts).toEqual([`watchlist:${key}`]);
    expect(store.status.persistent).toBe(true);
  });

  it('写失败:内存保留、状态说出来 —— 界面据此显示"改了但没存住"', async () => {
    const warnings: string[] = [];
    const { face } = fakeDomain({ putThrows: new Error('只读介质') });
    const store = makeStore(warnings);
    await store.open(face);
    const handle = store.table('watchlist');
    const key = watchlistKey(entry().instrumentId, 'SSE');
    expect(await handle.put(key, entry())).toEqual<PersistOutcome>({
      changed: true, persisted: false, error: 'watchlist: 只读介质',
    });
    expect(store.status.persistent).toBe(false);
    expect(store.status.lastWriteError).toBe('watchlist: 只读介质');
    // 内存仍是权威的这一份:本次运行里用户的数据没丢。
    expect(handle.get(key)?.note).toBe('probe');
    expect(warnings[0]).toContain('重启后会丢失');
  });

  it('写失败后的一次成功写会清掉 lastWriteError', async () => {
    const failures = { on: true };
    const tables = new Map<string, Map<string, unknown>>();
    const store = makeStore();
    // 用一个"可切换"的假 domain:第一次写炸,之后正常。
    await store.open({
      open: async () => ({
        name: 'dsh_invest',
        table: (name: string) => {
          let store2 = tables.get(name);
          if (store2 === undefined) { store2 = new Map(); tables.set(name, store2); }
          const self = store2;
          return {
            get: (key: string) => self.get(key),
            entries: () => self.entries(),
            put: async (key: string, value: unknown) => {
              if (failures.on) throw new Error('暂时写不进去');
              self.set(key, value);
            },
            delete: async (key: string) => self.delete(key),
          } satisfies KvTableLike<unknown>;
        },
        close: async () => undefined,
      }),
    });
    const handle = store.table('watchlist');
    await handle.put('k', entry('first'));
    expect(store.status.persistent).toBe(false);
    failures.on = false;
    await handle.put('k', entry('second'));
    expect(store.status.lastWriteError).toBeNull();
    expect(store.status.persistent).toBe(true);
  });

  it('删掉存在的记录:changed 与 persisted 都为真,并且真的调了介质', async () => {
    const key = watchlistKey(entry().instrumentId, 'SSE');
    const { face, calls, tables } = fakeDomain({ seed: { watchlist: { [key]: entry() } } });
    const store = makeStore();
    await store.open(face);
    expect(await store.table('watchlist').remove(key)).toEqual<PersistOutcome>({
      changed: true, persisted: true, error: null,
    });
    expect(calls.deletes).toEqual([`watchlist:${key}`]);
    expect(tables.get('watchlist')?.has(key)).toBe(false);
  });

  it('删掉不存在的记录:不碰介质(changed=false 而已)', async () => {
    const { face, calls } = fakeDomain();
    const store = makeStore();
    await store.open(face);
    expect(await store.table('watchlist').remove('missing')).toEqual<PersistOutcome>({
      changed: false, persisted: true, error: null,
    });
    expect(calls.deletes).toEqual([]);
  });

  it('删除失败:内存已删但报了没落盘', async () => {
    const key = watchlistKey(entry().instrumentId, 'SSE');
    const { face } = fakeDomain({
      seed: { watchlist: { [key]: entry() } },
      deleteThrows: new Error('介质拒绝'),
    });
    const store = makeStore();
    await store.open(face);
    const outcome = await store.table('watchlist').remove(key);
    expect(outcome.persisted).toBe(false);
    expect(outcome.error).toBe('watchlist: 介质拒绝');
    expect(store.table('watchlist').get(key)).toBeUndefined();
  });

  it('读走内存镜像,读不到的键是 undefined(不是抛错)', async () => {
    const { face } = fakeDomain();
    const store = makeStore();
    await store.open(face);
    const handle = store.table('watchlist');
    expect(handle.get('missing')).toBeUndefined();
    expect(handle.list()).toEqual([]);
    await handle.put('k', entry('one'));
    expect(handle.list().map((item) => item.note)).toEqual(['one']);
  });

  it('内存里的东西仍然要过校验器 —— 另一个版本写的记录不许静默放过', async () => {
    const key = watchlistKey(entry().instrumentId, 'SSE');
    // 直接把一条坏记录放进介质里,再打开。
    const { face } = fakeDomain({ seed: { watchlist: { [key]: { instrumentId: 'x' } } } });
    const store = makeStore();
    await store.open(face);
    expect(() => store.table('watchlist').list()).toThrow();
  });

  it('四张表各自独立,键不会串', async () => {
    const { face } = fakeDomain();
    const store = makeStore();
    await store.open(face);
    await store.table('watchlist').put('k', entry('watch'));
    await store.table('providers').put('k', {
      id: 'user:mine', kind: 'user-http', enabled: false,
    });
    expect(store.table('watchlist').get('k')?.note).toBe('watch');
    expect(store.table('providers').get('k')).toEqual({
      id: 'user:mine', kind: 'user-http', enabled: false,
    });
    expect(store.table('fills').get('k')).toBeUndefined();
  });
});

describe('往返(落盘不丢字段的代理验证)', () => {
  it('写进一个 store,用同一个介质重新打开能读回原值', async () => {
    const key = watchlistKey(entry().instrumentId, 'SSE');
    const { face } = fakeDomain();

    const first = makeStore();
    await first.open(face);
    await first.table('watchlist').put(key, entry('written'));
    await first.table('providers').put('p', { id: 'p', kind: 'user-file', enabled: true, filePath: '/tmp/a.csv' });
    await first.close();

    const second = makeStore();
    await second.open(face);
    expect(second.table('watchlist').get(key)).toEqual(entry('written'));
    expect(second.table('providers').get('p')).toEqual({
      id: 'p', kind: 'user-file', enabled: true, filePath: '/tmp/a.csv',
    });
  });
});

describe('关闭', () => {
  it('没打开过就关闭:什么都不做', async () => {
    const store = makeStore();
    await expect(store.close()).resolves.toBeUndefined();
  });

  it('关闭后写不再承诺持久化,而且"为什么"仍然说得出来', async () => {
    const { face, calls } = fakeDomain();
    const store = makeStore();
    await store.open(face);
    await store.close();
    expect(calls.closes).toBe(1);
    expect(store.status.persistent).toBe(false);
    expect(store.status.storageError).toBe('storage domain 已关闭');
    const outcome = await store.table('watchlist').put('k', entry());
    expect(outcome.persisted).toBe(false);
    // 关键:不能是 `error: null` —— 那会让调用点拿到"没存住,但没原因"。
    expect(outcome.error).toBe('storage domain 已关闭');
  });

  it('关闭失败不抛(disposer 里抛出的 promise 会变成 unhandled rejection)', async () => {
    const warnings: string[] = [];
    const store = makeStore(warnings);
    await store.open(fakeDomain({ closeThrows: new Error('已经没了') }).face);
    await expect(store.close()).resolves.toBeUndefined();
    expect(warnings[0]).toContain('关闭 storage domain 失败: 已经没了');
  });
});

describe('声明与镜像的一致性', () => {
  it('domain 的表与 TableRecords 一一对应', () => {
    expect(Object.keys(INVEST_DOMAIN.tables).sort()).toEqual([
      'fills', 'holdings', 'providers', 'watchlist',
    ]);
  });
});
