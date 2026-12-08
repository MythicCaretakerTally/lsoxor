// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 自选文档 kind：作用域身份、首帧、服务内变更与外部文件变更。
 */

import { describe, expect, test } from 'vitest';
import {
  createWatchlistDeltaProjector,
  createWatchlistPlanner,
  normalizeWatchlistKey,
  WATCHLIST_KIND_INFO,
} from '../../../../src/host/mux/kinds/watchlist.ts';
import type { MuxOpenRequest, MuxSink } from '../../../../src/host/mux/server.ts';
import type { WatchlistHostService, WatchlistScope } from '../../../../src/shared/watchlist.ts';
import { createEmptyWatchlist } from '../../../../src/host/watchlist/shape.ts';

function recorder(): { sink: MuxSink; frames: unknown[]; statuses: string[]; errors: string[] } {
  const frames: unknown[] = [];
  const statuses: string[] = [];
  const errors: string[] = [];
  return {
    frames,
    statuses,
    errors,
    sink: {
      push(payload) { frames.push(payload); return true; },
      status(state) { statuses.push(state); },
      error(code) { errors.push(code); },
    },
  };
}

function request(key: unknown, sessionId = 's1'): MuxOpenRequest {
  return { kind: 'watchlist', key, sessionId, sink: recorder().sink, signal: new AbortController().signal };
}

/** 假服务：记录订阅者，读固定文档。 */
function fakeService() {
  const listeners = new Set<() => void>();
  const document = createEmptyWatchlist(0);
  const service: WatchlistHostService = {
    features: ['watchlist:document'],
    get: async () => ({ ok: true, document, source: 'file' }),
    replace: async () => ({ ok: true, document }),
    add: async () => ({ ok: true, document }),
    remove: async () => ({ ok: true, document }),
    removeInstrument: async () => ({ ok: true, document }),
    move: async () => ({ ok: true, document }),
    commit: async () => ({ ok: true, document }),
    subscribe: (_scope: WatchlistScope, listener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getQuotes: async () => ({ ok: true, quotes: [] }),
  };
  return {
    service,
    document,
    change() { for (const listener of listeners) listener(); },
    listeners,
  };
}

describe('key 归一', () => {
  test('只接受 global 作用域与非空 workspace', () => {
    expect(normalizeWatchlistKey({})).toEqual({});
    expect(normalizeWatchlistKey({ scope: 'global' })).toEqual({ scope: 'global' });
    expect(normalizeWatchlistKey({ workspace: ' /w ' })).toEqual({ workspace: '/w' });
    expect(() => normalizeWatchlistKey([])).toThrow(/key 必须是对象/);
    expect(() => normalizeWatchlistKey({ scope: 'workspace' })).toThrow(/scope/);
    expect(() => normalizeWatchlistKey({ workspace: '' })).toThrow(/workspace/);
    expect(() => normalizeWatchlistKey({ scope: 'global', refreshSec: 5 })).toThrow(/未知字段/);
    expect(normalizeWatchlistKey({ delta: true })).toEqual({ delta: true });
    expect(() => normalizeWatchlistKey({ delta: false })).toThrow(/delta/);
  });
});

describe('增量投影', () => {
  const base = { ...createEmptyWatchlist(1), revision: 1 };
  const withItem = {
    ...base,
    groups: [{ id: 'g1', name: '核心', parentId: null, order: 0 }],
    items: [{ id: 'i1', instrumentId: 'cn:600519' as never, groupId: 'g1', order: 0, addedAt: 1 }],
    labels: { 'cn:600519': { name: '贵州茅台', code: '600519' } },
    view: { sort: { key: 'order', dir: 'asc' as const }, columns: [] },
  };

  test('首帧完整；第二帧只带变化行；删除行走 remove；revision 回退发完整帧', () => {
    const project = createWatchlistDeltaProjector();
    const first = project({ document: withItem, revision: 1, source: 'file' }) as Record<string, unknown>;
    expect(first['document']).toBe(withItem);

    const changed = {
      ...withItem,
      revision: 2,
      items: [{ ...withItem.items[0]!, order: 1 }],
    };
    const second = project({ document: changed, revision: 2, source: 'file' }) as Record<string, unknown>;
    expect(second['delta']).toMatchObject({ baseRevision: 1, items: { upsert: changed.items } });
    expect(second['document']).toBeUndefined();

    const removed = { ...withItem, revision: 3, items: [] };
    const third = project({ document: removed, revision: 3, source: 'file' }) as Record<string, unknown>;
    expect(third['delta']).toMatchObject({ baseRevision: 2, items: { remove: ['i1'] } });

    const back = project({ document: withItem, revision: 1, source: 'file' }) as Record<string, unknown>;
    expect(back['document']).toBe(withItem);
  });

  test('没有变化时 delta 只带基准；字段目录变化单独带 fields', () => {
    const fields = [{ id: 'open', kind: 'price' as const }];
    const project = createWatchlistDeltaProjector({ fields: () => fields });
    const first = project({ document: withItem, revision: 1, source: 'file' }) as Record<string, unknown>;
    expect(first['fields']).toEqual(fields);
    const second = project({ document: { ...withItem, updatedAt: 2 }, revision: 1, source: 'file' }) as Record<string, unknown>;
    expect(second['delta']).toEqual({ baseRevision: 1 });
    expect(second['fields']).toBeUndefined();
  });

  test('planner 在 delta key 上挂 project，普通 key 不挂', async () => {
    const { service } = fakeService();
    const planner = createWatchlistPlanner({ service, workspaceOf: async () => '/work/demo' });
    const plain = await planner(request({}));
    const delta = await planner(request({ delta: true }));
    expect(plain.project).toBeUndefined();
    expect(typeof delta.project).toBe('function');
  });
});

describe('规划器', () => {
  test('目录项是结构化 key、latest、v1', () => {
    expect(WATCHLIST_KIND_INFO).toMatchObject({
      id: 'watchlist',
      key: 'structured',
      delivery: 'latest',
      version: 1,
    });
  });

  test('全局与工作区身份分开；工作区走会话解析', async () => {
    const { service } = fakeService();
    const planner = createWatchlistPlanner({ service, workspaceOf: async () => '/work/demo' });
    const global = await planner(request({ scope: 'global' }));
    const workspace = await planner(request({}));
    expect(global.identity).not.toBe(workspace.identity);
    expect(workspace.identity).toContain('/work/demo');
  });

  test('拿不到工作区时拒绝', async () => {
    const { service } = fakeService();
    const planner = createWatchlistPlanner({ service, workspaceOf: async () => undefined });
    await expect(planner(request({}))).rejects.toMatchObject({ code: 'bad-args' });
  });

  test('首帧推文档；服务内变更与文件变更各触发一次重读', async () => {
    const { service, document, change } = fakeService();
    let fileListener: (() => void) | undefined;
    const planner = createWatchlistPlanner({
      service,
      workspaceOf: async () => '/work/demo',
      watchScope: (_scope, listener) => { fileListener = listener; return () => undefined; },
    });
    const rec = recorder();
    const plan = await planner(request({}));
    const handle = await plan.open(rec.sink);
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    expect(rec.frames).toEqual([{ document, revision: 0, source: 'file' }]);
    expect(rec.statuses).toEqual(['live']);

    change();
    await new Promise((resolve) => { setTimeout(resolve, 120); });
    expect(rec.frames).toHaveLength(2);

    fileListener?.();
    await new Promise((resolve) => { setTimeout(resolve, 120); });
    expect(rec.frames).toHaveLength(3);

    handle.stop();
  });
});
