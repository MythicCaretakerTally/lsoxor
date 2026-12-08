// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主动作:分页、作用域、写操作、失败分档与形状再证。
 *
 * 动作不是工具:失败**抛**带码的错误(代理翻成失败码),而「文件说了不」是
 * 业务拒绝(返回值)。两条路分开钉,免得以后又把 invalid 塞进抛错里。
 */

import { describe, expect, it, vi } from 'vitest';
import type { InvestAction } from 'dsh-invest';
import {
  LIST_LIMIT_DEFAULT,
  LIST_LIMIT_MAX,
  actionRegistryOf,
  createWatchlistActions,
  registerWatchlistActions,
  scopeOfContext,
  watchlistServiceOf,
} from '../../src/host/actions.ts';
import type { WatchlistDocument, WatchlistHostService } from 'dsh-invest/client/service';

/** 一份文档。 */
function documentOf(items = 0, revision = 3): WatchlistDocument {
  return {
    schemaVersion: 3,
    revision,
    createdAt: 1,
    updatedAt: 1,
    groups: [{ id: 'g', name: '自选', parentId: null, order: 0 }],
    items: Array.from({ length: items }, (_, index) => ({
      id: `i-${index}`,
      venue: 'cn',
      ticker: String(index),
      groupId: 'g',
      order: index,
      addedAt: 1,
    })),
  };
}

/** 一个假服务。 */
function fakeService(document = documentOf(2)) {
  const commits: Array<{ ops: unknown[]; baseRevision: number }> = [];
  const service = {
    features: [],
    get: vi.fn(async () => ({ ok: true, document, source: 'file' })),
    replace: vi.fn(),
    add: vi.fn(),
    remove: vi.fn(),
    removeInstrument: vi.fn(),
    move: vi.fn(),
    commit: vi.fn(async (_scope, ops, baseRevision) => {
      commits.push({ ops: ops as unknown[], baseRevision });
      return { ok: true, document: { ...document, revision: baseRevision + 1 } };
    }),
    subscribe: vi.fn(),
    registerQuoteSource: vi.fn(),
    getQuotes: vi.fn(),
  } as unknown as WatchlistHostService;
  return { service, commits };
}

/** 找动作。 */
function actionOf(actions: InvestAction[], name: string): InvestAction {
  const action = actions.find((one) => one.name === name);
  if (action === undefined) throw new Error(`missing action ${name}`);
  return action;
}

describe('作用域', () => {
  it('绝对 cwd → 工作区;缺失/相对 → 全局', () => {
    expect(scopeOfContext({ cwd: '/tmp/w' })).toEqual({ kind: 'workspace', workspace: '/tmp/w' });
    expect(scopeOfContext({ cwd: 'C:\\w' })).toEqual({ kind: 'workspace', workspace: 'C:\\w' });
    expect(scopeOfContext({ cwd: 'relative' })).toEqual({ kind: 'global' });
    expect(scopeOfContext(undefined)).toEqual({ kind: 'global' });
  });
});

