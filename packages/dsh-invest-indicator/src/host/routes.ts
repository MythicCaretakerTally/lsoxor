// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `/dsh-invest-indicator/*` 的 HTTP 接缝。
 *
 * 独立前缀，不挤进 `/dsh-invest` 的分派表；只允许 loopback。存储由调用方懒建，
 * 路由本身不决定数据库位置。
 *
 * @module dsh-invest-indicator/host/routes
 */

import { isAbsolute } from 'node:path';
import type { IndicatorStore, IndicatorSearchQuery, SaveMyInput } from './store.ts';

/** 路由前缀。 */
export const INDICATOR_ROUTE_PREFIX = '/dsh-invest-indicator';

/** 请求最小切面。 */
export interface IndicatorRequest {
  readonly url?: string;
  readonly method?: string;
  readonly socket?: { readonly remoteAddress?: string };
  readonly headers?: Record<string, string | string[] | undefined>;
  on?(event: string, listener: (...args: unknown[]) => void): unknown;
  destroy?(): void;
}

/** 响应最小切面。 */
export interface IndicatorResponse {
  statusCode: number;
  setHeader(name: string, value: string): void;
  end(body?: string): void;
}

/** 路由依赖。 */
export interface IndicatorRouteDeps {
  /** 按工作区懒建存储；路由第一次被请求时才打开数据库。 */
  store(workspace?: string): IndicatorStore;
  warn(message: string): void;
}

