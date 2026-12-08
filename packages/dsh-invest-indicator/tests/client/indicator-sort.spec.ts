// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 视图顺序与分组内排序。
 */

import { describe, expect, it } from 'vitest';
import { filterPickerEntries, groupPickerEntries } from '../../src/client/picker/catalog.ts';
import type { LibraryEntry, PickerEntry } from '../../src/client/picker/types.ts';

function script(id: string, updatedAt: string, favoritedAt?: string): LibraryEntry {
  return {
    kind: 'script', source: 'my', id, sourceId: 's1', sourceSlug: 'my', sourceName: '我的',
    externalKey: id, title: id, nameZh: id, family: 'trend', overlay: true, description: '',
    descriptionZh: '', descriptionEn: '', version: '1.0.0', sourceHash: 'a'.repeat(64), updatedAt,
    ...(favoritedAt === undefined ? {} : { favorite: true, favoritedAt }), plots: [], presentCount: 0,
  };
}

const rows: PickerEntry[] = [script('old', '2026-01-01'), script('new', '2026-02-01')];

describe('视图顺序', () => {
  it('我的按更新时间倒序，排序下拉不改', () => {
    expect(filterPickerEntries(rows, { tab: 'mine', query: '', families: new Set(), sort: 'title' }).map((one) => one.id))
      .toEqual(['new', 'old']);
  });

  it('收藏按收藏时间倒序', () => {
    const favs = [script('a', '2026-01-01', '2026-02-01'), script('b', '2026-02-01', '2026-03-01')];
    expect(filterPickerEntries(favs, { tab: 'favorites', query: '', families: new Set() }).map((one) => one.id))
      .toEqual(['b', 'a']);
  });

  it('全部的分组沿用最近更新排序', () => {
    const official = rows.map((one) => ({ ...(one as LibraryEntry), source: 'official' as const, sourceSlug: 'official' }));
    const groups = groupPickerEntries(official, undefined, 'updated');
    expect(groups[0]?.rows.map((one) => one.id)).toEqual(['new', 'old']);
  });
});
