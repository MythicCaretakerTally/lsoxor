// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import { createScheduleRegistry } from '../../../src/host/schedule/registry.ts';
import { createScheduleRuntime, type ScheduleRuntime } from '../../../src/host/schedule/runtime.ts';
import { createTimeSource } from '../../../src/host/schedule/time-source.ts';
import type { DrivenSchedule } from '../../../src/host/schedule/types.ts';
import { flush, manualClock } from './helpers.ts';

const text = (zh: string) => ({ zh, en: zh });

function setup(options: { maxConcurrent?: number; defaultTimeoutMs?: number } = {}) {
  const h = manualClock();
  const registry = createScheduleRegistry();
  let runtime: ScheduleRuntime | undefined;
  const time = createTimeSource({
    now: () => h.now,
    timers: h.timers,
    onTime: async () => { await runtime?.scan(); },
    reportFailure: vi.fn(),
    minScanGapMs: 0,
  });
  runtime = createScheduleRuntime({ registry, time, now: () => h.now, timers: h.timers, ...options });
  return { h, registry, runtime, time };
}

function driven(overrides: Partial<DrivenSchedule> = {}): DrivenSchedule {
  return {
    id: 'task:1', owner: 'dsh-invest-schedule', origin: 'task',
    title: text('任务'), cadence: text('每天'),
    dueAt: () => 0, run: async () => ({ ok: true }),
    ...overrides,
  };
}

describe('schedule runtime', () => {
  it('首次到期且已过期时 cause 为 catchup', async () => {
    const { h, registry, runtime } = setup();
    const causes: string[] = [];
    registry.define(driven({ dueAt: () => h.now - 1_000, run: async (input) => { causes.push(input.cause); return { ok: true }; } }));
    runtime.start();
    h.advance(0);
    await flush();
    expect(causes).toEqual(['catchup']);
  });

  it('只跑到期的那一条', async () => {
    const { h, registry, runtime } = setup();
    const early = vi.fn(async () => ({ ok: true }));
    const late = vi.fn(async () => ({ ok: true }));
    const base = h.now;
    registry.define(driven({ id: 'early', dueAt: () => base + 10_000, run: early }));
    registry.define(driven({ id: 'late', dueAt: () => base + 20_000, run: late }));
    runtime.start();
    await flush();
    expect(h.pendingAt()).toBe(h.now + 10_000);
    h.advance(10_000);
    await flush();
    expect(early).toHaveBeenCalledTimes(1);
    expect(late).not.toHaveBeenCalled();
  });

  it('maxConcurrent 1 时分块串行', async () => {
    const { h, registry, runtime } = setup({ maxConcurrent: 1 });
    const order: string[] = [];
    const make = (id: string) => driven({
      id,
      dueAt: () => h.now,
      run: async () => { order.push(`${id}:start`); await Promise.resolve(); order.push(`${id}:end`); return { ok: true }; },
    });
    registry.define(make('a'));
    registry.define(make('b'));
    runtime.start();
    h.advance(0);
    await flush();
    expect(order).toEqual(['a:start', 'a:end', 'b:start', 'b:end']);
  });

  it('看门狗 abort 但不判失败，onSettled 收到 timeout', async () => {
    const { h, registry, runtime } = setup({ defaultTimeoutMs: 1_000 });
    const signals: AbortSignal[] = [];
    const settled: unknown[] = [];
    registry.define(driven({
      dueAt: () => h.now,
      timeoutMs: 1_000,
      run: (input) => {
        signals.push(input.signal);
        return new Promise(() => { /* 永不 settle */ });
      },
      onSettled: (input) => { settled.push(input); },
    }));
    runtime.start();
    h.advance(0);
    await flush();
    h.advance(1_000);
    await flush();
    expect(signals[0]?.aborted).toBe(true);
    expect(settled).toEqual([expect.objectContaining({ cause: 'catchup', outcome: { ok: false, code: 'timeout' } })]);
  });

  it('同一任务未结束时不会并发', async () => {
    const { h, registry, runtime } = setup();
    let release: (() => void) | undefined;
    const run = vi.fn(() => new Promise<{ ok: boolean }>((resolve) => { release = () => resolve({ ok: true }); }));
    registry.define(driven({ dueAt: () => h.now, run }));
    runtime.start();
    h.advance(0);
    await flush();
    expect(run).toHaveBeenCalledTimes(1);
    runtime.request();
    await flush();
    expect(run).toHaveBeenCalledTimes(1);
    release?.();
    await flush();
    await runtime.dispose();
  });

  it('runNow 用 manual 原因且不推进 dueAt', async () => {
    const { h, registry, runtime } = setup();
    const causes: string[] = [];
    let due = h.now + 60_000;
    registry.define(driven({ dueAt: () => due, run: async (input) => { causes.push(input.cause); return { ok: true }; } }));
    await runtime.runNow('task:1');
    expect(causes).toEqual(['manual']);
    expect(due).toBe(h.now + 60_000);
  });

  it('撤销未在跑的定义后，下一条 run 仍写 onSettled', async () => {
    const { h, registry, runtime } = setup();
    const settled: unknown[] = [];
    const dispose = registry.define(driven({ dueAt: () => h.now + 60_000, onSettled: (input) => { settled.push(input.outcome); } }));
    runtime.start();
    dispose();
    registry.define(driven({ dueAt: () => h.now, onSettled: (input) => { settled.push(input.outcome); } }));
    runtime.noteDefined('task:1');
    h.advance(0);
    await flush();
    expect(settled).toEqual([{ ok: true }]);
    await runtime.dispose();
  });

  it('abort(id) 在跑的 run 且不写 onSettled', async () => {
    const { h, registry, runtime } = setup();
    const signals: AbortSignal[] = [];
    const settled: unknown[] = [];
    registry.define(driven({
      dueAt: () => h.now,
      run: (input) => { signals.push(input.signal); return new Promise(() => {}); },
      onSettled: (input) => { settled.push(input); },
    }));
    runtime.start();
    h.advance(0);
    await flush();
    runtime.abort('task:1');
    await flush();
    expect(signals[0]?.aborted).toBe(true);
    expect(settled).toEqual([]);
    await runtime.dispose();
  });

  it('dispose abort 在跑的 run 并结束', async () => {
    const { h, registry, runtime } = setup();
    const signals: AbortSignal[] = [];
    registry.define(driven({
      dueAt: () => h.now,
      run: (input) => { signals.push(input.signal); return new Promise(() => {}); },
    }));
    runtime.start();
    h.advance(0);
    await flush();
    await runtime.dispose();
    expect(signals[0]?.aborted).toBe(true);
  });
});
