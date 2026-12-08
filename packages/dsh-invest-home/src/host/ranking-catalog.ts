// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 榜单的宿主目录：内置目录 + 下游注册，按 dataset/场景投影出实际订阅身份。
 *
 * 与卡片的 `HomeCardRegistry` 同一条分工：宿主决定「这条榜现在从哪读、能不能读」，
 * 浏览器只拿到的 `resolved` 去订阅，不自己猜场景。
 *
 * @module dsh-invest-home/host/ranking-catalog
 */

import type { DatasetInfo, SceneInfo } from 'dsh-invest';
import type {
  HomeRankingRegistration,
  HomeRankingResolved,
  HomeRankingSeed,
  HomeRankingView,
  RankingDatasetRef,
} from '../shared/rankings.ts';
import { HOME_RANKING_SEED, RANKING_CATEGORIES } from '../shared/rankings.ts';

/** 目录面。 */
export interface HomeRankingCatalog {
  register(entry: HomeRankingRegistration): () => void;
  views(datasets: readonly DatasetInfo[], scenes: readonly SceneInfo[]): readonly HomeRankingView[];
  subscribe(listener: () => void): () => void;
  dispose(): void;
}

/** 造目录的选项。 */
export interface CreateHomeRankingCatalogOptions {
  readonly seed?: readonly HomeRankingSeed[];
  readonly warn?: (message: string) => void;
}

/** 榜单宿主服务。 */
export interface InvestHomeRankingsService {
  register(entry: HomeRankingRegistration): () => void;
  views(): readonly HomeRankingView[];
  subscribe(listener: () => void): () => void;
  readonly features: readonly string[];
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function mergeDataset(
  seeded: RankingDatasetRef,
  registered: RankingDatasetRef,
): RankingDatasetRef {
  const sameId = seeded.id === registered.id;
  const params = registered.params ?? (sameId ? seeded.params : undefined);
  const scene = registered.scene ?? (sameId ? seeded.scene : undefined);
  const sceneParams = registered.sceneParams ?? (sameId ? seeded.sceneParams : undefined);
  return {
    id: registered.id,
    ...(params === undefined ? {} : { params }),
    ...(scene === undefined ? {} : { scene }),
    ...(sceneParams === undefined ? {} : { sceneParams }),
  };
}

function merge(
  seeded: HomeRankingSeed | undefined,
  registered: HomeRankingRegistration | undefined,
): HomeRankingRegistration | undefined {
  if (seeded === undefined) return registered;
  const base: HomeRankingRegistration = {
    id: seeded.id,
    category: seeded.category,
    label: seeded.label,
    order: seeded.order,
    itemsPath: seeded.itemsPath,
    dataset: seeded.dataset,
    ...(seeded.provider === undefined ? {} : { provider: seeded.provider }),
  };
  if (registered === undefined) return base;
  return {
    ...base,
    ...registered,
    order: registered.order ?? base.order,
    ...(registered.categoryLabel === undefined && base.categoryLabel !== undefined
      ? { categoryLabel: base.categoryLabel }
      : {}),
    ...(registered.categoryOrder === undefined && base.categoryOrder !== undefined
      ? { categoryOrder: base.categoryOrder }
      : {}),
    dataset: mergeDataset(base.dataset, registered.dataset),
  };
}

function resolveOf(
  wanted: RankingDatasetRef,
  datasets: ReadonlyMap<string, DatasetInfo>,
  scenes: ReadonlyMap<string, SceneInfo>,
): HomeRankingResolved | undefined {
  const scene = wanted.scene === undefined ? undefined : scenes.get(wanted.scene);
  const params = wanted.sceneParams ?? wanted.params;
  if (scene !== undefined && scene.candidates.some((source) => datasets.has(source))) {
    return { id: scene.id, ...(params === undefined ? {} : { params }), via: 'scene' };
  }
  if (datasets.has(wanted.id)) {
    return { id: wanted.id, ...(wanted.params === undefined ? {} : { params: wanted.params }), via: 'dataset' };
  }
  return undefined;
}

/**
 * 造榜单目录。
 * @param options - 内置目录与诊断出口。
 * @returns 目录。
 */
export function createHomeRankingCatalog(options: CreateHomeRankingCatalogOptions = {}): HomeRankingCatalog {
  const seed = options.seed ?? HOME_RANKING_SEED;
  const warn = options.warn ?? (() => {});
  const seedById = new Map(seed.map((one) => [one.id, one]));
  const registrations = new Map<string, HomeRankingRegistration>();
  const listeners = new Set<() => void>();
  let disposed = false;

  const notify = (): void => {
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (error) {
        warn(`home rankings: 订阅者抛错,已隔离(${describeError(error)})`);
      }
    }
  };

  return {
    register(entry) {
      if (disposed) throw new Error('home rankings: 目录已释放');
      if (registrations.has(entry.id)) {
        throw new Error(`home rankings: id '${entry.id}' 已经注册过了`);
      }
      registrations.set(entry.id, entry);
      notify();
      return () => {
        if (registrations.get(entry.id) !== entry) return;
        registrations.delete(entry.id);
        notify();
      };
    },

    views(datasets, scenes) {
      const datasetById = new Map(datasets.map((one) => [one.id, one]));
      const sceneById = new Map(scenes.map((one) => [one.id, one]));
      const views: HomeRankingView[] = [];
      const ids = new Set<string>();
      for (const seeded of seed) {
        ids.add(seeded.id);
        const entry = merge(seeded, registrations.get(seeded.id));
        if (entry === undefined) continue;
        const resolved = resolveOf(entry.dataset, datasetById, sceneById);
        const minIntervalMs = resolved === undefined
          ? undefined
          : resolved.via === 'scene'
            ? sceneById.get(resolved.id)?.minIntervalMs
            : datasetById.get(resolved.id)?.minIntervalMs;
        views.push({
          ...entry,
          available: resolved !== undefined,
          ...(resolved === undefined ? {} : { resolved }),
          ...(minIntervalMs === undefined ? {} : { minIntervalMs }),
        });
      }
      for (const entry of registrations.values()) {
        if (ids.has(entry.id)) continue;
        const resolved = resolveOf(entry.dataset, datasetById, sceneById);
        const minIntervalMs = resolved === undefined
          ? undefined
          : resolved.via === 'scene'
            ? sceneById.get(resolved.id)?.minIntervalMs
            : datasetById.get(resolved.id)?.minIntervalMs;
        views.push({
          ...entry,
          order: entry.order ?? 0,
          available: resolved !== undefined,
          ...(resolved === undefined ? {} : { resolved }),
          ...(minIntervalMs === undefined ? {} : { minIntervalMs }),
        });
      }
      return views;
    },

    subscribe(listener) {
      if (disposed) return () => {};
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },

    dispose() {
      disposed = true;
      listeners.clear();
      registrations.clear();
    },
  };
}

/** 类目 id → 种子；未知类目返回 undefined。 */
export function rankingCategoryOf(id: string) {
  return RANKING_CATEGORIES.find((one) => one.id === id);
}

/**
 * 造宿主服务。
 * @param options - 目录与实时投影。
 * @returns 服务。
 */
export function createHomeRankingsService(options: {
  readonly catalog: HomeRankingCatalog;
  readonly datasets: () => readonly DatasetInfo[];
  readonly scenes: () => readonly SceneInfo[];
  readonly warn?: (message: string) => void;
}): InvestHomeRankingsService {
  return {
    register: (entry) => options.catalog.register(entry),
    views: () => options.catalog.views(options.datasets(), options.scenes()),
    subscribe: (listener) => options.catalog.subscribe(listener),
    features: ['rankings'],
  };
}
