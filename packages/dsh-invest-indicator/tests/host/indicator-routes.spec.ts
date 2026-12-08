// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * `/dsh-invest-indicator/*` 路由：本机门、搜索、来源增删与错误信封。
 */

import { Readable } from 'node:stream';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { createIndicatorStore } from '../../src/host/store.ts';
import {
  createIndicatorHandler,
  type IndicatorRequest,
  type IndicatorResponse,
} from '../../src/host/routes.ts';

const ROOT = new URL('../fixtures/official/', import.meta.url);
const OFFICIAL = new URL('index.json', ROOT).pathname;
const OPENMARKET = pathToFileURL(new URL('openmarket/index.json', ROOT).pathname).toString();
const dirs: string[] = [];
const stores: ReturnType<typeof createIndicatorStore>[] = [];

afterEach(async () => {
  for (const store of stores.splice(0)) store.close();
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

interface Sent {
  status: number;
  body: string;
  headers: Record<string, string>;
}

function responseOf(): { res: IndicatorResponse; sent: Sent } {
  const sent: Sent = { status: 0, body: '', headers: {} };
  const res: IndicatorResponse = {
    set statusCode(value: number) { sent.status = value; },
    get statusCode() { return sent.status; },
    setHeader(name, value) { sent.headers[name] = value; },
    end(body = '') { sent.body = body; },
  };
  return { res, sent };
}

async function call(
  handler: ReturnType<typeof createIndicatorHandler>,
  url: string,
  options: { method?: string; body?: string; remote?: string; headers?: Record<string, string> } = {},
): Promise<Sent> {
  const body = options.body ?? '';
  const req = Object.assign(
    body === '' ? Readable.from([]) : Readable.from([Buffer.from(body)]),
    {
      url,
      method: options.method ?? 'GET',
      socket: { remoteAddress: options.remote ?? '127.0.0.1' },
      headers: {
        ...(options.method === 'POST' ? { 'content-type': 'application/json' } : {}),
        ...options.headers,
      },
    },
  ) as unknown as IndicatorRequest;
  const { res, sent } = responseOf();
  await handler(req, res);
  return sent;
}

async function setup(): Promise<{ handler: ReturnType<typeof createIndicatorHandler>; dir: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-indicator-routes-'));
  dirs.push(dir);
  const env = {
    DSH_E2E_ALLOW_LOOPBACK_SOURCES: '1',
    DSH_INVEST_INDICATOR_OFFICIAL_INDEX: OFFICIAL,
  } as NodeJS.ProcessEnv;
  const storesByWorkspace = new Map<string, ReturnType<typeof createIndicatorStore>>();
  const storeFor = (workspace?: string) => {
    const key = workspace ?? '';
    const existing = storesByWorkspace.get(key);
    if (existing !== undefined) return existing;
    const store = createIndicatorStore({
      file: join(dir, 'indicators.sqlite'),
      ...(workspace === undefined ? {} : { workspaceFile: join(workspace, '.dsh', 'invest', 'indicators.sqlite'), workspaceKey: workspace }),
      env,
    });
    storesByWorkspace.set(key, store);
    stores.push(store);
    return store;
  };
  return { handler: createIndicatorHandler({ store: storeFor, warn: () => {} }), dir };
}

describe('指标库路由', () => {
  it('拒绝非本机请求', async () => {
    const { handler } = await setup();
    const sent = await call(handler, '/search', { remote: '10.0.0.2' });
    expect(sent.status).toBe(403);
  });

  it('搜索自动同步官方源并返回分页字段', async () => {
    const { handler } = await setup();
    const sent = await call(handler, '/search?q=ema&limit=5');
    expect(sent.status).toBe(200);
    const body = JSON.parse(sent.body) as { ok: boolean; items: unknown[]; total: number; hasMore: boolean };
    expect(body.ok).toBe(true);
    expect(body.total).toBeGreaterThan(0);
    expect(body.items.length).toBeLessThanOrEqual(5);
    expect(typeof body.hasMore).toBe('boolean');
  });

  it('读取源码与未知 id', async () => {
    const { handler } = await setup();
    const search = await call(handler, '/search?limit=1');
    const body = JSON.parse(search.body) as { items: { id: string }[] };
    const id = body.items[0]!.id;
    const source = await call(handler, `/source?id=${encodeURIComponent(id)}`);
    expect(source.status).toBe(200);
    expect((JSON.parse(source.body) as { source: string }).source).toContain('//@version=6');
    const missing = await call(handler, '/source?id=missing');
    expect(missing.status).toBe(404);
  });

  it('添加第三方源、列出来源并拒绝移除官方源', async () => {
    const { handler } = await setup();
    const added = await call(handler, '/sources', {
      method: 'POST',
      body: JSON.stringify({ url: OPENMARKET, trusted: true }),
    });
    expect(added.status).toBe(200);
    const sources = await call(handler, '/sources');
    const list = JSON.parse(sources.body) as { sources: { id: string; kind: string }[] };
    const third = list.sources.find((one) => one.kind === 'thirdparty');
    expect(third).toBeDefined();
    const official = list.sources.find((one) => one.kind === 'official');
    const removedOfficial = await call(handler, `/sources?id=${encodeURIComponent(official!.id)}`, { method: 'DELETE' });
    expect(removedOfficial.status).toBe(409);
    const removed = await call(handler, `/sources?id=${encodeURIComponent(third!.id)}`, { method: 'DELETE' });
    expect(removed.status).toBe(200);
  });

  it('来源表单缺地址回 400', async () => {
    const { handler } = await setup();
    const sent = await call(handler, '/sources', { method: 'POST', body: '{}' });
    expect(sent.status).toBe(400);
  });

  it('写接口只接受 application/json', async () => {
    const { handler } = await setup();
    const sent = await call(handler, '/save', {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: JSON.stringify({ title: 'x', pine: '//@version=6' }),
    });
    expect(sent.status).toBe(415);
  });

  it('保存到工作区、读取我的、收藏原生 id、删除', async () => {
    const { handler, dir } = await setup();
    const workspace = join(dir, 'workspace');
    const headers = { 'x-dsh-invest-workspace': workspace };
    const saved = await call(handler, '/save', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        title: 'E2E 我的均线', scope: 'workspace', family: 'trend', overlay: true,
        pine: '//@version=6\nindicator("E2E")\nplot(close)',
      }),
    });
    expect(saved.status).toBe(200);
    const id = (JSON.parse(saved.body) as { id: string }).id;
    const mine = await call(handler, '/search?scope=mine&limit=10', { headers });
    expect(mine.status).toBe(200);
    expect((JSON.parse(mine.body) as { items: { id: string; title: string }[] }).items)
      .toContainEqual(expect.objectContaining({ id, title: 'E2E 我的均线' }));
    const fav = await call(handler, '/favorite', {
      method: 'POST', headers, body: JSON.stringify({ id: 'native:macd', favorite: true }),
    });
    expect(fav.status).toBe(200);
    const favorites = await call(handler, '/search?scope=all&favorite=true', { headers });
    expect((JSON.parse(favorites.body) as { nativeFavoriteIds: string[] }).nativeFavoriteIds).toContain('native:macd');
    const removed = await call(handler, '/delete', {
      method: 'POST', headers, body: JSON.stringify({ id }),
    });
    expect(removed.status).toBe(200);
    const after = await call(handler, '/search?scope=mine&limit=10', { headers });
    expect((JSON.parse(after.body) as { items: unknown[] }).items).toHaveLength(0);
  });
});
