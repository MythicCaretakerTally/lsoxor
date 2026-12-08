/** 卡片服务：补行、local 排列、selected 补丁、CAS 与订阅隔离。 */

import { describe, expect, it, vi } from 'vitest';
import type { DatasetInfo, LocalizedText, SceneInfo } from 'dsh-invest';
import type { HomeCardEntry, HomeCardRegistration, HomeCardSeed, LayoutRow } from '../../src/shared/cards.ts';
import { createHomeCardRegistry, type HomeCardRegistry } from '../../src/host/catalog.ts';
import { createLayoutDb, StaleLayoutRevisionError, type LayoutDb, type LayoutDbSnapshot } from '../../src/host/layout-db.ts';
import { createHomeCardsService, type HomeLayoutPatch } from '../../src/host/registry.ts';
import { fullCardId } from '../../src/shared/card-id.ts';

function text(value: string): LocalizedText {
  return { zh: value, en: value };
}

const SEED: readonly HomeCardSeed[] = [
  { local: 'a', name: text('a'), description: text('a'), defaultOrder: 1, defaultSpan: 2, provider: 'acme' },
  { local: 'b', name: text('b'), description: text('b'), defaultOrder: 2, defaultSpan: 1, provider: 'acme', dataset: { id: 'acme:b' } },
];

function entry(owner: string, local: string, overrides: Partial<HomeCardRegistration> = {}): HomeCardEntry {
  return { id: fullCardId(owner, local), owner, local, name: text(local), description: text(local), ...overrides };
}

function dataset(id: string): DatasetInfo {
  return { id, title: text(id), control: false, minIntervalMs: 5000, current: 1, versions: [1], schemas: 'opaque', hasSubscribe: false };
}

interface FakeDb {
  readonly db: LayoutDb;
  rows(): readonly LayoutRow[];
  revision(): number;
  writes(): number;
}

