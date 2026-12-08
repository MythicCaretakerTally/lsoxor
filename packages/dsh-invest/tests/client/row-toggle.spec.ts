// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 插件页行开关的注入面与写回折形。
 *
 * 重点是注入名：`remote` 底下每一项都是独立服务，只注入 `remote` 再读
 * `remote.pluginManager` 会被 cordis 拒绝，开关永远不出现。
 *
 * @module tests/client/row-toggle
 */

import { describe, expect, test, vi } from 'vitest';
import { createRowToggleSeat } from '../../src/client/row-toggle.ts';
import type { ClientCtx } from '../../src/client/types.ts';
import { TestCtx } from './helpers/harness.ts';

/** 造席位；`TestCtx` 与 cordis 同语义（服务到位才回调，卸载跑清理）。 */
function seatOf(): { ctx: TestCtx; seat: ReturnType<typeof createRowToggleSeat> } {
  const ctx = new TestCtx();
  const seat = createRowToggleSeat(ctx as unknown as ClientCtx, () => {});
  return { ctx, seat };
}

describe('createRowToggleSeat', () => {
  test('注入 remote.pluginManager：服务到位前不可用，到位后可用', () => {
    const { ctx, seat } = seatOf();
    expect(seat.getSnapshot()).toBe(false);
    expect(ctx.pendingCount()).toBe(1);

    ctx.provide('remote.pluginManager', { setPluginEnabled: async () => ({ ok: true }) });
    expect(seat.getSnapshot()).toBe(true);
  });

  test('只注入 remote 不算数（未点名的子服务读不到）', () => {
    const { ctx, seat } = seatOf();
    ctx.provide('remote', { pluginManager: { setPluginEnabled: async () => ({ ok: true }) } });
    expect(seat.getSnapshot()).toBe(false);
  });

  test('set 走 setPluginEnabled，并保留应用结果与失败说明', async () => {
    const { ctx, seat } = seatOf();
    const setPluginEnabled = vi.fn<(_id: string, _enabled: boolean) => Promise<unknown>>(
      async () => ({ ok: true, value: { application: 'restart-required' } }),
    );
    ctx.provide('remote.pluginManager', { setPluginEnabled });

    expect(await seat.set('dsh-invest-provider-ccxt', false)).toEqual({ application: 'restart-required' });
    expect(setPluginEnabled).toHaveBeenCalledWith('dsh-invest-provider-ccxt', false);

    setPluginEnabled.mockResolvedValueOnce({ ok: false, error: { message: '拒绝' } });
    expect(await seat.set('dsh-invest-provider-ccxt', true)).toEqual({ application: 'failed', message: '拒绝' });
  });

  test('服务撤回后回到不可用', () => {
    const { ctx, seat } = seatOf();
    ctx.provide('remote.pluginManager', { setPluginEnabled: async () => ({ ok: true }) });
    expect(seat.getSnapshot()).toBe(true);
    ctx.replace('remote.pluginManager', {});
    expect(seat.getSnapshot()).toBe(false);
  });
});