/** 本机请求。 */
export function indicatorLoopback(req: IndicatorRequest): boolean {
  const address = req.socket?.remoteAddress ?? '';
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

/** 读请求头里的工作区；与核心的 `x-dsh-invest-workspace` 同一条编码。 */
function workspaceOf(req: IndicatorRequest): string | undefined {
  const raw = req.headers?.['x-dsh-invest-workspace'];
  const value = Array.isArray(raw) ? raw[0] : raw;
  const text = typeof value === 'string' ? value.trim() : '';
  if (text === '') return undefined;
  if (!text.startsWith('enc:')) return isAbsolute(text) ? text : undefined;
  try {
    const decoded = decodeURIComponent(text.slice(4));
    return isAbsolute(decoded) ? decoded : undefined;
  } catch {
    return undefined;
  }
}

/** 回 JSON。 */
function sendJson(res: IndicatorResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

/** 回错误信封。 */
function sendError(res: IndicatorResponse, status: number, code: string, message: string): void {
  sendJson(res, status, { ok: false, code, message });
}

function isJson(req: IndicatorRequest): boolean {
  const raw = req.headers?.['content-type'];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== 'string' || value.trim() === '') return true;
  return /^application\/json(?:\s*;|$)/iu.test(value.trim());
}

/** 读 body，最多 64 KB。 */
function readBody(req: IndicatorRequest): Promise<string> {
  if (typeof req.on !== 'function') return Promise.resolve('');
  return new Promise((resolve) => {
    let total = 0;
    const chunks: Buffer[] = [];
    req.on?.('data', (chunk: unknown) => {
      const value = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
      total += value.byteLength;
      if (total > 64 * 1024) {
        req.destroy?.();
        resolve('');
        return;
      }
      chunks.push(value);
    });
    req.on?.('end', () => { resolve(Buffer.concat(chunks).toString('utf8')); });
    req.on?.('error', () => { resolve(''); });
  });
}

/** 解析 JSON 对象；坏 JSON 或非对象返回 undefined。 */
function jsonObjectOf(body: string): Record<string, unknown> | undefined {
  if (body.trim() === '') return undefined;
  try {
    const parsed = JSON.parse(body) as unknown;
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : undefined;
  } catch {
    return undefined;
  }
}

/** 第一个查询参数。 */
function one(search: URLSearchParams, key: string): string | undefined {
  const value = search.get(key);
  return value === null || value.trim() === '' ? undefined : value.trim();
}

/** 全部同名查询参数。 */
function many(search: URLSearchParams, key: string): string[] {
  return search.getAll(key).map((value) => value.trim()).filter((value) => value !== '');
}

/** 解析搜索条件。 */
function queryOf(search: URLSearchParams): IndicatorSearchQuery {
  const scope = one(search, 'scope');
  const ownership = one(search, 'ownership');
  const sourceKind = one(search, 'sourceKind');
  const sort = one(search, 'sort');
  const favorite = one(search, 'favorite');
  const offset = Number(one(search, 'offset') ?? '0');
  const limit = Number(one(search, 'limit') ?? '50');
  return {
    ...(one(search, 'q') === undefined ? {} : { q: one(search, 'q') }),
    ...(scope === 'catalog' || scope === 'mine' || scope === 'all' ? { scope } : {}),
    ...(ownership === 'official' || ownership === 'thirdparty' || ownership === 'user' || ownership === 'all'
      ? { ownership } : {}),
    ...(sourceKind === 'official' || sourceKind === 'thirdparty' || sourceKind === 'all' ? { sourceKind } : {}),
    ...(search.getAll('category').length === 0 ? {} : { categories: many(search, 'category') }),
    ...(sort === 'relevance' || sort === 'title' || sort === 'updated' ? { sort } : {}),
    ...(favorite === 'true' ? { favorite: true } : {}),
    ...(Number.isFinite(offset) && offset >= 0 ? { offset } : {}),
    ...(Number.isFinite(limit) && limit > 0 ? { limit } : {}),
    ...(many(search, 'ids').length === 0 ? {} : { ids: many(search, 'ids') }),
    ...(many(search, 'refs').length === 0 ? {} : { refs: many(search, 'refs') }),
    ...(one(search, 'sourceId') === undefined ? {} : { sourceIds: many(search, 'sourceId') }),
    ...(one(search, 'lang') === 'en' ? { lang: 'en' as const } : {}),
  };
}

/** 处理一条指标库请求。 */
export function createIndicatorHandler(
  deps: IndicatorRouteDeps,
): (req: IndicatorRequest, res: IndicatorResponse) => void | Promise<void> {
  return async (req, res) => {
    if (!indicatorLoopback(req)) {
      sendError(res, 403, 'forbidden', '指标库路由只允许本机访问。');
      return;
    }
    const raw = req.url ?? '/';
    const relative = raw.startsWith(INDICATOR_ROUTE_PREFIX)
      ? raw.slice(INDICATOR_ROUTE_PREFIX.length)
      : raw;
    const parsed = new URL(relative, 'http://localhost');
    const route = parsed.pathname === '' ? '/' : parsed.pathname;
    const method = (req.method ?? 'GET').toUpperCase();
    const workspace = workspaceOf(req);
    let bodyPromise: Promise<string> | undefined;
    if (method === 'POST') {
      if (!isJson(req)) {
        sendError(res, 415, 'unsupported-media-type', '请求体必须是 application/json');
        return;
      }
      bodyPromise = readBody(req);
    }
    const bodyText = (): Promise<string> => bodyPromise ?? readBody(req);
    let store: IndicatorStore;
    try {
      store = deps.store(workspace);
      await store.ensureOfficial();
    } catch (error) {
      sendError(res, 503, 'data-unavailable', error instanceof Error ? error.message : String(error));
      return;
    }
    try {
      if (route === '/search' && method === 'GET') {
        sendJson(res, 200, { ok: true, ...store.search(queryOf(parsed.searchParams)) });
        return;
      }
      if (route === '/source' && method === 'GET') {
        const id = one(parsed.searchParams, 'id');
        if (id === undefined) {
          sendError(res, 400, 'bad-args', '缺少 id');
          return;
        }
        const source = store.readSource(id);
        if (source === undefined) {
          sendError(res, 404, 'not-found', '指标不存在');
          return;
        }
        sendJson(res, 200, { ok: true, ...source });
        return;
      }
      if (route === '/sources' && method === 'GET') {
        sendJson(res, 200, { ok: true, sources: store.listSources() });
        return;
      }
      if (route === '/sources' && method === 'POST') {
        const body = await bodyText();
        let input: unknown;
        try {
          input = JSON.parse(body) as unknown;
        } catch {
          sendError(res, 400, 'bad-args', '请求体必须是 JSON');
          return;
        }
        if (typeof input !== 'object' || input === null || Array.isArray(input)) {
          sendError(res, 400, 'bad-args', '请求体必须是对象');
          return;
        }
        const object = input as Record<string, unknown>;
        const url = typeof object['url'] === 'string' ? object['url'].trim() : '';
        if (url === '') {
          sendError(res, 400, 'bad-args', '缺少指标库地址');
          return;
        }
        if (object['path'] !== undefined && typeof object['path'] !== 'string') {
          sendError(res, 400, 'bad-args', 'Git 索引路径必须是字符串');
          return;
        }
        if (object['ref'] !== undefined && typeof object['ref'] !== 'string') {
          sendError(res, 400, 'bad-args', 'Git 引用必须是字符串');
          return;
        }
        const imported = await store.importSource({
          url,
          ...(typeof object['path'] === 'string' && object['path'] !== '' ? { path: object['path'] } : {}),
          ...(typeof object['ref'] === 'string' && object['ref'] !== '' ? { ref: object['ref'] } : {}),
          trusted: object['trusted'] === true,
        }, { trusted: object['trusted'] === true });
        sendJson(res, 200, { ok: true, source: imported.source });
        return;
      }
      if (route === '/sources' && method === 'DELETE') {
        const id = one(parsed.searchParams, 'id');
        if (id === undefined) {
          sendError(res, 400, 'bad-args', '缺少 id');
          return;
        }
        store.removeSource(id);
        sendJson(res, 200, { ok: true });
        return;
      }
      if (route === '/sources/revisions' && method === 'GET') {
        const id = one(parsed.searchParams, 'id');
        if (id === undefined) {
          sendError(res, 400, 'bad-args', '缺少 id');
          return;
        }
        sendJson(res, 200, { ok: true, revisions: store.revisions(id) });
        return;
      }
      if (route === '/sources/preview' && method === 'POST') {
        const parsedBody = jsonObjectOf(await bodyText());
        if (parsedBody === undefined || typeof parsedBody['id'] !== 'string') {
          sendError(res, 400, 'bad-args', '缺少 id');
          return;
        }
        sendJson(res, 200, { ok: true, preview: await store.previewSource(parsedBody['id']) });
        return;
      }
      if (route === '/sources/rollback' && method === 'POST') {
        const parsedBody = jsonObjectOf(await bodyText());
        if (parsedBody === undefined || typeof parsedBody['id'] !== 'string'
          || typeof parsedBody['revision'] !== 'number') {
          sendError(res, 400, 'bad-args', '需要 id 与 revision');
          return;
        }
        const source = store.rollback(parsedBody['id'], parsedBody['revision']);
        sendJson(res, 200, { ok: true, source });
        return;
      }
      if (route === '/sources/refresh' && method === 'POST') {
        const body = await bodyText();
        let id: string | undefined;
        if (body.trim() !== '') {
          try {
            const object = JSON.parse(body) as { id?: unknown };
            if (typeof object.id === 'string' && object.id.trim() !== '') id = object.id.trim();
          } catch {
            sendError(res, 400, 'bad-args', '请求体必须是 JSON');
            return;
          }
        }
        const results = await store.refresh(id);
        sendJson(res, 200, { ok: true, results });
        return;
      }
      if (route === '/save' && method === 'POST') {
        const parsedBody = jsonObjectOf(await bodyText());
        if (parsedBody === undefined) { sendError(res, 400, 'bad-args', '请求体必须是 JSON'); return; }
        const scope = parsedBody['scope'] === 'workspace' ? 'workspace' : 'global';
        if (scope === 'workspace' && workspace === undefined) {
          sendError(res, 400, 'bad-args', '保存到工作区需要工作区请求头');
          return;
        }
        const input: SaveMyInput = {
          ...(typeof parsedBody['id'] === 'string' && parsedBody['id'] !== '' ? { id: parsedBody['id'] } : {}),
          title: typeof parsedBody['title'] === 'string' ? parsedBody['title'] : '',
          ...(typeof parsedBody['nameZh'] === 'string' ? { nameZh: parsedBody['nameZh'] } : {}),
          family: typeof parsedBody['family'] === 'string' ? parsedBody['family'] as SaveMyInput['family'] : 'other',
          overlay: parsedBody['overlay'] === true,
          ...(typeof parsedBody['description'] === 'string' ? { description: parsedBody['description'] } : {}),
          pine: typeof parsedBody['pine'] === 'string' ? parsedBody['pine'] : '',
          scope,
        };
        if (input.pine.trim() === '') { sendError(res, 400, 'bad-args', '源码不能为空'); return; }
        const id = store.saveMy(input);
        sendJson(res, 200, { ok: true, id });
        return;
      }
      if (route === '/delete' && method === 'POST') {
        const parsedBody = jsonObjectOf(await bodyText());
        if (parsedBody === undefined || typeof parsedBody['id'] !== 'string') {
          sendError(res, 400, 'bad-args', '缺少 id');
          return;
        }
        store.deleteMy(parsedBody['id']);
        sendJson(res, 200, { ok: true });
        return;
      }
      if (route === '/favorite' && method === 'POST') {
        const parsedBody = jsonObjectOf(await bodyText());
        if (parsedBody === undefined || typeof parsedBody['id'] !== 'string' || typeof parsedBody['favorite'] !== 'boolean') {
          sendError(res, 400, 'bad-args', '需要 id 与 favorite');
          return;
        }
        const id = parsedBody['id'];
        if (!id.startsWith('native:') && store.readSource(id) === undefined) {
          sendError(res, 404, 'not-found', '指标不存在');
          return;
        }
        store.favorite(id, parsedBody['favorite']);
        sendJson(res, 200, { ok: true, id, favorite: parsedBody['favorite'] });
        return;
      }
      if (route === '/search' || route === '/source' || route === '/sources' || route === '/sources/refresh'
        || route === '/sources/revisions' || route === '/sources/preview' || route === '/sources/rollback'
        || route === '/save' || route === '/delete' || route === '/favorite') {
        sendError(res, 405, 'method-not-allowed', '方法不允许');
        return;
      }
      sendError(res, 404, 'not-found', '未知的指标库接口');
    } catch (error) {
      deps.warn(`[dsh-invest] 指标库路由 ${route}:${error instanceof Error ? error.message : String(error)}`);
      const message = error instanceof Error ? error.message : String(error);
      const status = /不存在/.test(message) ? 404 : /官方指标库不能移除/.test(message) ? 409 : 400;
      sendError(res, status, status === 404 ? 'not-found' : status === 409 ? 'conflict' : 'bad-args', message);
    }
  };
}
