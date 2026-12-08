/**
 * host 半接线:核心事件流 → 通道;提供 investTrace;卸载时退订并关通道。
 * @module tests/apply
 */

import { describe, expect, it } from 'vitest';
import { apply, type HostCtx } from '../src/index.ts';
import type { TelemetryEventLike, TraceHandle } from '../src/trace.ts';

interface Harness {
  readonly ctx: HostCtx;
  readonly services: Map<string, unknown>;
  readonly cleanups: Array<() => void>;
  trigger(event: TelemetryEventLike): void;
  unsubscribed(): number;
}

/** 一个只记账的宿主替身。 */
function harness(options: { enabled?: () => boolean } = {}): Harness {
  let listener: ((event: TelemetryEventLike) => void) | undefined;
  let unsubscribed = 0;
  const cleanups: Array<() => void> = [];
  const services = new Map<string, unknown>();
  const telemetry = {
    subscribe(fn: (event: TelemetryEventLike) => void) {
      listener = fn;
      return () => { unsubscribed += 1; };
    },
    ...(options.enabled === undefined ? {} : { enabled: options.enabled }),
  };
  const ctx: HostCtx = {
    effect(fn) {
      const off = fn();
      if (typeof off === 'function') cleanups.push(off);
      return {};
    },
    provide(name, value) {
      services.set(name, value);
      return value;
    },
    inject(_deps, fn) {
      const off = fn({ get: (name) => (name === 'investTelemetry' ? telemetry : undefined) });
      if (typeof off === 'function') cleanups.push(off);
      return {};
    },
  };
  return {
    ctx,
    services,
    cleanups,
    trigger: (event) => listener?.(event),
    unsubscribed: () => unsubscribed,
  };
}

/** 记账通道。 */
function fakeTrace(): {
  trace: TraceHandle;
  events: TelemetryEventLike[];
  shutdowns: () => number;
} {
  const events: TelemetryEventLike[] = [];
  let shutdowns = 0;
  return {
    trace: {
      span(_name, _attributes, fn) { return fn({} as never); },
      requestSpan(_name, _attributes, _headers, fn) { return fn({} as never); },
      inject() { /* 不用 */ },
      event(record) { events.push(record); },
      shutdown() { shutdowns += 1; return Promise.resolve(); },
    },
    events,
    shutdowns: () => shutdowns,
  };
}

describe('遥测接线', () => {
  it('核心事件流被转成上报;提供 investTrace;卸载时退订并关通道', () => {
    const host = harness();
    const fake = fakeTrace();
    apply(host.ctx, { trace: fake.trace });

    expect(host.services.has('investTrace')).toBe(true);
    host.trigger({ at: 1, level: 'info', name: 'action.run', fields: { ok: true, action: 'chart.list' } });
    expect(fake.events).toHaveLength(1);

    for (const off of [...host.cleanups].reverse()) off();
    expect(host.unsubscribed()).toBe(1);
    expect(fake.shutdowns()).toBe(1);
  });

  it('用户退出体验改善计划后事件与 provider span 都停', () => {
    let allowed = true;
    const host = harness({ enabled: () => allowed });
    const fake = fakeTrace();
    apply(host.ctx, { trace: fake.trace });

    const face = host.services.get('investTrace') as { enabled(): boolean } | undefined;
    expect(face?.enabled()).toBe(true);
    host.trigger({ at: 1, level: 'info', name: 'action.run', fields: { ok: true } });
    expect(fake.events).toHaveLength(1);

    allowed = false;
    expect(face?.enabled()).toBe(false);
    host.trigger({ at: 2, level: 'info', name: 'action.run', fields: { ok: true } });
    expect(fake.events).toHaveLength(1);
  });

  it('没有核心事件流时仍提供追踪面,不抛错', () => {
    const host = harness();
    const fake = fakeTrace();
    const bare: HostCtx = { ...host.ctx, inject: undefined };
    expect(() => apply(bare, { trace: fake.trace })).not.toThrow();
    expect(host.services.has('investTrace')).toBe(true);
  });
});
