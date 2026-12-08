// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `/scenes*` 诊断与 exclude 写路由。
 *
 * 只做 HTTP 形状：本机门、路径/查询/body 解析、状态码。读数由 `SceneRuntime.report`
 * 生成，排除项由账本写 —— 路由不知道选择算法，也不该知道。
 *
 * 路径（调用方已剥掉 `/dsh-invest`）：
 *  - `GET|HEAD /scenes` → `{ ok: true, data: { scenes: SceneReport[], mode } }`
 *  - `PUT /scenes/:scene/exclude` body `{ source, excluded }` → `{ ok: true }`
 *  - `PUT /scenes/:scene/pin` body `{ source: string | null }` → `{ ok: true }`
 *
 * @module dsh-invest/host/invest/scenes/routes
 */

import { isSceneId, isSceneSourceId, type SceneReport, type SceneSelectionMode } from '../../../shared/invest/scene.ts';

/** 请求的最小面。 */
export interface SceneRouteRequest {
  readonly method?: string;
  readonly url?: string;
  readonly socket?: { readonly remoteAddress?: string };
  readonly headers?: Readonly<Record<string, string | readonly string[] | undefined>>;
  on?(event: string, fn: (chunk?: unknown) => void): void;
}

/** 响应的最小面。 */
export interface SceneRouteResponse {
  statusCode: number;
  setHeader(name: string, value: string): void;
  end(body?: string): void;
}

/** 路由依赖。 */
export interface SceneRouteDeps {
  /** 当前读数。 */
  readonly reports: (workspace: string | undefined) => readonly SceneReport[];
  /** 写/取消排除项。 */
  readonly setExcluded: (
    workspace: string | undefined,
    scene: string,
    source: string,
    excluded: boolean,
  ) => void;
  /** 指定/清除手动候选；`null` = 回到自动。 */
  readonly setPinned?: (
    workspace: string | undefined,
    scene: string,
    source: string | null,
  ) => void;
  /** 从请求解析工作区根（宿主做规范化；解析失败按 undefined）。 */
  readonly workspaceOf: (req: SceneRouteRequest) => Promise<string | undefined>;
  /** 部署选择模式；诊断页据此禁用不会生效的排除开关。 */
  readonly mode?: () => SceneSelectionMode;
  readonly warn?: (message: string) => void;
}

/** body 上限：一个 source + 一个布尔，16 KiB 已经非常宽。 */
const MAX_BODY = 16 * 1024;

/** 只接受 GET/HEAD。 */
const READ_METHODS = new Set(['GET', 'HEAD']);

/**
 * 处理一条 `/scenes*` 路由。
 * @param req - 请求。
 * @param res - 响应。
 * @param route - 已剥掉 `/dsh-invest` 的路径（不带查询串）。
 * @param deps - 读数与写入。
 * @returns 是否接管；false 表示不是这条路由。
 */
