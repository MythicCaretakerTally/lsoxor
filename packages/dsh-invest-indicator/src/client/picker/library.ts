// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * `/dsh-invest-indicator/*` 的浏览器客户端。
 *
 * 这里只做 HTTP 与形状收窄；目录合并、分类与排序在 `catalog.ts`。接口不可用时
 * 抛可读错误，由选择器降级为只显示原生指标。
 *
 * @module dsh-invest-indicator/client/picker/library
 */

import type { IndicatorFamily, IndicatorSort, LibraryEntry, LibraryPlot } from './types.ts';
import { clearIndicatorCache, indicatorCacheKey, readPage, readSourceCache, writeIndexMeta, writeIndicatorCache, writePage, writeSourceCache } from './cache.ts';

/** 包入口注入的请求头（会话 + 工作区）。 */
let requestHeaders: () => Record<string, string> = () => ({});

/** 设置请求头来源；测试默认空。 */
export function configureIndicatorSession(headers: () => Record<string, string>): void {
  requestHeaders = headers;
}

/** 路由前缀。 */
export const INDICATOR_API = '/dsh-invest-indicator';

/** 一条指标库条目的传输形状。 */
interface WireItem {
  id?: unknown;
  sourceId?: unknown;
  sourceSlug?: unknown;
  sourceName?: unknown;
  externalKey?: unknown;
  ownership?: unknown;
  title?: unknown;
  nameZh?: unknown;
  family?: unknown;
  overlay?: unknown;
  description?: unknown;
  descriptionZh?: unknown;
  descriptionEn?: unknown;
  origin?: unknown;
  license?: unknown;
  version?: unknown;
  sourceHash?: unknown;
  updatedAt?: unknown;
  scope?: unknown;
  favorite?: unknown;
  favoritedAt?: unknown;
  plots?: unknown;
}

/** 一页指标库结果。 */
export interface LibraryPage {
  readonly revision: string;
  readonly corpusRevision: string;
  readonly total: number;
  readonly offset: number;
  readonly limit: number;
  readonly hasMore: boolean;
  readonly nextOffset?: number;
  readonly items: readonly Omit<LibraryEntry, 'presentCount' | 'kind'>[];
  readonly nativeFavoriteIds: readonly string[];
  readonly nativeFavoriteAt: Record<string, string>;
  readonly sourceTotals: Record<string, number>;
  readonly offline?: boolean;
}

/** 搜索条件。 */
export interface LibraryQuery {
  readonly q?: string;
  readonly categories?: readonly IndicatorFamily[];
  readonly sourceIds?: readonly string[];
  readonly sourceKind?: 'official' | 'thirdparty' | 'all';
  readonly scope?: 'catalog' | 'mine' | 'all';
  readonly favorite?: boolean;
  readonly sort?: IndicatorSort;
  readonly offset?: number;
  readonly limit?: number;
  readonly refs?: readonly string[];
  readonly ids?: readonly string[];
  readonly lang?: 'zh' | 'en';
}

/** 一条来源历史 revision。 */
export interface LibraryRevision {
  readonly revision: number;
  readonly version: string;
  readonly fetchedAt: string;
}

/** 一条来源。 */
export interface LibrarySource {
  readonly id: string;
  readonly slug: string;
  readonly kind: 'official' | 'thirdparty' | 'my';
  readonly url: string;
  readonly title: { readonly zh: string; readonly en: string };
  readonly version: string;
  readonly revision: number;
  readonly trusted: boolean;
  readonly fetchedAt: string;
  readonly count: number;
  readonly lastError?: string;
}

/** 源码结果。 */
export interface LibrarySourceText {
  readonly id: string;
  readonly sourceHash: string;
  readonly source: string;
  readonly plots: readonly LibraryPlot[];
  readonly sourceId: string;
  readonly sourceSlug: string;
  readonly sourceName: string;
  readonly title: string;
  readonly nameZh: string;
  readonly version: string;
  readonly origin?: string;
  readonly license?: string;
  readonly trusted: boolean;
}

/** 响应体。 */
type Wire = Record<string, unknown>;

/** 请求失败。 */
export class IndicatorApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'IndicatorApiError';
  }
}

