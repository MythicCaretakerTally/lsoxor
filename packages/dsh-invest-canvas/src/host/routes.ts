// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * `/dsh-invest-canvas/*` 的 HTTP 面:画布列表、读写、改名、删除与订阅解析。
 *
 * ## 为什么不是「再走一条 WS」
 *
 * 画布文档是**用户文件**,不是推送数据:写一次几十 KiB,读一次也就这一份。页面保存走
 * 一次 `PUT` 并把 409 原样告诉用户,比维护第二条长连接便宜、也更容易解释。
 *
 * ## 工作区从哪来
 *
 * 请求头 `x-dsh-invest-workspace`(页面从 `useSessions` 拿到的会话 cwd)。没有它时
 * 退回 `DSH_INVEST_WORKSPACE`,再没有就 400 —— **绝不**退到 `process.cwd()`:那会让
 * 所有工作区静默共用一份画布,而用户以为自己在不同的项目里。
 *
 * ## 门
 *
 * 与首页路由同一条:只允许 loopback,读不到 `remoteAddress` 时拒绝。写路由带
 * `baseRevision`(CAS);请求体上限 = 文档上限 + 信封余量。
 *
 * @module dsh-invest-canvas/host/routes
 */

import { isAbsolute } from 'node:path';
import type { DatasetInfo, SceneInfo } from 'dsh-invest';
import { CANVAS_MAX_DOC_BYTES, normalizeSubscription } from '../shared/canvas.ts';
import { resolveSubscription } from './resolve.ts';
import { CanvasStoreError, type CanvasStore } from './store.ts';

/** 本插件在宿主路由表里的前缀。 */
export const CANVAS_ROUTE_PREFIX = '/dsh-invest-canvas';

/** 请求体硬上限。 */
export const CANVAS_BODY_LIMIT = CANVAS_MAX_DOC_BYTES + 64 * 1024;

/** 工作区请求头(与核心同名字)。 */
export const CANVAS_WORKSPACE_HEADER = 'x-dsh-invest-workspace';

/** 请求的最小面。 */
export interface CanvasRouteRequest {
  readonly method?: string;
  readonly url?: string;
  readonly headers?: Readonly<Record<string, string | readonly string[] | undefined>>;
  readonly socket?: { readonly remoteAddress?: string };
  on?(event: string, listener: (...args: unknown[]) => void): unknown;
  destroy?(): void;
}

/** 响应的最小面。 */
export interface CanvasRouteResponse {
  statusCode: number;
  setHeader(name: string, value: string): void;
  end(body?: string): void;
}

/** 路由依赖。 */
export interface CanvasRouteDeps {
  readonly store: CanvasStore;
  /** 核心此刻在册的 dataset;每次读取时现取。 */
  readonly datasets: () => readonly DatasetInfo[];
  /** 核心此刻在册的场景;缺省按没有场景处理。 */
  readonly scenes?: () => readonly SceneInfo[];
  /** 诊断出口(只在请求体读不出来这类不该静默的地方用)。 */
  readonly warn?: (message: string) => void;
}

/** 四种结论的请求体。 */
type BodyResult =
  | { readonly status: 'ok'; readonly text: string }
  | { readonly status: 'none' }
  | { readonly status: 'too-large' }
  | { readonly status: 'unreadable' };

function isLoopback(req: CanvasRouteRequest): boolean {
  const address = req.socket?.remoteAddress ?? '';
  return address === '127.0.0.1'
    || address === '::1'
    || address === '::ffff:127.0.0.1'
    || address === '::ffff:7f00:1';
}

function pathOf(raw: string | undefined): string {
  const path = (raw ?? '/').split('?')[0] ?? '';
  return path === '' ? '/' : path;
}

function isUnderPrefix(raw: string | undefined): boolean {
  const path = pathOf(raw);
  return path === CANVAS_ROUTE_PREFIX || path.startsWith(`${CANVAS_ROUTE_PREFIX}/`);
}

/** 前缀之后的路径(相对/全路径两种载体都认)。 */
function routeOf(raw: string | undefined): string {
  const path = pathOf(raw);
  const relative = path === CANVAS_ROUTE_PREFIX
    ? ''
    : path.startsWith(`${CANVAS_ROUTE_PREFIX}/`)
      ? path.slice(CANVAS_ROUTE_PREFIX.length)
      : path;
  return relative === '' ? '/' : relative;
}