describe('watchlist.list', () => {
  it('默认只回分组摘要与计数;10,000 条不整份返回', async () => {
    const { service } = fakeService(documentOf(10_000));
    const action = actionOf(createWatchlistActions(service), 'watchlist.list');
    const summary = await action.run({}, undefined) as {
      revision: number; counts: Record<string, number>; groups: unknown[]; items?: unknown;
    };
    expect(summary.revision).toBe(3);
    expect(summary.counts).toEqual({ groups: 1, items: 10_000, pinned: 0, dynamic: 0 });
    expect(summary.groups).toEqual([{ id: 'g', name: '自选', parentId: null, order: 0, itemCount: 10_000 }]);
    expect(summary.items).toBeUndefined();
  });

  it('include:["items"] 才给条目;limit 上限 500,offset 与 hasMore 生效', async () => {
    const { service } = fakeService(documentOf(1000));
    const action = actionOf(createWatchlistActions(service), 'watchlist.list');
    const first = await action.run({ include: ['items'] }) as { limit: number; items: unknown[] };
    expect(first.limit).toBe(LIST_LIMIT_DEFAULT);
    expect(first.items).toHaveLength(LIST_LIMIT_DEFAULT);
    const page = await action.run({ include: ['items'], limit: 9999, offset: 10 }) as {
      items: Array<{ id: string }>; limit: number; offset: number; total: number;
      hasMore: boolean; nextOffset?: number;
    };
    expect(page.limit).toBe(LIST_LIMIT_MAX);
    expect(page.offset).toBe(10);
    expect(page.items[0]?.id).toBe('i-10');
    expect(page.items).toHaveLength(LIST_LIMIT_MAX);
    expect(page.total).toBe(1000);
    expect(page.hasMore).toBe(true);
    expect(page.nextOffset).toBe(510);
  });

  it('条目默认是身份 + 位置;note/tags 要显式 include', async () => {
    const document: WatchlistDocument = {
      ...documentOf(1),
      items: [{
        id: 'i-btc',
        venue: 'binance',
        ticker: 'BTCUSDT',
        market: 'linear-usdt',
        family: 'spot',
        name: '比特币',
        groupId: 'g',
        order: 0,
        pinned: true,
        note: '长期跟踪',
        tags: ['core'],
        addedAt: 1,
      }],
    };
    const { service } = fakeService(document);
    const action = actionOf(createWatchlistActions(service), 'watchlist.list');
    const compact = await action.run({ include: ['items'] }) as { items: Array<Record<string, unknown>> };
    expect(compact.items[0]).toEqual({
      id: 'i-btc',
      venue: 'binance',
      ticker: 'BTCUSDT',
      market: 'linear-usdt',
      family: 'spot',
      name: '比特币',
      groupId: 'g',
      pinned: true,
    });
    const withExtras = await action.run({ include: ['notes', 'tags'] }) as {
      items: Array<Record<string, unknown>>;
    };
    expect(withExtras.items[0]).toMatchObject({ note: '长期跟踪', tags: ['core'] });
  });

  it('分组默认不透传 views / 动态定义 / AI 列;groupConfig、groupView 放大', async () => {
    const group: WatchlistDocument['groups'][number] = {
      id: 'g-dyn',
      name: '动态',
      parentId: null,
      order: 0,
      description: '成交额前列',
      views: { '2026-12-01': 3 },
      aiColumns: [{
        id: 'c-ai',
        name: 'AI 评分',
        metrics: [{
          id: 'm-1', prompt: '给这只票打分', mode: 'each', kind: 'number', provider: 'p', model: 'm',
        }],
      }],
      dynamic: { prompt: '成交额前 20', provider: 'p', model: 'm', sql: 'select 1' },
    };
    const document: WatchlistDocument = {
      ...documentOf(0),
      groups: [group],
      items: [{ id: 'i-0', venue: 'cn', ticker: '1', groupId: 'g-dyn', order: 0, addedAt: 1 }],
    };
    const { service } = fakeService(document);
    const action = actionOf(createWatchlistActions(service), 'watchlist.list');
    const compact = await action.run({}) as { groups: Array<Record<string, unknown>> };
    expect(compact.groups[0]).toEqual({
      id: 'g-dyn', name: '动态', parentId: null, order: 0, itemCount: 1, dynamic: true,
    });
    const config = await action.run({ include: ['groupConfig'] }) as {
      groups: Array<Record<string, unknown>>;
    };
    expect(config.groups[0]).toMatchObject({ description: '成交额前列', aiColumns: group.aiColumns });
    expect(config.groups[0]?.['dynamic']).toMatchObject({ sql: 'select 1' });
    const view = await action.run({ include: ['groupView'] }) as { groups: Array<Record<string, unknown>> };
    expect(view.groups[0]).toMatchObject({ views: { '2026-12-01': 3 } });
  });

  it('groupId 只筛条目;分组不存在是业务拒绝', async () => {
    const document: WatchlistDocument = {
      ...documentOf(0),
      groups: [
        { id: 'a', name: 'A', parentId: null, order: 0 },
        { id: 'b', name: 'B', parentId: null, order: 1 },
      ],
      items: [
        { id: 'i-a', venue: 'cn', ticker: '1', groupId: 'a', order: 0, addedAt: 1 },
        { id: 'i-b', venue: 'cn', ticker: '2', groupId: 'b', order: 0, addedAt: 1 },
      ],
    };
    const { service } = fakeService(document);
    const action = actionOf(createWatchlistActions(service), 'watchlist.list');
    const page = await action.run({ groupId: 'b', include: ['items'] }) as {
      items: Array<{ id: string }>; total: number; counts: { items: number };
    };
    expect(page.items.map((one) => one.id)).toEqual(['i-b']);
    expect(page.total).toBe(1);
    expect(page.counts.items).toBe(2);
    await expect(action.run({ groupId: 'nope' }))
      .resolves.toMatchObject({ ok: false, code: 'missing-group' });
  });

  it('detail:"full" 等于全部 include', async () => {
    const document: WatchlistDocument = {
      ...documentOf(0),
      groups: [{
        id: 'g',
        name: '自选',
        parentId: null,
        order: 0,
        views: { '2026-12-01': 1 },
        dynamic: { prompt: '问句', provider: 'p', model: 'm' },
      }],
      items: [{
        id: 'i-0',
        venue: 'cn',
        ticker: '1',
        groupId: 'g',
        order: 0,
        pinned: false,
        note: 'n',
        tags: ['t'],
        addedAt: 1,
        origin: 'manual' as const,
      }],
    };
    const { service } = fakeService(document);
    const action = actionOf(createWatchlistActions(service), 'watchlist.list');
    const full = await action.run({ detail: 'full' }) as {
      items: Array<Record<string, unknown>>;
      groups: Array<Record<string, unknown>>;
    };
    expect(full.items[0]).toMatchObject({ note: 'n', tags: ['t'], order: 0, addedAt: 1, origin: 'manual' });
    expect(full.groups[0]).toMatchObject({ views: { '2026-12-01': 1 } });
    expect(full.groups[0]?.['dynamic']).toMatchObject({ prompt: '问句' });
  });

  it('参数不合法抛 bad-args;读取失败是业务拒绝', async () => {
    const { service } = fakeService();
    const action = actionOf(createWatchlistActions(service), 'watchlist.list');
    await expect(action.run({ limit: -1 })).rejects.toMatchObject({ code: 'bad-args' });
    await expect(action.run({ offset: 1.5 })).rejects.toMatchObject({ code: 'bad-args' });
    await expect(action.run({ include: ['nope'] })).rejects.toMatchObject({ code: 'bad-args' });
    await expect(action.run({ include: 'items' })).rejects.toMatchObject({ code: 'bad-args' });
    await expect(action.run({ detail: 'all' })).rejects.toMatchObject({ code: 'bad-args' });
    await expect(action.run({ groupId: ' ' })).rejects.toMatchObject({ code: 'bad-args' });
    (service.get as unknown as { mockResolvedValue: (value: unknown) => void }).mockResolvedValue({
      ok: false, code: 'invalid', message: '坏了', retryable: true,
    });
    await expect(action.run({})).resolves.toMatchObject({ ok: false, code: 'invalid', message: '坏了' });
  });
});

