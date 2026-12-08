// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 指标库目录：合并、热门顺序、来源分组与 HTTP 客户端。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  POPULAR_NATIVE_TYPES, POPULAR_OFFICIAL_REFS, displayTitle, filterPickerEntries,
  groupPickerEntries, libraryEntries, nativeEntries, popularOrder,
} from '../../src/client/picker/catalog.ts';
import { fetchLibrary } from '../../src/client/picker/library.ts';
import type { LibraryEntry, NativeEntry } from '../../src/client/picker/types.ts';
import type { NativeIndicatorMeta } from 'dsh-invest/client/service';

const metas: readonly NativeIndicatorMeta[] = POPULAR_NATIVE_TYPES.map((type) => ({
  type, title: type, supported: true, present: false, ...(type === 'moving-average' ? { multiInstance: true } : {}),
}));

function script(id: string, source: 'official' | 'thirdparty', nameZh: string, family: LibraryEntry['family'] = 'trend'): Omit<LibraryEntry, 'presentCount' | 'kind'> {
  return {
    source,
    id,
    sourceId: source === 'official' ? 'src-official' : 'src-third',
    sourceSlug: source === 'official' ? 'dsh-invest-official-indicators' : 'acme-indicators',
    sourceName: source === 'official' ? '官方指标库' : 'Acme 指标库',
    externalKey: id,
    title: `${nameZh} EN`,
    nameZh,
    family,
    overlay: true,
    description: `${nameZh}说明`,
    descriptionZh: `${nameZh}说明`,
    descriptionEn: `${nameZh} description`,
    version: '1.0.0',
    sourceHash: 'a'.repeat(64),
    updatedAt: '2026-12-12T00:00:00Z',
    plots: [{ id: 'main', title: { zh: '主', en: 'Main' } }],
  };
}

afterEach(() => { vi.unstubAllGlobals(); });

describe('指标库目录', () => {
  it('热门是 6 条原生 + 4 条官方，顺序固定且缺失跳过', () => {
    const natives = nativeEntries(metas, []);
    const refs = POPULAR_OFFICIAL_REFS.map((ref, index) => script(
      `official-${index}`, 'official', `官方 ${index}`,
    )).map((entry, index) => ({
      ...entry,
      sourceSlug: POPULAR_OFFICIAL_REFS[index]!.sourceSlug,
      externalKey: POPULAR_OFFICIAL_REFS[index]!.externalKey,
    }));
    const rows = popularOrder([...natives, ...libraryEntries(refs, [])]);
    expect(rows.slice(0, 6).map((row) => row.kind === 'native' ? row.type : '')).toEqual(POPULAR_NATIVE_TYPES);
    expect(rows.slice(6).every((row) => row.kind === 'script')).toBe(true);
    expect(rows).toHaveLength(10);
  });

  it('全部按内置 / 官方 / 第三方分组，来源选中后平铺', () => {
    const natives = nativeEntries(metas, []);
    const scripts = libraryEntries([
      script('official-1', 'official', '官方指标'),
      script('third-1', 'thirdparty', '第三方指标'),
    ], []);
    const groups = groupPickerEntries([...natives, ...scripts]);
    expect(groups.map((group) => group.source)).toEqual(['native', 'official', 'thirdparty']);
    expect(groups[1]?.rows).toHaveLength(1);
    const flat = filterPickerEntries([...natives, ...scripts], {
      tab: 'all', query: '', families: new Set(), sourceId: 'src-third',
    });
    expect(flat).toHaveLength(1);
    expect(groupPickerEntries(flat, 'src-third')).toHaveLength(1);
    expect(groupPickerEntries(flat, 'src-third')[0]?.rows).toHaveLength(1);
  });

  it('分类取并集，搜索命中中文名、英文名与说明', () => {
    const scripts = libraryEntries([
      script('official-1', 'official', '赫尔均线', 'trend'),
      script('official-2', 'official', '卡尔曼滤波', 'statistics'),
    ], []);
    expect(filterPickerEntries(scripts, {
      tab: 'all', query: '', families: new Set(['trend', 'statistics']),
    })).toHaveLength(2);
    expect(filterPickerEntries(scripts, {
      tab: 'all', query: '卡尔曼', families: new Set(),
    })).toHaveLength(1);
    expect(filterPickerEntries(scripts, {
      tab: 'all', query: '赫尔均线 EN', families: new Set(),
    })).toHaveLength(1);
    expect(filterPickerEntries(scripts, {
      tab: 'all', query: '说明', families: new Set(),
    })).toHaveLength(2);
    expect(displayTitle(scripts[0]!, 'zh')).toBe('赫尔均线');
    expect(displayTitle(scripts[0]!, 'en')).toBe('赫尔均线 EN');
  });

  it('脚本实例按 handle id 标记，允许同一脚本多实例', () => {
    const entries = libraryEntries([script('uuid-1', 'official', '指标')], [
      { id: 'uuid-1', title: 'one', visible: true, inputs: {} },
      { id: 'uuid-2', title: 'two', visible: true, inputs: {} },
    ]);
    expect(entries[0]?.presentCount).toBe(1);
  });

  it('HTTP 客户端拼出 refs / 分类 / 分页并收窄条目', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      expect(url).toContain('/dsh-invest-indicator/search?');
      expect(url).toContain('refs=dsh-invest-official-indicators%3Afilters%2Fkalman');
      expect(url).toContain('category=trend');
      return new Response(JSON.stringify({
        ok: true,
        total: 1,
        offset: 0,
        limit: 50,
        hasMore: false,
        items: [{
          id: 'uuid-1', sourceId: 'src-1', sourceSlug: 'dsh-invest-official-indicators',
          sourceName: '官方指标库', externalKey: 'filters/kalman', ownership: 'official',
          title: 'Kalman Filter', nameZh: '卡尔曼滤波', family: 'trend', overlay: true,
          description: '自适应平滑滤波', descriptionZh: '自适应平滑滤波', descriptionEn: 'Adaptive',
          origin: 'mihakralj', license: 'MIT', version: '1.0.0', sourceHash: 'a'.repeat(64),
          updatedAt: '2026-12-12T00:00:00Z', plots: [{ id: 'k', title: { zh: 'K', en: 'K' } }],
        }],
      }), { headers: { 'content-type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetchMock);
    const page = await fetchLibrary({
      categories: ['trend'],
      refs: ['dsh-invest-official-indicators:filters/kalman'],
      limit: 50,
    });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(page.total).toBe(1);
    expect(page.items[0]?.nameZh).toBe('卡尔曼滤波');
    expect(page.items[0]?.plots[0]?.id).toBe('k');
  });
});