function headerOf(req: CanvasRouteRequest, name: string): string | undefined {
  const value = req.headers?.[name];
  if (typeof value === 'string' && value.trim() !== '') return value.trim();
  if (Array.isArray(value)) {
    const first = value[0];
    if (typeof first === 'string' && first.trim() !== '') return first.trim();
  }
  return undefined;
}

/** 解析工作区;不在请求头里猜,也不回退到进程目录。 */
function workspaceOf(req: CanvasRouteRequest): { readonly path?: string; readonly error?: string } {
  const header = headerOf(req, CANVAS_WORKSPACE_HEADER);
  const fromEnv = header === undefined ? process.env['DSH_INVEST_WORKSPACE'] : undefined;
  const candidate = header ?? (typeof fromEnv === 'string' && fromEnv.trim() !== '' ? fromEnv.trim() : undefined);
  if (candidate === undefined) {
    return { error: `缺少 ${CANVAS_WORKSPACE_HEADER} 请求头(或 DSH_INVEST_WORKSPACE),无法决定画布落在哪个工作区。` };
  }
  if (!isAbsolute(candidate)) {
    return { error: `${CANVAS_WORKSPACE_HEADER} 必须是绝对路径:${candidate}` };
  }
  return { path: candidate };
}

function write(req: CanvasRouteRequest, res: CanvasRouteResponse, status: number, payload: unknown): void {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  if ((req.method ?? 'GET').toUpperCase() === 'HEAD') {
    res.end();
    return;
  }
  res.end(JSON.stringify(payload));
}

function fail(
  req: CanvasRouteRequest,
  res: CanvasRouteResponse,
  status: number,
  code: string,
  message: string,
  revision?: number,
): void {
  write(req, res, status, {
    ok: false,
    code,
    message,
    ...(revision === undefined ? {} : { revision }),
  });
}

/** 路由不认识这条路径时的 404(包装器兜底也用它)。 */
export function writeCanvasNotFound(req: CanvasRouteRequest, res: CanvasRouteResponse): void {
  write(req, res, 404, { ok: false, code: 'not-found', message: '没有这条 dsh-invest-canvas 路由。' });
}

/** 存储错误 → HTTP。 */
function failureOf(error: unknown): { readonly status: number; readonly code: string; readonly revision?: number } {
  if (error instanceof CanvasStoreError) {
    const revision = error.revision;
    switch (error.code) {
      case 'bad-args':
        return { status: 400, code: 'bad-args' };
      case 'not-found':
        return { status: 404, code: 'not-found' };
      case 'stale-revision':
        return { status: 409, code: 'stale-revision', ...(revision === undefined ? {} : { revision }) };
      case 'too-large':
        return { status: 413, code: 'payload-too-large' };
      case 'corrupt':
        return { status: 422, code: 'corrupt' };
      default:
        return { status: 503, code: 'storage-unavailable' };
    }
  }
  return { status: 503, code: 'storage-unavailable' };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function readBody(req: CanvasRouteRequest): Promise<BodyResult> {
  if (typeof req.on !== 'function') return Promise.resolve({ status: 'none' });
  const on = req.on.bind(req);
  return new Promise((resolve) => {
    const chunks: Uint8Array[] = [];
    let size = 0;
    let settled = false;
    const settle = (result: BodyResult): void => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    on('data', (chunk: unknown) => {
      if (settled) return;
      const bytes = chunk instanceof Uint8Array
        ? chunk
        : new TextEncoder().encode(typeof chunk === 'string' ? chunk : String(chunk));
      size += bytes.byteLength;
      if (size > CANVAS_BODY_LIMIT) {
        settle({ status: 'too-large' });
        return;
      }
      chunks.push(bytes);
    });
    on('end', () => {
      const merged = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
      }
      settle({ status: 'ok', text: new TextDecoder().decode(merged) });
    });
    on('error', () => { settle({ status: 'unreadable' }); });
    on('aborted', () => { settle({ status: 'unreadable' }); });
  });
}

