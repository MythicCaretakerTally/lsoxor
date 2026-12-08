// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 布局控制 dataset 的判据:控制面身份(0 地板 / 0 缓存)、订阅当场给首帧、写与注册
 * 都推新帧、`stop()` 真的停下。
 *
 * 布局是**控制数据**而不是数据源:核心的 hub 对 `control: true` 只走 provider 的
 * `subscribe`,不轮询、不缓存。所以这里一旦退化成「等下一次轮询」,表现是别人改了布局
 * 而当前页面永远不刷新;一旦首帧不是注册时就有,表现是打开时先空一两秒。
 */

import { describe, expect, it, vi } from 'vitest';
import type { DatasetInfo, DatasetSubscribeContext, LocalizedText } from 'dsh-invest';
import type { HomeCardSeed, LayoutRow } from '../../src/shared/cards.ts';
import { createHomeCardRegistry, type HomeCardRegistry } from '../../src/host/catalog.ts';
import {
  StaleLayoutRevisionError,
  type LayoutDb,
  type LayoutDbSnapshot,
} from '../../src/host/layout-db.ts';
import {
  createHomeCardsService,
  type HomeLayoutSnapshot,
  type InvestHomeCardsService,
} from '../../src/host/registry.ts';
import { createLayoutDataset } from '../../src/host/layout-dataset.ts';

/** 两种语言同文的测试文案。 */
function text(value: string): LocalizedText {
  return { zh: value, en: value };
}

const SEED: readonly HomeCardSeed[] = [
  {
    local: 'a',
    name: text('a'),
    description: text('a'),
    defaultOrder: 1,
    defaultSpan: 2,
    provider: 'acme',
  },
  {
    local: 'b',
    name: text('b'),
    description: text('b'),
    defaultOrder: 2,
    defaultSpan: 1,
    provider: 'acme',
  },
];

function registration(local: string, overrides: { defaultSpan?: 1 | 2 } = {}) {
  return { local, name: text(local), description: text(local), ...overrides };
}

