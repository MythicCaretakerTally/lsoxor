// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * outbox store：缓存先出、宿主校准、本地先写、mux 实时合并。
 */

import { describe, expect, it, vi } from 'vitest';
import type { OutboxApi, OutboxApiResult } from '../../src/client/outbox/api.ts';
import type { OutboxPersistence, StoredOutboxMessage } from '../../src/client/outbox/persistence.ts';
import { createOutboxStore, type OutboxPort } from '../../src/client/outbox/store.ts';
import type { OutboxEvent, OutboxMessage } from '../../src/shared/invest/outbox.ts';

const NOW = Date.parse('2026-12-09T03:00:00.000Z');

function messageOf(id: string, title: string, at: string, readAt?: string): OutboxMessage {
  return {
    id,
    kind: 'price-alert',
    severity: 'warning',
    title,
    at,
    ...(readAt === undefined ? {} : { readAt }),
  };
}

function memoryPersistence(initial: readonly StoredOutboxMessage[] = []): OutboxPersistence & { rows: Map<string, StoredOutboxMessage> } {
  const rows = new Map(initial.map((entry) => [entry.message.id, entry]));
  return {
    rows,
    async load() {
      return [...rows.values()];
    },
    async put(entry) {
      rows.set(entry.message.id, entry);
    },
    async replace(entries) {
      rows.clear();
      for (const entry of entries) rows.set(entry.message.id, entry);
    },
    async remove(ids) {
      for (const id of ids) rows.delete(id);
    },
  };
}

function ok<T>(value: T): OutboxApiResult<T> {
  return { ok: true, value };
}

function apiOf(overrides: Partial<OutboxApi> & { list?: OutboxApi['list'] } = {}): OutboxApi {
  return {
    list: overrides.list ?? (async () => ok({ items: [], unread: 0 })),
    push: overrides.push ?? (async (input) => ok({
      id: input.id ?? 'server-1',
      kind: input.kind,
      severity: input.severity ?? 'info',
      title: input.title,
      at: input.at ?? new Date(NOW).toISOString(),
      ...(input.body === undefined ? {} : { body: input.body }),
    })),
    markRead: overrides.markRead ?? (async () => ok({ updated: 1, unread: 0 })),
  };
}

const tick = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0); });

