// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 画布 HTTP 客户端:一个工作区里的列表 / 读写 / 改名 / 删除 / 订阅解析。
 *
 * 所有请求都带 `x-dsh-invest-workspace` —— 画布是按工作区存的,而 HTTP 路由拿不到
 * 页面所在的会话。响应统一是 `{ ok, data | code, message, revision? }`。
 *
 * 失败折成 {@link CanvasApiError}:`code` 与路由一致(界面按它选文案),`revision` 只在
 * `stale-revision` 时出现。**没有「读不到就返回空」的分支** —— 一次失败的读取必须
 * 落到可重试的说明,而不是一张空白画布。
 *
 * @module dsh-invest-canvas/client/api
 */

import type { CanvasDocument, CanvasSubscription } from '../shared/canvas.ts';
import { CANVAS_ROUTE, WORKSPACE_HEADER } from './constants.ts';

/** 与核心 `shared/session.ts` 的 `enc:` 前缀一致:请求头只接受 ISO-8859-1。 */
function workspaceHeader(value: string): string {
  return /^[\x20-\x7E]*$/.test(value) ? value : `enc:${encodeURIComponent(value)}`;
}

/** 失败码。 */
export type CanvasApiCode =
  | 'network'
  | 'bad-args'
  | 'stale-revision'
  | 'not-found'
  | 'corrupt'
  | 'storage-unavailable'
  | 'payload-too-large'
  | 'unknown';

/** 一次画布请求的失败。 */
export class CanvasApiError extends Error {
  readonly code: CanvasApiCode;
  readonly revision?: number;

  constructor(code: CanvasApiCode, message: string, revision?: number) {
    super(message);
    this.name = 'CanvasApiError';
    this.code = code;
    if (revision !== undefined) this.revision = revision;
  }
}

/** 可替换的 fetch(测试注入)。 */
export type CanvasFetcher = (input: string, init?: RequestInit) => Promise<Response>;

/** 列表里的一项(与服务端同形)。 */
export interface CanvasListItem {
  readonly slug: string;
  readonly summary?: {
    readonly slug: string;
    readonly name: string;
    readonly cards: number;
    readonly edges: number;
    readonly updatedAt: number;
    readonly revision: number;
  };
  readonly detail?: string;
}

function codeOf(status: number, value: unknown): CanvasApiCode {
  const code = typeof value === 'object' && value !== null
    ? (value as { code?: unknown }).code
    : undefined;
  if (typeof code === 'string') {
    switch (code) {
      case 'bad-args':
      case 'stale-revision':
      case 'not-found':
      case 'corrupt':
      case 'storage-unavailable':
      case 'payload-too-large':
        return code;
      default:
        break;
    }
  }
  if (status === 400) return 'bad-args';
  if (status === 404) return 'not-found';
  if (status === 409) return 'stale-revision';
  if (status === 422) return 'corrupt';
  if (status === 413) return 'payload-too-large';
  return 'storage-unavailable';
}

function messageOf(value: unknown, fallback: string): string {
  const message = typeof value === 'object' && value !== null
    ? (value as { message?: unknown }).message
    : undefined;
  return typeof message === 'string' && message !== '' ? message : fallback;
}

async function request<T>(
  fetcher: CanvasFetcher,
  workspace: string,
  path: string,
  init: RequestInit,
): Promise<T> {
  if (workspace === '') throw new CanvasApiError('bad-args', '没有工作区');
  let response: Response;
  try {
    response = await fetcher(`${CANVAS_ROUTE}${path}`, {
      ...init,
      headers: {
        'content-type': 'application/json',
        [WORKSPACE_HEADER]: workspaceHeader(workspace),
        ...(init.headers ?? {}),
      },
    });
  } catch (error) {
    throw new CanvasApiError('network', error instanceof Error ? error.message : String(error));
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    payload = undefined;
  }
  if (!response.ok) {
    const revision = typeof payload === 'object' && payload !== null
      ? (payload as { revision?: unknown }).revision
      : undefined;
    throw new CanvasApiError(
      codeOf(response.status, payload),
      messageOf(payload, `请求失败(HTTP ${response.status})`),
      typeof revision === 'number' ? revision : undefined,
    );
  }
  const data = typeof payload === 'object' && payload !== null
    ? (payload as { data?: unknown }).data
    : undefined;
  if (data === undefined) throw new CanvasApiError('unknown', '服务端返回了无法识别的响应');
  return data as T;
}

/** 列出一个工作区里的画布。 */
export async function listCanvases(
  workspace: string,
  fetcher: CanvasFetcher = fetch,
): Promise<readonly CanvasListItem[]> {
  const data = await request<{ canvases: readonly CanvasListItem[] }>(fetcher, workspace, '/list', { method: 'GET' });
  return Array.isArray(data.canvases) ? data.canvases : [];
}

/** 读一份文档。 */
export async function loadCanvas(
  workspace: string,
  slug: string,
  fetcher: CanvasFetcher = fetch,
): Promise<CanvasDocument> {
  const data = await request<{ document: CanvasDocument }>(fetcher, workspace, `/${encodeURIComponent(slug)}`, { method: 'GET' });
  return data.document;
}

/** 新建一张画布。 */
export async function createCanvas(
  workspace: string,
  name: string | undefined,
  fetcher: CanvasFetcher = fetch,
): Promise<{ slug: string; document: CanvasDocument }> {
  return request<{ slug: string; document: CanvasDocument }>(fetcher, workspace, '/create', {
    method: 'POST',
    body: JSON.stringify(name === undefined ? {} : { name }),
  });
}

/** 整份保存(CAS)。 */
export async function saveCanvas(
  workspace: string,
  slug: string,
  document: CanvasDocument,
  baseRevision: number,
  fetcher: CanvasFetcher = fetch,
): Promise<CanvasDocument> {
  const data = await request<{ document: CanvasDocument }>(fetcher, workspace, `/${encodeURIComponent(slug)}`, {
    method: 'PUT',
    body: JSON.stringify({ document, baseRevision }),
  });
  return data.document;
}

/** 改名。 */
export async function renameCanvas(
  workspace: string,
  slug: string,
  name: string,
  baseRevision: number,
  fetcher: CanvasFetcher = fetch,
): Promise<CanvasDocument> {
  const data = await request<{ document: CanvasDocument }>(fetcher, workspace, `/${encodeURIComponent(slug)}`, {
    method: 'PATCH',
    body: JSON.stringify({ name, baseRevision }),
  });
  return data.document;
}

/** 删除(目录进 .trash)。 */
export async function deleteCanvas(
  workspace: string,
  slug: string,
  fetcher: CanvasFetcher = fetch,
): Promise<void> {
  await request<{ removed: boolean }>(fetcher, workspace, `/${encodeURIComponent(slug)}`, { method: 'DELETE' });
}

/** 解析订阅:场景 → 实际 dataset。 */
export async function resolveCanvasSubscription(
  workspace: string,
  subscription: CanvasSubscription,
  fetcher: CanvasFetcher = fetch,
): Promise<{ id: string; params?: Readonly<Record<string, unknown>>; via: 'scene' | 'dataset' } | null> {
  const data = await request<{ resolved: { id: string; params?: Readonly<Record<string, unknown>>; via: 'scene' | 'dataset' } | null }>(
    fetcher,
    workspace,
    '/resolve',
    { method: 'POST', body: JSON.stringify({ subscription }) },
  );
  return data.resolved;
}