function parseBody(body: Extract<BodyResult, { status: 'ok' }>): { ok: true; value: Record<string, unknown> } | { ok: false } {
  const text = body.text.trim();
  if (text === '') return { ok: true, value: {} };
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return { ok: false };
    return { ok: true, value: value as Record<string, unknown> };
  } catch {
    return { ok: false };
  }
}

/** 一次 JSON 对象的读体结果。 */
type JsonBody =
  | { readonly status: 'ok'; readonly value: Record<string, unknown> }
  | { readonly status: 'empty' }
  | { readonly status: 'invalid' }
  | { readonly status: 'too-large' }
  | { readonly status: 'unreadable' };

async function jsonBody(req: CanvasRouteRequest): Promise<JsonBody> {
  const body = await readBody(req);
  if (body.status === 'none') return { status: 'empty' };
  if (body.status === 'too-large') return { status: 'too-large' };
  if (body.status === 'unreadable') return { status: 'unreadable' };
  const parsed = parseBody(body);
  return parsed.ok ? { status: 'ok', value: parsed.value } : { status: 'invalid' };
}

/**
 * 处理 `/dsh-invest-canvas/*`。
 * @param req - 请求。
 * @param res - 响应。
 * @param deps - 存储与 dataset 投影。
 * @returns 是否已处理;前缀之外返回 false 且不写响应。
 */