function fakeDb(options: {
  readonly cards?: readonly LayoutRow[];
  readonly revision?: number;
  readonly persisted?: boolean;
  readonly status?: 'ready' | 'unavailable';
  readonly detail?: string;
  readonly defaults?: (board: 'discover' | 'hotboard') => readonly LayoutRow[];
} = {}): FakeDb {
  let state: LayoutDbSnapshot = {
    revision: options.revision ?? 0,
    persisted: options.persisted ?? false,
    status: options.status ?? 'ready',
    cards: [...(options.cards ?? [])],
    ...(options.detail === undefined ? {} : { detail: options.detail }),
  };
  let writeCount = 0;
  const listeners = new Set<(board: 'discover' | 'hotboard') => void>();
  const notify = (): void => { for (const listener of [...listeners]) listener('discover'); };
  const snapshot = (): LayoutDbSnapshot => ({ ...state, cards: [...state.cards] });
  const db: LayoutDb = {
    async read() { return snapshot(); },
    async write(input) {
      if (input.baseRevision !== undefined && input.baseRevision !== state.revision) {
        throw new StaleLayoutRevisionError(state.revision);
      }
      state = { revision: state.revision + 1, persisted: true, status: 'ready', cards: input.cards.map((row) => ({ ...row })) };
      writeCount += 1;
      notify();
      return snapshot();
    },
    async reset(baseRevision) {
      if (baseRevision !== undefined && baseRevision !== state.revision) {
        throw new StaleLayoutRevisionError(state.revision);
      }
      state = { revision: state.revision + 1, persisted: true, status: 'ready', cards: (options.defaults?.('discover') ?? []).map((row) => ({ ...row })) };
      writeCount += 1;
      notify();
      return snapshot();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    dispose() { listeners.clear(); },
  };
  return { db, rows: () => [...state.cards], revision: () => state.revision, writes: () => writeCount };
}

function makeService(options: {
  readonly cards?: readonly LayoutRow[];
  readonly revision?: number;
  readonly persisted?: boolean;
  readonly status?: 'ready' | 'unavailable';
  readonly detail?: string;
  readonly datasets?: readonly DatasetInfo[];
  readonly scenes?: readonly SceneInfo[];
  readonly warn?: (message: string) => void;
} = {}) {
  const registry = createHomeCardRegistry({ seed: SEED, warn: () => {} });
  const fake = fakeDb({
    ...(options.cards === undefined ? {} : { cards: options.cards }),
    ...(options.revision === undefined ? {} : { revision: options.revision }),
    ...(options.persisted === undefined ? {} : { persisted: options.persisted }),
    ...(options.status === undefined ? {} : { status: options.status }),
    ...(options.detail === undefined ? {} : { detail: options.detail }),
    defaults: (board: 'discover' | 'hotboard') => registry.defaults(board),
  });
  const service = createHomeCardsService({
    db: fake.db,
    registry,
    datasets: () => options.datasets ?? [],
    scenes: () => options.scenes ?? [],
    ...(options.warn === undefined ? {} : { warn: options.warn }),
  });
  const register = (owner: string, local: string, overrides: Partial<HomeCardRegistration> = {}) =>
    service.register({ fiber: { name: owner } }, entry(owner, local, overrides));
  return { service, registry, fake, register };
}

describe('读路径', () => {
  it('returns local rows plus joined catalog views', async () => {
    const { service, register } = makeService({ datasets: [dataset('acme:b')] });
    register('acme', 'a');
    register('acme', 'b', { dataset: { id: 'acme:b' } });
    const snapshot = await service.readLayout();
    expect(snapshot).toMatchObject({ revision: 0, persisted: false, status: 'ready' });
    expect(snapshot.cards).toEqual([
      { local: 'a', selected: 'acme:a', enabled: true, span: 2 },
      { local: 'b', selected: 'acme:b', enabled: true, span: 1 },
    ]);
    expect(snapshot.catalog.map((one) => one.local)).toEqual(['a', 'b']);
    expect(snapshot.catalog[1]).toMatchObject({ available: true, enabled: true, position: 1, span: 1 });
  });

  it('passes scenes into the projection', async () => {
    const { service, register } = makeService({
      datasets: [dataset('sina:global')],
      scenes: [{ id: 'market:global', version: 1, title: text('global'), candidates: ['sina:global'], minIntervalMs: 30_000 }],
    });
    register('acme', 'b', { dataset: { id: 'sina:global', scene: 'market:global' } });
    const snapshot = await service.readLayout();
    expect(snapshot.catalog.find((one) => one.local === 'b')).toMatchObject({
      available: true,
      resolved: { id: 'market:global', via: 'scene' },
      minIntervalMs: 30_000,
    });
  });

  it('appends missing locals without writing', async () => {
    const { service, fake, register } = makeService({
      cards: [{ local: 'a', selected: 'acme:a', enabled: false, span: 1 }],
      persisted: true,
      revision: 4,
    });
    const first = await service.readLayout();
    expect(first.cards.map((one) => one.local)).toEqual(['a', 'b']);
    register('acme', 'c', { defaultSpan: 2 });
    const second = await service.readLayout();
    expect(second.cards.at(-1)).toMatchObject({ local: 'c', enabled: true, span: 2 });
    expect(fake.revision()).toBe(4);
    expect(fake.writes()).toBe(0);
  });

  it('keeps residual locals but skips them in the catalog', async () => {
    const { service } = makeService({
      cards: [
        { local: 'a', selected: 'acme:a', enabled: true, span: 2 },
        { local: 'gone', selected: 'gone:card', enabled: true, span: 1 },
      ],
    });
    const snapshot = await service.readLayout();
    expect(snapshot.cards.map((one) => one.local)).toEqual(['a', 'gone', 'b']);
    expect(snapshot.catalog.map((one) => one.local)).toEqual(['a', 'b']);
  });
});

describe('写路径', () => {
  it('writes local order and selected patches', async () => {
    const { service, fake, register } = makeService();
    register('acme', 'a');
    register('acme', 'b');
    const snapshot = await service.setLayout({ baseRevision: 0, order: ['a', 'b'], cards: { a: { enabled: false } } });
    expect(snapshot.cards).toEqual([
      { local: 'a', selected: 'acme:a', enabled: false, span: 2 },
      { local: 'b', selected: 'acme:b', enabled: true, span: 1 },
    ]);
    expect(snapshot.catalog.map((one) => one.local)).toEqual(['a', 'b']);
    expect(fake.rows()).toEqual(snapshot.cards);
  });

  it('switches selected within the same local', async () => {
    const { service, register } = makeService();
    register('acme', 'a');
    register('other', 'a', { priority: 0 });
    const snapshot = await service.setLayout({ cards: { a: { selected: 'other:a' } } });
    expect(snapshot.cards.find((one) => one.local === 'a')?.selected).toBe('other:a');
    expect(snapshot.catalog.find((one) => one.local === 'a')?.id).toBe('other:a');
  });

  it('rejects selected from another local', async () => {
    const { service, fake, register } = makeService();
    register('acme', 'a');
    await expect(service.setLayout({ cards: { a: { selected: 'acme:b' } } }))
      .rejects.toMatchObject({ code: 'bad-args' });
    expect(fake.writes()).toBe(0);
  });

  it('does not require residual locals in order', async () => {
    const { service } = makeService({
      cards: [
        { local: 'a', selected: 'acme:a', enabled: true, span: 2 },
        { local: 'ghost', selected: 'ghost:card', enabled: false, span: 1 },
        { local: 'b', selected: 'acme:b', enabled: true, span: 1 },
      ],
    });
    const snapshot = await service.setLayout({ order: ['a', 'b'] });
    expect(snapshot.cards.map((one) => one.local)).toEqual(['a', 'b', 'ghost']);
  });

  it('rejects an order missing a catalog local or with unknown entries', async () => {
    for (const order of [['a'], ['a', 'b', 'zzz'], ['a', 'a'], ['a', 'b', 3 as unknown as string]]) {
      const { service, fake } = makeService();
      await expect(service.setLayout({ order })).rejects.toMatchObject({ code: 'bad-args' });
      expect(fake.writes()).toBe(0);
    }
  });

  it('rejects bad card patches before writing', async () => {
    for (const patch of [
      { cards: { zzz: {} } },
      { cards: { a: { span: 3 as unknown as 1 } } },
      { cards: { a: { enabled: 'no' as unknown as boolean } } },
      { cards: { a: 'x' as unknown as { enabled?: boolean } } },
      { baseRevision: -1 },
    ]) {
      const { service, fake } = makeService();
      await expect(service.setLayout(patch as never)).rejects.toMatchObject({ code: 'bad-args' });
      expect(fake.writes()).toBe(0);
    }
  });

  it('treats same-value patches as a no-op', async () => {
    const { service, fake, register } = makeService({
      cards: [
        { local: 'a', selected: 'acme:a', enabled: true, span: 2 },
        { local: 'b', selected: 'acme:b', enabled: true, span: 1 },
      ],
      revision: 4,
      persisted: true,
    });
    register('acme', 'a');
    register('acme', 'b');
    for (const patch of [{}, { baseRevision: 4 }, { cards: {} }, { cards: { a: {} } }, { cards: { a: { enabled: true, span: 2 } } }] as HomeLayoutPatch[]) {
      const snapshot = await service.setLayout(patch);
      expect(snapshot.revision).toBe(4);
      expect(fake.writes()).toBe(0);
    }
  });

  it('propagates stale revision', async () => {
    const { service, fake } = makeService();
    await expect(service.setLayout({ baseRevision: 5, order: ['a', 'b'] }))
      .rejects.toMatchObject({ code: 'stale-revision', revision: 0 });
    expect(fake.writes()).toBe(0);
  });

  it('resets to defaults including late registrations', async () => {
    const { service, fake, register } = makeService({
      cards: [{ local: 'b', selected: 'acme:b', enabled: false, span: 2 }],
    });
    register('acme', 'c');
    const snapshot = await service.resetLayout(0);
    expect(snapshot.cards.map((one) => one.local)).toEqual(['a', 'b', 'c']);
    expect(fake.rows()).toEqual(snapshot.cards);
  });
});

describe('订阅与投影', () => {
  it('notifies layout listeners on write and registration', async () => {
    const warn = vi.fn();
    const { service, register } = makeService({ warn });
    const healthy = vi.fn();
    service.subscribeLayout(() => { throw new Error('boom'); });
    service.subscribeLayout(healthy);
    await service.setLayout({ order: ['a', 'b'] });
    expect(healthy).toHaveBeenCalledTimes(1);
    register('acme', 'c');
    expect(healthy).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalled();
  });

  it('lists cards in default order and picks up late registrations', () => {
    const { service, register } = makeService();
    expect(service.cards().map((one) => one.local)).toEqual(['a', 'b']);
    register('acme', 'c', { defaultSpan: 2 });
    expect(service.cards().at(-1)).toMatchObject({ local: 'c', span: 2, position: 2 });
  });

  it('exposes probe features', () => {
    const { service } = makeService();
    expect(service.features).toEqual(['cards', 'layout', 'actions', 'catalog']);
  });
});
