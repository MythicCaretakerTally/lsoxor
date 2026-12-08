import { describe, expect, it, vi } from 'vitest';
import type { ActionRegistry, InvestAction } from 'dsh-invest';
import { apply, type HostCtx } from '../../src/index.ts';
import { FakeClock, flush } from './fake-clock.ts';
import { FakeDomain } from './fake-domain.ts';
import { createFakeScheduler } from './fake-scheduler.ts';

interface Host {
  readonly ctx: HostCtx;
  readonly provided: Map<string, unknown>;
  readonly injections: Array<{ deps: readonly string[]; run: (injected: { get(name: string): unknown }) => (() => void) | void }>;
  readonly effects: Array<() => void>;
  readonly routes: Array<{ path: string; dispose?: () => void }>;
  readonly actions: string[];
  readonly clock: FakeClock;
  readonly domain: FakeDomain;
}

function makeHost(): Host {
  const provided = new Map<string, unknown>();
  const injections: Host['injections'] = [];
  const effects: Array<() => void> = [];
  const routes: Host['routes'] = [];
  const actions: string[] = [];
  const clock = new FakeClock(Date.parse('2026-11-29T00:00:00Z'));
  const domain = new FakeDomain();
  const storageFace = { open: async () => domain };
  const registry: ActionRegistry = {
    register(action: InvestAction) {
      actions.push(action.name);
      return () => {
        const at = actions.indexOf(action.name);
        if (at >= 0) actions.splice(at, 1);
      };
    },
    get: () => undefined,
    list: () => [],
    describe: () => () => {},
    descriptions: () => [],
    subscribe: () => () => {},
  };
  const webServer = {
    register(route: { path: string }) {
      const entry: { path: string; dispose?: () => void } = { path: route.path };
      routes.push(entry);
      return () => {
        const at = routes.indexOf(entry);
        if (at >= 0) routes.splice(at, 1);
      };
    },
  };
  const ctx: HostCtx = {
    effect(fn) {
      const dispose = fn();
      if (typeof dispose === 'function') effects.push(dispose);
    },
    logger: { warn: vi.fn(), info: vi.fn() },
    get(name) {
      if (name === 'storageDomain') return storageFace;
      if (name === 'workspaceRegistry') return { list: () => [{ id: 'w1', path: '/tmp/ws' }] };
      return undefined;
    },
    inject(deps, fn) {
      injections.push({ deps, run: fn as Host['injections'][number]['run'] });
    },
    on() {},
    provide(name, value) {
      provided.set(name, value);
    },
  };
  return { ctx, provided, injections, effects, routes, actions, clock, domain };
}

function runInjection(host: Host, dep: string, value: unknown): (() => void) | void {
  const injection = host.injections.find((one) => one.deps.includes(dep));
  return injection?.run({ get: (name: string) => (name === dep ? value : undefined) }) ?? undefined;
}

