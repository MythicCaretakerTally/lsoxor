// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 自选 host 服务:分组/条目语义、订阅、quote source。
 *
 * 这些用例刻意用**真文件**(临时目录)而不是替身 store:membership 的唯一性、
 * 移到已存在同组票、10,000 条不丢,这些都只有穿过真实的解析 + 原子写才证明得了。
 */

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createWatchlistService, watchlistScopeKey } from '../../../src/host/watchlist/service.ts';
import { createWatchlistStore } from '../../../src/host/watchlist/store.ts';
import { createEmptyWatchlist } from '../../../src/host/watchlist/shape.ts';
import { instrumentRefKey } from '../../../src/shared/invest/identity.ts';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-wl-service-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/** 一个按 scope 分文件的服务;id 可预测。 */
function makeService(quoteReader?: Parameters<typeof createWatchlistService>[0]['quoteReader']) {
  const stores = new Map<string, ReturnType<typeof createWatchlistStore>>();
  let sequence = 0;
  const service = createWatchlistService({
    now: () => 500,
    newId: () => {
      sequence += 1;
      return `m-${sequence}`;
    },
    warn: () => { /* 用例里断言的是结论,不是日志 */ },
    ...(quoteReader === undefined ? {} : { quoteReader }),
    storeFor: (scope) => {
      const key = watchlistScopeKey(scope);
      let store = stores.get(key);
      if (store === undefined) {
        store = createWatchlistStore({
          file: join(root, `${key.replace(':', '-')}.json`),
          now: () => 500,
        });
        stores.set(key, store);
      }
      return store;
    },
  });
  return { service, stores };
}

const global = { kind: 'global' as const };

/** 建一份已落盘的文档并返回 revision。 */
async function seed(
  service: ReturnType<typeof makeService>['service'],
  overrides: Partial<ReturnType<typeof createEmptyWatchlist>> = {},
): Promise<number> {
  const read = await service.get(global);
  if (!read.ok) throw new Error(read.message);
  if (Object.keys(overrides).length === 0) return read.document.revision;
  const replaced = await service.replace(global, { ...read.document, ...overrides }, read.document.revision);
  if (!replaced.ok) throw new Error(replaced.message);
  return replaced.document.revision;
}

describe('读取', () => {
  it('首次 get 建空文档并报告来源', async () => {
    const { service } = makeService();
    const read = await service.get(global);
    expect(read.ok).toBe(true);
    if (read.ok) {
      expect(read.source).toBe('default');
      expect(read.document.items).toEqual([]);
    }
  });

  it('损坏文件 → invalid + 可重试;版本新 → not-implemented + 不可重试', async () => {
    const { service } = makeService();
    await seed(service);
    const file = join(root, 'global.json');
    await writeFile(file, '{', 'utf8');
    const broken = await service.get(global);
    expect(broken).toMatchObject({ ok: false, code: 'invalid', retryable: true });
    await writeFile(file, JSON.stringify({ schemaVersion: 99 }), 'utf8');
    const newer = await service.get(global);
    expect(newer).toMatchObject({ ok: false, code: 'not-implemented', retryable: false });
  });

  it('文件超限 → too-large + 可重试', async () => {
    const file = join(root, 'tiny.json');
    await writeFile(file, JSON.stringify(createEmptyWatchlist(0)), 'utf8');
    const service = createWatchlistService({
      storeFor: () => createWatchlistStore({ file, limitBytes: 10 }),
    });
    expect(await service.get(global)).toMatchObject({ ok: false, code: 'too-large', retryable: true });
  });

  it('store 抛错 → unreadable + 可重试(不让异常冒到路由)', async () => {
    const service = createWatchlistService({
      storeFor: () => ({
        load: async () => { throw new Error('磁盘炸了'); },
        commit: async () => { throw new Error('不该走到'); },
      }),
    });
    const read = await service.get(global);
    expect(read).toMatchObject({ ok: false, code: 'unreadable', retryable: true });
    if (!read.ok) expect(read.message).toContain('磁盘炸了');
  });
});

