// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apply } from '../../src/client/index.tsx';
import type { ClientCtx, LocaleFace, SlotsLike } from '../../src/client/types.ts';
import { meEntryOf } from '../../../dsh-invest-me/src/entries.ts';

interface Registration {
  readonly spec: Record<string, unknown>;
  readonly component: unknown;
}

function makeHost(): {
  ctx: ClientCtx;
  slots: SlotsLike;
  registrations: Registration[];
  pages: Array<{ kind: string; component: unknown; title?: unknown }>;
  injections: Array<{ deps: readonly string[]; run: (injected: { get(name: string): unknown }) => (() => void) | void }>;
  effects: Array<() => void>;
} {
  const registrations: Registration[] = [];
  const pages: Array<{ kind: string; component: unknown; title?: unknown }> = [];
  const injections: Array<{ deps: readonly string[]; run: (injected: { get(name: string): unknown }) => (() => void) | void }> = [];
  const effects: Array<() => void> = [];
  const slots: SlotsLike = {
    inject(_name, fn) { const off = fn(); return typeof off === 'function' ? off : () => undefined; },
    register(spec, component) {
      registrations.push({ spec, component });
      return () => {
        const at = registrations.findIndex((one) => one.spec === spec);
        if (at >= 0) registrations.splice(at, 1);
      };
    },
    entries: () => [],
  };
  const ctx: ClientCtx = {
    slots,
    effect(fn) {
      const off = fn();
      if (typeof off === 'function') effects.push(off);
    },
    inject(deps, fn) { injections.push({ deps, run: fn }); },
  };
  return { ctx, slots, registrations, pages, injections, effects };
}

function fakeLocale(): LocaleFace {
  return {
    register: () => () => undefined,
    bind: () => (key: string) => key,
    getSnapshot: () => ({ active: 'en' }),
    subscribe: () => () => undefined,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('client apply', () => {
  it('注册 schedule 页面与「我的」条目', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      ok: true,
      value: { tasks: [], handlers: [] },
    }), { status: 200, headers: { 'content-type': 'application/json' } })));
    const host = makeHost();
    apply(host.ctx);

    for (const injection of host.injections) {
      if (injection.deps.includes('locale')) injection.run({ get: (name) => (name === 'locale' ? fakeLocale() : undefined) });
      if (injection.deps.includes('invest')) {
        injection.run({
          get: (name) => (name === 'invest' ? {
            pages: {
              register(reg: { kind: string; component: unknown; title?: unknown }) {
                host.pages.push(reg);
                return () => undefined;
              },
              registration: () => undefined,
              open: () => 'page:1',
            },
          } : undefined),
        });
      }
    }

    expect(host.pages.map((page) => page.kind)).toEqual([
      'invest:schedule',
      'invest:schedule-task',
      'invest:schedule-editor',
      'invest:event-alerts',
      'invest:price-alerts',
      'invest:price-alert-editor',
      'invest:price-alert-detail',
    ]);
    const entry = host.registrations.find((one) => one.spec['name'] === 'dsh-invest-me.items');
    expect(entry).toBeDefined();
    expect(entry?.spec['id']).toBe('schedule');
    // 用「我的」自己的读取器验证契约，而不是只看本地字符串。
    const descriptor = meEntryOf(entry?.component);
    expect(descriptor?.target).toMatchObject({ kind: 'page', pageKind: 'invest:schedule' });
    const eventEntry = host.registrations.find((one) => one.spec['name'] === 'dsh-invest-me.items' && one.spec['id'] === 'event-alerts');
    expect(eventEntry).toBeDefined();
    expect(meEntryOf(eventEntry?.component)?.target).toMatchObject({ kind: 'page', pageKind: 'invest:event-alerts' });
    const priceEntry = host.registrations.find((one) => one.spec['name'] === 'dsh-invest-me.items' && one.spec['id'] === 'price-alerts');
    expect(priceEntry).toBeDefined();
    expect(meEntryOf(priceEntry?.component)?.target).toMatchObject({ kind: 'page', pageKind: 'invest:price-alerts' });

    for (const dispose of host.effects.splice(0).reverse()) dispose();
  });
});
