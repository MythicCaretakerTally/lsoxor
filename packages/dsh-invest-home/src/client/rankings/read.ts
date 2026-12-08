// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 读榜单席位账本：校验描述符、按类目分组、按 id 遮蔽、排序。
 *
 * 描述符来自注册组件的 `.ranking`，不是 slot options —— 宿主只保留 options 的
 * key/id/order/label/priority。
 *
 * @module dsh-invest-home/client/rankings/read
 */

import type { LocalizedText } from 'dsh-invest';
import { RANKING_CATEGORIES } from '../../shared/rankings.ts';
import { asRecord } from '../services.ts';
import type { HomeRankingView } from '../../shared/rankings.ts';
import type {
  RankingColumn,
  RankingEntry,
  RankingPanelComponent,
} from './types.ts';

/** 一条已注册的榜。 */
export interface RankingContribution {
  readonly entry: RankingEntry;
  readonly component: RankingPanelComponent;
  readonly priority: number;
  /** 全局注册序号；同 order 时按它保持注册顺序。 */
  readonly seq: number;
  /** 宿主解析出的订阅身份与可用性；旧宿主没有时为 undefined。 */
  readonly view?: HomeRankingView;
}

/** 一个类目。 */
export interface RankingCategory {
  readonly id: string;
  readonly label: LocalizedText;
  readonly order: number;
  readonly rankings: readonly RankingContribution[];
}

const COLUMN_KINDS = new Set(['price', 'percent', 'money', 'integer', 'delta', 'text']);
const COLUMN_TIERS = new Set(['primary', 'secondary', 'tertiary']);

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function numberOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function labelOf(value: unknown): LocalizedText | undefined {
  const record = asRecord(value);
  const zh = textOf(record?.['zh']);
  const en = textOf(record?.['en']);
  return zh === undefined || en === undefined ? undefined : { zh, en };
}

function columnsOf(value: unknown): RankingColumn[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const columns: RankingColumn[] = [];
  for (const item of value) {
    const record = asRecord(item);
    const key = textOf(record?.['key']);
    const path = textOf(record?.['path']);
    const label = labelOf(record?.['label']);
    const kind = record?.['kind'];
    if (key === undefined || path === undefined || label === undefined
      || typeof kind !== 'string' || !COLUMN_KINDS.has(kind)) return undefined;
    const tier = record?.['tier'];
    const decimals = numberOf(record?.['decimals']);
    columns.push({
      key,
      path,
      label,
      kind: kind as RankingColumn['kind'],
      ...(decimals === undefined ? {} : { decimals }),
      ...(typeof tier === 'string' && COLUMN_TIERS.has(tier) ? { tier: tier as RankingColumn['tier'] } : {}),
      ...(record?.['tone'] === 'change' ? { tone: 'change' as const } : {}),
    });
  }
  return columns;
}

function datasetOf(value: unknown): RankingEntry['dataset'] | undefined {
  const record = asRecord(value);
  const id = textOf(record?.['id']);
  if (id === undefined) return undefined;
  const params = asRecord(record?.['params']);
  return { id, ...(params === null ? {} : { params }) };
}

function rowOf(value: unknown): RankingEntry['row'] | undefined {
  const record = asRecord(value);
  const idPath = textOf(record?.['idPath']);
  const namePath = textOf(record?.['namePath']);
  if (idPath === undefined || namePath === undefined) return undefined;
  const codePath = textOf(record?.['codePath']);
  const subtitlePath = textOf(record?.['subtitlePath']);
  return {
    idPath,
    namePath,
    ...(codePath === undefined ? {} : { codePath }),
    ...(subtitlePath === undefined ? {} : { subtitlePath }),
  };
}

function sortOf(value: unknown): RankingEntry['sort'] | undefined {
  const record = asRecord(value);
  const by = textOf(record?.['by']);
  const dir = record?.['dir'];
  return by === undefined || (dir !== 'asc' && dir !== 'desc') ? undefined : { by, dir };
}

function specOf(value: unknown): RankingEntry | undefined {
  const record = asRecord(value);
  if (record === null) return undefined;
  const id = textOf(record['id']);
  const label = labelOf(record['label']);
  const category = textOf(record['category']);
  const dataset = datasetOf(record['dataset']);
  const row = rowOf(record['row']);
  const columns = columnsOf(record['columns']);
  if (id === undefined || label === undefined || category === undefined
    || dataset === undefined || row === undefined || columns === undefined) return undefined;
  const categoryLabel = labelOf(record['categoryLabel']);
  const categoryOrder = numberOf(record['categoryOrder']);
  const itemsPath = textOf(record['itemsPath']);
  const order = numberOf(record['order']);
  const sort = sortOf(record['sort']);
  const revealSize = numberOf(record['revealSize']);
  const unavailablePath = textOf(record['unavailablePath']);
  const section = textOf(record['section']);
  const normalize = typeof record['normalize'] === 'function'
    ? record['normalize'] as NonNullable<RankingEntry['normalize']>
    : undefined;
  const instrumentOf = typeof record['instrumentOf'] === 'function'
    ? record['instrumentOf'] as NonNullable<RankingEntry['instrumentOf']>
    : undefined;
  return {
    id,
    label,
    category,
    dataset,
    row,
    columns,
    ...(order === undefined ? {} : { order }),
    ...(categoryLabel === undefined ? {} : { categoryLabel }),
    ...(categoryOrder === undefined ? {} : { categoryOrder }),
    ...(itemsPath === undefined ? {} : { itemsPath }),
    ...(sort === undefined ? {} : { sort }),
    ...(revealSize === undefined ? {} : { revealSize }),
    ...(unavailablePath === undefined ? {} : { unavailablePath }),
    ...(section === undefined ? {} : { section }),
    ...(normalize === undefined ? {} : { normalize }),
    ...(instrumentOf === undefined ? {} : { instrumentOf }),
  };
}