describe('写动作', () => {
  it('add:校验 baseRevision/items,提交 add 操作', async () => {
    const { service, commits } = fakeService();
    const action = actionOf(createWatchlistActions(service), 'watchlist.add');
    await expect(action.run({ items: [], baseRevision: 0 })).rejects.toMatchObject({ code: 'bad-args' });
    await expect(action.run({ items: [{ ticker: '1', groupId: 'g' }] })).rejects.toMatchObject({ code: 'bad-args' });
    await expect(action.run({ items: [{ venue: 'cn', ticker: '', groupId: 'g' }], baseRevision: 0 }))
      .rejects.toMatchObject({ code: 'bad-args' });
    await expect(action.run({ items: 'x', baseRevision: 0 })).rejects.toMatchObject({ code: 'bad-args' });
    const result = await action.run({
      baseRevision: 3,
      items: [{
        venue: 'binance',
        ticker: 'BTCUSDT',
        market: 'linear-usdt',
        name: '比特币',
        groupId: 'g',
        note: 'n',
        tags: ['a'],
      }],
    });
    expect(result).toEqual({ revision: 4 });
    expect(commits[0]?.baseRevision).toBe(3);
    expect(commits[0]?.ops[0]).toMatchObject({
      kind: 'add',
      items: [{
        venue: 'binance',
        ticker: 'BTCUSDT',
        market: 'linear-usdt',
        name: '比特币',
        groupId: 'g',
      }],
    });
  });

  it('add:stale-revision 抛错并带上当前 revision', async () => {
    const { service } = fakeService();
    (service.commit as unknown as { mockResolvedValue: (value: unknown) => void }).mockResolvedValue({
      ok: false, code: 'stale-revision', message: '冲突', revision: 9,
    });
    const action = actionOf(createWatchlistActions(service), 'watchlist.add');
    await expect(action.run({ baseRevision: 0, items: [{ venue: 'cn', ticker: '1', groupId: 'g' }] }))
      .rejects.toMatchObject({ code: 'stale-revision', revision: 9 });
    await expect(action.run({ baseRevision: 0, items: [{ venue: 'cn', ticker: '1', groupId: 'g' }] }))
      .rejects.toThrow(/revision 9/);
  });

  it('add:文档拒绝(重复/非法)是业务拒绝,不是抛错', async () => {
    const { service } = fakeService();
    (service.commit as unknown as { mockResolvedValue: (value: unknown) => void }).mockResolvedValue({
      ok: false, code: 'invalid', message: '同一分组里已有这只标的',
    });
    const action = actionOf(createWatchlistActions(service), 'watchlist.add');
    await expect(action.run({ baseRevision: 0, items: [{ venue: 'cn', ticker: '1', groupId: 'g' }] }))
      .resolves.toEqual({ ok: false, code: 'invalid', message: '同一分组里已有这只标的' });
  });

  it('remove:itemIds 优先;只有 instrument 时删它全部 membership;都没有则 bad-args', async () => {
    const { service, commits } = fakeService();
    const action = actionOf(createWatchlistActions(service), 'watchlist.remove');
    await expect(action.run({ baseRevision: 0 })).rejects.toMatchObject({ code: 'bad-args' });
    await action.run({ baseRevision: 0, itemIds: ['i-0'] });
    await action.run({ baseRevision: 1, instrument: { venue: 'cn', ticker: '1' } });
    expect((commits[0]?.ops[0] as { kind: string }).kind).toBe('remove');
    expect((commits[1]?.ops[0] as { kind: string }).kind).toBe('remove-instrument');
    await expect(action.run({ baseRevision: 0, itemIds: [], instrument: { venue: 'cn', ticker: '' } }))
      .rejects.toMatchObject({ code: 'bad-args' });
  });

  it('move:校验参数并提交 move', async () => {
    const { service, commits } = fakeService();
    const action = actionOf(createWatchlistActions(service), 'watchlist.move');
    await expect(action.run({ baseRevision: 0, itemIds: [], groupId: 'g' })).rejects.toMatchObject({ code: 'bad-args' });
    await expect(action.run({ baseRevision: 0, itemIds: ['i'], groupId: '' })).rejects.toMatchObject({ code: 'bad-args' });
    await action.run({ baseRevision: 2, itemIds: ['i-0'], groupId: 'g' });
    expect(commits[0]?.ops[0]).toMatchObject({ kind: 'move', itemIds: ['i-0'], groupId: 'g' });
  });
});