describe('outbox store', () => {
  it('先把 IndexedDB 缓存放出来,再用宿主结果校准', async () => {
    const cached = messageOf('m1', 'cached', '2026-12-09T01:00:00.000Z');
    const fresh = messageOf('m2', 'fresh', '2026-12-09T02:00:00.000Z');
    const persistence = memoryPersistence([{ message: cached, pending: false }]);
    const store = createOutboxStore({
      api: apiOf({ list: async () => ok({ items: [fresh, cached], unread: 1 }) }),
      persistence,
      now: () => NOW,
    });
    const stop = store.start();
    await tick();
    const snapshot = store.getSnapshot();
    expect(snapshot.items.map((one) => one.id)).toEqual(['m2', 'm1']);
    expect(snapshot.unread).toBe(1);
    expect(snapshot.cached).toBe(false);
    expect(persistence.rows.size).toBe(2);
    stop();
  });

  it('宿主读失败时保留缓存并给出可重试的错误', async () => {
    const cached = messageOf('m1', 'cached', '2026-12-09T01:00:00.000Z');
    const store = createOutboxStore({
      api: apiOf({ list: async () => ({ ok: false, code: 'network', message: 'offline' }) }),
      persistence: memoryPersistence([{ message: cached, pending: false }]),
      now: () => NOW,
    });
    const stop = store.start();
    await tick();
    const snapshot = store.getSnapshot();
    expect(snapshot.status).toBe('error');
    expect(snapshot.cached).toBe(true);
    expect(snapshot.items.map((one) => one.id)).toEqual(['m1']);
    stop();
  });

  it('本地发布先落缓存,补发成功后换成宿主那条', async () => {
    let posted: OutboxMessage | undefined;
    const persistence = memoryPersistence();
    const store = createOutboxStore({
      api: apiOf({
        push: async (input) => {
          posted = { id: input.id ?? 'server-1', kind: input.kind, severity: input.severity ?? 'info', title: input.title, at: input.at ?? new Date(NOW).toISOString() };
          return ok(posted);
        },
      }),
      persistence,
      now: () => NOW,
    });
    store.start();
    const published = await store.publish({ kind: 'chart-alert', title: 'script alert' });
    expect(posted?.title).toBe('script alert');
    expect(published?.id).toBe(posted?.id);
    expect(store.getSnapshot().items[0]?.title).toBe('script alert');
    expect(persistence.rows.size).toBe(1);
    expect(persistence.rows.values().next().value?.pending).toBe(false);
  });

  it('推送失败的消息留在 pending,下一次同步补发', async () => {
    let online = false;
    const persisted: OutboxMessage[] = [];
    const persistence = memoryPersistence();
    const store = createOutboxStore({
      api: apiOf({
        push: async (input) => online
          ? ok({ id: input.id ?? 'server-1', kind: input.kind, severity: input.severity ?? 'info', title: input.title, at: input.at ?? new Date(NOW).toISOString() })
          : { ok: false, code: 'network', message: 'offline' },
        list: async () => ok({ items: persisted, unread: persisted.filter((one) => one.readAt === undefined).length }),
      }),
      persistence,
      now: () => NOW,
    });
    store.start();
    await tick();
    await store.publish({ kind: 'chart-alert', title: 'pending' });
    expect(store.getSnapshot().items[0]?.title).toBe('pending');
    expect([...persistence.rows.values()][0]?.pending).toBe(true);

    online = true;
    // 假宿主在 push 成功时把这条记进自己的列表；真实宿主也一样会出现在下一次读里。
    const server = messageOf(store.getSnapshot().items[0]!.id, 'pending', new Date(NOW).toISOString());
    persisted.push(server);
    await store.refresh();
    expect([...persistence.rows.values()][0]?.pending).toBe(false);
  });

  it('mux 新消息进入列表并弹 toast;读事件同步未读', async () => {
    let emit: ((event: OutboxEvent) => void) | undefined;
    const port: OutboxPort = {
      subscribe(handlers) {
        emit = handlers.onEvent;
        return () => { emit = undefined; };
      },
    };
    const notify = vi.fn();
    const store = createOutboxStore({
      api: apiOf(),
      persistence: memoryPersistence(),
      notify,
      now: () => NOW,
    });
    store.setPort(port);
    store.start();
    await tick();
    emit?.({ type: 'message', message: messageOf('m1', 'hit', '2026-12-09T02:59:00.000Z') });
    expect(store.getSnapshot().items[0]?.title).toBe('hit');
    expect(store.getSnapshot().unread).toBe(1);
    expect(notify).toHaveBeenCalledTimes(1);

    emit?.({ type: 'read', ids: ['m1'], readAt: '2026-12-09T03:00:00.000Z' });
    expect(store.getSnapshot().unread).toBe(0);
    expect(store.getSnapshot().items[0]?.readAt).toBe('2026-12-09T03:00:00.000Z');
  });

  it('标记已读先乐观更新,失败后留在本地并在下次同步重试', async () => {
    let readOnline = false;
    const store = createOutboxStore({
      api: apiOf({
        list: async () => ok({
          items: [messageOf('m1', 'one', '2026-12-09T02:00:00.000Z', readOnline ? '2026-12-09T02:01:00.000Z' : undefined)],
          unread: readOnline ? 0 : 1,
        }),
        markRead: async () => readOnline ? ok({ updated: 1, unread: 0 }) : { ok: false, code: 'network', message: 'offline' },
      }),
      persistence: memoryPersistence(),
      now: () => NOW,
    });
    store.start();
    await tick();
    await store.markRead(['m1']);
    expect(store.getSnapshot().unread).toBe(0);
    expect(store.getSnapshot().items[0]?.readAt).toBeTypeOf('string');

    readOnline = true;
    await store.refresh();
    expect(store.getSnapshot().unread).toBe(0);
  });
});