export async function handleCanvasRoute(
  req: CanvasRouteRequest,
  res: CanvasRouteResponse,
  deps: CanvasRouteDeps,
): Promise<boolean> {
  if (!isUnderPrefix(req.url)) return false;
  if (!isLoopback(req)) {
    fail(req, res, 403, 'forbidden', 'dsh-invest-canvas 路由只允许本机访问。');
    return true;
  }
  const route = routeOf(req.url);
  const method = (req.method ?? 'GET').toUpperCase();
  if ((method === 'POST' || method === 'PUT' || method === 'PATCH') && !isJsonRequest(req)) {
    fail(req, res, 415, 'unsupported-media-type', '只接受 application/json。');
    return true;
  }
  const allow = (methods: readonly string[]): void => {
    res.setHeader('allow', methods.join(', '));
  };

  if (route === '/health') {
    if (method !== 'GET' && method !== 'HEAD') {
      allow(['GET', 'HEAD']);
      fail(req, res, 405, 'method-not-allowed', '只支持 GET / HEAD。');
      return true;
    }
    write(req, res, 200, {
      ok: true,
      data: {
        store: 'file',
        docVersion: 1,
        datasets: deps.datasets().length,
        scenes: (deps.scenes?.() ?? []).length,
      },
    });
    return true;
  }

  const workspace = workspaceOf(req);
  if (workspace.path === undefined) {
    fail(req, res, 400, 'bad-args', workspace.error ?? '缺少工作区路径。');
    return true;
  }

  if (route === '/list') {
    if (method !== 'GET' && method !== 'HEAD') {
      allow(['GET', 'HEAD']);
      fail(req, res, 405, 'method-not-allowed', '只支持 GET / HEAD。');
      return true;
    }
    try {
      write(req, res, 200, { ok: true, data: { canvases: await deps.store.list(workspace.path) } });
    } catch (error) {
      const failure = failureOf(error);
      fail(req, res, failure.status, failure.code, errorMessage(error));
    }
    return true;
  }

  if (route === '/create') {
    if (method !== 'POST') {
      allow(['POST']);
      fail(req, res, 405, 'method-not-allowed', '只接受 POST。');
      return true;
    }
    const body = await jsonBody(req);
    if (body.status === 'too-large') {
      fail(req, res, 413, 'payload-too-large', '请求体超过上限。');
      return true;
    }
    if (body.status === 'invalid' || body.status === 'unreadable') {
      fail(req, res, 400, 'bad-args', '请求体必须是 JSON 对象 { name? }。');
      return true;
    }
    try {
      const value = body.status === 'ok' ? body.value : {};
      const name = value['name'];
      const created = await deps.store.create(workspace.path, name === undefined ? {} : { name: String(name) });
      write(req, res, 201, { ok: true, data: created });
    } catch (error) {
      const failure = failureOf(error);
      fail(req, res, failure.status, failure.code, errorMessage(error));
    }
    return true;
  }

  if (route === '/resolve') {
    if (method !== 'POST') {
      allow(['POST']);
      fail(req, res, 405, 'method-not-allowed', '只接受 POST。');
      return true;
    }
    const body = await jsonBody(req);
    if (body.status !== 'ok') {
      fail(req, res, 400, 'bad-args', '请求体必须是 JSON 对象 { subscription }。');
      return true;
    }
    const subscription = body.value['subscription'];
    if (typeof subscription !== 'object' || subscription === null || Array.isArray(subscription)) {
      fail(req, res, 400, 'bad-args', 'subscription 必须是对象 { id, scene?, params? }。');
      return true;
    }
    try {
      const normalized = normalizeSubscription(subscription);
      if (normalized === undefined) {
        fail(req, res, 400, 'bad-args', 'subscription 不能为空。');
        return true;
      }
      const resolved = resolveSubscription(normalized, deps.datasets(), deps.scenes?.() ?? []);
      write(req, res, 200, { ok: true, data: { resolved: resolved ?? null } });
    } catch (error) {
      const failure = failureOf(error);
      fail(req, res, failure.status, failure.code, errorMessage(error));
    }
    return true;
  }

  // 其余都是 `/<slug>`。
  const slug = route.replace(/^\//, '');
  if (slug === '' || slug.includes('/')) {
    writeCanvasNotFound(req, res);
    return true;
  }

  if (method === 'GET' || method === 'HEAD') {
    try {
      write(req, res, 200, { ok: true, data: { document: await deps.store.load(workspace.path, slug) } });
    } catch (error) {
      const failure = failureOf(error);
      fail(req, res, failure.status, failure.code, errorMessage(error));
    }
    return true;
  }

  if (method === 'DELETE') {
    try {
      const removed = await deps.store.remove(workspace.path, slug);
      write(req, res, removed ? 200 : 404, removed
        ? { ok: true, data: { removed: true, slug } }
        : { ok: false, code: 'not-found', message: `没有这个画布:${slug}` });
    } catch (error) {
      const failure = failureOf(error);
      fail(req, res, failure.status, failure.code, errorMessage(error));
    }
    return true;
  }

  if (method !== 'PUT' && method !== 'PATCH') {
    allow(['GET', 'HEAD', 'PUT', 'PATCH', 'DELETE']);
    fail(req, res, 405, 'method-not-allowed', '读用 GET/HEAD,保存用 PUT,改名用 PATCH,删除用 DELETE。');
    return true;
  }

  const body = await jsonBody(req);
  if (body.status === 'too-large') {
    fail(req, res, 413, 'payload-too-large', '请求体超过上限。');
    return true;
  }
  if (body.status !== 'ok') {
    if (body.status === 'unreadable') deps.warn?.('canvas routes: 请求体读不出来(连接中断)');
    fail(req, res, 400, 'bad-args', method === 'PUT'
      ? '请求体必须是 JSON 对象 { document, baseRevision? }。'
      : '请求体必须是 JSON 对象 { name, baseRevision? }。');
    return true;
  }
  const baseRevision = body.value['baseRevision'];
  if (baseRevision !== undefined && (typeof baseRevision !== 'number' || !Number.isSafeInteger(baseRevision) || baseRevision < 0)) {
    fail(req, res, 400, 'bad-args', 'baseRevision 必须是非负整数。');
    return true;
  }
  try {
    if (method === 'PATCH') {
      const name = body.value['name'];
      if (typeof name !== 'string' || name.trim() === '') {
        fail(req, res, 400, 'bad-args', 'name 必须是非空字符串。');
        return true;
      }
      write(req, res, 200, {
        ok: true,
        data: { document: await deps.store.rename(workspace.path, slug, name, baseRevision) },
      });
      return true;
    }
    const document = body.value['document'];
    if (document === undefined) {
      fail(req, res, 400, 'bad-args', '缺少 document。');
      return true;
    }
    write(req, res, 200, {
      ok: true,
      data: { document: await deps.store.save(workspace.path, slug, document, baseRevision) },
    });
  } catch (error) {
    const failure = failureOf(error);
    fail(req, res, failure.status, failure.code, errorMessage(error), failure.revision);
  }
  return true;
}

function isJsonRequest(req: CanvasRouteRequest): boolean {
  const raw = req.headers?.['content-type'];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === undefined || value.trim() === '') return true;
  return /^application\/json(?:\s*;|$)/iu.test(value.trim());
}
