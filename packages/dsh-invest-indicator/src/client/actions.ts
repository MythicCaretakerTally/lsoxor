// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 图表页的 Agent 动作：搜索、列图、打开、添加、移除、收藏。
 *
 * 动作由包注册成 `ChartAgentActionContribution`；核心在图表页把它们投影进
 * `investActions`，执行时把当前页的 `ChartApi` 交给这里。
 *
 * @module dsh-invest-indicator/client/actions
 */

import type { ChartAgentActionContribution, IndicatorHandleView } from 'dsh-invest/client/service';
import { displayTitle, filterPickerEntries, libraryEntries, nativeEntries } from './picker/catalog.ts';
import { favoriteIndicator, fetchIndicatorSource, fetchLibrary, IndicatorApiError } from './picker/library.ts';
import { openIndicatorPicker } from './picker/open.ts';
import type { IndicatorFamily, IndicatorTab } from './picker/types.ts';

/** 带失败码的错误。 */
function coded(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

/** 参数对象。 */
function objectOf(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw coded('bad-args', '参数必须是对象');
  return value as Record<string, unknown>;
}

/** 字符串参数。 */
function textOf(value: unknown, key: string): string {
  if (typeof value !== 'string' || value.trim() === '') throw coded('bad-args', `${key} 必填`);
  return value.trim();
}

/** 可选字符串；给了但类型不对就拒绝。 */
function optionalText(value: unknown, key: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw coded('bad-args', `${key} 必须是字符串`);
  return value;
}

/** 分页整数。 */
function integerOf(value: unknown, key: string, fallback: number, min: number, max: number): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw coded('bad-args', `${key} 必须是 ${min}..${max} 的整数`);
  }
  return value;
}

/** 分类枚举。 */
const FAMILIES: readonly IndicatorFamily[] = ['trend', 'channel', 'momentum', 'volatility', 'volume', 'statistics', 'cycle', 'other'];

/** 视图枚举。 */
const TABS: readonly IndicatorTab[] = ['onChart', 'popular', 'mine', 'favorites', 'all'];

/** 当前图上的 handle 视图。 */
function handleView(handle: IndicatorHandleView, overlay: boolean): Record<string, unknown> {
  return {
    handleId: handle.id,
    source: handle.nativeType === undefined ? 'script' : 'native',
    ...(handle.nativeType === undefined ? {} : { type: handle.nativeType }),
    title: handle.title,
    overlay,
    visible: handle.visible,
    inputs: handle.inputs,
  };
}

/** 把库错误折成动作错误。 */
function libraryError(reason: unknown): Error {
  if (reason instanceof IndicatorApiError) {
    return coded('data-unavailable', reason.message);
  }
  return coded('data-unavailable', reason instanceof Error ? reason.message : String(reason));
}

