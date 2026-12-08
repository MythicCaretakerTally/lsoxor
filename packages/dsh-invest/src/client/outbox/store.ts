/**
 * outbox 的浏览器 store：IndexedDB 先出、宿主校准、mux 实时合并。
 *
 * 快照只换引用不原地改，`useSyncExternalStore` 才能判断变化。三条状态语义：
 *  · `status: 'ready'` —— 有内容可读（可能来自本地缓存）；
 *  · `status: 'error'` —— 宿主没读出来，但缓存与已有消息仍在；
 *  · `syncing` —— 正在与宿主校准，列表顶部可显示一行状态。
 *
 * 本地发布（图表脚本提醒）走「先写 IndexedDB、再补发宿主」：断网时消息不丢，
 * 下一次同步会补。宿主推送（价格/事件提醒）只从 mux 进来。
 *
 * @module dsh-invest/client/outbox/store
 */

import {
  OUTBOX_CLIENT_LIMIT,
  type OutboxEvent,
  type OutboxListResult,
  type OutboxMessage,
  type OutboxMessageInput,
  type OutboxReadResult,
} from '../../shared/invest/outbox.ts';
import type { OutboxApi } from './api.ts';
import type { OutboxPersistence, StoredOutboxMessage } from './persistence.ts';

/** 列表快照。 */
export interface OutboxSnapshot {
  readonly status: 'ready' | 'error';
  readonly syncing: boolean;
  readonly items: readonly OutboxMessage[];
  readonly unread: number;
  /** 当前显示的内容是否只来自本地缓存（还没成功与宿主校准）。 */
  readonly cached: boolean;
  /** 最近一次同步失败的原因；诊断用，不进主要文案。 */
  readonly error?: string;
}

/** mux 侧的实时订阅面。 */
export interface OutboxPort {
  subscribe(handlers: {
    readonly onEvent: (event: OutboxEvent) => void;
    readonly onStatus?: (connected: boolean) => void;
  }): () => void;
}

/** toast 出口。 */
export type OutboxNotify = (request: {
  readonly title: string;
  readonly kind?: 'info' | 'success' | 'error';
  readonly description?: string;
  readonly duration?: number;
  readonly id?: string;
}) => void;

/** 构造参数。 */
export interface CreateOutboxStoreOptions {
  readonly api: OutboxApi;
  readonly persistence?: OutboxPersistence;
  readonly notify?: OutboxNotify;
  readonly now?: () => number;
  readonly idFactory?: () => string;
}

/** store 面。 */
export interface OutboxStore {
  subscribe(listener: () => void): () => void;
  getSnapshot(): OutboxSnapshot;
  /** 启动：读缓存 + 校准；返回引用计数式停止器。 */
  start(): () => void;
  /** 是否已启动（图表脚本提醒只在运行时发布）。 */
  isStarted(): boolean;
  setPort(port: OutboxPort | undefined): void;
  refresh(): Promise<void>;
  publish(input: OutboxMessageInput): Promise<OutboxMessage | undefined>;
  markRead(ids: readonly string[] | 'all'): Promise<void>;
}

function sortItems(items: readonly OutboxMessage[]): OutboxMessage[] {
  return [...items]
    .sort((left, right) => right.at.localeCompare(left.at) || right.id.localeCompare(left.id))
    .slice(0, OUTBOX_CLIENT_LIMIT);
}

function localId(): string {
  const crypto = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (typeof crypto?.randomUUID === 'function') return `msg-${crypto.randomUUID()}`;
  return `msg-local-${String(Date.now())}-${String(Math.floor(Math.random() * 1e9))}`;
}

function messageOfInput(input: OutboxMessageInput, now: () => number, idFactory: () => string): OutboxMessage {
  return {
    id: input.id ?? idFactory(),
    kind: input.kind,
    severity: input.severity ?? 'info',
    title: input.title,
    ...(input.body === undefined ? {} : { body: input.body }),
    at: input.at ?? new Date(now()).toISOString(),
    ...(input.readAt === undefined ? {} : { readAt: input.readAt }),
    ...(input.source === undefined ? {} : { source: input.source }),
    ...(input.refs === undefined ? {} : { refs: input.refs }),
    ...(input.dedupeKey === undefined ? {} : { dedupeKey: input.dedupeKey }),
  };
}

/**
 * 造一个 store。
 * @param options - 请求、持久面、toast 与时钟。
 * @returns store 面。
 */
