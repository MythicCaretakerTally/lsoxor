// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * `/dsh-invest/outbox` 的 HTTP 面：列表、发布、已读与参数校验。
 */

import { describe, expect, it, vi } from 'vitest';
import { handleOutboxRoute } from '../../src/host/outbox/routes.ts';
import type { InvestOutboxService } from '../../src/shared/invest/outbox.ts';

interface FakeResponse {
  statusCode: number;
  setHeader(name: string, value: string): void;
  end(body?: string): void;
}

class FakeRequest {
  readonly listeners = new Map<string, Array<(...args: unknown[]) => void>>();

  constructor(
    readonly method: string,
    readonly url: string,
    private readonly body = '',
  ) {}

  on(event: string, listener: (...args: unknown[]) => void): this {
    const list = this.listeners.get(event) ?? [];
    list.push(listener);
    this.listeners.set(event, list);
    return this;
  }

  destroy(): void { /* no-op */ }

  start(): void {
    queueMicrotask(() => {
      for (const listener of this.listeners.get('data') ?? []) listener(Buffer.from(this.body));
      for (const listener of this.listeners.get('end') ?? []) listener();
    });
  }
}

function responseOf(): { res: FakeResponse; json: () => unknown } {
  let text = '';
  const res: FakeResponse = {
    statusCode: 0,
    setHeader() { /* no-op */ },
    end(body) { text = body ?? ''; },
  };
  return { res, json: () => JSON.parse(text) as unknown };
}

function serviceOf(): { service: InvestOutboxService; push: ReturnType<typeof vi.fn>; markRead: ReturnType<typeof vi.fn>; list: ReturnType<typeof vi.fn> } {
  const push = vi.fn((input: { title: string }) => ({
    id: 'msg-1', kind: 'system', severity: 'info', title: input.title, at: '2026-12-09T01:00:00.000Z',
  }));
  const markRead = vi.fn(() => ({ updated: 1, unread: 0 }));
  const list = vi.fn(() => ({ items: [], unread: 0 }));
  const service: InvestOutboxService = {
    push: push as unknown as InvestOutboxService['push'],
    list: list as unknown as InvestOutboxService['list'],
    markRead: markRead as unknown as InvestOutboxService['markRead'],
    unread: () => 0,
    subscribe: () => () => {},
  };
  return { service, push, markRead, list };
}

async function call(req: FakeRequest, service: InvestOutboxService): Promise<{ status: number; json: unknown }> {
  const { res, json } = responseOf();
  const handled = handleOutboxRoute(req, res, req.url.split('?')[0] ?? req.url, { service });
  req.start();
  expect(await handled).toBe(true);
  return { status: res.statusCode, json: json() };
}

describe('outbox HTTP', () => {
  it('GET 列表把 limit 收在 1..500', async () => {
    const { service, list } = serviceOf();
    const result = await call(new FakeRequest('GET', '/outbox?limit=5'), service);
    expect(result.status).toBe(200);
    expect(list).toHaveBeenCalledWith({ limit: 5 });
    expect(result.json).toEqual({ items: [], unread: 0 });
  });

  it('POST 发布一条消息', async () => {
    const { service, push } = serviceOf();
    const result = await call(new FakeRequest('POST', '/outbox', JSON.stringify({ kind: 'system', title: 'hello' })), service);
    expect(result.status).toBe(200);
    expect(push).toHaveBeenCalledWith({ kind: 'system', title: 'hello' });
    expect(result.json).toMatchObject({ item: { title: 'hello' } });
  });

  it('POST 已读支持 ids 与 all', async () => {
    const { service, markRead } = serviceOf();
    const ids = await call(new FakeRequest('POST', '/outbox/read', JSON.stringify({ ids: ['a', 'b'] })), service);
    expect(ids.status).toBe(200);
    expect(markRead).toHaveBeenLastCalledWith(['a', 'b']);
    const all = await call(new FakeRequest('POST', '/outbox/read', JSON.stringify({ all: true })), service);
    expect(all.status).toBe(200);
    expect(markRead).toHaveBeenLastCalledWith('all');
  });

  it('坏请求体与坏已读参数回 400', async () => {
    const { service } = serviceOf();
    expect((await call(new FakeRequest('POST', '/outbox', '{'), service)).status).toBe(400);
    expect((await call(new FakeRequest('POST', '/outbox/read', JSON.stringify({ ids: [1] })), service)).status).toBe(400);
  });

  it('不支持的方法回 405', async () => {
    const { service } = serviceOf();
    expect((await call(new FakeRequest('DELETE', '/outbox'), service)).status).toBe(405);
  });
});
