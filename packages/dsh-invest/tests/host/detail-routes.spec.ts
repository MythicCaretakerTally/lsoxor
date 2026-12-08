// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, test, vi } from 'vitest';
import { createInvestHandler } from '../../src/index.ts';
import { DEFAULT_PREFS } from '../../src/shared/prefs.ts';
import { handleDetailRoute, type DetailResponseLike } from '../../src/host/detail/routes.ts';
import type { DetailResponse } from '../../src/shared/detail.ts';

interface FakeResponse extends DetailResponseLike {
  headers: Record<string, string>;
  body: string;
}

function response(): FakeResponse {
  const res: FakeResponse = {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(name, value) { res.headers[name] = value; },
    end(body) { res.body = body ?? ''; },
  };
  return res;
}

function okResponse(): DetailResponse<unknown> {
  return {
    ok: true,
    section: 'news',
    source: { id: 'a:news', label: { zh: '甲', en: 'Alpha' } },
    asOf: 1,
    fetchedAt: 2,
    data: { items: [] },
  };
}

function fakeService(result: DetailResponse<unknown> | (() => Promise<DetailResponse<unknown>>)) {
  const read = vi.fn(async () => (typeof result === 'function' ? result() : result));
  return { read, live: vi.fn(async () => undefined) };
}

async function direct(
  url: string,
  route: string,
  service: ReturnType<typeof fakeService>,
  method = 'GET',
): Promise<FakeResponse> {
  const res = response();
  await handleDetailRoute({ method, url }, res, route, service, {});
  return res;
}

describe('handleDetailRoute', () => {
  test('解析路径与 query，成功信封', async () => {
    const service = fakeService(okResponse());
    const res = await direct('/detail/tencent/600519/news?locale=zh&limit=2&cursor=3', '/detail/tencent/600519/news', service);
    expect(service.read).toHaveBeenCalledWith(
      'news',
      { venue: 'tencent', ticker: '600519', locale: 'zh', limit: 2, cursor: '3' },
      {},
    );
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({ ok: true, section: 'news' });
  });

  test('非 GET/HEAD → 405；未知 section → 404；非 detail → false', async () => {
    expect((await direct('/detail/tencent/600519/news', '/detail/tencent/600519/news', fakeService(okResponse()), 'POST')).statusCode).toBe(405);
    expect((await direct('/detail/tencent/600519/nope', '/detail/tencent/600519/nope', fakeService(okResponse()))).statusCode).toBe(404);
    const res = response();
    await expect(handleDetailRoute({ method: 'GET', url: '/health' }, res, '/health', fakeService(okResponse()), {})).resolves.toBe(false);
  });

  test('失败码映射到 HTTP 状态', async () => {
    const cases = [
      ['not-covered', 404],
      ['bad-args', 400],
      ['rate-limited', 429],
      ['upstream-error', 502],
      ['unavailable', 503],
    ] as const;
    for (const [code, status] of cases) {
      const service = fakeService({ ok: false, code, message: code, retryable: true });
      const res = await direct('/detail/tencent/600519/news', '/detail/tencent/600519/news', service);
      expect(res.statusCode).toBe(status);
      expect(JSON.parse(res.body)).toMatchObject({ ok: false, code });
    }
  });

  test('service 抛错 → 502 upstream-error', async () => {
    const service = fakeService(async () => { throw new Error('boom'); });
    const res = await direct('/detail/tencent/600519/news', '/detail/tencent/600519/news', service);
    expect(res.statusCode).toBe(502);
    expect(JSON.parse(res.body)).toMatchObject({ ok: false, code: 'upstream-error', retryable: true });
  });

  test('参数边界：locale / limit / cursor / 段数', async () => {
    const url = '/detail/tencent/600519/news';
    expect((await direct(`${url}?locale=fr`, url, fakeService(okResponse()))).statusCode).toBe(400);
    expect((await direct(`${url}?limit=0`, url, fakeService(okResponse()))).statusCode).toBe(400);
    expect((await direct(`${url}?limit=51`, url, fakeService(okResponse()))).statusCode).toBe(400);
    expect((await direct(`${url}?limit=x`, url, fakeService(okResponse()))).statusCode).toBe(400);
    expect((await direct(`${url}?cursor=${'x'.repeat(129)}`, url, fakeService(okResponse()))).statusCode).toBe(400);
    expect((await direct('/detail/tencent', '/detail/tencent', fakeService(okResponse()))).statusCode).toBe(404);
  });

  test('HEAD 也返回同一信封', async () => {
    const res = await direct('/detail/tencent/600519/profile', '/detail/tencent/600519/profile', fakeService(okResponse()), 'HEAD');
    expect(res.statusCode).toBe(200);
  });
});

type Handler = (req: never, res: never) => void;

function call(handler: Handler, url: string, method = 'GET', address = '127.0.0.1'): FakeResponse {
  const res = response();
  (handler as (req: unknown, res: unknown) => void)({
    method,
    url,
    socket: { remoteAddress: address },
  }, res);
  return res;
}

async function callAsync(handler: Handler, url: string, method = 'GET', address = '127.0.0.1'): Promise<FakeResponse> {
  const res = response();
  await (handler as (req: unknown, res: unknown) => Promise<void> | void)({
    method,
    url,
    socket: { remoteAddress: address },
  }, res);
  return res;
}

describe('createInvestHandler /detail', () => {
  test('缺 detail service → 503；非 loopback → 403', async () => {
    const handler = createInvestHandler(DEFAULT_PREFS) as unknown as Handler;
    expect((await callAsync(handler, '/detail/tencent/600519/news')).statusCode).toBe(503);
    expect(call(handler, '/detail/tencent/600519/news', 'GET', '10.0.0.1').statusCode).toBe(403);
  });

  test('接上 service 后走通；404 路由清单含 detail', async () => {
    const service = fakeService(okResponse());
    const handler = createInvestHandler(DEFAULT_PREFS, undefined, { detail: service }) as unknown as Handler;
    const res = await callAsync(handler, '/detail/tencent/600519/news');
    expect(res.statusCode).toBe(200);
    const missing = await callAsync(handler, '/no-such-route');
    expect(JSON.parse(missing.body).error.routes).toContain('GET /dsh-invest/detail/:venue/:ticker/:section');
  });
});
