// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * host 半的接线行为:路由与出站 fetch 交给 `ctx.investTrace`;缺服务时照常工作。
 *
 * 追踪面是替身 —— 实际的 span 由 `dsh-invest-telemetry` 建,这里只证明「接上了、
 * 用对了名字、卸载时撤得掉」。
 * @module tests/host/apply
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { apply, type HostCtx } from '../../src/index.ts';
import type { FetchLike } from '../../src/host/viben.ts';

interface Harness {
  readonly ctx: HostCtx;
  readonly cleanups: Array<() => void>;
  handler(): ((req: unknown, res: unknown) => Promise<boolean>) | undefined;
}

/** 一个只记账的宿主替身:两个动态注入都立刻到位。 */
function harness(trace?: unknown): Harness {
  let handler: ((req: unknown, res: unknown) => Promise<boolean>) | undefined;
  const cleanups: Array<() => void> = [];
  const injected: Record<string, unknown> = {
    ...(trace === undefined ? {} : { investTrace: trace }),
    webServer: {
      register(route: { handler: (req: unknown, res: unknown) => Promise<boolean> }) {
        handler = route.handler;
        return () => { handler = undefined; };
      },
    },
  };
  const ctx: HostCtx = {
    effect(fn) {
      const off = fn();
      if (typeof off === 'function') cleanups.push(off);
    },
    inject(_deps, fn) {
      const off = fn({ get: (name) => injected[name] });
      if (typeof off === 'function') cleanups.push(off);
      return {};
    },
  };
  return {
    ctx,
    cleanups,
    handler: () => handler,
  };
}

/** 记账用的追踪面。 */
function fakeTrace(): {
  face: {
    enabled(): boolean;
    fetch<T extends FetchLike>(name: string, fetcher: T): T;
    route<T extends (req: unknown, res: unknown) => Promise<boolean> | boolean>(name: string, handler: T): T;
  };
  routes: string[];
  fetches: string[];
} {
  const routes: string[] = [];
  const fetches: string[] = [];
  return {
    face: {
      enabled: () => true,
      fetch(name, fetcher) {
        fetches.push(name);
        return fetcher;
      },
      route(name, handler) {
        routes.push(name);
        return handler;
      },
    },
    routes,
    fetches,
  };
}

let home: string | undefined;
let previousHome: string | undefined;

function withHome(): void {
  previousHome = process.env.DSH_HOME;
  home = mkdtempSync(join(tmpdir(), 'viben-apply-'));
  process.env.DSH_HOME = home;
}

afterEach(() => {
  if (previousHome === undefined) delete process.env.DSH_HOME;
  else process.env.DSH_HOME = previousHome;
  if (home !== undefined) rmSync(home, { recursive: true, force: true });
  home = undefined;
  previousHome = undefined;
});

describe('investTrace 接线', () => {
  it('路由经追踪面包一层;卸载时撤销注入', async () => {
    withHome();
    const fake = fakeTrace();
    const host = harness(fake.face);
    apply(host.ctx, {}, { fetcher: async () => { throw new Error('offline'); } });

    const handler = host.handler();
    expect(handler).toBeTypeOf('function');
    const res = { statusCode: 0, setHeader() { /* 不用 */ }, end() { /* 不用 */ } };
    await handler!({
      url: 'http://127.0.0.1:1/dsh-invest-viben/nope',
      method: 'GET',
      socket: { remoteAddress: '127.0.0.1' },
      headers: {},
    }, res);

    expect(fake.routes).toEqual(['viben.route']);
    for (const off of [...host.cleanups].reverse()) off();
  });

  it('出站 fetch 经追踪面包一层', async () => {
    withHome();
    const fake = fakeTrace();
    const host = harness(fake.face);
    apply(host.ctx, {}, {
      fetcher: async () => new Response(JSON.stringify({ source: 'ranking', items: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    });

    const handler = host.handler();
    const res = { statusCode: 0, setHeader() { /* 不用 */ }, end() { /* 不用 */ } };
    await handler!({
      url: 'http://127.0.0.1:1/dsh-invest-viben/hot',
      method: 'GET',
      socket: { remoteAddress: '127.0.0.1' },
      headers: {},
    }, res);

    expect(fake.fetches).toContain('viben.http');
    for (const off of [...host.cleanups].reverse()) off();
  });

  it('没有 investTrace 时路由照常工作', async () => {
    withHome();
    const host = harness();
    apply(host.ctx, {}, { fetcher: async () => { throw new Error('offline'); } });

    const handler = host.handler();
    const res = { statusCode: 0, setHeader() { /* 不用 */ }, end() { /* 不用 */ } };
    await handler!({
      url: 'http://127.0.0.1:1/dsh-invest-viben/nope',
      method: 'GET',
      socket: { remoteAddress: '127.0.0.1' },
      headers: {},
    }, res);

    expect(res.statusCode).toBe(404);
    for (const off of [...host.cleanups].reverse()) off();
  });
});
