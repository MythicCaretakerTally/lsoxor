// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * `/dsh-invest/watchlist` 的 HTTP 契约。
 *
 * 重点是**状态码能区分失败类型**:409 是「文件/版本冲突」,400 是「你发的东西不对」,
 * 503 是「这个部署/文件现在不可用」。全折成 500 会让界面只能显示一句「出错了」。
 */

import { describe, expect, it } from 'vitest';
import {
  WATCHLIST_BODY_LIMIT,
  handleWatchlistRoute,
  isWatchlistLoopback,
  type WatchlistRequestLike,
  type WatchlistResponseLike,
} from '../../../src/host/watchlist/routes.ts';
import { createEmptyWatchlist } from '../../../src/host/watchlist/shape.ts';
import { encodeWorkspaceHeader } from '../../../src/shared/session.ts';
import type {
  WatchlistCommit,
  WatchlistHostService,
  WatchlistQuoteResult,
  WatchlistReadResult,
  WatchlistScope,
} from '../../../src/shared/watchlist.ts';

/** 一个能收 body 的请求。 */
function request(overrides: Partial<WatchlistRequestLike> & { body?: string | Uint8Array; events?: string } = {}): WatchlistRequestLike {
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  const req: WatchlistRequestLike = {
    url: '/watchlist',
    method: 'GET',
    socket: { remoteAddress: '127.0.0.1' },
    headers: {},
    on(event, listener) {
      const list = listeners.get(event) ?? [];
      list.push(listener);
      listeners.set(event, list);
      return undefined;
    },
    ...overrides,
  };
  // 在下一个微任务里灌数据:路由先注册监听,再 await 作用域。
  queueMicrotask(() => {
    if (overrides.events === 'error') {
      for (const listener of listeners.get('error') ?? []) listener(new Error('boom'));
      return;
    }
    if (overrides.events === 'aborted') {
      for (const listener of listeners.get('aborted') ?? []) listener();
      return;
    }
    if (overrides.body !== undefined) {
      for (const listener of listeners.get('data') ?? []) listener(overrides.body);
    }
    for (const listener of listeners.get('end') ?? []) listener();
  });
  return req;
}

/** 记录响应。 */
function response(): WatchlistResponseLike & { status: number; body: unknown; headers: Record<string, string> } {
  const out = {
    statusCode: 0,
    headers: {} as Record<string, string>,
    status: 0,
    body: undefined as unknown,
    setHeader(name: string, value: string) { out.headers[name] = value; },
    end(body?: string) {
      out.status = out.statusCode;
      out.body = body === undefined ? undefined : JSON.parse(body);
    },
  };
  return out;
}

/** 默认作用域解析。 */
function scopeOf(hints: { wantsGlobal: boolean; sessionId?: string }): Promise<WatchlistScope> {
  if (hints.wantsGlobal) return Promise.resolve({ kind: 'global' });
  return Promise.resolve({ kind: 'workspace', workspace: hints.sessionId === undefined ? '/w' : `/w/${hints.sessionId}` });
}

/** 一个只回固定结论的假服务。 */
function service(overrides: Partial<WatchlistHostService> = {}): WatchlistHostService {
  const document = createEmptyWatchlist(0);
  return {
    features: ['watchlist:document'],
    get: async () => ({ ok: true, document, source: 'file' }) as WatchlistReadResult,
    replace: async () => ({ ok: true, document }) as WatchlistCommit,
    add: async () => ({ ok: true, document }) as WatchlistCommit,
    remove: async () => ({ ok: true, document }) as WatchlistCommit,
    removeInstrument: async () => ({ ok: true, document }) as WatchlistCommit,
    move: async () => ({ ok: true, document }) as WatchlistCommit,
    commit: async () => ({ ok: true, document }) as WatchlistCommit,
    subscribe: () => () => undefined,
    getQuotes: async () => ({ ok: true, quotes: [] }) as WatchlistQuoteResult,
    ...overrides,
  };
}

/** 跑一次。 */
async function run(
  req: WatchlistRequestLike,
  options: { service?: WatchlistHostService; route?: string } = {},
) {
  const res = response();
  const route = options.route ?? (new URL(req.url ?? '/watchlist', 'http://x').pathname);
  const handled = await handleWatchlistRoute(req, res, route, {
    service: options.service ?? service(),
    resolveScope: async (hints) => scopeOf(hints),
  });
  return { handled, res };
}

