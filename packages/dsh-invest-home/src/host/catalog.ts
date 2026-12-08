/**
 * 宿主侧的卡片注册表:seed（期望槽位）与插件注册（按完整卡 id）合并成 joined 视图。
 *
 * 同 local 允许多个插件注册，形成 variant 组；布局行只存 local + 选中的 full id。
 * 可用性每次现算，插件卸载后下一次 `views()` 回到占位。
 *
 * @module dsh-invest-home/host/catalog
 */

import type { DatasetInfo, LocalizedText, SceneInfo } from 'dsh-invest';
import type {
  HomeCardDatasetRef,
  HomeCardEntry,
  HomeCardRegistration,
  HomeCardResolved,
  HomeCardSeed,
  HomeCardVariant,
  HomeCardView,
  LayoutRow,
} from '../shared/cards.ts';
import type { HomeBoard } from '../shared/boards.ts';
import { DEFAULT_HOME_BOARD } from '../shared/boards.ts';
import { HOME_CARD_SEED, seedOwnerOf } from '../shared/catalog.ts';
import { CardIdError, fullCardId, isCardLocal } from '../shared/card-id.ts';

/** 造注册表的选项。 */
export interface CreateHomeCardRegistryOptions {
  /** 期望目录;缺省 {@link HOME_CARD_SEED}。测试与将来的多套目录可覆盖。 */
  readonly seed?: readonly HomeCardSeed[];
  /** 订阅者抛错的诊断出口;缺省静默(不写 `console`)。 */
  readonly warn?: (message: string) => void;
}

/** 宿主卡片注册表。`views()` 与 `defaults()` 都是纯查询,不改变状态。 */
export interface HomeCardRegistry {
  /** 注册一个已解析 owner 的条目；同 full id 只能注册一次。 */
  register(entry: HomeCardEntry): () => void;
  /** 把某个面的布局行拼成 joined 视图,顺序与布局行一致。 */
  views(
    board: HomeBoard,
    layout: readonly LayoutRow[],
    datasets: readonly DatasetInfo[],
    scenes?: readonly SceneInfo[],
  ): readonly HomeCardView[];
  /** 某个面的默认布局行:seed 顺序 + 新 local(注册顺序追加)。 */
  defaults(board: HomeBoard): readonly LayoutRow[];
  /** 订阅注册表变化;参数是变动的那一面(释放时 `undefined` = 全部)。 */
  subscribe(listener: (board?: HomeBoard) => void): () => void;
  /** 释放全部注册与订阅;之后不再接受注册。可重复调用。 */
  dispose(): void;
}

/** 一张 seed/注册属于哪个面(缺省发现页)。 */
function boardOf(card: { readonly board?: HomeBoard }): HomeBoard {
  return card.board ?? DEFAULT_HOME_BOARD;
}

/** 本地化文本：ownerLabel 缺省用完整插件名。 */
function ownerLabelOf(owner: string, label: LocalizedText | undefined): LocalizedText {
  return label ?? { zh: owner, en: owner };
}

/** 合并 seed 与注册；返回带 owner/id 的条目（name/description 一定有值）。 */
function mergeEntry(seed: HomeCardSeed | undefined, entry: HomeCardEntry): MergedEntry {
  if (seed === undefined) {
    return {
      ...entry,
      name: entry.name ?? { zh: entry.local, en: entry.local },
      description: entry.description ?? { zh: entry.local, en: entry.local },
    };
  }
  const dataset = mergeDataset(seed.dataset, entry.dataset);
  const source = entry.source ?? seed.source;
  return {
    ...entry,
    name: entry.name ?? seed.name,
    description: entry.description ?? seed.description,
    board: entry.board ?? boardOf(seed),
    ...(source === undefined ? {} : { source }),
    ...(entry.defaultOrder === undefined && seed.defaultOrder === undefined
      ? {}
      : { defaultOrder: entry.defaultOrder ?? seed.defaultOrder }),
    ...(entry.defaultSpan === undefined && seed.defaultSpan === undefined
      ? {}
      : { defaultSpan: entry.defaultSpan ?? seed.defaultSpan }),
    ...(dataset === undefined ? {} : { dataset }),
  };
}

/** 合并 dataset 引用;同 id 时未声明的字段回落到 seed。 */
function mergeDataset(
  seeded: HomeCardDatasetRef | undefined,
  registered: HomeCardDatasetRef | undefined,
): HomeCardDatasetRef | undefined {
  if (registered === undefined) return seeded;
  const sameId = seeded !== undefined && seeded.id === registered.id;
  const params = registered.params ?? (sameId ? seeded?.params : undefined);
  const scene = registered.scene ?? (sameId ? seeded?.scene : undefined);
  const sceneParams = registered.sceneParams ?? (sameId ? seeded?.sceneParams : undefined);
  return {
    id: registered.id,
    ...(params === undefined ? {} : { params }),
    ...(scene === undefined ? {} : { scene }),
    ...(sceneParams === undefined ? {} : { sceneParams }),
  };
}

