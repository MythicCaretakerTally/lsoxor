// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 浏览器半入口:导航页注册、内置类型席位、二次挂载守卫与清理。
 */

import { describe, expect, it } from 'vitest';
import { apply } from '../../src/client/index.tsx';
import { CANVAS_NAV_ID, CANVAS_TYPES_SLOT } from '../../src/client/constants.ts';
import type { ClientCtx, LocaleFace } from '../../src/client/types.ts';
import { fakeDataPort, fakeLocale, fakeSlots, type FakeRegistration } from './fake.ts';

interface NavEntry {
  readonly id: string;
  readonly order?: number;
  readonly title: string | (() => string);
  readonly description?: string | (() => string);
  readonly component: unknown;
}

interface Host {
  readonly ctx: ClientCtx;
  readonly slots: ReturnType<typeof fakeSlots>;
  readonly nav: NavEntry[];
  readonly injections: Array<{ deps: readonly string[]; run: (injected: { get(name: string): unknown }) => (() => void) | void }>;
  readonly effects: Array<() => void>;
  /** 跑一遍 locale + invest 注入。 */
  boot(options?: { readonly features?: readonly string[]; readonly locale?: LocaleFace; readonly invest?: unknown }): Array<() => void>;
}

function makeHost(): Host {
  const slots = fakeSlots();
  const nav: NavEntry[] = [];
  const injections: Host['injections'] = [];
  const effects: Array<() => void> = [];
  const navRegistry = {
    register(entry: NavEntry) {
      nav.push(entry);
      return () => {
        const at = nav.indexOf(entry);
        if (at >= 0) nav.splice(at, 1);
      };
    },
    show: () => true,
  };
  const ctx: ClientCtx = {
    slots,
    fiber: { name: 'dsh-invest-canvas' },
    effect(fn) {
      const off = fn();
      if (typeof off === 'function') effects.push(off);
    },
    inject(deps, fn) {
      injections.push({ deps, run: fn as unknown as Host['injections'][number]['run'] });
    },
  };
  return {
    ctx,
    slots,
    nav,
    injections,
    effects,
    boot(options = {}) {
      const locale = options.locale ?? fakeLocale('zh');
      const invest = options.invest ?? {
        features: options.features ?? ['nav', 'datasets', 'quoteFields'],
        nav: navRegistry,
        data: fakeDataPort({ value: null }),
        quotes: { subscribe: () => () => undefined },
        openInstrument: () => true,
      };
      const disposers: Array<() => void> = [];
      for (const injection of injections) {
        if (injection.deps.includes('locale')) {
          const off = injection.run({ get: (name: string) => (name === 'locale' ? locale : undefined) });
          if (typeof off === 'function') disposers.push(off);
        }
        if (injection.deps.includes('invest')) {
          const off = injection.run({ get: (name: string) => (name === 'invest' ? invest : undefined) });
          if (typeof off === 'function') disposers.push(off);
        }
      }
      return disposers;
    },
  };
}

function typeRegistrations(registrations: readonly FakeRegistration[]): string[] {
  return registrations
    .filter((entry) => entry.spec['name'] === CANVAS_TYPES_SLOT)
    .map((entry) => String(entry.spec['id']));
}

describe('浏览器半 apply', () => {
  it('注册画布导航页:与首页同级的一级页面,标题跟随语言', () => {
    const host = makeHost();
    apply(host.ctx);
    host.boot();
    expect(host.nav.map((entry) => entry.id)).toEqual([CANVAS_NAV_ID]);
    expect(host.nav[0]?.order).toBe(5);
    expect(typeof host.nav[0]?.title).toBe('function');
    expect((host.nav[0]?.title as () => string)()).toBe('画布');
    expect((host.nav[0]?.description as () => string)()).toContain('摆成一张');
  });

  it('内置六种卡片注册到同一条类型席位', () => {
    const host = makeHost();
    apply(host.ctx);
    host.boot();
    expect(typeRegistrations(host.slots.registrations).sort()).toEqual([
      'agent',
      'kline',
      'note',
      'quote',
      'session',
      'watchlist',
    ]);
    for (const entry of host.slots.registrations) {
      if (entry.spec['name'] !== CANVAS_TYPES_SLOT) continue;
      expect((entry.component as { cardType?: unknown }).cardType).toBeDefined();
    }
  });

  it('同一个 slots 再挂一次不会重复注册', () => {
    const host = makeHost();
    apply(host.ctx);
    apply(host.ctx);
    host.boot();
    expect(typeRegistrations(host.slots.registrations)).toHaveLength(6);
    expect(host.nav).toHaveLength(1);
  });

  it('核心没有 nav 能力时只告警,不抛', () => {
    const host = makeHost();
    apply(host.ctx);
    expect(() => host.boot({ features: ['datasets'] })).not.toThrow();
    expect(host.nav).toEqual([]);
  });

  it('注入撤销后导航页摘掉', () => {
    const host = makeHost();
    apply(host.ctx);
    const disposers = host.boot();
    expect(host.nav).toHaveLength(1);
    for (const dispose of disposers) dispose();
    expect(host.nav).toHaveLength(0);
  });
});
