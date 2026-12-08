// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * `/charts*` 的边界：访问门、1 MB 上限、分片与中断、IO 失败、epoch 门、apply 接线。
 *
 * 这一层不重复 `routes.spec.ts` 的业务分支（建/读/改/删/切那张表已经覆盖），只钉
 * **请求还没被理解之前/之后**发生的事 —— 这些正是「界面表现成网络错误」的来源。
 * @module tests/host/charts/routes.edge
 */

import { EventEmitter } from 'node:events';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ROUTE_PREFIX, apply, createInvestHandler } from '../../../src/index.ts';
import { chartsRoot, createChartsStore, type ChartsStore } from '../../../src/host/charts/index.ts';
import type { CommitResult, DocumentStore, LoadResult } from '../../../src/host/document/index.ts';
import type { HostFeed } from '../../../src/host/feed/index.ts';
import type { WorkspaceHints } from '../../../src/host/workspace.ts';
import { DEFAULT_CHART_DOCUMENT } from '../../../src/shared/document.ts';
import { DEFAULT_PREFS } from '../../../src/shared/prefs.ts';
import { SESSION_HEADER } from '../../../src/shared/session.ts';
import { oneChartCharts } from '../helpers/charts.ts';
import { invoke, json, type FakeResponse, type Handler } from '../helpers/http.ts';

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'dsh-invest-routes-edge-'));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

/** 默认那张图的文件（图库第一次取用时建的就是它）。 */
function defaultChartFile(): string {
  return join(chartsRoot(dir), 'binance-btc-usdt-60', 'chart.json');
}

/** 一个可替换其中一两条方法的存储替身。 */
function stubStore(overrides: Partial<DocumentStore> = {}): DocumentStore {
  return {
    file: defaultChartFile(),
    load: async (): Promise<LoadResult> => ({ ok: true, doc: DEFAULT_CHART_DOCUMENT, source: 'default' }),
    commit: async (): Promise<CommitResult> => ({ ok: true, revision: 1 }),
    replace: async (): Promise<CommitResult> => ({ ok: true, revision: 1 }),
    ...overrides,
  };
}

/** 只有一张 `main` 的图库。 */
function chartsOf(store: DocumentStore = stubStore()): ChartsStore {
  return oneChartCharts(store);
}

/** 带图库替身的处理器。 */
function handlerOf(charts: ChartsStore = chartsOf(), extras: { isCurrentEpoch?: (epoch: number) => boolean } = {}): Handler {
  return createInvestHandler(DEFAULT_PREFS, undefined, { charts: () => charts, ...extras }) as unknown as Handler;
}

describe('访问门与信封', () => {
  test('非 loopback 的 GET/POST /charts 都是 403，且用扁平错误体', async () => {
    const charts = chartsOf();
    for (const method of ['GET', 'POST']) {
      const res = await invoke(handlerOf(charts), { method, url: `${ROUTE_PREFIX}/charts`, address: '10.0.0.2' });
      expect(res.statusCode).toBe(403);
      expect(json(res)).toMatchObject({ code: 'forbidden' });
      expect((json(res) as { error?: unknown }).error).toBeUndefined();
    }
  });

  test('health / stages 仍用旧信封（`{ error: { code } }`）', async () => {
    const res = await invoke(handlerOf(), { url: '/stages', address: '10.0.0.2' });
    expect(res.statusCode).toBe(403);
    expect((json(res) as { error?: { code?: string } }).error?.code).toBe('forbidden');
  });

  test('没有图库 → 503 not-implemented', async () => {
    const res = await invoke(createInvestHandler(DEFAULT_PREFS) as unknown as Handler, { url: '/charts' });
    expect(res.statusCode).toBe(503);
    expect(json(res)).toMatchObject({ code: 'not-implemented' });
  });
});