/** 解析 dataset / scene，得到实际订阅身份。 */
function resolveOf(
  entry: HomeCardEntry,
  datasetIds: ReadonlySet<string>,
  sceneById: ReadonlyMap<string, SceneInfo>,
): HomeCardResolved | undefined {
  const wanted = entry.dataset;
  if (wanted === undefined) return undefined;
  const sceneDef = wanted.scene === undefined ? undefined : sceneById.get(wanted.scene);
  const sceneParams = wanted.sceneParams ?? wanted.params;
  if (sceneDef !== undefined && sceneDef.candidates.length > 0) {
    return {
      id: sceneDef.id,
      ...(sceneParams === undefined ? {} : { params: sceneParams }),
      via: 'scene',
    };
  }
  if (datasetIds.has(wanted.id)) {
    return {
      id: wanted.id,
      ...(wanted.params === undefined ? {} : { params: wanted.params }),
      via: 'dataset',
    };
  }
  return undefined;
}

/** 合并后的条目：标题与说明一定有值。 */
type MergedEntry = HomeCardEntry & { readonly name: LocalizedText; readonly description: LocalizedText };

/** 一个条目的可渲染状态。 */
interface Renderable {
  readonly entry: HomeCardEntry;
  readonly available: boolean;
  readonly resolved?: HomeCardResolved;
  readonly minIntervalMs?: number;
}

/** 按 variant 计算可渲染状态。 */
function renderableOf(
  entry: HomeCardEntry,
  datasetIds: ReadonlySet<string>,
  intervalById: ReadonlyMap<string, number>,
  sceneById: ReadonlyMap<string, SceneInfo>,
): Renderable {
  if (entry.dataset === undefined) return { entry, available: true };
  const resolved = resolveOf(entry, datasetIds, sceneById);
  const available = resolved !== undefined;
  if (resolved === undefined) return { entry, available };
  if (resolved.via === 'scene') {
    const scene = sceneById.get(resolved.id);
    return {
      entry,
      available,
      resolved,
      ...(scene?.minIntervalMs === undefined ? {} : { minIntervalMs: scene.minIntervalMs }),
    };
  }
  return {
    entry,
    available,
    resolved,
    ...(intervalById.get(resolved.id) === undefined ? {} : { minIntervalMs: intervalById.get(resolved.id) }),
  };
}

/** 默认选中的 variant：seed 的归属插件 → default → priority → owner 升序。 */
function defaultVariantOf(
  seed: HomeCardSeed | undefined,
  entries: readonly HomeCardEntry[],
): HomeCardEntry | undefined {
  if (entries.length === 0) return undefined;
  if (seed !== undefined) {
    const preferred = entries.find((one) => one.owner === seedOwnerOf(seed));
    if (preferred !== undefined) return preferred;
  }
  const marked = entries.find((one) => one.default === true);
  if (marked !== undefined) return marked;
  return [...entries].sort((left, right) =>
    (right.priority ?? 0) - (left.priority ?? 0) || left.owner.localeCompare(right.owner))[0];
}

/** 把异常折成一句可读文本(不 value-import 核心的 describeError)。 */
function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 造一个宿主卡片注册表。
 * @param options - 期望目录与诊断出口。
 * @returns 注册表。
 */