/** 组件上是否挂着描述符。 */
function specOnComponent(component: unknown): RankingEntry | undefined {
  if (typeof component !== 'function' && (typeof component !== 'object' || component === null)) {
    return undefined;
  }
  const raw = (component as { readonly ranking?: unknown }).ranking;
  return specOf(raw);
}

/**
 * 解析控制 dataset 的榜单目录。
 * @param value - `dsh-invest-home:rankings` 的载荷。
 * @returns id → 宿主视图。
 */
export function parseRankingViews(value: unknown): ReadonlyMap<string, HomeRankingView> {
  const views = new Map<string, HomeRankingView>();
  const record = asRecord(value);
  const entries = record?.['entries'];
  if (!Array.isArray(entries)) return views;
  for (const item of entries) {
    const row = asRecord(item);
    const id = textOf(row?.['id']);
    const category = textOf(row?.['category']);
    const label = labelOf(row?.['label']);
    const itemsPath = textOf(row?.['itemsPath']);
    const dataset = datasetOf(row?.['dataset']);
    if (id === undefined || category === undefined || label === undefined
      || itemsPath === undefined || dataset === undefined) continue;
    const order = numberOf(row?.['order']);
    const categoryLabel = labelOf(row?.['categoryLabel']);
    const categoryOrder = numberOf(row?.['categoryOrder']);
    const minIntervalMs = numberOf(row?.['minIntervalMs']);
    const resolvedRecord = asRecord(row?.['resolved']);
    const resolvedId = textOf(resolvedRecord?.['id']);
    const resolvedParams = asRecord(resolvedRecord?.['params']);
    const via = resolvedRecord?.['via'];
    const resolved = resolvedId === undefined || (via !== 'scene' && via !== 'dataset')
      ? undefined
      : {
        id: resolvedId,
        ...(resolvedParams === null ? {} : { params: resolvedParams }),
        via: via as 'scene' | 'dataset',
      };
    views.set(id, {
      id,
      category,
      label,
      itemsPath,
      dataset,
      ...(order === undefined ? {} : { order }),
      ...(categoryLabel === undefined ? {} : { categoryLabel }),
      ...(categoryOrder === undefined ? {} : { categoryOrder }),
      ...(resolved === undefined ? {} : { resolved }),
      ...(minIntervalMs === undefined ? {} : { minIntervalMs }),
      available: row?.['available'] === true,
    });
  }
  return views;
}

interface MutableCategory {
  readonly id: string;
  readonly label: LocalizedText;
  readonly order: number;
  readonly rankings: Map<string, RankingContribution>;
}

/**
 * 读账本。
 * @param entries - `slots.entries(HOME_RANKINGS_SLOT)` 的原始数组。
 * @param warn - 诊断出口。
 * @returns 已分组、去重、排好序的类目。
 */
export function readRankingCategories(
  entries: readonly unknown[],
  views: ReadonlyMap<string, HomeRankingView> = new Map(),
  warn: (message: string) => void = () => undefined,
): readonly RankingCategory[] {
  const categories = new Map<string, MutableCategory>();
  let seq = 0;
  for (const entry of entries) {
    const record = asRecord(entry);
    const options = asRecord(record?.['options']);
    const component = record?.['component'];
    const spec = specOnComponent(component);
    if (spec === undefined) {
      warn('榜单条目缺少 component.ranking 描述符，已跳过。');
      seq += 1;
      continue;
    }
    const optionId = textOf(options?.['id']);
    if (optionId !== undefined && optionId !== spec.id) {
      warn(`榜单条目 id 不一致（options ${optionId} / 描述符 ${spec.id}），已跳过。`);
      seq += 1;
      continue;
    }
    const view = views.get(spec.id);
    if (view !== undefined && !view.available) {
      seq += 1;
      continue;
    }
    const categoryId = view?.category ?? spec.category;
    const seed = RANKING_CATEGORIES.find((one) => one.id === categoryId);
    const label = seed?.label ?? view?.categoryLabel ?? spec.categoryLabel;
    const order = seed?.order ?? view?.categoryOrder ?? spec.categoryOrder;
    if (label === undefined || order === undefined) {
      warn(`榜单 '${spec.id}' 的类目 '${categoryId}' 缺少 categoryLabel/categoryOrder，已跳过。`);
      seq += 1;
      continue;
    }
    const priority = numberOf(options?.['priority']) ?? 0;
    let category = categories.get(categoryId);
    if (category === undefined) {
      category = { id: categoryId, label, order, rankings: new Map() };
      categories.set(categoryId, category);
    }
    const existing = category.rankings.get(spec.id);
    if (existing === undefined || priority < existing.priority) {
      category.rankings.set(spec.id, {
        entry: spec,
        component: component as RankingPanelComponent,
        priority,
        seq,
        ...(view === undefined ? {} : { view }),
      });
    }
    seq += 1;
  }
  return [...categories.values()]
    .sort((left, right) => left.order - right.order || left.label.zh.localeCompare(right.label.zh))
    .map((category) => ({
      id: category.id,
      label: category.label,
      order: category.order,
      rankings: [...category.rankings.values()].sort((left, right) =>
        (left.entry.order ?? 0) - (right.entry.order ?? 0) || left.seq - right.seq),
    }));
}