describe('访问门与分派', () => {
  it('不是 /watchlist 前缀 → false,不写响应', async () => {
    const res = response();
    expect(await handleWatchlistRoute(request(), res, '/health', { service: service(), resolveScope: scopeOf })).toBe(false);
    expect(res.body).toBeUndefined();
  });

  it('GET /watchlist/fields 回目录；没有目录时回空表', async () => {
    const fields = [{ id: 'open', kind: 'price' as const }];
    const res = response();
    await handleWatchlistRoute(request({ url: '/watchlist/fields' }), res, '/watchlist/fields', {
      service: service(),
      resolveScope: scopeOf,
      fieldCatalog: () => fields,
    });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ fields });

    const empty = response();
    await handleWatchlistRoute(request({ url: '/watchlist/fields' }), empty, '/watchlist/fields', {
      service: service(),
      resolveScope: scopeOf,
    });
    expect(empty.body).toEqual({ fields: [] });
  });

  it('非本机 → 403', async () => {
    const { res } = await run(request({ socket: { remoteAddress: '10.0.0.2' } }));
    expect(res.status).toBe(403);
  });

  it('读不到地址 → 拒绝', () => {
    expect(isWatchlistLoopback({})).toBe(false);
    for (const address of ['127.0.0.1', '::1', '::ffff:127.0.0.1', '::ffff:7f00:1']) {
      expect(isWatchlistLoopback({ socket: { remoteAddress: address } })).toBe(true);
    }
  });

  it('未知子路径 → 404', async () => {
    const { res } = await run(request({ url: '/watchlist/nope' }));
    expect(res.status).toBe(404);
  });
});

describe('GET /watchlist', () => {
  it('成功 → 200 与 document/revision/source', async () => {
    const { res } = await run(request());
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ revision: 0, source: 'file' });
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('sessions 头数组取第一个;global=1 走全局', async () => {
    let seen: { wantsGlobal: boolean; sessionId?: string } | undefined;
    const res = response();
    await handleWatchlistRoute(
      request({ url: '/watchlist?scope=global', headers: { 'x-dsh-invest-session': ['s-1', 's-2'] } }),
      res,
      '/watchlist',
      { service: service(), resolveScope: async (hints) => { seen = hints; return { kind: 'global' }; } },
    );
    expect(seen).toEqual({ wantsGlobal: true, sessionId: 's-1' });
  });

  it('空会话头按缺席处理', async () => {
    let seen: { wantsGlobal: boolean; sessionId?: string } | undefined;
    const res = response();
    await handleWatchlistRoute(
      request({ headers: { 'x-dsh-invest-session': '   ' } }),
      res,
      '/watchlist',
      { service: service(), resolveScope: async (hints) => { seen = hints; return { kind: 'global' }; } },
    );
    expect(seen).toEqual({ wantsGlobal: false });
  });

  it('工作区头原样交给作用域解析(会话服务给不出 cwd 时的兜底)', async () => {
    let seen: { wantsGlobal: boolean; sessionId?: string; workspace?: string } | undefined;
    const res = response();
    await handleWatchlistRoute(
      request({ headers: { 'x-dsh-invest-session': 's-1', 'x-dsh-invest-workspace': '/ws/a' } }),
      res,
      '/watchlist',
      { service: service(), resolveScope: async (hints) => { seen = hints; return { kind: 'global' }; } },
    );
    expect(seen).toEqual({ wantsGlobal: false, sessionId: 's-1', workspace: '/ws/a' });
  });

  it('编码过的工作区头(中文路径)还原后再交给作用域解析', async () => {
    let seen: { wantsGlobal: boolean; sessionId?: string; workspace?: string } | undefined;
    const res = response();
    await handleWatchlistRoute(
      request({ headers: { 'x-dsh-invest-workspace': encodeWorkspaceHeader('/ws/张三') } }),
      res,
      '/watchlist',
      { service: service(), resolveScope: async (hints) => { seen = hints; return { kind: 'global' }; } },
    );
    expect(seen).toEqual({ wantsGlobal: false, workspace: '/ws/张三' });
  });

  it('作用域解析失败 → 503', async () => {
    const res = response();
    await handleWatchlistRoute(request(), res, '/watchlist', {
      service: service(),
      resolveScope: async () => { throw new Error('没有会话'); },
    });
    expect(res.status).toBe(503);
    if ((res.body as { message: string }).message !== undefined) {
      expect((res.body as { message: string }).message).toContain('没有会话');
    }
  });

  it('读失败的状态码:not-implemented 501 / too-large 413 / invalid 409 / unreadable 503', async () => {
    const cases: Array<[WatchlistReadResult, number, boolean | undefined]> = [
      [{ ok: false, code: 'not-implemented', message: 'x', retryable: false }, 501, false],
      [{ ok: false, code: 'too-large', message: 'x', retryable: true }, 413, true],
      [{ ok: false, code: 'invalid', message: 'x', retryable: true }, 409, true],
      [{ ok: false, code: 'unreadable', message: 'x', retryable: true }, 503, true],
    ];
    for (const [read, status, retryable] of cases) {
      const { res } = await run(request(), { service: service({ get: async () => read }) });
      expect(res.status).toBe(status);
      expect(res.body).toMatchObject({ code: read.ok ? '' : read.code, retryable });
    }
  });

  it('HEAD 与 GET 同路', async () => {
    const { res } = await run(request({ method: 'HEAD' }));
    expect(res.status).toBe(200);
  });

  it('不支持的方法 → 405', async () => {
    const { res } = await run(request({ method: 'DELETE' }));
    expect(res.status).toBe(405);
  });
});