describe('分组与 membership', () => {
  it('add 分配 id/order/addedAt,并落盘', async () => {
    const { service } = makeService();
    const base = await seed(service);
    const added = await service.add(global, [
      { venue: 'tencent', ticker: '600519', name: '贵州茅台', groupId: 'g-default', note: '长期', tags: ['白酒'], pinned: true },
      { venue: 'tencent', ticker: '000001', groupId: 'g-default' },
    ], base);
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    expect(added.document.revision).toBe(base + 1);
    expect(added.document.items).toHaveLength(2);
    expect(added.document.items[0]).toMatchObject({
      id: 'm-1', venue: 'tencent', ticker: '600519', name: '贵州茅台', groupId: 'g-default', order: 0,
      addedAt: 500, note: '长期', tags: ['白酒'], pinned: true,
    });
    expect(added.document.items[1]).toMatchObject({ id: 'm-2', order: 1 });
    const disk = JSON.parse(await readFile(join(root, 'global.json'), 'utf8'));
    expect(disk.items).toHaveLength(2);
  });

  it('add 带上 market:落盘并在读回时保留', async () => {
    const { service } = makeService();
    const base = await seed(service);
    const added = await service.add(global, [{
      venue: 'binance',
      ticker: 'BTCUSDT',
      market: 'linear-usdt',
      groupId: 'g-default',
    }], base);
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    expect(added.document.items[0]).toMatchObject({
      venue: 'binance',
      ticker: 'BTCUSDT',
      market: 'linear-usdt',
    });
    const disk = JSON.parse(await readFile(join(root, 'global.json'), 'utf8'));
    expect(disk.items[0]).toMatchObject({ venue: 'binance', ticker: 'BTCUSDT', market: 'linear-usdt' });
    const reread = await service.get(global);
    if (reread.ok) expect(reread.document.items[0]).toMatchObject({ venue: 'binance', market: 'linear-usdt' });
  });

  it('add 带的 name 写进条目:首屏不必等行情', async () => {
    const { service } = makeService();
    const base = await seed(service);
    const added = await service.add(global, [{
      venue: 'tencent',
      ticker: '600519',
      name: '贵州茅台',
      groupId: 'g-default',
    }], base);
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    expect(added.document.items[0]).toMatchObject({
      venue: 'tencent',
      ticker: '600519',
      name: '贵州茅台',
    });
    const disk = JSON.parse(await readFile(join(root, 'global.json'), 'utf8'));
    expect(disk.items[0]).toMatchObject({ name: '贵州茅台' });
  });

  it('add 没有 name 时不写 name,也不覆盖已有名字', async () => {
    const { service } = makeService();
    const base = await seed(service);
    const first = await service.add(global, [{
      venue: 'tencent',
      ticker: '600519',
      name: '贵州茅台',
      groupId: 'g-default',
    }], base);
    if (!first.ok) throw new Error(first.message);
    const second = await service.add(global, [{
      venue: 'tencent',
      ticker: '300750',
      groupId: 'g-default',
    }], first.document.revision);
    expect(second.ok).toBe(true);
    if (second.ok) {
      expect(second.document.items[0]?.name).toBe('贵州茅台');
      expect(second.document.items[1]).not.toHaveProperty('name');
    }
  });

  it('加入时记下 venue/ticker,读回不再拆字符串', async () => {
    const { service } = makeService();
    const base = await seed(service);
    const added = await service.add(global, [{
      venue: 'ccxt.bybit',
      ticker: 'BTC/USDT:USDT',
      groupId: 'g-default',
    }], base);
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    expect(added.document.items[0]).toMatchObject({ venue: 'ccxt.bybit', ticker: 'BTC/USDT:USDT' });
  });

  it('同一 (groupId, venue/ticker) 重复 add 被拒;不同组允许', async () => {
    const { service } = makeService();
    const base = await seed(service);
    const withGroup = await service.replace(global, {
      ...createEmptyWatchlist(500),
      groups: [
        { id: 'g-default', name: '自选', parentId: null, order: 0 },
        { id: 'g-tech', name: '科技', parentId: null, order: 1 },
      ],
    }, base);
    if (!withGroup.ok) throw new Error(withGroup.message);
    const revision = withGroup.document.revision;
    const first = await service.add(global, [{ venue: 'tencent', ticker: '600519', groupId: 'g-default' }], revision);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(await service.add(global, [{ venue: 'tencent', ticker: '600519', groupId: 'g-default' }], first.document.revision))
      .toMatchObject({ ok: false, code: 'invalid' });
    const other = await service.add(global, [{ venue: 'tencent', ticker: '600519', groupId: 'g-tech' }], first.document.revision);
    expect(other.ok).toBe(true);
  });

  it('add 到不存在的分组 / 空 venue 或 ticker 被拒', async () => {
    const { service } = makeService();
    const base = await seed(service);
    expect(await service.add(global, [{ venue: 'cn', ticker: '1', groupId: 'nope' }], base))
      .toMatchObject({ ok: false, code: 'invalid' });
    expect(await service.add(global, [{ venue: '   ', ticker: '1', groupId: 'g-default' }], base))
      .toMatchObject({ ok: false, code: 'invalid' });
    expect(await service.add(global, [{ venue: 'cn', ticker: '  ', groupId: 'g-default' }], base))
      .toMatchObject({ ok: false, code: 'invalid' });
  });

  it('id 生成器撞车时继续要一个未占用的 id', async () => {
    let calls = 0;
    const service = createWatchlistService({
      now: () => 1,
      newId: () => {
        calls += 1;
        return calls <= 2 ? 'dup' : `m-${calls}`;
      },
      storeFor: () => createWatchlistStore({ file: join(root, 'dup.json'), now: () => 1 }),
    });
    const first = await service.get(global);
    if (!first.ok) return;
    const a = await service.add(global, [{ venue: 'cn', ticker: '1', groupId: 'g-default' }], 0);
    if (!a.ok) return;
    const b = await service.add(global, [{ venue: 'cn', ticker: '2', groupId: 'g-default' }], a.document.revision);
    expect(b.ok).toBe(true);
    if (b.ok) expect(b.document.items.map((item) => item.id)).toEqual(['dup', 'm-3']);
  });

  it('remove 按 membership 删;同 instrument 的另一条不受影响', async () => {
    const { service } = makeService();
    const base = await seed(service, {
      groups: [
        { id: 'g-default', name: '自选', parentId: null, order: 0 },
        { id: 'g-tech', name: '科技', parentId: null, order: 1 },
      ],
      items: [
        { id: 'a', venue: 'cn', ticker: '1', groupId: 'g-default', order: 0, addedAt: 1 },
        { id: 'b', venue: 'cn', ticker: '1', groupId: 'g-tech', order: 0, addedAt: 1 },
      ],
    });
    const removed = await service.remove(global, ['a'], base);
    expect(removed.ok).toBe(true);
    if (removed.ok) {
      expect(removed.document.items.map((item) => item.id)).toEqual(['b']);
    }
  });

  it('remove 不存在的 membership 被拒;空数组是空操作', async () => {
    const { service } = makeService();
    const base = await seed(service);
    expect(await service.remove(global, ['nope'], base)).toMatchObject({ ok: false, code: 'invalid' });
    const empty = await service.remove(global, [], base);
    expect(empty.ok).toBe(true);
    if (empty.ok) expect(empty.document.revision).toBe(base + 1);
  });

  it('removeInstrument 删掉它的所有 membership', async () => {
    const { service } = makeService();
    const base = await seed(service, {
      groups: [
        { id: 'g-default', name: '自选', parentId: null, order: 0 },
        { id: 'g-tech', name: '科技', parentId: null, order: 1 },
      ],
      items: [
        { id: 'a', venue: 'cn', ticker: '1', groupId: 'g-default', order: 0, addedAt: 1 },
        { id: 'b', venue: 'cn', ticker: '1', groupId: 'g-tech', order: 0, addedAt: 1 },
        { id: 'c', venue: 'cn', ticker: '2', groupId: 'g-default', order: 1, addedAt: 1 },
      ],
    });
    const removed = await service.removeInstrument(global, { venue: 'cn', ticker: '1' }, base);
    expect(removed.ok).toBe(true);
    if (removed.ok) expect(removed.document.items.map((item) => item.id)).toEqual(['c']);
    // 没有匹配也是成功的空操作。
    expect(await service.removeInstrument(global, { venue: 'cn', ticker: '9' }, base + 1)).toMatchObject({ ok: true });
  });

  it('move 改 groupId 与 order;目标分组已有同票时被拒', async () => {
    const { service } = makeService();
    const base = await seed(service, {
      groups: [
        { id: 'g-default', name: '自选', parentId: null, order: 0 },
        { id: 'g-tech', name: '科技', parentId: null, order: 1 },
      ],
      items: [
        { id: 'a', venue: 'cn', ticker: '1', groupId: 'g-default', order: 0, addedAt: 1 },
        { id: 'b', venue: 'cn', ticker: '2', groupId: 'g-default', order: 1, addedAt: 1 },
      ],
    });
    const moved = await service.move(global, ['a'], 'g-tech', base);
    expect(moved.ok).toBe(true);
    if (moved.ok) expect(moved.document.items[0]).toMatchObject({ groupId: 'g-tech', order: 0 });

    const revision = moved.ok ? moved.document.revision : base;
    // 再加一只已经在 g-tech 的票,然后试图把另一条同票移进去。
    const added = await service.add(global, [{ venue: 'cn', ticker: '1', groupId: 'g-default' }], revision);
    if (!added.ok) throw new Error(added.message);
    expect(await service.move(global, [added.document.items.at(-1)!.id], 'g-tech', added.document.revision))
      .toMatchObject({ ok: false, code: 'invalid' });
  });

  it('move 到不存在的分组 / 不存在的 membership 被拒;空数组是空操作', async () => {
    const { service } = makeService();
    const base = await seed(service);
    expect(await service.move(global, ['a'], 'nope', base)).toMatchObject({ ok: false, code: 'invalid' });
    expect(await service.move(global, ['nope'], 'g-default', base)).toMatchObject({ ok: false, code: 'invalid' });
    expect(await service.move(global, [], 'g-default', base)).toMatchObject({ ok: true });
  });

  it('pin 只改指定 membership;不存在被拒;空数组是空操作', async () => {
    const { service } = makeService();
    const base = await seed(service, {
      items: [{ id: 'a', venue: 'cn', ticker: '1', groupId: 'g-default', order: 0, addedAt: 1 }],
    });
    const pinned = await service.commit(global, [{ kind: 'pin', itemIds: ['a'], pinned: true }], base);
    expect(pinned.ok).toBe(true);
    if (pinned.ok) expect(pinned.document.items[0]?.pinned).toBe(true);
    expect(await service.commit(global, [{ kind: 'pin', itemIds: ['nope'], pinned: true }], base + 1))
      .toMatchObject({ ok: false, code: 'invalid' });
    expect(await service.commit(global, [{ kind: 'pin', itemIds: [], pinned: true }], base + 1))
      .toMatchObject({ ok: true });
  });

  it('view / patch 操作与未知操作', async () => {
    const { service } = makeService();
    const base = await seed(service);
    const view = await service.commit(global, [{
      kind: 'view',
      view: { sort: { key: 'pct', dir: 'desc' }, columns: [{ id: 'alert:pe', order: 0, width: 10, visible: true }] },
    }], base);
    expect(view.ok).toBe(true);
    if (view.ok) expect(view.document.view?.columns[0]?.width).toBe(40);

    const patched = await service.commit(global, [{
      kind: 'patch',
      patch: { view: { sort: { key: 'name', dir: 'desc' }, columns: [] } },
    }], base + 1);
    expect(patched.ok).toBe(true);
    if (patched.ok) expect(patched.document.view?.sort).toEqual({ key: 'name', dir: 'desc' });

    expect(await service.commit(global, [{ kind: 'nope' } as never], base + 2))
      .toMatchObject({ ok: false, code: 'invalid' });
  });

  it('10,000 条一次 add 不丢', async () => {
    const { service } = makeService();
    const base = await seed(service);
    const items = Array.from({ length: 10_000 }, (_, index) => ({
      venue: 'tencent',
      ticker: `${600000 + index}`,
      groupId: 'g-default',
    }));
    const added = await service.add(global, items, base);
    expect(added.ok).toBe(true);
    if (added.ok) expect(added.document.items).toHaveLength(10_000);
  }, 30_000);

  it('replace 整份替换(导入/重置)', async () => {
    const { service } = makeService();
    const base = await seed(service);
    const replacement = {
      ...createEmptyWatchlist(500),
      revision: 77,
      groups: [{ id: 'g-x', name: '导入', parentId: null, order: 0 }],
      items: [{ id: 'x', venue: 'cn', ticker: '9', groupId: 'g-x', order: 0, addedAt: 1 }],
    };
    const replaced = await service.replace(global, replacement, base);
    expect(replaced.ok).toBe(true);
    if (replaced.ok) {
      // revision 由 store 决定,不信任导入文件里的 77。
      expect(replaced.document.revision).toBe(base + 1);
      expect(replaced.document.items).toHaveLength(1);
    }
  });

  it('过期的 baseRevision 映射成 stale-revision', async () => {
    const { service } = makeService();
    await seed(service);
    expect(await service.add(global, [{ venue: 'cn', ticker: '1', groupId: 'g-default' }], 99))
      .toMatchObject({ ok: false, code: 'stale-revision' });
  });
});

