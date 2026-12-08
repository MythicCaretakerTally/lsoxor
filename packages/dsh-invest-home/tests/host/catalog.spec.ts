/** 期望目录、variant 分组与默认选择的判据。 */

import { describe, expect, it, vi } from 'vitest';
import type { DatasetInfo, LocalizedText, SceneInfo } from 'dsh-invest';
import type { HomeCardEntry, HomeCardRegistration } from '../../src/shared/cards.ts';
import { HOME_CARD_SEED } from '../../src/shared/catalog.ts';
import { createHomeCardRegistry } from '../../src/host/catalog.ts';
import { fullCardId } from '../../src/shared/card-id.ts';

const EAST = 'dsh-invest-provider-eastmoney';
const TEN = 'dsh-invest-provider-tencent-finance';
const HOME = 'dsh-invest-home';

function text(value: string): LocalizedText {
  return { zh: value, en: value };
}

function dataset(id: string): DatasetInfo {
  return {
    id,
    title: text(id),
    control: false,
    minIntervalMs: 5000,
    current: 1,
    versions: [1],
    schemas: 'opaque',
    hasSubscribe: false,
  };
}

function entry(owner: string, local: string, overrides: Partial<HomeCardRegistration> = {}): HomeCardEntry {
  return {
    id: fullCardId(owner, local),
    owner,
    local,
    name: text(local),
    description: text(local),
    ...overrides,
  };
}

function seedRows() {
  return HOME_CARD_SEED.map((one) => ({
    local: one.local,
    selected: fullCardId(one.owner ?? HOME, one.local),
    enabled: true,
    span: one.defaultSpan,
  }));
}

describe('期望目录', () => {
  it('seeds the ten local slots in order with spans', () => {
    expect(HOME_CARD_SEED.map((one) => one.local)).toEqual([
      'today', 'hot-stocks', 'hot-sectors', 'limit-up', 'turnover',
      'capital-flow', 'global', 'ma', 'calendar', 'data-center',
    ]);
    expect(HOME_CARD_SEED.map((one) => one.defaultSpan)).toEqual([2, 1, 1, 1, 1, 1, 1, 2, 1, 1]);
  });

  it('keeps locals unique and providers complete plugin names', () => {
    expect(new Set(HOME_CARD_SEED.map((one) => one.local)).size).toBe(HOME_CARD_SEED.length);
    for (const card of HOME_CARD_SEED) {
      expect(card.local).toMatch(/^[a-z][a-z0-9-]*$/);
      expect(card.provider).toMatch(/^dsh-invest-/);
      expect(card.name.zh.length).toBeGreaterThan(0);
      expect(card.name.en.length).toBeGreaterThan(0);
    }
  });

  it('points the global seed at sina and its scene', () => {
    const card = HOME_CARD_SEED.find((one) => one.local === 'global');
    expect(card?.provider).toBe(TEN);
    expect(card?.dataset).toEqual({ id: 'sina:global', scene: 'market:global' });
  });

  it('leaves only the static data-center card without a dataset', () => {
    expect(HOME_CARD_SEED.filter((one) => one.dataset === undefined).map((one) => one.local))
      .toEqual(['data-center']);
  });
});

describe('可用性', () => {
  it('marks an unregistered seed as no-provider', () => {
    const registry = createHomeCardRegistry({ warn: () => {} });
    const view = registry.views('discover', seedRows(), []).find((one) => one.local === 'hot-stocks');
    expect(view).toMatchObject({
      id: `${HOME}:hot-stocks`,
      available: false,
      reason: 'no-provider',
      provider: EAST,
      enabled: true,
      position: 1,
      span: 1,
    });
  });

  it('goes dataset-missing until the dataset is registered', () => {
    const registry = createHomeCardRegistry({ warn: () => {} });
    registry.register(entry(HOME, 'hot-stocks', { dataset: { id: 'eastmoney:hot-stocks' } }));
    const find = (datasets: readonly DatasetInfo[]) =>
      registry.views('discover', seedRows(), datasets).find((one) => one.local === 'hot-stocks');
    expect(find([])).toMatchObject({ available: false, reason: 'dataset-missing' });
    expect(find([dataset('eastmoney:hot-stocks')])).toMatchObject({ available: true });
  });

  it('treats a static card as available immediately', () => {
    const registry = createHomeCardRegistry({ warn: () => {} });
    registry.register(entry(EAST, 'data-center'));
    const view = registry.views('discover', seedRows(), []).find((one) => one.local === 'data-center');
    expect(view).toMatchObject({ available: true });
    expect(view?.resolved).toBeUndefined();
  });

  it('carries the effective interval of the selected dataset', () => {
    const registry = createHomeCardRegistry({ warn: () => {} });
    registry.register(entry(HOME, 'calendar', { dataset: { id: 'eastmoney:calendar' } }));
    const view = registry
      .views('discover', seedRows(), [{ ...dataset('eastmoney:calendar'), minIntervalMs: 60_000 }])
      .find((one) => one.local === 'calendar');
    expect(view).toMatchObject({ available: true, minIntervalMs: 60_000 });
  });
});

