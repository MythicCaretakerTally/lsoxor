// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * host 半最小入口:apply 幂等、effect 清理、没有多余注册。
 */

import { describe, expect, it, vi } from 'vitest';
import { apply, name } from '../../src/index.ts';
import type { WatchlistHostService } from 'dsh-invest/client/service';
import { DYNAMIC_PREFIX } from '../../src/host/dynamic.ts';

/** 一个最小 ctx。 */
function makeCtx() {
  const cleanups: Array<() => void> = [];
  return {
    cleanups,
    ctx: {
      effect(fn: () => (() => void) | void) {
        const off = fn();
        if (typeof off === 'function') cleanups.push(off);
      },
    },
  };
}

describe('host 入口', () => {
  it('导出 name 与 apply', () => {
    expect(name).toBe('dsh-invest-watchlist');
    expect(typeof apply).toBe('function');
  });

  it('apply 注册一条生命周期 effect,幂等清理', () => {
    const { ctx, cleanups } = makeCtx();
    expect(() => apply(ctx)).not.toThrow();
    expect(() => apply(ctx)).not.toThrow();
    expect(cleanups).toHaveLength(2);
    for (const off of cleanups) {
      off();
      off();
    }
  });

  it('接受 loader config(含坏值)而不抛', () => {
    const { ctx } = makeCtx();
    expect(() => apply(ctx, { refreshSec: 30 })).not.toThrow();
    expect(() => apply(ctx, { refreshSec: 'bad' as never })).not.toThrow();
  });

  it('investWatchlists + investActions 都在:注册八条宿主动作并在卸载时撤销', () => {
    const actions: Array<{ name: string }> = [];
    const fibers: Array<{ dispose?: () => void }> = [];
    const service = {
      get: async () => ({ ok: true, document: {}, source: 'file' }),
      commit: async () => ({ ok: true, document: {} }),
    } as unknown as WatchlistHostService;
    const ctx = {
      effect() { /* 无 */ },
      inject(deps: readonly string[], fn: (injected: { get(name: string): unknown }) => (() => void) | void) {
        const values: Record<string, unknown> = {
          investWatchlists: service,
          investActions: {
            register: (action: { name: string }) => {
              actions.push(action);
              return () => { actions.splice(actions.indexOf(action), 1); };
            },
          },
        };
        const fiber = !deps.every((dep) => values[dep] !== undefined)
          ? { dispose() { /* 无 */ } }
          : (() => {
            const off = fn({ get: (name) => values[name] });
            return { dispose: () => { if (typeof off === 'function') off(); } };
          })();
        fibers.push(fiber);
        return fiber;
      },
    };
    apply(ctx as never);
    expect(actions.map((action) => action.name)).toEqual([
      'watchlist.list', 'watchlist.add', 'watchlist.remove', 'watchlist.move',
      'watchlist.pin', 'watchlist.group.add', 'watchlist.group.rename', 'watchlist.group.remove',
    ]);
    // 卸载时由 cordis 撤销动作注入 fiber —— 与其它注册同一条清理纪律。
    for (const fiber of fibers) fiber.dispose?.();
    expect(actions).toHaveLength(0);
  });

  it('服务缺席:不注册动作,也不抛', () => {
    const register = vi.fn();
    const ctx = {
      effect() { /* 无 */ },
      inject() { return { dispose() { /* 无 */ } }; },
    };
    expect(() => apply(ctx as never)).not.toThrow();
    expect(register).not.toHaveBeenCalled();
  });

  it('注册表拒绝(同名动作已注册):只告警,不把启动链拖下去', () => {
    const service = {
      get: async () => ({ ok: true, document: {}, source: 'file' }),
      commit: async () => ({ ok: true, document: {} }),
    } as unknown as WatchlistHostService;
    const ctx = {
      effect() { /* 无 */ },
      inject(deps: readonly string[], fn: (injected: { get(name: string): unknown }) => void) {
        const values: Record<string, unknown> = {
          investWatchlists: service,
          investActions: { register() { throw new Error('动作 watchlist.list 已经注册过'); } },
        };
        if (deps.every((dep) => values[dep] !== undefined)) fn({ get: (name) => values[name] });
        return { dispose() { /* 无 */ } };
      },
    };
    expect(() => apply(ctx as never)).not.toThrow();
  });

  it('动态分组路由挂在 webServer 上', async () => {
    const routes: Array<{ path: string; handler: (req: unknown, res: unknown) => Promise<boolean> }> = [];
    const service = {
      get: async () => ({ ok: true, document: {}, source: 'file' }),
      commit: async () => ({ ok: true, document: {} }),
    } as unknown as WatchlistHostService;
    const values: Record<string, unknown> = {
      webServer: {
        register: (route: { path: string; handler: (req: unknown, res: unknown) => Promise<boolean> }) => {
          routes.push(route);
          return () => {};
        },
      },
      investWatchlists: service,
      llm: { listProviders: () => [], listModels: async () => [], stream: () => (async function* () {})() },
      sessions: {},
      investMarket: { catalog: () => undefined },
      agentDefaultModel: {},
      investActions: { register: () => () => {} },
    };
    const ctx = {
      effect() { /* 无 */ },
      inject(deps: readonly string[], fn: (injected: { get(name: string): unknown }) => (() => void) | void) {
        if (!deps.every((dep) => values[dep] !== undefined)) return { dispose() {} };
        const off = fn({ get: (name) => values[name] });
        return { dispose: () => { if (typeof off === 'function') off(); } };
      },
    };
    apply(ctx as never);
    expect(routes).toHaveLength(1);
    expect(routes[0]!.path).toBe(DYNAMIC_PREFIX);

    const res = {
      statusCode: 0,
      body: '',
      setHeader() { /* 无 */ },
      end(value?: string) { res.body = value ?? ''; },
    };
    await routes[0]!.handler(
      { url: `${DYNAMIC_PREFIX}/dynamic/models`, method: 'GET', socket: { remoteAddress: '127.0.0.1' } },
      res,
    );
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ models: [] });
  });
});