/** 一次 JSON 请求。 */
async function call(path: string, init: RequestInit = {}): Promise<Wire> {
  let response: Response;
  try {
    response = await fetch(`${INDICATOR_API}${path}`, {
      ...init,
      signal: AbortSignal.timeout(15_000),
      headers: {
        ...requestHeaders(),
        ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
        ...init.headers,
      },
    });
  } catch (error) {
    throw new IndicatorApiError(error instanceof Error ? error.message : String(error), 0);
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new IndicatorApiError(`指标库响应不是 JSON(HTTP ${response.status})`, response.status);
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new IndicatorApiError(`指标库响应形状不符(HTTP ${response.status})`, response.status);
  }
  const object = body as Wire;
  if (!response.ok || object['ok'] === false) {
    const message = typeof object['message'] === 'string' ? object['message'] : `指标库请求失败(HTTP ${response.status})`;
    throw new IndicatorApiError(message, response.status);
  }
  return object;
}

/** 文本。 */
function textOf(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

/** 双语 plots。 */
function plotsOf(value: unknown): LibraryPlot[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (typeof entry !== 'object' || entry === null) return [];
    const object = entry as Record<string, unknown>;
    const id = textOf(object['id']);
    const title = object['title'];
    if (id === '' || typeof title !== 'object' || title === null) return [];
    const localized = title as Record<string, unknown>;
    return [{
      id,
      title: { zh: textOf(localized['zh'], id), en: textOf(localized['en'], id) },
    }];
  });
}

/** 传输条目 → 目录条目。 */
function itemOf(value: unknown): Omit<LibraryEntry, 'presentCount' | 'kind'> | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const item = value as WireItem;
  const id = textOf(item.id);
  const sourceId = textOf(item.sourceId);
  const externalKey = textOf(item.externalKey);
  const familyText = textOf(item.family);
  if (id === '' || sourceId === '' || externalKey === '' || familyText === '') return undefined;
  const family = familyText as IndicatorFamily;
  if (item.ownership !== 'official' && item.ownership !== 'thirdparty' && item.ownership !== 'user') return undefined;
  return {
    source: item.ownership === 'official' ? 'official' : item.ownership === 'user' ? 'my' : 'thirdparty',
    id,
    sourceId,
    sourceSlug: textOf(item.sourceSlug),
    sourceName: textOf(item.sourceName),
    externalKey,
    title: textOf(item.title),
    nameZh: textOf(item.nameZh, textOf(item.title)),
    family,
    overlay: item.overlay === true,
    description: textOf(item.description),
    descriptionZh: textOf(item.descriptionZh, textOf(item.description)),
    descriptionEn: textOf(item.descriptionEn),
    ...(textOf(item.origin) === '' ? {} : { origin: textOf(item.origin) }),
    ...(textOf(item.license) === '' ? {} : { license: textOf(item.license) }),
    version: textOf(item.version),
    sourceHash: textOf(item.sourceHash),
    updatedAt: textOf(item.updatedAt),
    scope: item.scope === 'workspace' ? 'workspace' as const : 'global' as const,
    favorite: item.favorite === true,
    ...(textOf(item.favoritedAt) === '' ? {} : { favoritedAt: textOf(item.favoritedAt) }),
    plots: plotsOf(item.plots),
  };
}

/** 只读一页缓存；给「先出内容再校正」用。 */
export async function readLibraryCache(query: LibraryQuery = {}): Promise<LibraryPage | undefined> {
  return readPage(indicatorCacheKey(query));
}

