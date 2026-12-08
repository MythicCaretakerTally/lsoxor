/**
 * 浏览器侧 W3C 传播:只给本插件路由加 traceparent,不碰宿主请求。
 * @module tests/client/trace-context
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  installTracePropagation,
  shouldPropagate,
  traceparentOf,
} from '../../src/client/trace-context.ts';

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe('traceparent', () => {
  it('格式正确,页面级 trace id 稳定、span id 每次不同', () => {
    expect(traceparentOf('a'.repeat(32), 'b'.repeat(16), true))
      .toBe(`00-${'a'.repeat(32)}-${'b'.repeat(16)}-01`);
    expect(traceparentOf('a'.repeat(32), 'b'.repeat(16), false))
      .toBe(`00-${'a'.repeat(32)}-${'b'.repeat(16)}-00`);

    const first = traceparentOf();
    const second = traceparentOf();
    expect(first.split('-')[1]).toBe(second.split('-')[1]);
    expect(first.split('-')[2]).not.toBe(second.split('-')[2]);
    expect(first).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
  });

  it('只对同源的 /dsh-invest* 生效', () => {
    const base = 'http://127.0.0.1:59956';
    expect(shouldPropagate('/dsh-invest/charts', base)).toBe(true);
    expect(shouldPropagate('/dsh-invest-viben/feed', base)).toBe(true);
    expect(shouldPropagate(`${base}/dsh-invest/health`, base)).toBe(true);
    expect(shouldPropagate('https://example.com/dsh-invest/x', base)).toBe(false);
    expect(shouldPropagate('/api/chat', base)).toBe(false);
    expect(shouldPropagate('not a url', base)).toBe(false);
  });
});

describe('fetch 包装', () => {
  it('只给本插件请求加头,已有 traceparent 不覆盖,撤销后恢复', async () => {
    const calls: Array<{ url: string; headers: Headers }> = [];
    const fake = vi.fn(async (input: string, init?: RequestInit) => {
      calls.push({ url: input, headers: new Headers(init?.headers) });
      return new Response('ok');
    }) as unknown as typeof fetch;
    globalThis.fetch = fake;

    const uninstall = installTracePropagation({ base: 'http://127.0.0.1:59956' });
    await globalThis.fetch('/dsh-invest/health');
    expect(calls[0]?.headers.get('traceparent')).toMatch(/^00-/);

    await globalThis.fetch('/dsh-invest/health', { headers: { traceparent: '00-existing' } });
    expect(calls[1]?.headers.get('traceparent')).toBe('00-existing');

    await globalThis.fetch('https://example.com/x');
    expect(calls[2]?.headers.get('traceparent')).toBeNull();

    uninstall();
    expect(globalThis.fetch).toBe(fake);
  });
});
