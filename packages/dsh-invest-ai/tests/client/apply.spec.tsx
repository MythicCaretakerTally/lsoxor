// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apply, TOKEN_PLAN_PAGE_KIND } from '../../src/client/index.tsx';
import type { ClientCtx, LocaleFace, SlotsLike } from '../../src/client/types.ts';
import { meEntryOf } from '../../../dsh-invest-me/src/entries.ts';
import { flush } from './kit.ts';

/** 一条注册。 */
interface Registration {
  readonly spec: Record<string, unknown>;
  readonly component: unknown;
}

/** 假宿主。 */
function makeHost(): {
  ctx: ClientCtx;
  slots: SlotsLike;
  registrations: Registration[];
  pages: Array<{ kind: string; component: unknown; title?: unknown }>;
  accounts: string[];
  injections: Array<{ deps: readonly string[]; run: (injected: { get(name: string): unknown }) => (() => void) | void }>;
  effects: Array<() => void>;
} {
  const registrations: Registration[] = [];
  const pages: Array<{ kind: string; component: unknown; title?: unknown }> = [];
  const accounts: string[] = [];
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
  return { ctx, slots, registrations, pages, accounts, injections, effects };
}

/** 语言面。 */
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
  it('注册 Token Plan 页面与「我的」条目', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      loggedIn: false,
      credentials: 'memory',
      models: { count: 0 },
      key: { configured: false },
      oauth: [],
      endpoints: { baseUrl: 'https://ai.dsh-invest.com', siteUrl: 'https://ai.dsh-invest.com', rechargeUrl: 'https://ai.dsh-invest.com/wallet' },
    }), { status: 200, headers: { 'content-type': 'application/json' } })));
    const host = makeHost();
    apply(host.ctx);

    for (const injection of host.injections) {
      if (injection.deps.includes('locale')) injection.run({ get: (name) => (name === 'locale' ? fakeLocale() : undefined) });
      if (injection.deps.includes('investHome')) {
        injection.run({
          get: (name) => (name === 'investHome' ? {
            registerAccount(protocol: { id: string }) {
              host.accounts.push(protocol.id);
              return () => undefined;
            },
          } : undefined),
        });
      }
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

    expect(host.pages.map((page) => page.kind)).toEqual([TOKEN_PLAN_PAGE_KIND]);
    expect(host.accounts).toEqual(['dsh-invest-ai']);
    const entry = host.registrations.find((one) => one.spec['name'] === 'dsh-invest-me.items');
    expect(entry).toBeDefined();
    expect(entry?.spec['id']).toBe('token-plan');
    const descriptor = meEntryOf(entry?.component);
    expect(descriptor?.target).toMatchObject({ kind: 'page', pageKind: TOKEN_PLAN_PAGE_KIND });
    await flush();
    const source = descriptor?.status as { read(): { text?: string } | undefined } | undefined;
    expect(source?.read()?.text).toBe('Sign in to use models');

    for (const dispose of host.effects.splice(0).reverse()) dispose();
  });

  it('同一宿主二次挂载不再注册', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      loggedIn: false,
      credentials: 'memory',
      models: { count: 0 },
      key: { configured: false },
      oauth: [],
      endpoints: { baseUrl: '', siteUrl: '', rechargeUrl: '' },
    }), { status: 200, headers: { 'content-type': 'application/json' } })));
    const host = makeHost();
    apply(host.ctx);
    apply({ ...host.ctx, slots: host.slots });
    expect(host.pages).toHaveLength(0); // injection callbacks haven't run yet
    for (const injection of host.injections) {
      if (injection.deps.includes('invest')) {
        injection.run({
          get: () => ({
            pages: {
              register(reg: { kind: string }) { host.pages.push(reg as never); return () => undefined; },
              registration: () => undefined,
              open: () => 'page:1',
            },
          }),
        });
      }
    }
    expect(host.pages).toHaveLength(1);
  });
});