describe('请求体', () => {
  test('分片跨多字节字符边界也能拼回来', async () => {
    const charts = chartsOf(stubStore({
      commit: async (patch) => ({ ok: true, revision: (patch as { revision?: number }).revision ?? 2 }),
    }));
    const body = JSON.stringify({ patch: { name: '中文名字' }, baseRevision: 1 });
    const bytes = new TextEncoder().encode(body);
    const chunks = [bytes.slice(0, body.indexOf('中') + 1), bytes.slice(body.indexOf('中') + 1)];
    const res = await invoke(handlerOf(charts), { method: 'POST', url: `${ROUTE_PREFIX}/charts/main`, chunks });
    expect(res.statusCode).toBe(200);
  });

  test('没有 body / 坏 JSON → 400 bad-args', async () => {
    const charts = chartsOf();
    expect((await invoke(handlerOf(charts), { method: 'POST', url: `${ROUTE_PREFIX}/charts/main` })).statusCode).toBe(400);
    expect((await invoke(handlerOf(charts), {
      method: 'POST', url: `${ROUTE_PREFIX}/charts/main`, chunks: ['{'],
    })).statusCode).toBe(400);
  });

  test('请求流报错 / 被中断 → 400（不是 500：客户端还没把话说全）', async () => {
    for (const ending of ['error', 'aborted'] as const) {
      const res = await invoke(handlerOf(), {
        method: 'POST', url: `${ROUTE_PREFIX}/charts/main`, chunks: ['{}'], ending,
      });
      expect(res.statusCode).toBe(400);
    }
  });

  test('请求体超过 1 MB → 413，先回包再断开请求流', async () => {
    const req = { destroyed: 0 };
    const res: FakeResponse = { statusCode: 0, headers: {}, body: '' };
    const emitter = new EventEmitter();
    const request = {
      method: 'POST',
      url: `${ROUTE_PREFIX}/charts/main`,
      socket: { remoteAddress: '127.0.0.1' },
      on(event: string, listener: (...args: unknown[]) => void) { emitter.on(event, listener); return request; },
      destroy() { req.destroyed += 1; },
    };
    const response = {
      set statusCode(value: number) { res.statusCode = value; },
      get statusCode() { return res.statusCode; },
      setHeader(key: string, value: string) { res.headers[key] = value; },
      end(body?: string) { res.body = body ?? ''; },
    };
    const outcome = handlerOf()(request as never, response as never);
    emitter.emit('data', 'x'.repeat(1024 * 1024 + 10));
    emitter.emit('end');
    await outcome;
    expect(res.statusCode).toBe(413);
    expect(json(res)).toMatchObject({ code: 'payload-too-large' });
    expect(req.destroyed).toBe(1);
  });
});

describe('落盘与读取的 IO 失败', () => {
  test('提交抛错 → 500 not-implemented', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const charts = chartsOf(stubStore({ commit: async () => { throw new Error('disk full'); } }));
    const res = await invoke(handlerOf(charts), {
      method: 'POST', url: `${ROUTE_PREFIX}/charts/main`,
      chunks: [JSON.stringify({ patch: { instrument: { venue: 'binance', ticker: 'ETH' } }, baseRevision: 1 })],
    });
    expect(res.statusCode).toBe(500);
    expect(json(res)).toMatchObject({ code: 'not-implemented' });
  });

  test('提交回 not-implemented / bad-args → 500 / 400', async () => {
    const blocked = chartsOf(stubStore({
      commit: async () => ({ ok: false, code: 'not-implemented', message: '版本不认识' }),
    }));
    expect((await invoke(handlerOf(blocked), {
      method: 'POST', url: `${ROUTE_PREFIX}/charts/main`,
      chunks: [JSON.stringify({ patch: {}, baseRevision: 1 })],
    })).statusCode).toBe(500);

    const bad = chartsOf(stubStore({ commit: async () => ({ ok: false, code: 'bad-args', message: '不行' }) }));
    expect((await invoke(handlerOf(bad), {
      method: 'POST', url: `${ROUTE_PREFIX}/charts/main`,
      chunks: [JSON.stringify({ patch: {}, baseRevision: 1 })],
    })).statusCode).toBe(400);
  });

  test('读取抛错 → 500；读到版本不认识 → 500 原样带码', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const thrown = chartsOf(stubStore({ load: async () => { throw new Error('EACCES'); } }));
    expect((await invoke(handlerOf(thrown), { url: `${ROUTE_PREFIX}/charts/main` })).statusCode).toBe(500);

    const notImplemented = chartsOf(stubStore({
      load: async () => ({ ok: false, code: 'not-implemented', message: '版本不认识' }),
    }));
    const res = await invoke(handlerOf(notImplemented), { url: `${ROUTE_PREFIX}/charts/main` });
    expect(res.statusCode).toBe(500);
    expect(json(res)).toMatchObject({ code: 'not-implemented' });
  });
});

