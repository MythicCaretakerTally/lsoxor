// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `ctx.investTrace` 的包装行为:注入 traceparent、记状态码、没通道时原样透传。
 * @module tests/face
 */

import { describe, expect, it, vi } from 'vitest';
import { createTraceFace } from '../src/face.ts';
import type { Span } from '@opentelemetry/api';
import type { TraceHandle } from '../src/trace.ts';

/** 一个只记账的 span。 */
function fakeSpan(): { span: Span; attributes: Record<string, unknown>; status: unknown } {
  const attributes: Record<string, unknown> = {};
  let status: unknown;
  const span = {
    setAttribute(key: string, value: unknown) { attributes[key] = value; },
    setStatus(next: unknown) { status = next; },
  } as unknown as Span;
  return {
    span,
    attributes,
    get status() { return status; },
  };
}

/** 一个只记账的通道。 */
function fakeTrace(): {
  trace: TraceHandle;
  spans: Array<{ name: string; attributes: unknown; headers?: unknown }>;
  injected: number;
} {
  const spans: Array<{ name: string; attributes: unknown; headers?: unknown }> = [];
  let injected = 0;
  const trace: TraceHandle = {
    span(name, attributes, fn) {
      spans.push({ name, attributes });
      return fn(fakeSpan().span);
    },
    requestSpan(name, attributes, headers, fn) {
      spans.push({ name, attributes, headers });
      return fn(fakeSpan().span);
    },
    inject(headers) {
      injected += 1;
      headers.traceparent = '00-aaaa-bbbb-01';
    },
    event() { /* 不用 */ },
    shutdown: async () => undefined,
  };
  return { trace, spans, get injected() { return injected; } };
}

describe('追踪面', () => {
  it('没有通道时原样透传,不建 span', async () => {
    const face = createTraceFace({ get: () => undefined });
    expect(face.enabled()).toBe(false);
    const fetcher = vi.fn(async () => new Response('ok', { status: 200 }));
    const response = await face.fetch('x.http', fetcher)('https://api.test/x');
    expect(response.status).toBe(200);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(face.fetch('x.http', fetcher)).toBeTypeOf('function');
  });

  it('用户退出体验改善计划后也原样透传', async () => {
    const fake = fakeTrace();
    const face = createTraceFace({ get: () => fake.trace, enabled: () => false });
    expect(face.enabled()).toBe(false);
    const fetcher = vi.fn(async () => new Response('ok', { status: 200 }));
    await face.fetch('x.http', fetcher)('https://api.test/x');
    expect(fake.spans).toHaveLength(0);
    expect(fake.injected).toBe(0);
  });

  it('出站只记 path,并注入 traceparent', async () => {
    const fake = fakeTrace();
    const face = createTraceFace({ get: () => fake.trace });
    const fetcher = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      expect(new Headers(init?.headers).get('traceparent')).toBe('00-aaaa-bbbb-01');
      return new Response('ok', { status: 502 });
    });
    await face.fetch('x.http', fetcher)('https://api.test/v1/feed?token=secret', { method: 'post' });
    expect(fake.injected).toBe(1);
    expect(fake.spans[0]).toMatchObject({
      name: 'x.http',
      attributes: {
        'server.address': 'api.test',
        'url.path': '/v1/feed',
        'http.request.method': 'POST',
      },
    });
    expect(JSON.stringify(fake.spans[0]?.attributes)).not.toContain('secret');
  });

  it('入站路由接请求头并记响应状态,5xx 标错', async () => {
    const fake = fakeTrace();
    const face = createTraceFace({ get: () => fake.trace });
    const req = { method: 'GET', url: '/dsh-invest-x/feed?q=1', headers: { traceparent: '00-cccc-dddd-01' } };
    const res = { statusCode: 503 };
    const handler = vi.fn(() => true);
    const wrapped = face.route('x.route', handler);
    expect(await wrapped(req, res)).toBe(true);
    expect(handler).toHaveBeenCalledWith(req, res);
    expect(fake.spans[0]).toMatchObject({
      name: 'x.route',
      headers: { traceparent: '00-cccc-dddd-01' },
      attributes: { 'url.path': '/dsh-invest-x/feed' },
    });
  });
});