describe('订阅', () => {
  it('提交成功通知对应作用域,失败不通知;disposer 幂等', async () => {
    const { service } = makeService();
    const base = await seed(service);
    let globalSeen = 0;
    let workspaceSeen = 0;
    const off = service.subscribe(global, () => { globalSeen += 1; });
    service.subscribe({ kind: 'workspace', workspace: '/tmp/w' }, () => { workspaceSeen += 1; });
    await service.add(global, [{ venue: 'cn', ticker: '1', groupId: 'g-default' }], base);
    expect(globalSeen).toBe(1);
    expect(workspaceSeen).toBe(0);
    await service.add(global, [{ venue: 'cn', ticker: '1', groupId: 'g-default' }], base);
    expect(globalSeen).toBe(1);
    off();
    off();
    await service.add(global, [{ venue: 'cn', ticker: '2', groupId: 'g-default' }], base + 1);
    expect(globalSeen).toBe(1);
  });

  it('订阅者抛错被隔离,其它订阅者照常收到', async () => {
    const warnings: string[] = [];
    const stores = new Map<string, ReturnType<typeof createWatchlistStore>>();
    const service = createWatchlistService({
      now: () => 1,
      warn: (message) => { warnings.push(message); },
      storeFor: (scope) => {
        const key = watchlistScopeKey(scope);
        let store = stores.get(key);
        if (store === undefined) {
          store = createWatchlistStore({ file: join(root, `${key}.json`), now: () => 1 });
          stores.set(key, store);
        }
        return store;
      },
    });
    const read = await service.get(global);
    if (!read.ok) return;
    const seen: string[] = [];
    service.subscribe(global, () => { seen.push('坏'); throw new Error('boom'); });
    service.subscribe(global, () => { seen.push('好'); });
    await service.add(global, [{ venue: 'cn', ticker: '1', groupId: 'g-default' }], read.document.revision);
    expect(seen).toEqual(['坏', '好']);
    expect(warnings.join('\n')).toContain('订阅者抛错');
  });
});

