// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 实盘会话的 HTTP 面：请求头编码与错误码折法。
 *
 * 工作区头的 `enc:` 前缀是核心 `shared/session.ts` 的约定；这里复制了一份实现，
 * 所以要用一条测试钉住它，避免两边各自漂移。
 */

import { describe, expect, it } from 'vitest';
import { createLiveSessionApi } from '../../src/client/live-session-api.ts';
import type { FetchLike } from '../../src/client/fetch.ts';

/** 记下请求头的一次调用。 */
function recorder(response: { ok: boolean; status: number; payload?: unknown; throw?: unknown }): {
  readonly fetcher: FetchLike;
  readonly calls: Array<{ url: string; init?: { method?: string; headers?: Record<string, string>; body?: string } }>;
} {
  const calls: Array<{ url: string; init?: { method?: string; headers?: Record<string, string>; body?: string } }> = [];
  const fetcher: FetchLike = async (url, init) => {
    calls.push({ url, ...(init === undefined ? {} : { init }) });
    if (response.throw !== undefined) throw response.throw;
    return {
      ok: response.ok,
      status: response.status,
      json: async () => response.payload,
    };
  };
  return { fetcher, calls };
}

describe('实盘会话面', () => {
  it('非 ASCII 工作区按 enc: 前缀百分号编码,ASCII 原样发', async () => {
    const chinese = recorder({ ok: true, status: 200, payload: { running: false } });
    await createLiveSessionApi({
      fetcher: chinese.fetcher,
      sessionId: () => 'agent_1',
      workspace: () => '/Users/张三/项目',
    }).read();
    expect(chinese.calls[0]?.init?.headers?.['x-dsh-invest-workspace'])
      .toBe(`enc:${encodeURIComponent('/Users/张三/项目')}`);
    expect(chinese.calls[0]?.init?.headers?.['x-dsh-invest-session']).toBe('agent_1');

    const ascii = recorder({ ok: true, status: 200, payload: { running: true } });
    await createLiveSessionApi({
      fetcher: ascii.fetcher,
      workspace: () => '/work/demo',
    }).read();
    expect(ascii.calls[0]?.init?.headers?.['x-dsh-invest-workspace']).toBe('/work/demo');
    expect(ascii.calls[0]?.init?.headers?.['x-dsh-invest-session']).toBeUndefined();
  });

  it('open 把宿主的错误码与可重试性折出来', async () => {
    const busy = recorder({ ok: false, status: 409, payload: { code: 'live-account-busy', message: '忙' } });
    await expect(createLiveSessionApi({ fetcher: busy.fetcher }).open('agent_1')).resolves.toEqual({
      ok: false,
      code: 'live-account-busy',
      message: '忙',
      retryable: false,
    });
    expect(busy.calls[0]?.init?.method).toBe('POST');
    expect(busy.calls[0]?.init?.body).toBe(JSON.stringify({ agentSessionId: 'agent_1' }));

    const broken = recorder({ ok: false, status: 500, payload: { code: 'internal', message: '炸了' } });
    await expect(createLiveSessionApi({ fetcher: broken.fetcher }).open()).resolves.toMatchObject({
      ok: false,
      retryable: true,
    });
  });

  it('force 只在显式要求时进 body,tookOver 从响应折出来', async () => {
    const forced = recorder({ ok: true, status: 200, payload: { reused: true, tookOver: true } });
    await expect(createLiveSessionApi({ fetcher: forced.fetcher }).open('agent_1', { force: true })).resolves.toEqual({
      ok: true,
      reused: true,
      tookOver: true,
    });
    expect(JSON.parse(forced.calls[0]?.init?.body ?? '{}')).toEqual({ agentSessionId: 'agent_1', force: true });

    const plain = recorder({ ok: true, status: 200, payload: { reused: false } });
    await expect(createLiveSessionApi({ fetcher: plain.fetcher }).open('agent_1')).resolves.toEqual({
      ok: true,
      reused: false,
    });
    expect(JSON.parse(plain.calls[0]?.init?.body ?? '{}')).toEqual({ agentSessionId: 'agent_1' });
  });

  it('锁冲突把 owner/reason/detail 折出来,供界面按语言组织句子', async () => {
    const locked = recorder({
      ok: false,
      status: 409,
      payload: {
        code: 'live-session-locked',
        message: '兜底',
        owner: { host: 'other-host', pid: 42, local: true },
      },
    });
    await expect(createLiveSessionApi({ fetcher: locked.fetcher }).open('agent_1')).resolves.toEqual({
      ok: false,
      code: 'live-session-locked',
      message: '兜底',
      retryable: false,
      owner: { host: 'other-host', pid: 42, local: true },
    });

    const failed = recorder({
      ok: false,
      status: 409,
      payload: {
        code: 'live-session-takeover-unavailable',
        message: '兜底',
        owner: { host: 'other-host', pid: 42, local: true },
        reason: 'link-failed',
        detail: 'duplicate: busy',
      },
    });
    await expect(createLiveSessionApi({ fetcher: failed.fetcher }).open('agent_1', { force: true })).resolves.toMatchObject({
      ok: false,
      owner: { host: 'other-host', pid: 42, local: true },
      reason: 'link-failed',
      detail: 'duplicate: busy',
    });

    // 旧宿主不带 local:按本机处理（刷新页面不该把「强制接管」藏掉）。
    const legacy = recorder({
      ok: false,
      status: 409,
      payload: { code: 'live-session-locked', message: '兜底', owner: { host: 'h', pid: 7 } },
    });
    await expect(createLiveSessionApi({ fetcher: legacy.fetcher }).open()).resolves.toMatchObject({
      owner: { host: 'h', pid: 7, local: true },
    });

    // 坏字段不往界面塞:owner 缺 pid、reason 不在封闭集合里都当没有。
    const bad = recorder({
      ok: false,
      status: 409,
      payload: { code: 'x', message: 'm', owner: { host: 'h' }, reason: 'weird' },
    });
    await expect(createLiveSessionApi({ fetcher: bad.fetcher }).open()).resolves.toEqual({
      ok: false,
      code: 'x',
      message: 'm',
      retryable: false,
    });
  });

  it('网络异常落成可重试的 network 错误,read 落成 error', async () => {
    const offline = recorder({ ok: false, status: 0, throw: new Error('offline') });
    const api = createLiveSessionApi({ fetcher: offline.fetcher });
    await expect(api.open()).resolves.toMatchObject({ ok: false, code: 'network', retryable: true });
    await expect(api.read()).resolves.toEqual({ error: 'offline' });
  });
});