/** 造 6 条图表动作。 */
export function indicatorChartActions(): ChartAgentActionContribution[] {
  const search: ChartAgentActionContribution = {
    id: 'dsh-invest-indicator:agent-search',
    name: 'chart.indicator_search',
    title: '按关键词 / 分类 / 来源 / 排序分页搜索指标，并带当前图是否已启用',
    args: {
      type: 'object',
      properties: {
        q: { type: 'string' },
        categories: { type: 'array', items: { type: 'string', enum: [...FAMILIES] }, maxItems: 8 },
        source: { type: 'string', enum: ['all', 'native', 'library'] },
        sort: { type: 'string', enum: ['relevance', 'title', 'updated'] },
        offset: { type: 'integer', minimum: 0 },
        limit: { type: 'integer', minimum: 1, maximum: 100 },
        ids: { type: 'array', items: { type: 'string' }, maxItems: 100 },
      },
    },
    class: 'headless',
    idempotency: 'pure',
    autoOpen: 'chart',
    timeoutMs: 15000,
    returns: { type: 'object' },
    errors: ['bad-args', 'client-unavailable', 'ui-not-ready', 'data-unavailable'],
    async run(args, api) {
      const value = objectOf(args);
      const q = optionalText(value['q'], 'q') ?? '';
      const source = value['source'] === undefined ? 'all' : value['source'];
      if (source !== 'all' && source !== 'native' && source !== 'library') throw coded('bad-args', 'source 不合法');
      const sortValue = value['sort'] === undefined ? 'relevance' : value['sort'];
      if (sortValue !== 'relevance' && sortValue !== 'title' && sortValue !== 'updated') throw coded('bad-args', 'sort 不合法');
      const sort = sortValue as 'relevance' | 'title' | 'updated';
      const offset = integerOf(value['offset'], 'offset', 0, 0, Number.MAX_SAFE_INTEGER);
      const limit = integerOf(value['limit'], 'limit', 50, 1, 100);
      const categories = value['categories'] === undefined ? [] : value['categories'];
      if (!Array.isArray(categories) || categories.length > 8 || categories.some((one) => typeof one !== 'string' || !FAMILIES.includes(one as IndicatorFamily))) {
        throw coded('bad-args', 'categories 不合法');
      }
      const ids = value['ids'] === undefined ? undefined : value['ids'];
      if (ids !== undefined && (!Array.isArray(ids) || ids.length > 100 || ids.some((one) => typeof one !== 'string' || one.trim() === ''))) {
        throw coded('bad-args', 'ids 不合法');
      }
      const idList = ids === undefined ? undefined : ids.map((one) => one.trim());
      const handles = api.indicators.handles();
      const metas = await api.indicators.native().catch((reason: unknown) => { throw libraryError(reason); });
      const native = source === 'library' && idList === undefined ? [] : nativeEntries(metas, handles);
      const nativeFiltered = filterPickerEntries(native, {
        tab: 'all', query: q, families: new Set(categories as IndicatorFamily[]), sort: sort === 'updated' ? 'updated' : 'title',
      });
      const nativeById = idList === undefined
        ? nativeFiltered
        : nativeFiltered.filter((entry) => idList.includes(entry.id));
      let libraryPage: Awaited<ReturnType<typeof fetchLibrary>> | undefined;
      const uuidIds = idList?.filter((id) => !id.startsWith('native:')) ?? [];
      if ((source !== 'native' && (idList === undefined || uuidIds.length > 0)) || (idList !== undefined && uuidIds.length > 0)) {
        try {
          libraryPage = await fetchLibrary({
            ...(q.trim() === '' ? {} : { q }),
            ...(categories.length === 0 ? {} : { categories: categories as IndicatorFamily[] }),
            scope: 'all',
            ...(idList === undefined ? { offset, limit } : { ids: uuidIds, limit: 100 }),
            ...(sort === 'relevance' ? {} : { sort }),
            lang: api.locale,
          });
        } catch (reason) {
          throw libraryError(reason);
        }
      }
      const library = libraryPage === undefined ? [] : libraryEntries(libraryPage.items, handles);
      const libraryItems = idList === undefined ? library : library.filter((entry) => idList.includes(entry.id));
      const items = idList === undefined
        ? [
          ...(offset === 0 ? nativeById : []),
          ...libraryItems,
        ]
        : [...nativeById, ...libraryItems].sort((left, right) => (idList.indexOf(left.id) - idList.indexOf(right.id)));
      const totalNative = idList === undefined ? nativeFiltered.length : nativeById.length;
      const totalLibrary = libraryPage?.total ?? 0;
      return {
        items: items.map((entry) => (entry.kind === 'native'
          ? {
            id: entry.id,
            source: 'native',
            type: entry.type,
            title: displayTitle(entry, api.locale),
            nameZh: entry.title,
            family: entry.family,
            overlay: entry.overlay,
            present: entry.presentCount > 0,
          }
          : {
            id: entry.id,
            source: 'library',
            ownership: entry.source,
            key: entry.externalKey,
            title: displayTitle(entry, api.locale),
            nameZh: entry.nameZh,
            family: entry.family,
            overlay: entry.overlay,
            description: entry.description,
            version: entry.version,
            present: entry.presentCount > 0,
          })),
        total: totalNative + totalLibrary,
        totalNative,
        totalLibrary,
        hasMore: idList === undefined && (libraryPage?.hasMore === true),
        ...(idList === undefined && libraryPage?.nextOffset !== undefined ? { nextOffset: libraryPage.nextOffset } : {}),
      };
    },
  };

  const list: ChartAgentActionContribution = {
    id: 'dsh-invest-indicator:agent-list',
    name: 'chart.indicator_list',
    title: '列出当前图表上的原生与脚本指标实例',
    args: { type: 'object' },
    class: 'headless',
    idempotency: 'pure',
    autoOpen: 'chart',
    timeoutMs: 15000,
    returns: { type: 'object' },
    errors: ['client-unavailable', 'ui-not-ready'],
    async run(_args, api) {
      const handles = api.indicators.handles();
      const metas = await api.indicators.native();
      const overlay = new Map(nativeEntries(metas, handles).map((entry) => [entry.type, entry.overlay]));
      return {
        chart: api.symbol,
        count: handles.length,
        items: handles.map((handle) => handleView(handle, handle.nativeType === undefined ? true : (overlay.get(handle.nativeType) ?? true))),
      };
    },
  };

  const open: ChartAgentActionContribution = {
    id: 'dsh-invest-indicator:agent-open',
    name: 'chart.indicator_open',
    title: '打开指标选择器（默认热门）',
    args: { type: 'object', properties: { tab: { type: 'string', enum: [...TABS] }, q: { type: 'string' } } },
    class: 'display',
    idempotency: 'pure',
    autoOpen: 'chart',
    timeoutMs: 15000,
    returns: { type: 'object' },
    errors: ['bad-args', 'client-unavailable', 'ui-not-ready'],
    async run(args, api) {
      const value = objectOf(args);
      const tab = value['tab'] === undefined ? 'popular' : value['tab'];
      if (typeof tab !== 'string' || !TABS.includes(tab as IndicatorTab)) throw coded('bad-args', 'tab 不合法');
      const query = optionalText(value['q'], 'q');
      openIndicatorPicker(api, { tab: tab as IndicatorTab, ...(query === undefined ? {} : { query }) });
      return { opened: true, tab };
    },
  };

  const add: ChartAgentActionContribution = {
    id: 'dsh-invest-indicator:agent-add',
    name: 'chart.indicator_add',
    title: '把一条指标加到当前图表（原生 type 或指标库 UUID）',
    args: {
      type: 'object', required: ['id'],
      properties: { id: { type: 'string' }, inputs: { type: 'object' } },
    },
    class: 'display',
    idempotency: 'mutable',
    autoOpen: 'chart',
    timeoutMs: 15000,
    returns: { type: 'object' },
    errors: ['bad-args', 'client-unavailable', 'already-present', 'data-unavailable', 'ui-not-ready'],
    async run(args, api) {
      const value = objectOf(args);
      const id = textOf(value['id'], 'id');
      const inputs = value['inputs'] === undefined ? undefined : objectOf(value['inputs']);
      const handles = api.indicators.handles();
      let title = id;
      let handleId: string;
      if (id.startsWith('native:')) {
        const type = id.slice('native:'.length);
        const meta = (await api.indicators.native()).find((entry) => entry.type === type);
        if (meta === undefined) throw coded('bad-args', `未知原生指标 ${type}`);
        if (meta.present && meta.multiInstance !== true) throw coded('already-present', '这个指标只允许一个实例');
        title = meta.title;
        handleId = await api.indicators.add({ kind: 'native', type, ...(inputs === undefined ? {} : { inputs }) });
      } else {
        if (handles.some((handle) => handle.id === id)) throw coded('already-present', '这个脚本已经在图上');
        let source: Awaited<ReturnType<typeof fetchIndicatorSource>>;
        try {
          source = await fetchIndicatorSource(id);
        } catch (reason) {
          throw libraryError(reason);
        }
        title = api.locale === 'en' ? (source.title || source.nameZh) : (source.nameZh || source.title);
        handleId = await api.indicators.add({
          kind: 'script', id, title, script: source.source,
          source: { sourceId: source.sourceId, sourceSlug: source.sourceSlug, sourceHash: source.sourceHash },
        });
      }
      return { added: true, handleId, title, count: api.indicators.handles().length };
    },
  };

  const remove: ChartAgentActionContribution = {
    id: 'dsh-invest-indicator:agent-remove',
    name: 'chart.indicator_remove',
    title: '按 handle id 移除当前图表上的一个指标实例',
    args: { type: 'object', required: ['handleId'], properties: { handleId: { type: 'string' } } },
    class: 'display',
    idempotency: 'mutable',
    autoOpen: 'chart',
    timeoutMs: 15000,
    returns: { type: 'object' },
    errors: ['bad-args', 'client-unavailable', 'not-found', 'ui-not-ready'],
    async run(args, api) {
      const value = objectOf(args);
      const handleId = textOf(value['handleId'], 'handleId');
      if (!api.indicators.handles().some((handle) => handle.id === handleId)) throw coded('not-found', '这个 handle 不在图上');
      api.indicators.remove(handleId);
      return { removed: true, handleId, count: api.indicators.handles().length };
    },
  };

  const favorite: ChartAgentActionContribution = {
    id: 'dsh-invest-indicator:agent-favorite',
    name: 'chart.indicator_favorite',
    title: '收藏 / 取消收藏一条指标（不改图表）',
    args: {
      type: 'object', required: ['id', 'favorite'],
      properties: { id: { type: 'string' }, favorite: { type: 'boolean' } },
    },
    class: 'headless',
    idempotency: 'pure',
    autoOpen: 'chart',
    timeoutMs: 15000,
    returns: { type: 'object' },
    errors: ['bad-args', 'not-found', 'client-unavailable'],
    async run(args, _api) {
      const value = objectOf(args);
      const id = textOf(value['id'], 'id');
      if (typeof value['favorite'] !== 'boolean') throw coded('bad-args', 'favorite 必须是布尔值');
      try {
        await favoriteIndicator(id, value['favorite']);
      } catch (reason) {
        if (reason instanceof IndicatorApiError && reason.status === 404) throw coded('not-found', '指标不存在');
        throw coded('client-unavailable', reason instanceof Error ? reason.message : String(reason));
      }
      return { id, favorite: value['favorite'] };
    },
  };

  return [search, list, open, add, remove, favorite];
}
