// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * /dsh-invest-canvas/*:本机门、工作区头、列表/读写/改名/删除/订阅解析与失败码。
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Readable } from 'node:stream';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatasetInfo, SceneInfo } from 'dsh-invest';
import { handleCanvasRoute, writeCanvasNotFound, type CanvasRouteRequest, type CanvasRouteResponse } from '../../src/host/routes.ts';
import { createCanvasStore } from '../../src/host/store.ts';

let workspace = '';

beforeEach(async () => {
  workspace = await mkdtemp(join(tmpdir(), 'dsh-canvas-routes-'));
});

afterEach(async () => {
  await rm(workspace, { recursive: true, force: true });
});

interface FakeResponse extends CanvasRouteResponse {
  readonly status: number;
  readonly headers: Record<string, string>;
  readonly body: string;
  readonly json: () => Record<string, unknown>;
}

function request(method: string, url: string, body?: unknown, options: {
  readonly remoteAddress?: string;
  readonly workspace?: string | null;
} = {}): CanvasRouteRequest {
  const stream = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
  const headers: Record<string, string> = {};
  if (options.workspace !== null) headers['x-dsh-invest-workspace'] = options.workspace ?? workspace;
  return Object.assign(stream, {
    method,
    url,
    headers,
    socket: { remoteAddress: options.remoteAddress ?? '127.0.0.1' },
  }) as unknown as CanvasRouteRequest;
}

function response(): FakeResponse {
  let status = 200;
  let body = '';
  const headers: Record<string, string> = {};
  const res = {
    get status() { return status; },
    set statusCode(value: number) { status = value; },
    get statusCode() { return status; },
    get headers() { return headers; },
    get body() { return body; },
    setHeader(name: string, value: string) { headers[name] = value; },
    end(text?: string) { body = text ?? ''; },
    json() { return JSON.parse(body) as Record<string, unknown>; },
  };
  return res as unknown as FakeResponse;
}

const datasets = [{ id: 'sina:global', title: { zh: '全球', en: 'Global' } }] as unknown as readonly DatasetInfo[];
const scenes = [{
  id: 'market:global',
  title: { zh: '全球', en: 'Global' },
  candidates: [{ source: 'sina:global' }],
}] as unknown as readonly SceneInfo[];

function deps() {
  return { store: createCanvasStore(), datasets: () => datasets, scenes: () => scenes };
}

async function call(method: string, url: string, body?: unknown, options?: Parameters<typeof request>[3]): Promise<FakeResponse> {
  const res = response();
  const handled = await handleCanvasRoute(request(method, url, body, options), res, deps());
  expect(handled).toBe(true);
  return res;
}

describe('画布路由', () => {
  it('非本机拒绝;前缀之外不认领', async () => {
    const denied = await call('GET', '/dsh-invest-canvas/list', undefined, { remoteAddress: '10.0.0.8' });
    expect(denied.status).toBe(403);

    const res = response();
    const handled = await handleCanvasRoute(request('GET', '/dsh-invest-other'), res, deps());
    expect(handled).toBe(false);
    expect(res.body).toBe('');
  });

  it('没有工作区头是 400,不退回进程目录', async () => {
    const res = await call('GET', '/dsh-invest-canvas/list', undefined, { workspace: null });
    expect(res.status).toBe(400);
    expect(res.json()['code']).toBe('bad-args');
  });

  it('create → list → get → save → rename → delete', async () => {
    const created = await call('POST', '/dsh-invest-canvas/create', { name: 'Logic' });
    expect(created.status).toBe(201);
    const slug = (created.json()['data'] as { slug: string }).slug;
    expect(slug).toBe('logic');

    const listed = await call('GET', '/dsh-invest-canvas/list');
    expect((listed.json()['data'] as { canvases: unknown[] }).canvases).toHaveLength(1);

    const loaded = await call('GET', `/dsh-invest-canvas/${slug}`);
    const document = (loaded.json()['data'] as { document: Record<string, unknown> }).document;
    expect(document['name']).toBe('Logic');

    const saved = await call('PUT', `/dsh-invest-canvas/${slug}`, {
      document: { ...document, name: 'Logic 2' },
      baseRevision: 1,
    });
    expect(saved.status).toBe(200);
    expect((saved.json()['data'] as { document: { revision: number } }).document.revision).toBe(2);

    const stale = await call('PUT', `/dsh-invest-canvas/${slug}`, { document, baseRevision: 1 });
    expect(stale.status).toBe(409);
    expect(stale.json()).toMatchObject({ code: 'stale-revision', revision: 2 });

    const renamed = await call('PATCH', `/dsh-invest-canvas/${slug}`, { name: 'Renamed', baseRevision: 2 });
    expect((renamed.json()['data'] as { document: { name: string } }).document.name).toBe('Renamed');

    const removed = await call('DELETE', `/dsh-invest-canvas/${slug}`);
    expect(removed.status).toBe(200);
    const missing = await call('GET', `/dsh-invest-canvas/${slug}`);
    expect(missing.status).toBe(404);
  });

  it('订阅解析:场景优先,其次 dataset,都不在册回 null', async () => {
    const byScene = await call('POST', '/dsh-invest-canvas/resolve', {
      subscription: { id: 'sina:global', scene: 'market:global', params: { limit: 2 } },
    });
    expect((byScene.json()['data'] as { resolved: { id: string; via: string } }).resolved).toMatchObject({
      id: 'market:global',
      via: 'scene',
    });

    const byDataset = await call('POST', '/dsh-invest-canvas/resolve', {
      subscription: { id: 'sina:global' },
    });
    expect((byDataset.json()['data'] as { resolved: { via: string } }).resolved.via).toBe('dataset');

    const unknown = await call('POST', '/dsh-invest-canvas/resolve', {
      subscription: { id: 'nope:none' },
    });
    expect((unknown.json()['data'] as { resolved: unknown }).resolved).toBeNull();
  });

  it('未知路径 404;方法不对 405;坏请求体 400', async () => {
    const notFound = await call('GET', '/dsh-invest-canvas');
    expect(notFound.status).toBe(404);

    const method = await call('POST', '/dsh-invest-canvas/list');
    expect(method.status).toBe(405);
    expect(method.headers['allow']).toContain('GET');

    const bad = await call('PUT', '/dsh-invest-canvas/anything', { baseRevision: -1, document: {} });
    expect(bad.status).toBe(400);
  });

  it('包装器兜底 404 也走同一个 JSON 形状', () => {
    const res = response();
    writeCanvasNotFound(request('GET', '/whatever'), res);
    expect(res.status).toBe(404);
    expect(res.json()['ok']).toBe(false);
  });
});
