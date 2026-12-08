// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 进程级 mux 单例：租约与引用计数。
 *
 * 判据只有一条 —— **两次 apply 必须拿到同一份 mux**，否则页面连的是 B、`/health.mux`
 * 读的是 A、broker 的 `shared`/`refs` 各记一套。
 */

import { describe, expect, test, vi } from 'vitest';
import { hasMux, leaseMux, type MuxBundle } from '../../../src/host/mux/shared.ts';

function bundle(): MuxBundle & { closed: number } {
  const state = { closed: 0 };
  return {
    get closed() { return state.closed; },
    health: () => ({ sockets: 1 } as never),
    close: () => { state.closed += 1; },
  };
}

describe('mux 进程级单例', () => {
  test('两次租约拿到同一份；只构造一次', () => {
    const build = vi.fn(() => bundle());
    const a = leaseMux(build);
    const b = leaseMux(build);
    expect(a.mux).toBe(b.mux);
    expect(build).toHaveBeenCalledTimes(1);
    expect(hasMux()).toBe(true);
    a.release();
    expect(a.mux.health().sockets).toBe(1);
    b.release();
    expect(hasMux()).toBe(false);
  });

  test('最后一个租约释放时才 close，且只 close 一次', () => {
    const built = bundle();
    const a = leaseMux(() => built);
    const b = leaseMux(() => built);
    a.release();
    expect(built.closed).toBe(0);
    b.release();
    expect(built.closed).toBe(1);
    // 幂等：重复 release 不再触发 close。
    b.release();
    expect(built.closed).toBe(1);
  });

  test('全部释放之后再租：重新构造一份', () => {
    const first = bundle();
    const second = bundle();
    const a = leaseMux(() => first);
    a.release();
    const b = leaseMux(() => second);
    expect(b.mux).toBe(second);
    expect(b.mux).not.toBe(first);
    b.release();
  });
});