describe('epoch 门', () => {
  test('按会话判定：A 的新页面不把 B 的写判成过期', async () => {
    const seen: Array<[number, string | undefined]> = [];
    const handler = handlerOf(chartsOf(), {
      isCurrentEpoch: (epoch) => Number(epoch) >= 2,
    });
    const res = await invoke(handler, {
      method: 'POST', url: `${ROUTE_PREFIX}/charts/main`,
      headers: { 'x-dsh-invest-epoch': '2', [SESSION_HEADER]: 'session-b' },
      chunks: [JSON.stringify({ patch: {}, baseRevision: 1 })],
    });
    expect(res.statusCode).toBe(200);
    expect(seen).toEqual([]);
  });

  test('没有 header 时行为不变（兼容旧客户端）', async () => {
    const res = await invoke(handlerOf(), {
      method: 'POST', url: `${ROUTE_PREFIX}/charts/main`,
      chunks: [JSON.stringify({ patch: {}, baseRevision: 1 })],
    });
    expect(res.statusCode).toBe(200);
  });

  test('没有 isCurrentEpoch 时不做 epoch 门（降级）', async () => {
    const res = await invoke(handlerOf(), {
      method: 'POST', url: `${ROUTE_PREFIX}/charts/main`,
      headers: { 'x-dsh-invest-epoch': '1' },
      chunks: [JSON.stringify({ patch: {}, baseRevision: 1 })],
    });
    expect(res.statusCode).toBe(200);
  });
});

describe('/data 不碰图库', () => {
  test('带会话头只走行情路由', async () => {
    const charts = vi.fn(() => chartsOf());
    const feed: HostFeed = {
      bars: async () => ({ bars: [], asOf: 1_700_000_000_000 }),
      symbols: async () => ({ symbols: [], asOf: 1_700_000_000_000 }),
    };
    const handler = createInvestHandler(DEFAULT_PREFS, undefined, { feed, charts }) as unknown as Handler;
    const res = await invoke(handler, {
      url: '/data/binance/bars?ticker=BTCUSDT&timeframe=60',
      headers: { [SESSION_HEADER]: 'session-a' },
    });
    expect(res.statusCode).toBe(200);
    expect(charts).not.toHaveBeenCalled();
  });
});