describe('host apply', () => {
  it('打开 domain、注册路由/动作，并提供 investScheduleTasks', async () => {
    const host = makeHost();
    apply(host.ctx);
    expect(host.provided.has('investSchedule')).toBe(false);
    const seam = host.provided.get('investScheduleTasks') as { ready: boolean } | undefined;
    expect(seam).toBeDefined();
    expect(seam?.ready).toBe(false);

    runInjection(host, 'storageDomain', { open: async () => host.domain });
    await flush();

    expect((host.provided.get('investScheduleTasks') as { ready: boolean }).ready).toBe(true);
    runInjection(host, 'webServer', {
      register(route: { path: string }) {
        host.routes.push({ path: route.path });
        return () => undefined;
      },
    });
    expect(host.routes.map((one) => one.path)).toContain('/dsh-invest-schedule');

    runInjection(host, 'investActions', {
      register(action: InvestAction) { host.actions.push(action.name); return () => undefined; },
      get: () => undefined,
      list: () => [],
      subscribe: () => () => {},
    });
    expect(host.actions).toEqual(expect.arrayContaining([
      'me.schedule.event-alert.list', 'me.schedule.event-alert.create', 'me.schedule.event-alert.update',
      'me.schedule.event-alert.pause', 'me.schedule.event-alert.resume', 'me.schedule.event-alert.run', 'me.schedule.event-alert.lastResult',
    ]));

    for (const dispose of host.effects.splice(0).reverse()) dispose();
    await flush();
  });

  it('investScheduleTasks.registerHandler 不依赖存储是否就绪', async () => {
    const host = makeHost();
    apply(host.ctx);
    const seam = host.provided.get('investScheduleTasks') as {
      registerHandler(id: string, handler: () => Promise<void>, options?: { title?: string }): () => void;
    };
    const dispose = seam.registerHandler('provider.foo', async () => {}, { title: 'Foo' });
    expect(typeof dispose).toBe('function');
    dispose();
    for (const effect of host.effects.splice(0).reverse()) effect();
    await flush();
  });

  it('investScheduleTasks 暴露 pause/resume/remove/runs/subscribe', async () => {
    const host = makeHost();
    apply(host.ctx);
    runInjection(host, 'storageDomain', { open: async () => host.domain });
    await flush();
    const seam = host.provided.get('investScheduleTasks') as {
      create(input: unknown): Promise<{ ok: boolean; value?: { id: string } }>;
      pause(id: string): Promise<{ ok: boolean; value?: { status: string } }>;
      resume(id: string): Promise<{ ok: boolean; value?: { status: string } }>;
      runs(id: string): { runs: unknown[] } | undefined;
      remove(id: string): Promise<{ ok: boolean }>;
      subscribe(listener: () => void): () => void;
    };
    let changes = 0;
    const unsubscribe = seam.subscribe(() => { changes += 1; });
    const created = await seam.create({
      title: '可暂停',
      handler: 'event-alert',
      workspace: '/tmp/ws',
      payload: { spec: { title: '可暂停', query: '测试', every: 60_000, lookbackMs: 3_600_000, agentSessionIds: [] } },
      timing: { kind: 'cron', expression: '* * * * *', timeZone: 'UTC' },
    });
    if (!created.ok || created.value === undefined) throw new Error('create failed');
    expect(changes).toBeGreaterThan(0);

    const paused = await seam.pause(created.value.id);
    expect(paused.value?.status).toBe('paused');
    const resumed = await seam.resume(created.value.id);
    expect(resumed.value?.status).toBe('active');
    expect(seam.runs(created.value.id)?.runs).toEqual([]);
    await seam.remove(created.value.id);
    unsubscribe();

    for (const dispose of host.effects.splice(0).reverse()) dispose();
    await flush();
  });

  it('core investSchedule 到达后把已有任务 define', async () => {
    const host = makeHost();
    apply(host.ctx);
    runInjection(host, 'storageDomain', { open: async () => host.domain });
    await flush();
    const seam = host.provided.get('investScheduleTasks') as {
      create(input: unknown): Promise<{ ok: boolean; value?: { id: string } }>;
    };
    const created = await seam.create({
      title: '桥接',
      handler: 'event-alert',
      workspace: '/tmp/ws',
      payload: { spec: { title: '桥接', query: '测试', every: 60_000, lookbackMs: 3_600_000, agentSessionIds: [] } },
      timing: { kind: 'cron', expression: '* * * * *', timeZone: 'UTC' },
    });
    if (!created.ok || created.value === undefined) throw new Error('create failed');
    const fake = createFakeScheduler(() => host.clock.now);
    runInjection(host, 'investSchedule', fake.service);
    expect(fake.defined.has(`task:${created.value.id}`)).toBe(true);
    for (const dispose of host.effects.splice(0).reverse()) dispose();
    await flush();
  });

  it('服务打开前注册的事件源在打开后仍可撤销', async () => {
    const host = makeHost();
    apply(host.ctx);
    const sources = host.provided.get('investEventSources') as {
      register(source: unknown): () => void;
      list(): readonly { id: string }[];
    };
    const dispose = sources.register({
      id: 'provider:test',
      title: { zh: '测试源', en: 'Test source' },
      async search() { return []; },
    });
    expect(sources.list().map((one) => one.id)).toContain('provider:test');

    runInjection(host, 'storageDomain', { open: async () => host.domain });
    await flush();
    expect(sources.list().map((one) => one.id)).toContain('provider:test');

    dispose();
    expect(sources.list().map((one) => one.id)).not.toContain('provider:test');
    for (const effect of host.effects.splice(0).reverse()) effect();
    await flush();
  });

  it('storageDomain 缺席时只降级，不抛', async () => {
    const host = makeHost();
    apply(host.ctx);
    runInjection(host, 'storageDomain', undefined);
    await flush();
    expect((host.provided.get('investScheduleTasks') as { ready: boolean }).ready).toBe(false);
  });
});