describe('watchlist.pin / group.*', () => {
  it('pin:校验参数并提交 pin', async () => {
    const { service, commits } = fakeService();
    const action = actionOf(createWatchlistActions(service), 'watchlist.pin');
    await expect(action.run({ baseRevision: 0, itemIds: [], pinned: true })).rejects.toMatchObject({ code: 'bad-args' });
    await expect(action.run({ baseRevision: 0, itemIds: ['i-0'], pinned: 'yes' })).rejects.toMatchObject({ code: 'bad-args' });
    await action.run({ baseRevision: 2, itemIds: ['i-0'], pinned: true });
    expect(commits[0]?.ops[0]).toMatchObject({ kind: 'pin', itemIds: ['i-0'], pinned: true });
  });

  it('group.add:追加一个顶层分组,返回 id;同名被拒', async () => {
    const { service, commits } = fakeService();
    const action = actionOf(createWatchlistActions(service), 'watchlist.group.add');
    await expect(action.run({ baseRevision: 0, name: '  ' })).rejects.toMatchObject({ code: 'bad-args' });
    await expect(action.run({ baseRevision: 0 })).rejects.toMatchObject({ code: 'bad-args' });
    const result = await action.run({ baseRevision: 3, name: '  存储芯片  ' }) as { revision: number; group: { id: string; name: string } };
    expect(result.revision).toBe(4);
    expect(result.group.name).toBe('存储芯片');
    const patch = commits[0]?.ops[0] as { kind: string; patch: { groups: Array<{ id: string; name: string; parentId: null }> } };
    expect(patch.kind).toBe('patch');
    expect(patch.patch.groups.map((one) => one.name)).toEqual(['自选', '存储芯片']);
    expect(patch.patch.groups[1]).toMatchObject({ id: result.group.id, parentId: null, order: 1 });
    // 同名第二次:业务拒绝,不再提交
    await expect(action.run({ baseRevision: 3, name: '自选' }))
      .resolves.toMatchObject({ ok: false, code: 'duplicate-group' });
    expect(commits).toHaveLength(1);
  });

  it('group.rename:改名;重名/找不到是业务拒绝', async () => {
    const document: WatchlistDocument = {
      ...documentOf(),
      groups: [
        { id: 'g', name: '自选', parentId: null, order: 0 },
        { id: 'g2', name: '旧名', parentId: null, order: 1 },
      ],
    };
    const { service, commits } = fakeService(document);
    const action = actionOf(createWatchlistActions(service), 'watchlist.group.rename');
    await expect(action.run({ baseRevision: 3, groupId: 'g2', name: '自选' }))
      .resolves.toMatchObject({ ok: false, code: 'duplicate-group' });
    await expect(action.run({ baseRevision: 3, groupId: 'nope', name: 'x' }))
      .resolves.toMatchObject({ ok: false, code: 'missing-group' });
    await action.run({ baseRevision: 3, groupId: 'g2', name: '存储芯片' });
    const patch = commits[0]?.ops[0] as { kind: string; patch: { groups: Array<{ id: string; name: string }> } };
    expect(patch.patch.groups.map((one) => one.name)).toEqual(['自选', '存储芯片']);
  });

  it('group.remove:默认分组/子分组/有成员未表态都拒绝', async () => {
    const document: WatchlistDocument = {
      ...documentOf(2),
      groups: [
        { id: 'g-default', name: '自选', parentId: null, order: 0 },
        { id: 'g', name: '存储芯片', parentId: null, order: 1 },
        { id: 'g-child', name: '子组', parentId: 'g', order: 0 },
      ],
    };
    const { service } = fakeService(document);
    const action = actionOf(createWatchlistActions(service), 'watchlist.group.remove');
    await expect(action.run({ baseRevision: 3, groupId: 'g-default' }))
      .resolves.toMatchObject({ ok: false, code: 'default-group' });
    await expect(action.run({ baseRevision: 3, groupId: 'g' }))
      .resolves.toMatchObject({ ok: false, code: 'group-has-children' });
  });

  it('group.remove:有成员时 moveItemsTo 先移再删,deleteItems 才连带删', async () => {
    const document: WatchlistDocument = {
      ...documentOf(2),
      groups: [
        { id: 'g', name: '存储芯片', parentId: null, order: 0 },
        { id: 'g2', name: '芯片', parentId: null, order: 1 },
      ],
    };
    const { service, commits } = fakeService(document);
    const action = actionOf(createWatchlistActions(service), 'watchlist.group.remove');
    await expect(action.run({ baseRevision: 3, groupId: 'g' }))
      .resolves.toMatchObject({ ok: false, code: 'group-not-empty' });
    await expect(action.run({ baseRevision: 3, groupId: 'g', moveItemsTo: 'g', deleteItems: true }))
      .rejects.toMatchObject({ code: 'bad-args' });

    await action.run({ baseRevision: 3, groupId: 'g', moveItemsTo: 'g2' });
    expect(commits[0]?.ops[0]).toMatchObject({ kind: 'move', groupId: 'g2', itemIds: ['i-0', 'i-1'] });
    expect(commits[0]?.ops[1]).toMatchObject({ kind: 'patch' });
    expect((commits[0]?.ops[1] as { patch: { groups: unknown[] } }).patch.groups).toEqual([
      { id: 'g2', name: '芯片', parentId: null, order: 1 },
    ]);

    await action.run({ baseRevision: 4, groupId: 'g', deleteItems: true });
    expect(commits[1]?.ops[0]).toMatchObject({ kind: 'remove', itemIds: ['i-0', 'i-1'] });
  });

  it('add:market 是规范市场键,写入口就拒绝拼错的键', async () => {
    const { service, commits } = fakeService();
    const action = actionOf(
      createWatchlistActions(service, { marketsOf: (venue) => venue === 'tencent' ? ['stock'] : undefined }),
      'watchlist.add',
    );
    await expect(action.run({
      baseRevision: 3,
      items: [{ venue: 'tencent', ticker: '603986', market: 'TENCENT', groupId: 'g' }],
    })).rejects.toMatchObject({ code: 'bad-args' });
    await expect(action.run({
      baseRevision: 3,
      items: [{ venue: 'tencent', ticker: '603986', market: 'TENCENT', groupId: 'g' }],
    })).rejects.toThrow(/市场键.*stock/);
    expect(commits).toHaveLength(0);
    // 规范键通过;查不到 venue 的源放行(校验不能变成假失败)。
    await action.run({
      baseRevision: 3,
      items: [
        { venue: 'tencent', ticker: '603986', market: 'stock', groupId: 'g' },
        { venue: 'unknown', ticker: '1', market: 'whatever', groupId: 'g' },
      ],
    });
    expect(commits).toHaveLength(1);
  });
});