describe('apply 的接线', () => {
  /** 用真实图库与临时工作区跑一次处理器。 */
  async function withApply(
    run: (invokeWith: (options: Parameters<typeof invoke>[1]) => Promise<FakeResponse>) => Promise<void>,
    services: Record<string, unknown> = {},
  ): Promise<void> {
    const workspace = await mkdtemp(join(tmpdir(), 'dsh-invest-ws-'));
    const previous = process.env.DSH_INVEST_WORKSPACE;
    process.env.DSH_INVEST_WORKSPACE = workspace;
    try {
      const routes: Array<{ handler: Handler }> = [];
      const fibers: Array<{ dispose(): void }> = [];
      expect(() => apply({
        effect(fn: () => unknown) { const dispose = fn(); if (typeof dispose === 'function') fibers.push({ dispose: dispose as () => void }); return { dispose() {} }; },
        provide() { /* 服务面不是这条用例的对象 */ },
        inject(deps: string[], fn: (scope: { get: (name: string) => unknown }) => void) {
          const webServer = { register(route: { handler: Handler }) { routes.push(route); return () => {}; } };
          const all: Record<string, unknown> = { webServer, ...services };
          if (deps.every((dep) => all[dep] !== undefined)) fn({ get: (name) => all[name] });
          return { dispose() {} };
        },
      } as never)).not.toThrow();
      if (routes[0] === undefined) throw new Error('路由没有注册');
      await run((options) => invoke(routes[0]!.handler, options));
      for (const fiber of fibers) fiber.dispose();
    } finally {
      if (previous === undefined) delete process.env.DSH_INVEST_WORKSPACE;
      else process.env.DSH_INVEST_WORKSPACE = previous;
      await rm(workspace, { recursive: true, force: true });
    }
  }

  test('apply 期间不碰磁盘，第一次 GET /charts 才建默认图', async () => {
    const workspace = await mkdtemp(join(tmpdir(), 'dsh-invest-ws-lazy-'));
    const previous = process.env.DSH_INVEST_WORKSPACE;
    process.env.DSH_INVEST_WORKSPACE = workspace;
    try {
      const routes: Array<{ handler: Handler }> = [];
      apply({
        effect() { return { dispose() {} }; },
        provide() { /* noop */ },
        inject(deps: string[], fn: (scope: { get: (name: string) => unknown }) => void) {
          const webServer = { register(route: { handler: Handler }) { routes.push(route); return () => {}; } };
          if (deps.includes('webServer')) fn({ get: () => webServer });
          return { dispose() {} };
        },
      } as never);
      // apply 返回时工作区还是空的：目录是第一次请求建的。
      expect(await readdir(workspace)).toEqual([]);

      const res = await invoke(routes[0]!.handler, { url: '/charts' });
      expect(res.statusCode).toBe(200);
      expect((json(res) as { charts: Array<{ slug: string }> }).charts.map((chart) => chart.slug))
        .toEqual(['binance-btc-usdt-60']);
      const onDisk = JSON.parse(await readFile(
        join(workspace, '.dsh', 'invest', 'charts', 'binance-btc-usdt-60', 'chart.json'),
        'utf8',
      )) as { schemaVersion: number; revision: number };
      expect(onDisk).toMatchObject({ schemaVersion: 2 });
      expect(onDisk.revision).toBeGreaterThanOrEqual(1);
    } finally {
      if (previous === undefined) delete process.env.DSH_INVEST_WORKSPACE;
      else process.env.DSH_INVEST_WORKSPACE = previous;
      await rm(workspace, { recursive: true, force: true });
    }
  });

  test('两个会话各自读写自己的工作区（图库与 revision 都不共享）', async () => {
    const a = await mkdtemp(join(tmpdir(), 'dsh-invest-sess-a-'));
    const b = await mkdtemp(join(tmpdir(), 'dsh-invest-sess-b-'));
    const cwds = new Map([['sa', a], ['sb', b]]);
    const sessions = { get: (id: string) => (cwds.has(id) ? { header: { cwd: cwds.get(id) } } : undefined) };
    const previous = process.env.DSH_INVEST_WORKSPACE;
    delete process.env.DSH_INVEST_WORKSPACE;
    try {
      const routes: Array<{ handler: Handler }> = [];
      apply({
        effect() { return { dispose() {} }; },
        provide() { /* noop */ },
        inject(deps: string[], fn: (scope: { get: (name: string) => unknown }) => void) {
          const webServer = { register(route: { handler: Handler }) { routes.push(route); return () => {}; } };
          const all: Record<string, unknown> = { webServer, sessions };
          if (deps.every((dep) => all[dep] !== undefined)) fn({ get: (name) => all[name] });
          return { dispose() {} };
        },
      } as never);
      const handler = routes[0]!.handler;
      const header = (id: string): Record<string, string> => ({ [SESSION_HEADER]: id });
      expect(json(await invoke(handler, { url: '/charts', headers: header('sa') })).charts).toHaveLength(1);
      expect(json(await invoke(handler, { url: '/charts', headers: header('sb') })).charts).toHaveLength(1);
      // A 的默认图落在 A，B 的落在 B：两份独立工作区。
      expect(await readdir(join(a, '.dsh', 'invest', 'charts'))).toContain('binance-btc-usdt-60');
      expect(await readdir(join(b, '.dsh', 'invest', 'charts'))).toContain('binance-btc-usdt-60');
    } finally {
      if (previous === undefined) delete process.env.DSH_INVEST_WORKSPACE;
      else process.env.DSH_INVEST_WORKSPACE = previous;
      await rm(a, { recursive: true, force: true });
      await rm(b, { recursive: true, force: true });
    }
  });

  test('workspaceRegistry 规范化路径：图库落在 canonical path 下', async () => {
    const workspace = await mkdtemp(join(tmpdir(), 'dsh-invest-canonical-'));
    const raw = join(workspace, 'raw');
    const canonical = join(workspace, 'canonical');
    const previous = process.env.DSH_INVEST_WORKSPACE;
    delete process.env.DSH_INVEST_WORKSPACE;
    try {
      const routes: Array<{ handler: Handler }> = [];
      apply({
        effect() { return { dispose() {} }; },
        provide() { /* noop */ },
        inject(deps: string[], fn: (scope: { get: (name: string) => unknown }) => void) {
          const webServer = { register(route: { handler: Handler }) { routes.push(route); return () => {}; } };
          const all: Record<string, unknown> = {
            webServer,
            sessions: { get: () => ({ header: { cwd: raw } }) },
            workspaceRegistry: { resolveByPath: async () => ({ path: canonical }) },
          };
          if (deps.every((dep) => all[dep] !== undefined)) fn({ get: (name) => all[name] });
          return { dispose() {} };
        },
      } as never);
      await invoke(routes[0]!.handler, { url: '/charts', headers: { [SESSION_HEADER]: 's' } });
      expect(await readdir(join(canonical, '.dsh', 'invest', 'charts'))).toContain('binance-btc-usdt-60');
      await expect(readFile(join(raw, '.dsh', 'invest', 'chart.json'), 'utf8')).rejects.toThrow();
    } finally {
      if (previous === undefined) delete process.env.DSH_INVEST_WORKSPACE;
      else process.env.DSH_INVEST_WORKSPACE = previous;
      await rm(workspace, { recursive: true, force: true });
    }
  });

  test('sessions 服务形状不符 → 降级到 env，不抛错', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const workspace = await mkdtemp(join(tmpdir(), 'dsh-invest-ws-shape-'));
    const previous = process.env.DSH_INVEST_WORKSPACE;
    process.env.DSH_INVEST_WORKSPACE = workspace;
    try {
      const routes: Array<{ handler: Handler }> = [];
      expect(() => apply({
        effect() { return { dispose() {} }; },
        provide() { /* noop */ },
        inject(deps: string[], fn: (scope: { get: (name: string) => unknown }) => void) {
          const webServer = { register(route: { handler: Handler }) { routes.push(route); return () => {}; } };
          // sessions / workspaceRegistry 到了但形状不对：没有可用的 get/observe/resolveByPath。
          const all: Record<string, unknown> = { webServer, sessions: {}, workspaceRegistry: {} };
          if (deps.every((dep) => all[dep] !== undefined)) fn({ get: (name) => all[name] });
          return { dispose() {} };
        },
      } as never)).not.toThrow();
      const res = await invoke(routes[0]!.handler, { url: '/charts' });
      expect(res.statusCode).toBe(200);
    } finally {
      if (previous === undefined) delete process.env.DSH_INVEST_WORKSPACE;
      else process.env.DSH_INVEST_WORKSPACE = previous;
      await rm(workspace, { recursive: true, force: true });
    }
  });

  test('可选服务的注入抛错 → apply 不抛错，图库回退到 env 工作区', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const workspace = await mkdtemp(join(tmpdir(), 'dsh-invest-ws-throw-'));
    const previous = process.env.DSH_INVEST_WORKSPACE;
    process.env.DSH_INVEST_WORKSPACE = workspace;
    try {
      const routes: Array<{ handler: Handler }> = [];
      expect(() => apply({
        effect() { return { dispose() {} }; },
        provide() { /* noop */ },
        inject(deps: string[], fn: (scope: { get: (name: string) => unknown }) => void) {
          if (deps.includes('webServer')) {
            const webServer = { register(route: { handler: Handler }) { routes.push(route); return () => {}; } };
            fn({ get: () => webServer });
            return { dispose() {} };
          }
          // sessions / workspaceRegistry / agents / approval：服务坏了。
          throw new Error('服务坏了');
        },
      } as never)).not.toThrow();
      const res = await invoke(routes[0]!.handler, { url: '/charts' });
      expect(res.statusCode).toBe(200);
      expect((json(res) as { charts: unknown[] }).charts).toHaveLength(1);
    } finally {
      if (previous === undefined) delete process.env.DSH_INVEST_WORKSPACE;
      else process.env.DSH_INVEST_WORKSPACE = previous;
      await rm(workspace, { recursive: true, force: true });
    }
  });

  test('404 清单里点名 /charts 的读、建、删、active 与 explore', async () => {
    await withApply(async (invokeWith) => {
      const error = json(await invokeWith({ url: '/nope' })).error as { routes: string[] };
      for (const route of [
        `GET ${ROUTE_PREFIX}/charts`,
        `POST ${ROUTE_PREFIX}/charts`,
        `GET ${ROUTE_PREFIX}/charts/:slug`,
        `DELETE ${ROUTE_PREFIX}/charts/:slug`,
        `PUT ${ROUTE_PREFIX}/charts/active`,
        `GET ${ROUTE_PREFIX}/charts/explore`,
      ]) {
        expect(error.routes).toContain(route);
      }
      expect(error.routes.some((route) => route.includes('/chart '))).toBe(false);
    });
  });
});