/** 搜索指标库。 */
export async function fetchLibrary(query: LibraryQuery = {}): Promise<LibraryPage> {
  const cacheKey = indicatorCacheKey(query);
  const cached = await readPage(cacheKey);
  const params = new URLSearchParams();
  params.set('scope', query.scope ?? 'catalog');
  if (query.favorite === true) params.set('favorite', 'true');
  if (query.q !== undefined && query.q.trim() !== '') params.set('q', query.q.trim());
  for (const category of query.categories ?? []) params.append('category', category);
  for (const sourceId of query.sourceIds ?? []) params.append('sourceId', sourceId);
  if (query.sourceKind !== undefined) params.set('sourceKind', query.sourceKind);
  if (query.sort === 'title') params.set('sort', 'title');
  else if (query.sort === 'updated') params.set('sort', 'updated');
  if (query.offset !== undefined && query.offset > 0) params.set('offset', String(query.offset));
  if (query.limit !== undefined) params.set('limit', String(query.limit));
  for (const ref of query.refs ?? []) params.append('refs', ref);
  for (const id of query.ids ?? []) params.append('ids', id);
  if (query.lang !== undefined) params.set('lang', query.lang);
  let body: Wire;
  try {
    body = await call(`/search?${params.toString()}`);
  } catch (reason) {
    if (cached !== undefined) return { ...cached, offline: true };
    throw reason;
  }
  const items = Array.isArray(body['items']) ? body['items'].flatMap((item) => {
    const mapped = itemOf(item);
    return mapped === undefined ? [] : [mapped];
  }) : [];
  const total = typeof body['total'] === 'number' ? body['total'] : items.length;
  const limit = typeof body['limit'] === 'number' ? body['limit'] : query.limit ?? 50;
  const offset = typeof body['offset'] === 'number' ? body['offset'] : query.offset ?? 0;
  const page: LibraryPage = {
    revision: textOf(body['revision']),
    corpusRevision: textOf(body['corpusRevision']),
    total,
    offset,
    limit,
    hasMore: body['hasMore'] === true,
    ...(typeof body['nextOffset'] === 'number' ? { nextOffset: body['nextOffset'] } : {}),
    items,
    nativeFavoriteIds: Array.isArray(body['nativeFavoriteIds'])
      ? body['nativeFavoriteIds'].filter((id): id is string => typeof id === 'string')
      : [],
    nativeFavoriteAt: typeof body['nativeFavoriteAt'] === 'object' && body['nativeFavoriteAt'] !== null && !Array.isArray(body['nativeFavoriteAt'])
      ? Object.fromEntries(Object.entries(body['nativeFavoriteAt'] as Record<string, unknown>)
        .filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
      : {},
    sourceTotals: typeof body['sourceTotals'] === 'object' && body['sourceTotals'] !== null && !Array.isArray(body['sourceTotals'])
      ? Object.fromEntries(Object.entries(body['sourceTotals'] as Record<string, unknown>)
        .filter((entry): entry is [string, number] => typeof entry[1] === 'number'))
      : {},
  };
  await writePage(cacheKey, page);
  await writeIndexMeta({
    revision: page.revision,
    corpusRevision: page.corpusRevision,
    updatedAt: new Date().toISOString(),
  });
  await writeIndicatorCache(page.items);
  return page;
}

/** 读取一份源码。 */
export async function fetchIndicatorSource(id: string): Promise<LibrarySourceText> {
  const cached = await readSourceCache(id);
  let body: Wire;
  try {
    body = await call(`/source?id=${encodeURIComponent(id)}`);
  } catch (reason) {
    if (cached !== undefined) return cached;
    throw reason;
  }
  const source = textOf(body['source']);
  if (source === '') throw new IndicatorApiError('指标源码为空', 200);
  const result = {
    id: textOf(body['id'], id),
    sourceHash: textOf(body['sourceHash']),
    source,
    plots: plotsOf(body['plots']),
    sourceId: textOf(body['sourceId']),
    sourceSlug: textOf(body['sourceSlug']),
    sourceName: textOf(body['sourceName']),
    title: textOf(body['title']),
    nameZh: textOf(body['nameZh']),
    version: textOf(body['version']),
    ...(textOf(body['origin']) === '' ? {} : { origin: textOf(body['origin']) }),
    ...(textOf(body['license']) === '' ? {} : { license: textOf(body['license']) }),
    trusted: body['trusted'] === true,
  };
  await writeSourceCache(id, result);
  return result;
}

/** 保存到「我的」。 */
export async function saveIndicator(input: {
  id?: string;
  title: string;
  nameZh?: string;
  family: IndicatorFamily;
  overlay: boolean;
  description?: string;
  pine: string;
  scope: 'global' | 'workspace';
}): Promise<string> {
  const body = await call('/save', { method: 'POST', body: JSON.stringify(input) });
  const id = textOf(body['id']);
  if (id === '') throw new IndicatorApiError('保存后没有返回指标 id', 200);
  clearIndicatorCache();
  return id;
}

/** 删除「我的」脚本。 */
export async function deleteIndicator(id: string): Promise<void> {
  await call('/delete', { method: 'POST', body: JSON.stringify({ id }) });
  clearIndicatorCache();
}

/** 切换收藏。 */
export async function favoriteIndicator(id: string, favorite: boolean): Promise<void> {
  await call('/favorite', { method: 'POST', body: JSON.stringify({ id, favorite }) });
  clearIndicatorCache();
}

/** 列来源。 */
export async function fetchLibraryRevisions(id: string): Promise<readonly LibraryRevision[]> {
  const body = await call(`/sources/revisions?id=${encodeURIComponent(id)}`);
  if (!Array.isArray(body['revisions'])) return [];
  return body['revisions'].flatMap((value) => {
    if (typeof value !== 'object' || value === null) return [];
    const row = value as Record<string, unknown>;
    if (typeof row['revision'] !== 'number') return [];
    return [{
      revision: row['revision'],
      version: textOf(row['version']),
      fetchedAt: textOf(row['fetchedAt']),
    }];
  });
}

/** 一条来源的更新预检。 */
export interface LibrarySourcePreview {
  readonly currentRevision: number;
  readonly revision: number;
  readonly version: string;
  readonly inserted: number;
  readonly updated: number;
  readonly removed: number;
}

/** 预检来源更新，不写数据库。 */
export async function previewLibrarySource(id: string): Promise<LibrarySourcePreview> {
  const body = await call('/sources/preview', { method: 'POST', body: JSON.stringify({ id }) });
  const preview = typeof body['preview'] === 'object' && body['preview'] !== null
    ? body['preview'] as Record<string, unknown> : {};
  return {
    currentRevision: typeof preview['currentRevision'] === 'number' ? preview['currentRevision'] : 0,
    revision: typeof preview['revision'] === 'number' ? preview['revision'] : 0,
    version: textOf(preview['version']),
    inserted: typeof preview['inserted'] === 'number' ? preview['inserted'] : 0,
    updated: typeof preview['updated'] === 'number' ? preview['updated'] : 0,
    removed: typeof preview['removed'] === 'number' ? preview['removed'] : 0,
  };
}

/** 回退到历史 revision。 */
export async function rollbackLibrarySource(id: string, revision: number): Promise<void> {
  await call('/sources/rollback', { method: 'POST', body: JSON.stringify({ id, revision }) });
  clearIndicatorCache();
}

/** 读来源列表。 */
export async function fetchLibrarySources(): Promise<readonly LibrarySource[]> {
  const body = await call('/sources');
  if (!Array.isArray(body['sources'])) throw new IndicatorApiError('来源列表形状不符', 200);
  return body['sources'].flatMap((value) => {
    if (typeof value !== 'object' || value === null) return [];
    const source = value as Record<string, unknown>;
    if (source['kind'] !== 'official' && source['kind'] !== 'thirdparty' && source['kind'] !== 'my') return [];
    const title = source['title'];
    const localized = typeof title === 'object' && title !== null ? title as Record<string, unknown> : {};
    return [{
      id: textOf(source['id']),
      slug: textOf(source['slug']),
      kind: source['kind'],
      url: textOf(source['url']),
      title: { zh: textOf(localized['zh']), en: textOf(localized['en']) },
      version: textOf(source['version']),
      revision: typeof source['revision'] === 'number' ? source['revision'] : 0,
      trusted: source['trusted'] === true,
      fetchedAt: textOf(source['fetchedAt']),
      count: typeof source['count'] === 'number' ? source['count'] : 0,
      ...(textOf(source['lastError']) === '' ? {} : { lastError: textOf(source['lastError']) }),
    }];
  });
}

/** 添加来源。 */
export async function addLibrarySource(input: {
  url: string;
  path?: string;
  ref?: string;
  trusted?: boolean;
}): Promise<LibrarySource> {
  const body = await call('/sources', {
    method: 'POST',
    body: JSON.stringify({ ...input, trusted: input.trusted === true }),
  });
  const source = body['source'];
  if (typeof source !== 'object' || source === null) throw new IndicatorApiError('添加来源后没有返回来源', 200);
  clearIndicatorCache();
  const list = await fetchLibrarySources();
  const id = textOf((source as Record<string, unknown>)['id']);
  const found = list.find((one) => one.id === id);
  if (found === undefined) throw new IndicatorApiError('添加来源后读不到来源', 200);
  return found;
}

/** 移除来源。 */
export async function removeLibrarySource(id: string): Promise<void> {
  await call(`/sources?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
  clearIndicatorCache();
}

/** 刷新一个或全部来源。 */
export async function refreshLibrarySources(id?: string): Promise<void> {
  await call('/sources/refresh', {
    method: 'POST',
    body: JSON.stringify(id === undefined ? {} : { id }),
  });
  clearIndicatorCache();
}