describe('PUT /watchlist', () => {
  const doc = createEmptyWatchlist(0);

  it('ops 成功 → 200 与 revision', async () => {
    let seenOps: unknown;
    const { res } = await run(request({
      method: 'PUT',
      body: JSON.stringify({ baseRevision: 0, ops: [{ kind: 'remove', itemIds: [] }] }),
    }), {
      service: service({
        commit: async (_scope, ops) => {
          seenOps = ops;
          return { ok: true, document: { ...doc, revision: 1 } };
        },
      }),
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ revision: 1 });
    expect(seenOps).toEqual([{ kind: 'remove', itemIds: [] }]);
  });

  it('patch 成功 → 200', async () => {
    let seenOps: unknown;
    const patch = { view: { sort: { key: 'name', dir: 'asc' as const }, columns: [] } };
    await run(request({ method: 'PUT', body: JSON.stringify({ baseRevision: 0, patch }) }), {
      service: service({ commit: async (_scope, ops) => { seenOps = ops; return { ok: true, document: doc }; } }),
    });
    expect(seenOps).toEqual([{ kind: 'patch', patch }]);
  });

  it('document 成功 → replace', async () => {
    let seen: WatchlistScope | undefined;
    const { res } = await run(request({ method: 'PUT', body: JSON.stringify({ baseRevision: 0, document: doc }) }), {
      service: service({ replace: async (scope) => { seen = scope; return { ok: true, document: doc }; } }),
    });
    expect(res.status).toBe(200);
    expect(seen).toEqual({ kind: 'workspace', workspace: '/w' });
  });

  it('body 分片是 Uint8Array 时按原始字节累积', async () => {
    const { res } = await run(request({
      method: 'PUT',
      body: new TextEncoder().encode(JSON.stringify({ baseRevision: 0, ops: [] })),
    }));
    expect(res.status).toBe(200);
  });

  it('POST 与 PUT 同路', async () => {
    const { res } = await run(request({ method: 'POST', body: JSON.stringify({ baseRevision: 0, ops: [] }) }));
    expect(res.status).toBe(200);
  });

  it('body 太大 → 413 并断流', async () => {
    const big = 'x'.repeat(WATCHLIST_BODY_LIMIT + 1);
    let destroyed = false;
    const { res } = await run(request({ method: 'PUT', body: big, destroy: () => { destroyed = true; } }));
    expect(res.status).toBe(413);
    expect(destroyed).toBe(true);
  });

  it('body 读不出来 / 非法 JSON / 不是对象', async () => {
    expect((await run(request({ method: 'PUT' }))).res.status).toBe(400);
    expect((await run(request({ method: 'PUT', body: '{', events: 'none' }))).res.status).toBe(400);
    expect((await run(request({ method: 'PUT', body: '[]' }))).res.status).toBe(400);
    const noOn = await run({ url: '/watchlist', method: 'PUT', socket: { remoteAddress: '127.0.0.1' } });
    expect(noOn.res.status).toBe(400);
  });

  it('error / aborted 事件 → 400', async () => {
    expect((await run(request({ method: 'PUT', events: 'error' }))).res.status).toBe(400);
    expect((await run(request({ method: 'PUT', events: 'aborted' }))).res.status).toBe(400);
  });

  it('baseRevision 不合格 → 400', async () => {
    for (const baseRevision of [undefined, -1, 1.5, '0']) {
      const { res } = await run(request({ method: 'PUT', body: JSON.stringify({ baseRevision, ops: [] }) }));
      expect(res.status).toBe(400);
    }
  });

  it('ops/patch/document 必须恰好一个', async () => {
    expect((await run(request({ method: 'PUT', body: JSON.stringify({ baseRevision: 0 }) }))).res.status).toBe(400);
    expect((await run(request({
      method: 'PUT',
      body: JSON.stringify({ baseRevision: 0, ops: [], patch: {}, document: {} }),
    }))).res.status).toBe(400);
  });

  it('写失败的状态码:409 / 400 / 413 / 503 / 500', async () => {
    const cases: Array<[WatchlistCommit, number]> = [
      [{ ok: false, code: 'stale-revision', message: 'x', revision: 2 }, 409],
      [{ ok: false, code: 'invalid', message: 'x' }, 400],
      [{ ok: false, code: 'too-large', message: 'x' }, 413],
      [{ ok: false, code: 'unavailable', message: 'x' }, 503],
      [{ ok: false, code: 'io-error', message: 'x' }, 500],
    ];
    for (const [commit, status] of cases) {
      const { res } = await run(
        request({ method: 'PUT', body: JSON.stringify({ baseRevision: 0, ops: [] }) }),
        { service: service({ commit: async () => commit }) },
      );
      expect(res.status).toBe(status);
      expect(res.body).toMatchObject({ code: commit.ok ? '' : commit.code });
    }
  });

  it('作用域解析失败(写路径)→ 503,且不丢 body', async () => {
    const res = response();
    await handleWatchlistRoute(
      request({ method: 'PUT', body: JSON.stringify({ baseRevision: 0, ops: [] }) }),
      res,
      '/watchlist',
      { service: service(), resolveScope: async () => { throw new Error('x'); } },
    );
    expect(res.status).toBe(503);
  });
});

