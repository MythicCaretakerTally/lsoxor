/**
 * AI 列 HTTP 面:回环限制、作用域、GET 值与 POST 刷新。
 */

import { describe, expect, it, vi } from 'vitest';
import { handleAiRoute, AI_PREFIX } from '../../src/host/ai/routes.ts';
import type { AiService } from '../../src/host/ai/service.ts';

function response(): {
  res: { statusCode: number; setHeader: () => void; end: (body?: string) => void };
  captured: { status: number; body?: unknown };
} {
  const captured: { status: number; body?: unknown } = { status: 0 };
  const res = {
    statusCode: 0,
    setHeader: () => undefined,
    end: (body?: string) => {
      captured.status = res.statusCode;
      captured.body = body === undefined ? undefined : JSON.parse(body);
    },
  };
  return { res, captured };
}

function request(path: string, init: {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
  remote?: string;
} = {}): {
  url: string;
  method: string;
  socket: { remoteAddress: string };
  headers: Record<string, string>;
  on?(event: string, listener: (...args: unknown[]) => void): unknown;
} {
  const text = init.body === undefined ? '' : JSON.stringify(init.body);
  const req = {
    url: `http://127.0.0.1:3099${path}`,
    method: init.method ?? 'GET',
    socket: { remoteAddress: init.remote ?? '127.0.0.1' },
    headers: init.headers ?? {},
  } as {
    url: string;
    method: string;
    socket: { remoteAddress: string };
    headers: Record<string, string>;
    on?(event: string, listener: (...args: unknown[]) => void): unknown;
  };
  if (init.body !== undefined) {
    req.on = function on(event: string, listener: (...args: unknown[]) => void) {
      if (event === 'data') queueMicrotask(() => listener(new TextEncoder().encode(text)));
      if (event === 'end') queueMicrotask(() => listener());
      return this;
    };
  }
  return req;
}

function fakeAi(overrides: Partial<AiService> = {}): AiService {
  return {
    values: vi.fn(async () => ({
      ok: true,
      snapshot: { groupId: 'g', savedAt: 1, stale: [], values: [], runs: [] },
    })),
    refresh: vi.fn(async () => ({
      ok: true,
      snapshot: { groupId: 'g', savedAt: 2, stale: [], values: [], runs: [] },
      calls: 2,
      usage: { inputTokens: 3, outputTokens: 2 },
      failed: 0,
      truncated: false,
    })),
    runs: vi.fn(async () => ({ ok: true as const, runs: [] })),
    close: vi.fn(),
    ...overrides,
  } as AiService;
}

describe('AI 列路由', () => {
  it('非回环地址 403;非本前缀不处理', async () => {
    const out = response();
    expect(await handleAiRoute(
      request(`${AI_PREFIX}/values?groupId=g&scope=global`, { remote: '10.0.0.1' }),
      out.res,
      { service: fakeAi() },
    )).toBe(true);
    expect(out.captured.status).toBe(403);
    const other = response();
    expect(await handleAiRoute({ url: '/dsh-invest/other', method: 'GET' }, other.res, { service: fakeAi() })).toBe(false);
  });

  it('GET values 需要 groupId;成功后返回快照', async () => {
    const missing = response();
    await handleAiRoute(
      request(`${AI_PREFIX}/values?scope=global`),
      missing.res,
      { service: fakeAi() },
    );
    expect(missing.captured.status).toBe(400);

    const ok = response();
    await handleAiRoute(
      request(`${AI_PREFIX}/values?groupId=g&scope=global`),
      ok.res,
      { service: fakeAi() },
    );
    expect(ok.captured.status).toBe(200);
    expect(ok.captured.body).toMatchObject({ ok: true, groupId: 'g' });
  });

  it('POST refresh 返回 calls/usage;ai-busy 走 429', async () => {
    const ok = response();
    await handleAiRoute(
      request(`${AI_PREFIX}/refresh?scope=global`, { method: 'POST', body: { groupId: 'g', columnId: 'c' } }),
      ok.res,
      { service: fakeAi() },
    );
    expect(ok.captured.status).toBe(200);
    expect(ok.captured.body).toMatchObject({ ok: true, calls: 2, failed: 0 });

    const busy = response();
    await handleAiRoute(
      request(`${AI_PREFIX}/refresh?scope=global`, { method: 'POST', body: { groupId: 'g', columnId: 'c' } }),
      busy.res,
      {
        service: fakeAi({
          refresh: vi.fn(async () => ({ ok: false as const, code: 'ai-busy', message: 'busy', retryAfterMs: 1_000 })),
        }),
      },
    );
    expect(busy.captured.status).toBe(429);
    expect(busy.captured.body).toMatchObject({ code: 'ai-busy' });
  });

  it('缺作用域给 400;工作区头可以指定作用域', async () => {
    const missing = response();
    await handleAiRoute(
      request(`${AI_PREFIX}/values?groupId=g`),
      missing.res,
      { service: fakeAi() },
    );
    expect(missing.captured.status).toBe(400);

    const values = vi.fn(async () => ({
      ok: true as const,
      snapshot: { groupId: 'g', savedAt: 1, stale: [], values: [], runs: [] },
    }));
    const out = response();
    await handleAiRoute(
      request(`${AI_PREFIX}/values?groupId=g`, { headers: { 'x-dsh-invest-workspace': '/w' } }),
      out.res,
      { service: fakeAi({ values: values as never }) },
    );
    expect(out.captured.status).toBe(200);
    expect(values).toHaveBeenCalledWith({ kind: 'workspace', workspace: '/w' }, 'g');
  });

  it('refresh 把 membershipId 透传给服务', async () => {
    const refresh = vi.fn(async () => ({
      ok: true as const,
      snapshot: { groupId: 'g', savedAt: 2, stale: [], values: [], runs: [] },
      calls: 1,
      usage: { inputTokens: 1, outputTokens: 1 },
      failed: 0,
      truncated: false,
    }));
    const out = response();
    await handleAiRoute(
      request(`${AI_PREFIX}/refresh?scope=global`, {
        method: 'POST',
        body: { groupId: 'g', columnId: 'c', membershipId: 'm-1' },
      }),
      out.res,
      { service: fakeAi({ refresh: refresh as never }) },
    );
    expect(out.captured.status).toBe(200);
    expect(refresh).toHaveBeenCalledWith(expect.anything(), 'g', 'c', 'zh', 'm-1');
  });

  it('GET runs 需要 groupId/columnId;返回历史', async () => {
    const missing = response();
    await handleAiRoute(
      request(`${AI_PREFIX}/runs?groupId=g&scope=global`),
      missing.res,
      { service: fakeAi() },
    );
    expect(missing.captured.status).toBe(400);

    const runs = vi.fn(async () => ({ ok: true as const, runs: [{ columnId: 'c', metricIndex: 0, startedAt: 1, finishedAt: 2, calls: 1, status: 'ok' as const }] }));
    const out = response();
    await handleAiRoute(
      request(`${AI_PREFIX}/runs?groupId=g&columnId=c&limit=5&scope=global`),
      out.res,
      { service: fakeAi({ runs: runs as never }) },
    );
    expect(out.captured.status).toBe(200);
    expect(out.captured.body).toMatchObject({ ok: true, runs: [{ columnId: 'c' }] });
    expect(runs).toHaveBeenCalledWith(expect.anything(), 'g', 'c', 5);
  });
});
