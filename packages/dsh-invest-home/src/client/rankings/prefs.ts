// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 榜单显示偏好：只存「隐藏了哪些类目/榜」，默认全显示。
 *
 * 用 localStorage 而不是宿主库：它只影响本机这一份界面，丢失的代价只是重新显示，
 * 不需要迁移与冲突合并。
 *
 * @module dsh-invest-home/client/rankings/prefs
 */

import type { RankingCategory } from './read.ts';

/** 榜单显示偏好。 */
export interface RankingDisplayPrefs {
  readonly hiddenCategories: readonly string[];
  readonly hiddenRankings: readonly string[];
}

/** 缺省：全部显示。 */
export const EMPTY_RANKING_PREFS: RankingDisplayPrefs = Object.freeze({
  hiddenCategories: [],
  hiddenRankings: [],
});

const STORAGE_KEY = 'dsh-invest-home:rankings:display:v1';

function stringsOf(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item === 'string' && item !== '') seen.add(item);
  }
  return [...seen];
}

function parse(value: string | null): RankingDisplayPrefs {
  if (value === null || value === '') return EMPTY_RANKING_PREFS;
  try {
    const record = JSON.parse(value) as unknown;
    if (typeof record !== 'object' || record === null || Array.isArray(record)) return EMPTY_RANKING_PREFS;
    const data = record as Record<string, unknown>;
    return {
      hiddenCategories: stringsOf(data['hiddenCategories']),
      hiddenRankings: stringsOf(data['hiddenRankings']),
    };
  } catch {
    return EMPTY_RANKING_PREFS;
  }
}

function storage(): Storage | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.localStorage;
  } catch {
    return undefined;
  }
}

/** 读偏好；localStorage 不可用/内容坏了都按全显示。 */
export function readRankingDisplayPrefs(): RankingDisplayPrefs {
  try {
    return parse(storage()?.getItem(STORAGE_KEY) ?? null);
  } catch {
    return EMPTY_RANKING_PREFS;
  }
}

/** 写偏好；失败静默（下次打开回到全显示，不阻塞界面）。 */
export function writeRankingDisplayPrefs(prefs: RankingDisplayPrefs): void {
  try {
    storage()?.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // localStorage 被禁用：偏好只在本次会话内生效。
  }
}

/** 在列表里切换一个 id。 */
export function toggleId(list: readonly string[], id: string): readonly string[] {
  return list.includes(id) ? list.filter((one) => one !== id) : [...list, id];
}

/** 过滤掉被隐藏的类目/榜；没有剩余榜的类目整组隐藏。 */
export function visibleRankingCategories(
  categories: readonly RankingCategory[],
  prefs: RankingDisplayPrefs,
): readonly RankingCategory[] {
  const hiddenCategories = new Set(prefs.hiddenCategories);
  const hiddenRankings = new Set(prefs.hiddenRankings);
  const visible: RankingCategory[] = [];
  for (const category of categories) {
    if (hiddenCategories.has(category.id)) continue;
    const rankings = category.rankings.filter((one) => !hiddenRankings.has(one.entry.id));
    if (rankings.length === 0) continue;
    visible.push({ ...category, rankings });
  }
  return visible;
}
