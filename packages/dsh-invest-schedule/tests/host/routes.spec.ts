// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { Domain } from '@deepseek-ai/dsh-storage-domain';
import type { ScheduleDomain } from '../../src/host/domain.ts';
import { handleScheduleRoute, type ScheduleRouteRequest, type ScheduleRouteResponse } from '../../src/host/routes.ts';
import { ScheduleService } from '../../src/host/service.ts';
import { FakeClock, flush } from './fake-clock.ts';
import { createFakeScheduler } from './fake-scheduler.ts';
import { FakeDomain } from './fake-domain.ts';

interface FakeResponse extends ScheduleRouteResponse {
  readonly status: number;
  readonly body: string;
  readonly headers: Record<string, string>;
}

function response(): FakeResponse {
  const headers: Record<string, string> = {};
  const state = { status: 200, body: '' };
  return {
    get status() { return state.status; },
    set statusCode(value: number) { state.status = value; },
    get body() { return state.body; },
    get headers() { return headers; },
    setHeader(name, value) { headers[name.toLowerCase()] = value; },
    end(body) { state.body = body ?? ''; },
  };
}

function request(method: string, url: string, body?: unknown): ScheduleRouteRequest {
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  const req: ScheduleRouteRequest = {
    method,
    url,
    socket: { remoteAddress: '127.0.0.1' },
    on(event, listener) {
      const list = listeners.get(event) ?? [];
      list.push(listener);
      listeners.set(event, list);
      if (event === 'end') {
        queueMicrotask(() => {
          if (body !== undefined) {
            for (const one of listeners.get('data') ?? []) one(JSON.stringify(body));
          }
          for (const one of listeners.get('end') ?? []) one();
        });
      }
      return req;
    },
  };
  return req;
}

function makeService(clock: FakeClock): { service: ScheduleService; domain: FakeDomain } {
  const domain = new FakeDomain();
  const fake = createFakeScheduler(() => clock.now);
  const service = new ScheduleService({
    domain: domain as unknown as Domain<ScheduleDomain>,
    now: () => clock.now,
    timers: clock.timersPort,
    scheduler: fake.service,
    randomId: (() => {
      let next = 0;
      return () => `id-${String(++next)}`;
    })(),
  });
  service.registerHandler('event-alert', () => {});
  service.start();
  return { service, domain };
}

const base = '/dsh-invest-schedule';