describe('场景解析', () => {
  function scene(id: string, candidates: readonly string[], minIntervalMs = 30_000): SceneInfo {
    return { id, version: 1, title: text(id), candidates, minIntervalMs };
  }

  it('prefers a scene with candidates', () => {
    const registry = createHomeCardRegistry({ warn: () => {} });
    registry.register(entry(TEN, 'global', { dataset: { id: 'sina:global', scene: 'market:global' } }));
    const view = registry.views('discover', seedRows(), [], [scene('market:global', ['sina:global'])])
      .find((one) => one.local === 'global');
    expect(view).toMatchObject({
      available: true,
      resolved: { id: 'market:global', via: 'scene' },
      minIntervalMs: 30_000,
    });
  });

  it('seed 里的卡片在场景在册时优先走场景', () => {
    const registry = createHomeCardRegistry({ warn: () => {} });
    for (const seed of HOME_CARD_SEED) {
      if (seed.dataset === undefined) continue;
      registry.register(entry(seed.provider, seed.local, { dataset: seed.dataset }));
    }
    const homeScenes = HOME_CARD_SEED
      .map((seed) => seed.dataset?.scene)
      .filter((sceneId): sceneId is string => sceneId !== undefined && sceneId.startsWith('home:'));
    const scenes = homeScenes.map((sceneId) => scene(sceneId, ['demo:any']));
    const datasets = [dataset('demo:any'), ...HOME_CARD_SEED
      .map((seed) => seed.dataset?.id)
      .filter((id): id is string => id !== undefined)
      .map((id) => dataset(id))];
    const views = registry.views('discover', seedRows(), datasets, scenes);
    for (const seed of HOME_CARD_SEED) {
      const sceneId = seed.dataset?.scene;
      if (sceneId === undefined || !sceneId.startsWith('home:')) continue;
      expect(views.find((one) => one.local === seed.local)?.resolved)
        .toEqual({ id: sceneId, params: seed.dataset?.params, via: 'scene' });
    }
  });

  it('falls back to the dataset when the scene has no candidates', () => {
    const registry = createHomeCardRegistry({ warn: () => {} });
    registry.register(entry(TEN, 'global', { dataset: { id: 'sina:global', scene: 'market:global' } }));
    const view = registry
      .views('discover', seedRows(), [dataset('sina:global')], [scene('market:global', [])])
      .find((one) => one.local === 'global');
    expect(view).toMatchObject({ available: true, resolved: { id: 'sina:global', via: 'dataset' } });
  });

  it('is unavailable when neither scene nor dataset exists', () => {
    const registry = createHomeCardRegistry({ warn: () => {} });
    registry.register(entry(HOME, 'global', { dataset: { id: 'sina:global', scene: 'market:global' } }));
    const view = registry.views('discover', seedRows(), []).find((one) => one.local === 'global');
    expect(view).toMatchObject({ available: false, reason: 'dataset-missing' });
    expect(view?.resolved).toBeUndefined();
  });
});

