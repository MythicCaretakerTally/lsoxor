// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `investActions` 服务面 —— 插件注册宿主动作的唯一接缝。
 *
 * 钉两件事:注册表看到的与执行的是同一份动作;以及这条接缝**缺席时不许抛**。
 * 后者不是防御性编程:重装、多实例共用 scope 时 cordis 的 `provide` 会抛,
 * 让那个错冒出去会把整个插件挂掉 —— 少一个能力不等于起不来。
 * @module tests/host/actions/invest-actions
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { createActionRegistry } from '../../../src/host/actions/registry.ts';
import { provideInvestActions } from '../../../src/host/actions/invest-actions.ts';
import type { InvestAction } from '../../../src/shared/actions.ts';

afterEach(() => {
  vi.restoreAllMocks();
});

/** 造一个最小宿主动作;只关心注册与执行,不关心它做什么。 */
function action(name: string): InvestAction {
  return {
    name,
    side: 'host',
    title: name,
    args: { type: 'object' },
    idempotency: 'pure',
    run: async () => ({ ok: true }),
  };
}

describe('插件注册宿主动作', () => {
  test('注册的动作在 list/get 里可见,并且能执行', async () => {
    const registry = createActionRegistry();
    const dispose = registry.register({
      name: 'binance-spot-paper.state',
      side: 'host',
      title: 'read spot state',
      idempotency: 'pure',
      args: { type: 'object' },
      run: async () => ({ ok: true }),
    });
    expect(registry.list().map((info) => info.name)).toContain('binance-spot-paper.state');
    expect(await registry.get('binance-spot-paper.state')!.run({}, {})).toEqual({ ok: true });
    dispose();
    expect(registry.get('binance-spot-paper.state')).toBeUndefined();
  });

  test('重复注册同名动作抛错', () => {
    const registry = createActionRegistry();
    registry.register(action('binance-spot-paper.state'));
    expect(() => registry.register(action('binance-spot-paper.state'))).toThrow(/已经注册过/);
  });
});

describe('provideInvestActions', () => {
  test('把注册表作为 investActions 提供出去', () => {
    const registry = createActionRegistry();
    const calls: Array<[string, unknown]> = [];
    provideInvestActions(
      { provide: (name, value) => { calls.push([name, value]); } },
      registry,
    );
    expect(calls).toEqual([['investActions', registry]]);
  });

  test('没有 ctx.provide 时只告警、不抛', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(() => provideInvestActions({}, createActionRegistry())).not.toThrow();
  });

  test('ctx.provide 抛错(已被提供)时只告警、不抛', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const registry = createActionRegistry();
    let calls = 0;
    const ctx = {
      provide: () => {
        calls += 1;
        throw new Error('service investActions already exists');
      },
    };
    expect(() => provideInvestActions(ctx, registry)).not.toThrow();
    expect(calls).toBe(1);
  });
});