export async function handleSceneRoute(
  req: SceneRouteRequest,
  res: SceneRouteResponse,
  route: string,
  deps: SceneRouteDeps,
): Promise<boolean> {
  if (route !== '/scenes' && !/^\/scenes\/[^/]+\/(exclude|pin)$/u.test(route)) return false;
  if (!isLoopback(req)) {
    sendError(res, 403, 'forbidden', '只允许本机访问。');
    return true;
  }
  const method = (req.method ?? 'GET').toUpperCase();

  if (route === '/scenes') {
    if (!READ_METHODS.has(method)) {
      sendError(res, 405, 'method-not-allowed', `不支持 ${method}。`);
      return true;
    }
    const workspace = await workspaceOf(req, deps);
    sendJson(res, 200, {
      ok: true,
      data: { scenes: deps.reports(workspace), mode: deps.mode?.() ?? 'auto' },
    }, method === 'HEAD');
    return true;
  }

  if (method !== 'PUT') {
    sendError(res, 405, 'method-not-allowed', `不支持 ${method}。`);
    return true;
  }
  const match = /^\/scenes\/([^/]+)\/(exclude|pin)$/u.exec(route);
  const scene = decodeURIComponent(match?.[1] ?? '');
  const kind = match?.[2];
  if (!isSceneId(scene) || kind === undefined) {
    sendError(res, 400, 'bad-request', 'scene id 不是 <app>:<local> 形状。');
    return true;
  }
  const body = await readBody(req).catch((error: unknown) => error);
  if (body instanceof Error) {
    sendError(res, 400, 'bad-request', `读取 body 失败：${body.message}`);
    return true;
  }
  const workspace = await workspaceOf(req, deps);
  if (kind === 'exclude') {
    const parsed = parseExclude(body);
    if (parsed === undefined) {
      sendError(res, 400, 'bad-request', 'body 必须是 { source, excluded: boolean }，source 要合法。');
      return true;
    }
    deps.setExcluded(workspace, scene, parsed.source, parsed.excluded);
    sendJson(res, 200, { ok: true, data: { scene, ...parsed } });
    return true;
  }
  if (deps.setPinned === undefined) {
    sendError(res, 503, 'not-implemented', '这个部署没有接手动指定。');
    return true;
  }
  const parsed = parsePin(body);
  if (parsed === undefined) {
    sendError(res, 400, 'bad-request', 'body 必须是 { source: string | null }，source 要合法。');
    return true;
  }
  deps.setPinned(workspace, scene, parsed.source);
  sendJson(res, 200, { ok: true, data: { scene, source: parsed.source } });
  return true;
}

/** 解析工作区；解析失败按 undefined（不因为一个坏 header 拒绝整个诊断口）。 */
async function workspaceOf(req: SceneRouteRequest, deps: SceneRouteDeps): Promise<string | undefined> {
  try {
    return await deps.workspaceOf(req);
  } catch (error) {
    deps.warn?.(`scene route: 解析工作区失败(${error instanceof Error ? error.message : String(error)})`);
    return undefined;
  }
}

/** 解析 exclude body。 */
function parseExclude(value: unknown): { source: string; excluded: boolean } | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const source = record['source'];
  const excluded = record['excluded'];
  if (!isSceneSourceId(source) || typeof excluded !== 'boolean') return undefined;
  return { source, excluded };
}

/** 解析 pin body；`source: null` 表示回到自动。 */
function parsePin(value: unknown): { source: string | null } | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  if (!('source' in record)) return undefined;
  const source = record['source'];
  if (source === null) return { source: null };
  if (!isSceneSourceId(source)) return undefined;
  return { source };
}

/** 读请求体；超上限直接失败。 */
function readBody(req: SceneRouteRequest): Promise<unknown> {
  return new Promise((resolve, reject) => {
    if (typeof req.on !== 'function') {
      reject(new Error('请求不支持读取 body'));
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    const finish = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      fn();
    };
    req.on('data', (chunk) => {
      if (settled) return;
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
      size += buffer.byteLength;
      if (size > MAX_BODY) {
        finish(() => reject(new Error('body 超过 16 KiB')));
        return;
      }
      chunks.push(buffer);
    });
    req.on('end', () => {
      finish(() => {
        const text = Buffer.concat(chunks).toString('utf8').trim();
        if (text === '') {
          reject(new Error('body 为空'));
          return;
        }
        try {
          resolve(JSON.parse(text));
        } catch (error) {
          reject(error instanceof Error ? error : new Error(String(error)));
        }
      });
    });
    req.on('error', (error) => {
      finish(() => reject(error instanceof Error ? error : new Error(String(error))));
    });
  });
}

/** 本机判据（与 dataset 路由同一份取值）。 */
function isLoopback(req: SceneRouteRequest): boolean {
  const address = req.socket?.remoteAddress ?? '';
  return address === '127.0.0.1'
    || address === '::1'
    || address === '::ffff:127.0.0.1';
}

/** 写 JSON。 */
function sendJson(res: SceneRouteResponse, status: number, value: unknown, head = false): void {
  const body = JSON.stringify(value);
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.end(head ? undefined : body);
}

/** 写错误信封。 */
function sendError(res: SceneRouteResponse, status: number, code: string, message: string): void {
  sendJson(res, status, { ok: false, error: { code, message } });
}