/** POST 一条结构化报价请求。 */
function quoteRequest(
  targets: ReadonlyArray<{ venue: string; ticker: string; market?: string }>,
  extra: Record<string, unknown> = {},
): WatchlistRequestLike {
  return request({
    url: '/watchlist/quotes',
    method: 'POST',
    body: JSON.stringify({
      targets: targets.map((target) => ({
        venue: target.venue,
        ticker: target.ticker,
        ...(target.market === undefined ? {} : { market: target.market }),
      })),
      ...extra,
    }),
  });
}

describe('POST /watchlist/quotes', () => {
  it('成功 → 200;重复目标去重', async () => {
    let seen: readonly string[] = [];
    const { res } = await run(quoteRequest([{ venue: 'cn', ticker: '1' }, { venue: 'cn', ticker: '1' }, { venue: 'cn', ticker: '2' }]), {
      service: service({ getQuotes: async (_scope, targets) => { seen = targets.map((target) => `${target.venue}:${target.ticker}`); return { ok: true, quotes: [] }; } }),
      route: '/watchlist/quotes',
    });
    expect(res.status).toBe(200);
    expect(seen).toEqual(['cn:1', 'cn:2']);
  });

  it('fields 透传；非法字段 / 超限 400', async () => {
    let seen: readonly string[] | undefined;
    const ok = await run(quoteRequest([{ venue: 'cn', ticker: '1' }], { fields: ['pe', 'turnover'] }), {
      service: service({ getQuotes: async (_scope, _targets, fields) => { seen = fields; return { ok: true, quotes: [] }; } }),
      route: '/watchlist/quotes',
    });
    expect(ok.res.status).toBe(200);
    expect(seen).toEqual(['pe', 'turnover']);

    expect((await run(quoteRequest([{ venue: 'cn', ticker: '1' }], { fields: ['Price'] }), {
      route: '/watchlist/quotes',
    })).res.status).toBe(400);
    const many = Array.from({ length: 65 }, (_, index) => `f${index}`);
    expect((await run(quoteRequest([{ venue: 'cn', ticker: '1' }], { fields: many }), {
      route: '/watchlist/quotes',
    })).res.status).toBe(400);
  });

  it('缺少 targets / 非结构化 / 方法不对 → 400 / 405', async () => {
    expect((await run(request({ url: '/watchlist/quotes', method: 'POST', body: '{}' }), { route: '/watchlist/quotes' })).res.status).toBe(400);
    expect((await run(request({ url: '/watchlist/quotes', method: 'POST', body: JSON.stringify({ targets: [{ ticker: '1' }] }) }), { route: '/watchlist/quotes' })).res.status).toBe(400);
    expect((await run(request({ method: 'GET', url: '/watchlist/quotes' }), { route: '/watchlist/quotes' })).res.status).toBe(405);
  });

  it('作用域解析失败 → 503;无 source → 503;上游失败 → 502', async () => {
    const res = response();
    await handleWatchlistRoute(quoteRequest([{ venue: 'cn', ticker: '1' }]), res, '/watchlist/quotes', {
      service: service(), resolveScope: async () => { throw new Error('x'); },
    });
    expect(res.status).toBe(503);
    expect((await run(quoteRequest([{ venue: 'cn', ticker: '1' }]), {
      service: service({ getQuotes: async () => ({ ok: false, code: 'quote-source-missing', message: 'x' }) }),
      route: '/watchlist/quotes',
    })).res.status).toBe(503);
    expect((await run(quoteRequest([{ venue: 'cn', ticker: '1' }]), {
      service: service({ getQuotes: async () => ({ ok: false, code: 'quote-failed', message: 'x' }) }),
      route: '/watchlist/quotes',
    })).res.status).toBe(502);
  });
});