/** 一个可控的假 DB:内存行 + 同一条 CAS 判据,不碰文件(emit 判据不该依赖 sqlite 时序)。 */
function fakeDb(options: {
  readonly cards?: readonly LayoutRow[];
  readonly defaults?: (board: 'discover' | 'hotboard') => readonly LayoutRow[];
} = {}): { db: LayoutDb; rows(): readonly LayoutRow[] } {
  let state: LayoutDbSnapshot = {
    revision: 0,
    persisted: false,
    status: 'ready',
    cards: [...(options.cards ?? [])],
  };
  const listeners = new Set<(board: 'discover' | 'hotboard') => void>();
  const notify = (): void => {
    for (const listener of [...listeners]) listener('discover');
  };
  const snapshot = (): LayoutDbSnapshot => ({ ...state, cards: [...state.cards] });

  const db: LayoutDb = {
    async read() {
      return snapshot();
    },
    async write(input) {
      if (input.baseRevision !== undefined && input.baseRevision !== state.revision) {
        throw new StaleLayoutRevisionError(state.revision);
      }
      state = {
        revision: state.revision + 1,
        persisted: true,
        status: 'ready',
        cards: input.cards.map((row) => ({ ...row })),
      };
      notify();
      return snapshot();
    },
    async reset(baseRevision) {
      if (baseRevision !== undefined && baseRevision !== state.revision) {
        throw new StaleLayoutRevisionError(state.revision);
      }
      state = {
        revision: state.revision + 1,
        persisted: true,
        status: 'ready',
        cards: (options.defaults?.('discover') ?? []).map((row) => ({ ...row })),
      };
      notify();
      return snapshot();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose() {
      listeners.clear();
    },
  };

  return { db, rows: () => [...state.cards] };
}

function makeService(options: { readonly cards?: readonly LayoutRow[] } = {}): {
  service: InvestHomeCardsService;
  registry: HomeCardRegistry;
  register: (local: string, overrides?: { defaultSpan?: 1 | 2 }) => void;
} {
  const registry = createHomeCardRegistry({ seed: SEED, warn: () => {} });
  const fake = fakeDb({
    ...(options.cards === undefined ? {} : { cards: options.cards }),
    defaults: (board: 'discover' | 'hotboard') => registry.defaults(board),
  });
  const datasets = (): readonly DatasetInfo[] => [];
  const service = createHomeCardsService({ db: fake.db, registry, datasets, warn: () => {} });
  const register = (local: string, overrides: { defaultSpan?: 1 | 2 } = {}) => {
    service.register({ fiber: { name: 'acme' } }, registration(local, overrides));
  };
  return { service, registry, register };
}

/** 订阅上下文:控制 dataset 不需要出站,只给形状齐全的替身。 */
function context(signal = new AbortController().signal): DatasetSubscribeContext {
  return {
    params: {},
    port: { fetchJson: async () => ({ status: 200, body: {} }) },
    signal,
    minIntervalMs: 0,
  };
}

describe('控制面身份与读', () => {
  it('declares a control dataset with zero floor and no cache', () => {
    const { service } = makeService();
    const provider = createLayoutDataset(service);

    expect(provider).toMatchObject({
      id: 'dsh-invest-home:layout',
      plugin: 'dsh-invest-home',
      control: true,
      minIntervalMs: 0,
      cacheTtlMs: 0,
    });
    expect(provider.title.zh.length).toBeGreaterThan(0);
    expect(provider.title.en.length).toBeGreaterThan(0);
    expect(provider.subscribe).toBeTypeOf('function');
  });

  it('reads the same snapshot the service exposes, appending missing cards', async () => {
    const { service } = makeService({ cards: [{ local: 'a', enabled: false, span: 1 }] });
    const provider = createLayoutDataset(service);

    const payload = await provider.read(context());
    expect(payload).toEqual(await service.readLayout());
    expect((payload as HomeLayoutSnapshot).cards.map((one) => one.local)).toEqual(['a', 'b']);
  });
});

describe('订阅', () => {
  it('emits the current snapshot immediately on subscribe', async () => {
    const { service } = makeService();
    const provider = createLayoutDataset(service);
    const frames: unknown[] = [];

    const sub = provider.subscribe!(context(), (data) => frames.push(data));
    expect(sub.stop).toBeTypeOf('function');

    await vi.waitFor(() => expect(frames).toHaveLength(1));
    expect(frames[0]).toEqual(await service.readLayout());
    sub.stop();
  });

  it('pushes a new snapshot after every write', async () => {
    const { service } = makeService();
    const provider = createLayoutDataset(service);
    const frames: HomeLayoutSnapshot[] = [];

    const sub = provider.subscribe!(context(), (data) => frames.push(data as HomeLayoutSnapshot));
    await vi.waitFor(() => expect(frames).toHaveLength(1));

    await service.setLayout({ baseRevision: 0, order: ['b', 'a'] });
    await vi.waitFor(() => expect(frames.length).toBeGreaterThan(1));

    expect(frames.at(-1)).toMatchObject({ revision: 1, persisted: true, status: 'ready' });
    expect(frames.at(-1)?.cards.map((one) => one.local)).toEqual(['b', 'a']);
    sub.stop();
  });

  it('pushes when a registration changes the catalog without a db write', async () => {
    const { service, register } = makeService();
    const provider = createLayoutDataset(service);
    const frames: HomeLayoutSnapshot[] = [];

    const sub = provider.subscribe!(context(), (data) => frames.push(data as HomeLayoutSnapshot));
    await vi.waitFor(() => expect(frames).toHaveLength(1));

    register('c', { defaultSpan: 2 });
    await vi.waitFor(() => expect(frames.length).toBeGreaterThan(1));

    expect(frames.at(-1)?.catalog.map((one) => one.local)).toEqual(['a', 'b', 'c']);
    expect(frames.at(-1)?.revision).toBe(0);
    sub.stop();
  });

  it('keeps subscribers independent and stops pushing after stop()', async () => {
    const { service } = makeService();
    const provider = createLayoutDataset(service);
    const first: unknown[] = [];
    const second: unknown[] = [];

    const a = provider.subscribe!(context(), (data) => first.push(data));
    const b = provider.subscribe!(context(), (data) => second.push(data));
    await vi.waitFor(() => {
      expect(first).toHaveLength(1);
      expect(second).toHaveLength(1);
    });

    a.stop();
    a.stop();
    await service.setLayout({ order: ['a', 'b'] });
    // 另一个订阅者收到这次写,说明通知与读取都跑完了;被停掉的那个一帧都不该再多。
    await vi.waitFor(() => expect(second.length).toBeGreaterThan(1));
    expect(first).toHaveLength(1);
    b.stop();
  });

  it('stops on the abort signal', async () => {
    const { service } = makeService();
    const provider = createLayoutDataset(service);
    const frames: unknown[] = [];
    const live: unknown[] = [];
    const controller = new AbortController();

    // 另留一条不 abort 的订阅:它收到写,才能证明这次写的推送确实跑过。
    provider.subscribe!(context(), (data) => live.push(data));
    provider.subscribe!(context(controller.signal), (data) => frames.push(data));
    await vi.waitFor(() => {
      expect(live).toHaveLength(1);
      expect(frames).toHaveLength(1);
    });

    controller.abort();
    await service.setLayout({ order: ['a', 'b'] });
    await vi.waitFor(() => expect(live.length).toBeGreaterThan(1));
    expect(frames).toHaveLength(1);
  });

  it('never polls: no frame arrives while nothing changes', async () => {
    // 假定时器必须在 subscribe 之前装:装晚了,实现里真开的定时器就不会被 fake 到,
    // 这个用例会假绿。
    vi.useFakeTimers();
    try {
      const { service } = makeService();
      const provider = createLayoutDataset(service);
      const frames: unknown[] = [];
      const sub = provider.subscribe!(context(), (data) => frames.push(data));
      await vi.waitFor(() => expect(frames).toHaveLength(1));

      await vi.advanceTimersByTimeAsync(60_000);
      expect(frames).toHaveLength(1);
      sub.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops the initial emit when stopped before the read resolves', async () => {
    const { service } = makeService();
    const provider = createLayoutDataset(service);
    const frames: unknown[] = [];

    const sub = provider.subscribe!(context(), (data) => frames.push(data));
    sub.stop();
    // 反例没有「可等的正值」:让出一轮宏任务,足够读过完整条 promise 链。
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(frames).toHaveLength(0);
  });
});
