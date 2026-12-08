// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import { createTimeSource, hostTimersOf } from '../../../src/host/schedule/time-source.ts';
import { flush, manualClock } from './helpers.ts';

describe('time source', () => {
  it('arm 到指定时刻并只跑一次', async () => {
    const h = manualClock();
    const onTime = vi.fn(async () => {});
    const source = createTimeSource({ now: () => h.now, timers: h.timers, onTime, reportFailure: vi.fn(), minScanGapMs: 0 });
    source.arm(h.now + 100);
    h.advance(99);
    await Promise.resolve();
    expect(onTime).not.toHaveBeenCalled();
    h.advance(1);
    await flush();
    expect(onTime).toHaveBeenCalledTimes(1);
  });

  it('扫描期间的新请求合并成一次', async () => {
    const h = manualClock();
    let release: (() => void) | undefined;
    const onTime = vi.fn(() => new Promise<void>((resolve) => { release = resolve; }));
    const source = createTimeSource({ now: () => h.now, timers: h.timers, onTime, reportFailure: vi.fn(), minScanGapMs: 0 });
    source.arm(h.now);
    h.advance(0);
    await Promise.resolve();
    source.request();
    source.request();
    release?.();
    await flush();
    expect(onTime).toHaveBeenCalledTimes(2);
  });

  it('两次扫描至少隔 minScanGapMs', async () => {
    const h = manualClock();
    const onTime = vi.fn(async () => {});
    const source = createTimeSource({ now: () => h.now, timers: h.timers, onTime, reportFailure: vi.fn(), minScanGapMs: 1_000 });
    source.request();
    h.advance(0);
    await flush();
    source.request();
    expect(h.pendingAt()).toBe(h.now + 1_000);
  });

  it('dispose 取消 timer 并等当前扫描', async () => {
    const h = manualClock();
    const onTime = vi.fn(async () => {});
    const source = createTimeSource({ now: () => h.now, timers: h.timers, onTime, reportFailure: vi.fn() });
    source.arm(h.now + 1_000);
    await source.dispose();
    expect(h.pendingAt()).toBeUndefined();
  });

  it('hostTimersOf 优先用宿主 timer 服务', () => {
    const dispose = vi.fn();
    const timeout = vi.fn(() => dispose);
    const timers = hostTimersOf({ get: (name) => name === 'timer' ? { timeout } : undefined });
    const handle = timers.setTimer(() => {}, 10);
    expect(timeout).toHaveBeenCalledWith(expect.any(Function), 10);
    timers.clearTimer(handle);
    expect(dispose).toHaveBeenCalled();
    expect(hostTimersOf({})).toBeDefined();
  });

  it('ctx.get 本身抛 inject 错时退回裸 timer，不抛', () => {
    const ctx = { get: () => { throw new Error('cannot get property "timer" without inject'); } };
    expect(() => hostTimersOf(ctx)).not.toThrow();
  });

  it('mixin accessor 抛错时退回裸 timer，不抛', () => {
    const ctx = {
      get: () => undefined,
      get timeout(): (run: () => void, delayMs: number) => () => void {
        throw new Error('cannot get property "timer" without inject');
      },
    };
    expect(() => hostTimersOf(ctx)).not.toThrow();
  });

  it('最长睡眠是 30 秒', () => {
    const h = manualClock();
    const source = createTimeSource({ now: () => h.now, timers: h.timers, onTime: async () => {}, reportFailure: vi.fn() });
    source.arm(h.now + 3_600_000);
    expect(h.pendingAt()).toBe(h.now + 30_000);
  });
});