describe('variant 组', () => {
  it('groups same local from different owners into one row', () => {
    const registry = createHomeCardRegistry({ warn: () => {} });
    registry.register(entry(HOME, 'global', { dataset: { id: 'sina:global' } }));
    registry.register(entry(EAST, 'global', { dataset: { id: 'eastmoney:global' } }));
    const rows = registry.defaults('discover');
    expect(rows.filter((one) => one.local === 'global')).toHaveLength(1);
    const view = registry.views('discover', rows, [dataset('sina:global'), dataset('eastmoney:global')])
      .find((one) => one.local === 'global');
    expect(view?.variants.map((one) => one.id)).toEqual([
      `${HOME}:global`, `${EAST}:global`,
    ]);
    // seed 的归属插件优先。
    expect(view?.id).toBe(`${HOME}:global`);
  });

  it('honors default, then priority, then owner order', () => {
    const registry = createHomeCardRegistry({ warn: () => {} });
    registry.register(entry(HOME, 'hot-stocks', { default: true }));
    registry.register(entry(TEN, 'hot-stocks', { priority: 9 }));
    expect(registry.defaults('discover').find((one) => one.local === 'hot-stocks')?.selected)
      .toBe(`${HOME}:hot-stocks`);
  });

  it('uses row.selected and falls back to an available variant', () => {
    const registry = createHomeCardRegistry({ warn: () => {} });
    registry.register(entry(HOME, 'global', { dataset: { id: 'sina:global' } }));
    registry.register(entry(EAST, 'global', { dataset: { id: 'eastmoney:global' } }));
    const rows = seedRows().map((one) => one.local === 'global'
      ? { ...one, selected: `${EAST}:global` }
      : one);
    const view = registry.views('discover', rows, [dataset('eastmoney:global')])
      .find((one) => one.local === 'global');
    expect(view?.id).toBe(`${EAST}:global`);
    expect(view?.variants.find((one) => one.id === `${HOME}:global`)?.available).toBe(false);
  });

  it('rejects duplicate full ids but allows same local', () => {
    const registry = createHomeCardRegistry({ warn: () => {} });
    registry.register(entry(EAST, 'hot-stocks'));
    expect(() => registry.register(entry(EAST, 'hot-stocks'))).toThrow(/hot-stocks/);
    expect(() => registry.register(entry(TEN, 'hot-stocks'))).not.toThrow();
  });

  it('rejects two defaults on the same local', () => {
    const registry = createHomeCardRegistry({ warn: () => {} });
    registry.register(entry(EAST, 'hot-stocks', { default: true }));
    expect(() => registry.register(entry(TEN, 'hot-stocks', { default: true }))).toThrow(/default/);
  });
});

describe('合并与布局', () => {
  it('lets a registration override seed metadata and appends a new local', () => {
    const registry = createHomeCardRegistry({ warn: () => {} });
    registry.register(entry(EAST, 'hot-stocks', {
      name: { zh: '自有标题', en: 'Own title' },
      description: { zh: '自有描述', en: 'Own description' },
      dataset: { id: 'acme:other', params: { limit: 5 } },
    }));
    registry.register(entry(EAST, 'new-card'));
    expect(registry.defaults('discover').slice(0, 3).map((one) => one.local))
      .toEqual(['today', 'hot-stocks', 'hot-sectors']);
    expect(registry.defaults('discover').at(-1)?.local).toBe('new-card');
    const view = registry.views('discover', [...seedRows(), { local: 'new-card', enabled: true, span: 2 }], [])
      .find((one) => one.local === 'hot-stocks');
    expect(view).toMatchObject({
      name: { zh: '自有标题', en: 'Own title' },
      dataset: { id: 'acme:other', params: { limit: 5 } },
    });
  });

  it('inherits seed params only when the dataset id stays the same', () => {
    const registry = createHomeCardRegistry({ warn: () => {} });
    registry.register(entry(EAST, 'hot-stocks', { dataset: { id: 'eastmoney:hot-stocks' } }));
    expect(registry.views('discover', seedRows(), []).find((one) => one.local === 'hot-stocks')?.dataset)
      .toEqual({ id: 'eastmoney:hot-stocks', scene: 'home:hot-stocks', params: { limit: 20 } });
  });

  it('keeps layout order and skips unknown locals', () => {
    const registry = createHomeCardRegistry({ warn: () => {} });
    const views = registry.views('discover', [
      { local: 'limit-up', enabled: false, span: 2 },
      { local: 'unknown', selected: 'x:unknown', enabled: true, span: 1 },
      { local: 'hot-stocks', enabled: true, span: 1 },
    ], []);
    expect(views.map((one) => one.local)).toEqual(['limit-up', 'hot-stocks']);
    expect(views.map((one) => one.position)).toEqual([0, 2]);
    expect(views[0]).toMatchObject({ enabled: false, reason: 'no-provider', span: 2 });
  });

  it('only removes the registration its disposer owns', () => {
    const registry = createHomeCardRegistry({ warn: () => {} });
    const layout = [{ local: 'card', selected: 'acme:card', enabled: true, span: 1 as const }];
    const first = registry.register(entry('acme', 'card'));
    first();
    registry.register(entry('acme', 'card', { name: { zh: '第二版', en: 'second' } }));
    first();
    expect(registry.views('discover', layout, []).find((one) => one.local === 'card')?.name.zh).toBe('第二版');
  });

  it('isolates a throwing subscriber and drops subscriptions on dispose', () => {
    const warn = vi.fn();
    const registry = createHomeCardRegistry({ warn });
    const healthy = vi.fn();
    registry.subscribe(() => { throw new Error('boom'); });
    registry.subscribe(healthy);
    expect(() => registry.register(entry('acme', 'card'))).not.toThrow();
    expect(healthy).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalled();
    registry.dispose();
    expect(registry.views('discover', [{ local: 'card', enabled: true, span: 1 }], [])).toEqual([]);
  });
});