export function createHomeCardRegistry(options: CreateHomeCardRegistryOptions = {}): HomeCardRegistry {
  const seed = options.seed ?? HOME_CARD_SEED;
  const warn = options.warn ?? (() => {});
  for (const one of seed) {
    if (!isCardLocal(one.local)) {
      throw new CardIdError('bad-card-local', `seed 里的 local 不合法:${one.local}`);
    }
    fullCardId(one.provider, one.local);
  }
  const seedByLocal = new Map(seed.map((one) => [one.local, one]));
  /** 插入顺序 = 新 local 追加顺序。 */
  const entries = new Map<string, HomeCardEntry>();
  const listeners = new Set<(board?: HomeBoard) => void>();
  let disposed = false;

  const notify = (board?: HomeBoard): void => {
    for (const listener of [...listeners]) {
      try {
        listener(board);
      } catch (error) {
        warn(`home cards: 订阅者抛错,已隔离(${describeError(error)})`);
      }
    }
  };

  /** 某个面上某个 local 的全部 variant（注册顺序）。 */
  const variantsOf = (board: HomeBoard, local: string): HomeCardEntry[] =>
    [...entries.values()].filter((one) => boardOf(one) === board && one.local === local);

  /** 注册顺序里出现过的 local（按首次出现排序）。 */
  const localsOf = (board: HomeBoard): string[] => {
    const seen: string[] = [];
    for (const entry of entries.values()) {
      if (boardOf(entry) !== board || seen.includes(entry.local)) continue;
      seen.push(entry.local);
    }
    return seen;
  };

  return {
    register(entry) {
      if (disposed) throw new Error('home cards: 注册表已释放');
      if (entries.has(entry.id)) {
        throw new Error(`home cards: id '${entry.id}' 已经注册过了`);
      }
      if (entry.default === true) {
        const existing = variantsOf(boardOf(entry), entry.local).find((one) => one.default === true);
        if (existing !== undefined) {
          throw new Error(`home cards: local '${entry.local}' 已有 default variant '${existing.id}'`);
        }
      }
      entries.set(entry.id, entry);
      notify(boardOf(entry));
      return () => {
        if (entries.get(entry.id) !== entry) return;
        entries.delete(entry.id);
        notify(boardOf(entry));
      };
    },

    views(board, layout, datasets, scenes = []) {
      const datasetIds = new Set(datasets.map((one) => one.id));
      const intervalById = new Map(datasets.map((one) => [one.id, one.minIntervalMs]));
      const sceneById = new Map(scenes.map((one) => [one.id, one]));
      const views: HomeCardView[] = [];
      layout.forEach((row, position) => {
        const seeded = seedByLocal.get(row.local);
        const entriesForLocal = variantsOf(board, row.local);
        if (seeded === undefined && entriesForLocal.length === 0) {
          // 另一个面的行/已卸载且无 seed 的 local:跳过但保留位置。
          return;
        }
        if (seeded === undefined && entriesForLocal.length === 0) return;
        const renderables = entriesForLocal.map((entry) =>
          renderableOf(entry, datasetIds, intervalById, sceneById));
        const byId = new Map(renderables.map((one) => [one.entry.id, one]));
        const defaultEntry = defaultVariantOf(seeded, entriesForLocal);
        const selected = row.selected === undefined ? undefined : byId.get(row.selected);
        const chosen = selected?.available === true
          ? selected
          : renderables.find((one) => one.available)
            ?? (defaultEntry === undefined ? undefined : byId.get(defaultEntry.id))
            ?? selected
            ?? renderables[0];
        const chosenEntry = chosen?.entry;
        const base = chosenEntry === undefined
          ? undefined
          : mergeEntry(seeded, chosenEntry);
        const displayId = chosenEntry?.id
          ?? (seeded === undefined ? undefined : fullCardId(seedOwnerOf(seeded), seeded.local));
        if (displayId === undefined) return;
        const variants: HomeCardVariant[] = renderables.map((one) => ({
          id: one.entry.id,
          owner: one.entry.owner,
          ownerLabel: ownerLabelOf(one.entry.owner, one.entry.ownerLabel),
          name: one.entry.name ?? { zh: one.entry.local, en: one.entry.local },
          available: one.available,
        }));
        const available = chosen?.available === true;
        const reason = available
          ? undefined
          : entriesForLocal.length === 0
            ? 'no-provider' as const
            : 'dataset-missing' as const;
        const scene = chosen?.resolved?.via === 'scene'
          ? sceneById.get(chosen.resolved.id)
          : undefined;
        views.push({
          ...(base ?? {
            local: row.local,
            name: seeded?.name ?? { zh: row.local, en: row.local },
            description: seeded?.description ?? { zh: row.local, en: row.local },
            ...(seeded?.dataset === undefined ? {} : { dataset: seeded.dataset }),
            ...(seeded === undefined ? {} : { defaultOrder: seeded.defaultOrder, defaultSpan: seeded.defaultSpan }),
          }),
          id: displayId,
          local: row.local,
          variants,
          available,
          ...(reason === undefined ? {} : { reason }),
          ...(seeded === undefined ? {} : { provider: seeded.provider }),
          ...(chosen?.resolved === undefined ? {} : { resolved: chosen.resolved }),
          ...(chosen?.minIntervalMs === undefined ? {} : { minIntervalMs: chosen.minIntervalMs }),
          enabled: row.enabled,
          position,
          span: row.span,
        });
      });
      return views;
    },

    defaults(board) {
      const rows: LayoutRow[] = [];
      for (const seeded of seed) {
        if (boardOf(seeded) !== board) continue;
        const variants = variantsOf(board, seeded.local);
        const chosen = defaultVariantOf(seeded, variants);
        rows.push({
          local: seeded.local,
          ...(chosen === undefined ? {} : { selected: chosen.id }),
          enabled: true,
          span: chosen?.defaultSpan ?? seeded.defaultSpan,
        });
      }
      for (const local of localsOf(board)) {
        if (seedByLocal.has(local)) continue;
        const variants = variantsOf(board, local);
        const chosen = defaultVariantOf(undefined, variants);
        rows.push({
          local,
          ...(chosen === undefined ? {} : { selected: chosen.id }),
          enabled: true,
          span: chosen?.defaultSpan ?? 1,
        });
      }
      return rows;
    },

    subscribe(listener) {
      if (disposed) return () => {};
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      entries.clear();
      notify();
      listeners.clear();
    },
  };
}
