// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `/action-catalog` 与 `/action-traces` 两条只读路由。
 *
 * 不碰 CLI `/actions` 的令牌门；这里只断「读面」：方法门、session 查询、
 * limit 钳制，以及缺 face 时的 host-only 降级。
 * @module tests/host/actions/routes
 */

import { describe, expect, test } from 'vitest';
import { createInvestHandler } from '../../../src/index.ts';
import { DEFAULT_PREFS } from '../../../src/shared/prefs.ts';

function handler(overrides: Parameters<typeof createInvestHandler>[2] = {}) {
  return createInvestHandler(DEFAULT_PREFS, undefined, overrides) as unknown as
    (req: never, res: never) => void | Promise<void>;
}

interface FakeResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

async function call(path: string, method = 'GET'): Promise<FakeResponse> {
  const res: FakeResponse = { statusCode: 0, headers: {}, body: '' };
  const response = {
    set statusCode(value: number) { res.statusCode = value; },
    get statusCode() { return res.statusCode; },
    setHeader(name: string, value: string) { res.headers[name] = value; },
    end(body?: string) { res.body = body ?? ''; },
  };
  await handler({
    actionCatalog: (sessionId) => ({ client: { connected: sessionId !== undefined, paths: [] }, actions: [] }),
    actionTraces: () => ({ since: 7, traces: [], total: 0 }),
  })({ url: `/dsh-invest${path}`, method, socket: { remoteAddress: '127.0.0.1' } } as never, response as never);
  return res;
}

describe('action read routes', () => {
  test('catalog serves GET and trims the session id', async () => {
    const res = await call('/action-catalog?sessionId=%20s1%20');
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as Record<string, unknown>;
    expect(body).toMatchObject({ ok: true, client: { connected: true } });
    expect(body['apiVersion']).toBe(1);
  });

  test('traces clamps limit and returns since', async () => {
    let seen: { sessionId?: string; limit?: number } | undefined;
    const res: FakeResponse = { statusCode: 0, headers: {}, body: '' };
    const response = {
      set statusCode(value: number) { res.statusCode = value; },
      get statusCode() { return res.statusCode; },
      setHeader(name: string, value: string) { res.headers[name] = value; },
      end(body?: string) { res.body = body ?? ''; },
    };
    await handler({
      actionTraces: (filter) => { seen = filter; return { since: 7, traces: [], total: 0 }; },
    })({
      url: '/dsh-invest/action-traces?sessionId=s1&limit=999',
      method: 'GET',
      socket: { remoteAddress: '127.0.0.1' },
    } as never, response as never);
    expect(seen).toEqual({ sessionId: 's1', limit: 200 });
    expect(JSON.parse(res.body)).toMatchObject({ ok: true, since: 7, total: 0 });
  });

  test('wrong method is 405 and missing faces fall back', async () => {
    const post = await call('/action-catalog', 'POST');
    expect(post.statusCode).toBe(405);

    const noFaces = handler({});
    const res: FakeResponse = { statusCode: 0, headers: {}, body: '' };
    const response = {
      set statusCode(value: number) { res.statusCode = value; },
      get statusCode() { return res.statusCode; },
      setHeader(name: string, value: string) { res.headers[name] = value; },
      end(body?: string) { res.body = body ?? ''; },
    };
    await noFaces({
      url: '/dsh-invest/action-catalog',
      method: 'GET',
      socket: { remoteAddress: '127.0.0.1' },
    } as never, response as never);
    expect(JSON.parse(res.body)).toMatchObject({ ok: true, client: { connected: false }, actions: [] });
  });
});