describe('作用域键与能力', () => {
  it('global 与 workspace 的键稳定且不同', () => {
    expect(watchlistScopeKey(global)).toBe('global');
    expect(watchlistScopeKey({ kind: 'workspace', workspace: '/a' })).toBe('workspace:/a');
    expect(watchlistScopeKey({ kind: 'workspace', workspace: '/b' })).not.toBe(watchlistScopeKey({ kind: 'workspace', workspace: '/a' }));
  });

  it('features 与 scopeKey 都在服务面上', () => {
    const { service } = makeService();
    expect(service.features).toContain('watchlist:document');
    expect(service.scopeKey(global)).toBe('global');
  });
});

describe('quote reader', () => {
  const QUOTE = (venue: string, ticker: string, price: number) => ({
    key: instrumentRefKey({ venue, ticker }), venue, ticker,
    price, prevClose: 1, pct: 0, chg: 0, providerId: 'test', asOf: 1, fetchedAt: 1, stale: false,
  } as never);

  it('没有 quoteReader → quote-source-missing;空 ids → 空数组', async () => {
    const { service } = makeService();
    expect(await service.getQuotes(global, [])).toEqual({ ok: true, quotes: [] });
    expect(await service.getQuotes(global, [{ venue: 'cn', ticker: '1' }]))
      .toMatchObject({ ok: false, code: 'quote-source-missing' });
  });

  it('一次查太多 → quote-failed', async () => {
    const { service } = makeService(async () => ({ ok: true, quotes: [] }));
    const targets = Array.from({ length: 501 }, (_, index) => ({
      venue: 'cn',
      ticker: String(index),
    }));
    expect(await service.getQuotes(global, targets)).toMatchObject({ ok: false, code: 'quote-failed' });
  });

  it('把 scope/rows 交给 reader，过滤未知、重复与坏价格', async () => {
    const seen: Array<readonly { venue: string; ticker: string }[]> = [];
    const { service } = makeService(async (scope, targets) => {
      expect(scope).toEqual(global);
      seen.push([...targets]);
      return {
        ok: true,
        quotes: [
          QUOTE('cn', '1', 2), QUOTE('cn', '1', 3), QUOTE('cn', '9', 9), QUOTE('cn', '2', Number.NaN), null as never,
        ],
      };
    });
    const result = await service.getQuotes(global, [
      { venue: 'cn', ticker: '1' },
      { venue: 'cn', ticker: '2' },
    ]);
    expect(seen).toEqual([[
      { venue: 'cn', ticker: '1' },
      { venue: 'cn', ticker: '2' },
    ]]);
    expect(result.ok && result.quotes).toHaveLength(1);
    expect(result.ok && result.quotes[0]?.price).toBe(3);
  });

  it('fields 透传给 reader', async () => {
    let seen: readonly string[] | undefined;
    const { service } = makeService(async (_scope, _targets, fields) => {
      seen = fields;
      return { ok: true, quotes: [QUOTE('cn', '1', 2)] };
    });
    await service.getQuotes(global, [{ venue: 'cn', ticker: '1' }], ['pe', 'turnover']);
    expect(seen).toEqual(['pe', 'turnover']);
  });

  it('reader 失败 → quote-failed', async () => {
    const { service } = makeService(async () => { throw new Error('上游挂了'); });
    const result = await service.getQuotes(global, [{ venue: 'cn', ticker: '1' }]);
    expect(result).toMatchObject({ ok: false, code: 'quote-failed' });
    if (!result.ok) expect(result.message).toContain('上游挂了');
  });
});