describe('HTTP 路由', () => {
  it('没有服务时 /tasks 只返回内置投影，写路由 503', async () => {
    const res = response();
    await handleScheduleRoute(request('GET', `${base}/tasks`), res, { service: () => undefined, subscribeChanged: () => () => {} });
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({ ok: true, value: { tasks: [], storage: false, declared: [] } });

    const write = response();
    await handleScheduleRoute(request('GET', `${base}/tasks/x`), write, { service: () => undefined, subscribeChanged: () => () => {} });
    expect(write.status).toBe(503);
    expect(JSON.parse(write.body)).toMatchObject({ ok: false, code: 'storage-unavailable' });

    const status = response();
    await handleScheduleRoute(request('GET', `${base}/status`), status, { service: () => undefined, subscribeChanged: () => () => {} });
    expect(JSON.parse(status.body)).toMatchObject({ ok: true, value: { ready: false } });
  });

  it('/agent-sessions 返回可绑定会话与状态', async () => {
    const res = response();
    await handleScheduleRoute(request('GET', `${base}/agent-sessions`), res, {
      service: () => undefined,
      subscribeChanged: () => () => {},
      agentSessions: async () => [
        { id: 'sess-live', live: true, status: 'idle', archived: false, subagent: false },
        { id: 'sess-archived', live: false, archived: true, subagent: true },
      ],
    });
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({
      ok: true,
      value: { sessions: [{ id: 'sess-live', live: true }, { id: 'sess-archived', archived: true }] },
    });
  });

  it('创建、列表、详情与 404', async () => {
    const clock = new FakeClock(Date.parse('2026-11-29T00:00:00Z'));
    const { service } = makeService(clock);
    const deps = { service: () => service, subscribeChanged: () => () => {} };

    const created = response();
    await handleScheduleRoute(request('POST', `${base}/tasks`, {
      title: '每分钟检查',
      handler: 'event-alert',
      workspace: '/tmp/ws',
      payload: {},
      timing: { kind: 'cron', expression: '* * * * *', timeZone: 'UTC' },
    }), created, deps);
    expect(created.status).toBe(201);
    const createdBody = JSON.parse(created.body) as { value: { id: string; scheduledAt: string } };
    expect(createdBody.value.scheduledAt).toBe('2026-11-29T00:01:00.000Z');

    const list = response();
    await handleScheduleRoute(request('GET', `${base}/tasks?status=all`), list, deps);
    expect(list.status).toBe(200);
    const listBody = JSON.parse(list.body) as { value: { tasks: unknown[]; handlers: unknown[] } };
    expect(listBody.value.tasks).toHaveLength(1);
    expect(listBody.value.handlers.length).toBeGreaterThanOrEqual(1);

    const detail = response();
    await handleScheduleRoute(request('GET', `${base}/tasks/${createdBody.value.id}`), detail, deps);
    expect(detail.status).toBe(200);

    const missing = response();
    await handleScheduleRoute(request('GET', `${base}/tasks/nope`), missing, deps);
    expect(missing.status).toBe(404);
    await service.dispose();
  });

  it('POST 可不带 workspace；PATCH 可设/清 workspace', async () => {
    const clock = new FakeClock(Date.parse('2026-11-29T00:00:00Z'));
    const { service } = makeService(clock);
    const deps = { service: () => service, subscribeChanged: () => () => {} };
    const timing = { kind: 'cron', expression: '* * * * *', timeZone: 'UTC' } as const;

    const created = response();
    await handleScheduleRoute(request('POST', `${base}/tasks`, {
      title: '全局', handler: 'event-alert', payload: {}, timing,
    }), created, deps);
    expect(created.status).toBe(201);
    const body = JSON.parse(created.body) as { value: { id: string; workspace?: string } };
    expect(body.value.workspace).toBeUndefined();

    const set = response();
    await handleScheduleRoute(request('PATCH', `${base}/tasks/${body.value.id}`, {
      patch: { workspace: '/tmp/ws' },
    }), set, deps);
    expect(set.status).toBe(200);
    expect((JSON.parse(set.body) as { value: { workspace?: string } }).value.workspace).toBe('/tmp/ws');

    const clear = response();
    await handleScheduleRoute(request('PATCH', `${base}/tasks/${body.value.id}`, {
      patch: { workspace: null },
    }), clear, deps);
    expect(clear.status).toBe(200);
    expect((JSON.parse(clear.body) as { value: { workspace?: string } }).value.workspace).toBeUndefined();
    await service.dispose();
  });

  it('POST 接受 daily/weekly/every/once，写入前规范化', async () => {
    const clock = new FakeClock(Date.parse('2026-11-29T00:00:00Z'));
    const { service } = makeService(clock);
    const deps = { service: () => service, subscribeChanged: () => () => {} };

    const daily = response();
    await handleScheduleRoute(request('POST', `${base}/tasks`, {
      title: '每天检查',
      handler: 'event-alert',
      workspace: '/tmp/ws',
      timing: { kind: 'daily', time: '09:20', timeZone: 'Asia/Shanghai' },
    }), daily, deps);
    expect(daily.status).toBe(201);
    const body = JSON.parse(daily.body) as { value: { timing: unknown; scheduledAt: string } };
    expect(body.value.timing).toEqual({ kind: 'cron', expression: '20 9 * * *', timeZone: 'Asia/Shanghai' });
    expect(body.value.scheduledAt).toBe('2026-11-29T01:20:00.000Z');

    const every = response();
    await handleScheduleRoute(request('POST', `${base}/tasks`, {
      title: '每五分钟',
      handler: 'event-alert',
      workspace: '/tmp/ws',
      timing: { kind: 'every', everyMs: 300_000, anchor: '2026-11-29T00:02:00.000Z' },
    }), every, deps);
    expect(every.status).toBe(201);
    await service.dispose();
  });

  it('PATCH 版本不一致回 409 schedule_conflict', async () => {
    const clock = new FakeClock(Date.parse('2026-11-29T00:00:00Z'));
    const { service } = makeService(clock);
    const deps = { service: () => service, subscribeChanged: () => () => {} };
    const created = await service.create({
      title: '原',
      handler: 'event-alert',
      workspace: '/tmp/ws',
      payload: {},
      timing: { kind: 'cron', expression: '* * * * *', timeZone: 'UTC' },
    });
    if (!created.ok) throw new Error('create failed');

    const conflict = response();
    await handleScheduleRoute(request('PATCH', `${base}/tasks/${created.value.id}`, {
      patch: { title: '新' },
      expectedUpdatedAt: '2020-01-01T00:00:00.000Z',
    }), conflict, deps);
    expect(conflict.status).toBe(409);
    expect(JSON.parse(conflict.body)).toMatchObject({ ok: false, code: 'schedule_conflict' });
    expect(service.view(created.value.id)?.title).toBe('原');
    await service.dispose();
  });

  it('run/pause/resume/delete 走同一服务', async () => {
    const clock = new FakeClock(Date.parse('2026-11-29T00:00:00Z'));
    const { service } = makeService(clock);
    let called = 0;
    service.registerHandler('event-alert', () => { called += 1; });
    const deps = { service: () => service, subscribeChanged: () => () => {} };
    const created = await service.create({
      title: '跑一次',
      handler: 'event-alert',
      workspace: '/tmp/ws',
      payload: {},
      timing: { kind: 'cron', expression: '* * * * *', timeZone: 'UTC' },
    });
    if (!created.ok) throw new Error('create failed');

    const run = response();
    await handleScheduleRoute(request('POST', `${base}/tasks/${created.value.id}/run`), run, deps);
    expect(run.status).toBe(200);
    expect(called).toBe(1);
    expect(service.view(created.value.id)?.scheduledAt).toBe(created.value.scheduledAt);

    const pause = response();
    await handleScheduleRoute(request('POST', `${base}/tasks/${created.value.id}/pause`), pause, deps);
    expect(JSON.parse(pause.body)).toMatchObject({ ok: true, value: { status: 'paused' } });

    const resume = response();
    await handleScheduleRoute(request('POST', `${base}/tasks/${created.value.id}/resume`), resume, deps);
    expect(JSON.parse(resume.body)).toMatchObject({ ok: true, value: { status: 'active' } });

    const deleted = response();
    await handleScheduleRoute(request('DELETE', `${base}/tasks/${created.value.id}`), deleted, deps);
    expect(JSON.parse(deleted.body)).toMatchObject({ ok: true, value: { deleted: true } });
    expect(service.list({ status: 'all' })).toHaveLength(0);
    await service.dispose();
    await flush();
  });

  it('SSE 在 domain 变更通知时写 changed', async () => {
    const clock = new FakeClock(0);
    const { service } = makeService(clock);
    const writes: string[] = [];
    const listeners: Array<() => void> = [];
    const res: ScheduleRouteResponse & { writes: string[] } = {
      statusCode: 200,
      writes,
      setHeader() {},
      flushHeaders() {},
      write(chunk: string) { writes.push(chunk); return true; },
      end() {},
    };
    const handled = await handleScheduleRoute(request('GET', `${base}/events`), res, {
      service: () => service,
      subscribeChanged: (listener) => {
        listeners.push(listener);
        return () => {
          const at = listeners.indexOf(listener);
          if (at >= 0) listeners.splice(at, 1);
        };
      },
    });
    expect(handled).toBe(true);
    expect(writes[0]).toContain('retry:');
    for (const listener of listeners) listener();
    const changed = writes.find((chunk) => chunk.includes('event: changed'));
    expect(changed).toContain('"tasks"');
    expect(changed).toContain('"declared"');
    await service.dispose();
  });

  it('列表带上内置投影，/declared/:id 展开子项，存储未就绪也返回', async () => {
    const clock = new FakeClock(0);
    const { service } = makeService(clock);
    const view = {
      id: 'core:catalog:refresh',
      owner: 'dsh-invest',
      origin: 'built-in' as const,
      title: { zh: '目录自动更新', en: 'Catalog refresh' },
      cadence: { zh: '每小时', en: 'Every hour' },
      scope: { kind: 'global' as const },
      status: 'active' as const,
      nextAt: '2026-11-30T12:00:00.000Z',
      childrenCount: 1,
      canPause: false,
      canRunNow: false,
    };
    const child = {
      id: 'slot-1',
      title: { zh: 'SSE · equity', en: 'SSE · equity' },
      status: 'active' as const,
      nextAt: '2026-11-30T12:00:00.000Z',
    };
    const taskView = { ...view, id: 'task:1', origin: 'task' as const };
    const declaredDetail = (id: string) => id === view.id
      ? { view, children: [child] }
      : id === taskView.id ? { view: taskView, children: [] } : undefined;
    const deps = { service: () => service, declared: () => [view, taskView], declaredDetail, subscribeChanged: () => () => {} };

    const list = response();
    await handleScheduleRoute(request('GET', `${base}/tasks?status=all`), list, deps);
    expect(list.status).toBe(200);
    const body = JSON.parse(list.body) as { value: { declared: Array<Record<string, unknown>> } };
    expect(body.value.declared).toHaveLength(1);
    expect(body.value.declared[0]).toMatchObject({ id: 'core:catalog:refresh', childrenCount: 1 });
    expect(body.value.declared[0]?.['children']).toBeUndefined();

    const detail = response();
    await handleScheduleRoute(request('GET', `${base}/declared/core:catalog:refresh`), detail, deps);
    expect(detail.status).toBe(200);
    const detailBody = JSON.parse(detail.body) as { value: { children: unknown[] } };
    expect(detailBody.value.children).toHaveLength(1);

    const missing = response();
    await handleScheduleRoute(request('GET', `${base}/declared/nope`), missing, deps);
    expect(missing.status).toBe(404);

    const task = response();
    await handleScheduleRoute(request('GET', `${base}/declared/task:1`), task, deps);
    expect(task.status).toBe(404);

    const unavailable = response();
    await handleScheduleRoute(request('GET', `${base}/tasks`), unavailable, { ...deps, service: () => undefined });
    expect(unavailable.status).toBe(200);
    const unavailableBody = JSON.parse(unavailable.body) as { value: { storage: boolean; declared: unknown[] } };
    expect(unavailableBody.value.storage).toBe(false);
    expect(unavailableBody.value.declared).toHaveLength(1);

    await service.dispose();
  });

  it('非 loopback 拒绝', async () => {
    const clock = new FakeClock(0);
    const { service } = makeService(clock);
    const res = response();
    const req = request('GET', `${base}/tasks`);
    const reqWithOtherAddress: ScheduleRouteRequest = { ...req, socket: { remoteAddress: '10.0.0.1' } };
    await handleScheduleRoute(reqWithOtherAddress, res, { service: () => service, subscribeChanged: () => () => {} });
    expect(res.status).toBe(403);
    await service.dispose();
  });
});
