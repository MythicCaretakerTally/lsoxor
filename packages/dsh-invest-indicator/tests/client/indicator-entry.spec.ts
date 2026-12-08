// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 包入口：注册图标、选择器 opener、顶栏动作与 `/` 快捷键。
 */

import { describe, expect, it, vi } from 'vitest';
import type { ChartActionContribution, ChartContributionRegistry } from 'dsh-invest/client/service';
import { apply } from '../../src/client/index.tsx';

function harness() {
  const offs: Array<() => void> = [];
  const recorded: Record<string, unknown> = {};
  const chart = {
    icon(value: unknown) { recorded['icon'] = value; return () => {}; },
    picker(value: unknown) { recorded['picker'] = value; return () => {}; },
    action(value: unknown) { recorded['action'] = value; return () => {}; },
    keybinding(value: unknown) { recorded['keybinding'] = value; return () => {}; },
    agentAction(value: unknown) { (recorded['agentActions'] ??= [] as unknown[]); (recorded['agentActions'] as unknown[]).push(value); return () => {}; },
  } as unknown as ChartContributionRegistry;
  const ctx = {
    inject(_deps: readonly string[], fn: (injected: { get(name: string): unknown }) => (() => void) | void) {
      const dispose = fn({ get: () => ({ chart }) });
      if (typeof dispose === 'function') offs.push(dispose);
      return { dispose: () => { for (const off of offs.splice(0)) off(); } };
    },
  };
  return { ctx, recorded };
}

describe('指标库包入口', () => {
  it('注册 icon / picker / action / keybinding，动作接管内置 indicators', () => {
    const { ctx, recorded } = harness();
    apply(ctx);
    expect(recorded['icon']).toMatchObject({ id: 'dsh-invest-indicator:icon' });
    expect(recorded['picker']).toMatchObject({ id: 'dsh-invest-indicator:picker' });
    const action = recorded['action'] as ChartActionContribution;
    expect(action).toMatchObject({
      id: 'dsh-invest-indicator:picker',
      target: 'topbar',
      icon: 'dsh-invest-indicator:icon',
      mobile: 'bar',
      replaces: 'indicators',
      surfaces: ['chart', 'detail'],
    });
    expect(action.when?.({ indicators: { supported: true } } as never)).toBe(true);
    expect(recorded['keybinding']).toMatchObject({
      id: 'dsh-invest-indicator:picker-key',
      keys: '/',
      surfaces: ['chart', 'detail'],
    });
    expect(recorded['agentActions']).toHaveLength(6);
  });

  it('没有 invest 服务时不注册', () => {
    const register = vi.fn();
    const ctx = {
      inject(_deps: readonly string[], fn: (injected: { get(name: string): unknown }) => (() => void) | void) {
        fn({ get: () => undefined });
        return { dispose: register };
      },
    };
    apply(ctx);
    expect(register).not.toHaveBeenCalled();
  });
});
