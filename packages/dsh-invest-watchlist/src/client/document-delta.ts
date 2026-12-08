/**
 * 把自选文档增量套到当前文档上。
 *
 * 只做纯数据合并：基准 revision 对不上时返回 undefined，由 store 回整份读取。
 * items/groups 按 id upsert/remove,view 整体替换。
 *
 * @module dsh-invest-watchlist/client/document-delta
 */

import type { WatchlistDocument, WatchlistDocumentDelta } from 'dsh-invest/client/service';

/**
 * 应用一份增量。
 * @param document - 当前文档。
 * @param delta - 增量帧。
 * @returns 合并后的文档；基准不匹配时 undefined。
 */
export function applyWatchlistDelta(
  document: WatchlistDocument,
  delta: WatchlistDocumentDelta,
): WatchlistDocument | undefined {
  if (document.revision !== delta.baseRevision) return undefined;
  const items = mergeItems(document.items, delta.items);
  const groups = mergeGroups(document.groups, delta.groups);
  return {
    ...document,
    items,
    groups,
    ...(delta.view === undefined ? {} : { view: delta.view }),
  };
}

function mergeItems(
  current: WatchlistDocument['items'],
  delta: NonNullable<WatchlistDocumentDelta['items']> | undefined,
): WatchlistDocument['items'] {
  if (delta === undefined) return current;
  const remove = new Set(delta.remove ?? []);
  const upsert = new Map((delta.upsert ?? []).map((item) => [item.id, item]));
  const next: WatchlistDocument['items'][number][] = [];
  for (const item of current) {
    if (remove.has(item.id)) continue;
    next.push(upsert.get(item.id) ?? item);
  }
  const existing = new Set(current.map((item) => item.id));
  for (const item of delta.upsert ?? []) {
    if (!existing.has(item.id)) next.push(item);
  }
  return next;
}

function mergeGroups(
  current: WatchlistDocument['groups'],
  delta: NonNullable<WatchlistDocumentDelta['groups']> | undefined,
): WatchlistDocument['groups'] {
  if (delta === undefined) return current;
  const remove = new Set(delta.remove ?? []);
  const upsert = new Map((delta.upsert ?? []).map((group) => [group.id, group]));
  const next: WatchlistDocument['groups'][number][] = [];
  for (const group of current) {
    if (remove.has(group.id)) continue;
    next.push(upsert.get(group.id) ?? group);
  }
  const existing = new Set(current.map((group) => group.id));
  for (const group of delta.upsert ?? []) {
    if (!existing.has(group.id)) next.push(group);
  }
  return next;
}