describe('注册与形状再证', () => {
  it('注册八条动作;disposer 幂等', () => {
    const { service } = fakeService();
    const registered: InvestAction[] = [];
    const disposes: Array<() => void> = [];
    const dispose = registerWatchlistActions({
      register(action: InvestAction) {
        registered.push(action);
        const off = vi.fn();
        disposes.push(off);
        return off;
      },
    } as never, service);
    expect(registered.map((action) => action.name)).toEqual([
      'watchlist.list', 'watchlist.add', 'watchlist.remove', 'watchlist.move',
      'watchlist.pin', 'watchlist.group.add', 'watchlist.group.rename', 'watchlist.group.remove',
    ]);
    expect(registered.every((action) => action.side === 'host')).toBe(true);
    expect(registered[0]?.idempotency).toBe('pure');
    expect(registered.slice(1).every((action) => action.idempotency === 'mutable')).toBe(true);
    dispose();
    dispose();
    for (const off of disposes) expect(off).toHaveBeenCalled();
  });

  it('同名动作已存在时整体回滚,不留半截注册', () => {
    const { service } = fakeService();
    const disposed: string[] = [];
    let calls = 0;
    expect(() => registerWatchlistActions({
      register(action: InvestAction) {
        calls += 1;
        if (calls === 2) throw new Error(`动作 ${action.name} 已经注册过`);
        return () => { disposed.push(action.name); };
      },
    } as never, service)).toThrow(/已经注册过/);
    expect(disposed).toEqual(['watchlist.list']);
  });

  it('形状再证:缺方法的服务/注册表不认', () => {
    expect(watchlistServiceOf({ get() { return undefined; }, commit() { return undefined; } })).toBeDefined();
    expect(watchlistServiceOf({ get() { return undefined; } })).toBeUndefined();
    expect(watchlistServiceOf(null)).toBeUndefined();
    expect(actionRegistryOf({ register() { return () => undefined; } })).toBeDefined();
    expect(actionRegistryOf({})).toBeUndefined();
    expect(actionRegistryOf(1)).toBeUndefined();
  });
});