export function createOutboxStore(options: CreateOutboxStoreOptions): OutboxStore {
  const now = options.now ?? Date.now;
  const idFactory = options.idFactory ?? localId;
  const listeners = new Set<() => void>();
  const pending = new Map<string, OutboxMessage>();
  const pendingReads = new Set<string>();
  let readAllPending = false;
  let items: readonly OutboxMessage[] = [];
  let unread = 0;
  let status: 'ready' | 'error' = 'ready';
  let syncing = false;
  let cached = false;
  let error: string | undefined;
  let snapshot: OutboxSnapshot = { status, syncing, items, unread, cached };
  let started = 0;
  let hydrated = false;
  let portOff: (() => void) | undefined;
  let currentPort: OutboxPort | undefined;
  let syncPromise: Promise<void> | undefined;
  let flushPromise: Promise<void> | undefined;

  const publishState = (next: Partial<OutboxSnapshot>): void => {
    const ownsError = Object.prototype.hasOwnProperty.call(next, 'error');
    const nextError = ownsError ? next.error : error;
    const merged: OutboxSnapshot = {
      status: next.status ?? status,
      syncing: next.syncing ?? syncing,
      items: next.items ?? items,
      unread: next.unread ?? unread,
      cached: next.cached ?? cached,
      ...(nextError === undefined ? {} : { error: nextError }),
    };
    status = merged.status;
    syncing = merged.syncing;
    items = merged.items;
    unread = merged.unread;
    cached = merged.cached;
    error = merged.error;
    snapshot = merged;
    for (const listener of [...listeners]) listener();
  };

  const notifyOf = (message: OutboxMessage): void => {
    if (options.notify === undefined) return;
    options.notify({
      id: `outbox:${message.id}`,
      title: message.title,
      ...(message.body === undefined ? {} : { description: message.body }),
      kind: message.severity === 'error' ? 'error' : message.severity === 'success' ? 'success' : 'info',
      duration: message.severity === 'error' ? 8_000 : 6_000,
    });
  };

  const isKnown = (id: string): boolean => items.some((one) => one.id === id);

  const addMessage = (message: OutboxMessage, announce: boolean): boolean => {
    if (isKnown(message.id)) return false;
    items = sortItems([message, ...items]);
    if (message.readAt === undefined) unread += 1;
    publishState({ items, unread });
    if (announce) notifyOf(message);
    return true;
  };

  const replaceMessage = (message: OutboxMessage): void => {
    items = sortItems(items.map((one) => (one.id === message.id ? message : one)));
    publishState({ items });
  };

  const persist = (message: OutboxMessage, isPending: boolean): Promise<void> =>
    (options.persistence?.put({ message, pending: isPending }) ?? Promise.resolve()).catch(() => undefined);

  const persistEntry = (message: OutboxMessage): void => {
    void persist(message, pending.has(message.id));
  };

  const applyRead = (ids: readonly string[] | 'all', readAt: string): number => {
    const targets = ids === 'all' ? undefined : new Set(ids);
    let changed = 0;
    const before = unread;
    items = items.map((one) => {
      if (one.readAt !== undefined) return one;
      if (targets !== undefined && !targets.has(one.id)) return one;
      changed += 1;
      return { ...one, readAt };
    });
    unread = ids === 'all' ? 0 : Math.max(0, before - changed);
    publishState({ items, unread });
    for (const one of items) {
      if (targets === undefined || targets.has(one.id)) persistEntry(one);
    }
    return changed;
  };

  const mergeReadEvent = (event: Extract<OutboxEvent, { type: 'read' }>): void => {
    if (event.all === true) {
      applyRead('all', event.readAt);
      return;
    }
    if (event.ids !== undefined) applyRead(event.ids, event.readAt);
  };

  const removeLocal = (id: string): void => {
    const existing = items.find((one) => one.id === id);
    if (existing === undefined) return;
    items = items.filter((one) => one.id !== id);
    if (existing.readAt === undefined) unread = Math.max(0, unread - 1);
    publishState({ items, unread });
    void options.persistence?.remove([id]).catch(() => undefined);
  };

  const flushPending = (): Promise<void> => {
    if (flushPromise !== undefined) return flushPromise;
    flushPromise = (async () => {
      while (pending.size > 0) {
        const entry = pending.entries().next().value as [string, OutboxMessage] | undefined;
        if (entry === undefined) return;
        const [id, message] = entry;
        try {
          const result = await options.api.push(message);
          if (!result.ok) return;
          pending.delete(id);
          if (result.value.id !== id) {
            // 宿主按 dedupeKey 命中了另一条：丢掉本地占位，换成宿主那一份。
            removeLocal(id);
          }
          if (addMessage(result.value, false) || result.value.id === id) replaceMessage(result.value);
          await persist(result.value, false);
        } catch {
          return;
        }
      }
    })().finally(() => { flushPromise = undefined; });
    return flushPromise;
  };

  const flushReads = async (): Promise<void> => {
    if (!readAllPending && pendingReads.size === 0) return;
    const all = readAllPending;
    const ids = [...pendingReads];
    const result: { ok: boolean; value?: OutboxReadResult } = all
      ? await options.api.markRead({ all: true })
      : await options.api.markRead({ ids });
    if (!result.ok) return;
    readAllPending = false;
    pendingReads.clear();
    publishState({ unread: result.value?.unread ?? unread });
  };

  const sync = (): Promise<void> => {
    if (syncPromise !== undefined) return syncPromise;
    syncPromise = (async () => {
      publishState({ syncing: true });
      await flushPending();
      await flushReads();
      const result = await options.api.list(OUTBOX_CLIENT_LIMIT);
      if (!result.ok) {
        publishState({
          syncing: false,
          status: 'error',
          cached: items.length > 0,
          error: result.message,
        });
        return;
      }
      const merged: OutboxListResult = {
        items: mergePending(result.value),
        unread: result.value.unread,
      };
      items = sortItems(merged.items);
      unread = merged.unread + [...pending.values()].filter((one) => one.readAt === undefined).length;
      cached = false;
      publishState({ syncing: false, status: 'ready', items, unread, cached, error: undefined });
      const entries: StoredOutboxMessage[] = items.map((one) => ({ message: one, pending: pending.has(one.id) }));
      void options.persistence?.replace(entries).catch(() => undefined);
    })().finally(() => { syncPromise = undefined; });
    return syncPromise;
  };

  const mergePending = (server: OutboxListResult): OutboxMessage[] => {
    const known = new Set(server.items.map((one) => one.id));
    return [...server.items, ...[...pending.values()].filter((one) => !known.has(one.id))];
  };

  const subscribePort = (): void => {
    portOff?.();
    portOff = undefined;
    if (currentPort === undefined) return;
    portOff = currentPort.subscribe({
      onEvent(event) {
        if (event.type === 'message') {
          const added = addMessage(event.message, true);
          if (added) void persist(event.message, false);
          return;
        }
        mergeReadEvent(event);
      },
    });
  };

  const start = (): (() => void) => {
    started += 1;
    if (started === 1) {
      subscribePort();
      if (!hydrated) {
        hydrated = true;
        publishState({ syncing: true });
        void (async () => {
          const rows = await options.persistence?.load().catch(() => []) ?? [];
          if (rows.length > 0) {
            const cachedItems = rows.map((one) => one.message);
            const known = new Set(cachedItems.map((one) => one.id));
            // 缓存读是异步的：期间 mux 可能已经推来一条，合并时不能把它盖掉。
            items = sortItems([...items.filter((one) => !known.has(one.id)), ...cachedItems]);
            unread = items.filter((one) => one.readAt === undefined).length;
            cached = true;
            for (const row of rows) {
              if (row.pending && !pending.has(row.message.id)) pending.set(row.message.id, row.message);
            }
            publishState({ items, unread, cached });
          }
          await sync();
        })();
      } else {
        void sync();
      }
    }
    let stopped = false;
    return () => {
      if (stopped) return;
      stopped = true;
      started = Math.max(0, started - 1);
      if (started === 0) {
        portOff?.();
        portOff = undefined;
      }
    };
  };

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getSnapshot: () => snapshot,
    start,
    isStarted: () => started > 0,
    setPort(port) {
      currentPort = port;
      if (started > 0) subscribePort();
    },
    async refresh() {
      await sync();
    },
    async publish(input) {
      const message = messageOfInput(input, now, idFactory);
      if (pending.has(message.id)) return pending.get(message.id);
      pending.set(message.id, message);
      addMessage(message, true);
      await persist(message, true);
      await flushPending();
      return pending.get(message.id) ?? message;
    },
    async markRead(ids) {
      const readAt = new Date(now()).toISOString();
      const changed = applyRead(ids, readAt);
      if (changed === 0 && ids !== 'all') return;
      if (ids === 'all') readAllPending = true;
      else for (const id of ids) pendingReads.add(id);
      const result = ids === 'all'
        ? await options.api.markRead({ all: true })
        : await options.api.markRead({ ids });
      if (result.ok) {
        if (ids === 'all') readAllPending = false;
        else for (const id of ids) pendingReads.delete(id);
        publishState({ unread: result.value.unread });
      }
    },
  };
}
