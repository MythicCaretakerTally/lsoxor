// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 触发器引擎：价格观察 → 条件判断 → Signal。
 *
 * 它不认识 runtime / 风控 / 订单；`observe` 只返回信号，由调用方交给准入门。
 *
 * @module dsh-invest/host/trading/triggers
 */

import { randomUUID } from 'node:crypto';
import { instrumentKeyOf, instrumentLabelOf } from '../../shared/trading/index.ts';
import type {
  PriceObservation,
  Signal,
  TriggerSpec,
  TriggerState,
} from '../../shared/trading/index.ts';

/** 触发器引擎。 */
/** 引擎。 */
export interface TriggerEngine {
  add(spec: TriggerSpec): TriggerSpec;
  remove(id: string): boolean;
  list(executorSessionId?: string): readonly TriggerSpec[];
  observe(input: PriceObservation): readonly Signal[];
  states(executorSessionId?: string): readonly TriggerState[];
  restoreStates(states: readonly TriggerState[]): void;
}

/** 构造参数。 */
export interface TriggerEngineOptions {
  readonly now?: () => number;
}

/** 校验。 */
function validate(spec: TriggerSpec): void {
  if (spec.id.trim() === '') throw new Error('trigger id is required');
  if (spec.executorSessionId.trim() === '') throw new Error('trigger executorSessionId is required');
  if (spec.instrument.ticker.trim() === '') throw new Error('trigger instrument is required');
  if (!Number.isFinite(spec.threshold) || spec.threshold <= 0) throw new Error('trigger threshold must be positive');
  if (spec.kind === 'price.cross' && spec.direction !== 'above' && spec.direction !== 'below') {
    throw new Error('price.cross requires direction above/below');
  }
  if (!Number.isFinite(spec.cooldownMs) || spec.cooldownMs < 0) throw new Error('trigger cooldownMs must be non-negative');
}

/**
 * 造一个触发器引擎。
 * @param options - 时钟。
 * @returns 引擎。
 */
export function createTriggerEngine(options: TriggerEngineOptions = {}): TriggerEngine {
  const now = options.now ?? (() => Date.now());
  const specs = new Map<string, TriggerSpec>();
  const previous = new Map<string, number>();
  const reference = new Map<string, number>();
  const lastFire = new Map<string, number>();
  const fireCount = new Map<string, number>();
  const recentFires = new Map<string, number[]>();

  return {
    add(spec) {
      validate(spec);
      if (specs.has(spec.id)) throw new Error(`duplicate trigger: ${spec.id}`);
      const stored: TriggerSpec = { ...spec, enabled: spec.enabled ?? true };
      specs.set(spec.id, stored);
      return stored;
    },

    remove(id) {
      const removed = specs.delete(id);
      if (removed) {
        previous.delete(id);
        reference.delete(id);
        lastFire.delete(id);
        fireCount.delete(id);
        recentFires.delete(id);
      }
      return removed;
    },

    list(executorSessionId) {
      return [...specs.values()].filter((spec) => executorSessionId === undefined || spec.executorSessionId === executorSessionId);
    },

    restoreStates(states) {
      for (const state of states) {
        if (!specs.has(state.id)) continue;
        if (!Number.isSafeInteger(state.fireCount) || state.fireCount < 0) throw new Error('trigger state corrupt');
        if (state.lastFiredAt !== undefined && !Number.isFinite(state.lastFiredAt)) throw new Error('trigger state corrupt');
        if (state.recentFires !== undefined && (!Array.isArray(state.recentFires) || state.recentFires.some((at) => !Number.isFinite(at)))) {
          throw new Error('trigger state corrupt');
        }
        if (state.fireCount > 0) fireCount.set(state.id, state.fireCount);
        if (state.lastFiredAt !== undefined) lastFire.set(state.id, state.lastFiredAt);
        if (state.recentFires !== undefined) recentFires.set(state.id, [...state.recentFires].slice(-50));
      }
    },

    states(executorSessionId) {
      return [...specs.values()]
        .filter((spec) => executorSessionId === undefined || spec.executorSessionId === executorSessionId)
        .map((spec) => ({
          id: spec.id,
          fireCount: fireCount.get(spec.id) ?? 0,
          ...(lastFire.has(spec.id) ? { lastFiredAt: lastFire.get(spec.id) } : {}),
          ...(recentFires.has(spec.id) ? { recentFires: recentFires.get(spec.id) } : {}),
        }));
    },

    observe(input) {
      if (!Number.isFinite(input.price) || input.price <= 0) return [];
      const signals: Signal[] = [];
      for (const spec of specs.values()) {
        if (spec.enabled === false || instrumentKeyOf(spec.instrument) !== instrumentKeyOf(input.instrument)) continue;
        const key = spec.id;
        const before = previous.get(key);
        previous.set(key, input.price);

        let fired = false;
        if (spec.kind === 'price.cross') {
          if (before === undefined) continue;
          fired = spec.direction === 'above'
            ? before < spec.threshold && input.price >= spec.threshold
            : before > spec.threshold && input.price <= spec.threshold;
        } else {
          const base = spec.referencePrice ?? reference.get(key) ?? input.price;
          reference.set(key, base);
          fired = Math.abs((input.price - base) / base) * 100 >= spec.threshold;
        }
        if (!fired) continue;
        const last = lastFire.get(key);
        if (last !== undefined && input.at - last < spec.cooldownMs) continue;
        lastFire.set(key, input.at);
        fireCount.set(key, (fireCount.get(key) ?? 0) + 1);
        const recent = [...(recentFires.get(key) ?? []), input.at].slice(-50);
        recentFires.set(key, recent);
        const digest = spec.kind === 'price.cross'
          ? `${instrumentLabelOf(spec.instrument)} crossed ${spec.direction} ${spec.threshold} at ${input.price}`
          : `${instrumentLabelOf(spec.instrument)} moved ${spec.threshold}% from ${reference.get(key) ?? input.price} to ${input.price}`;
        signals.push({
          id: `sig_${randomUUID().replaceAll('-', '').slice(0, 12)}`,
          executorSessionId: spec.executorSessionId,
          instrument: spec.instrument,
          kind: spec.kind === 'price.cross' ? 'price.cross' : 'pct.change',
          at: input.at,
          pointer: { fromSeq: 0, toSeq: 0 },
          digest,
          dedupeKey: `trigger:${spec.id}`,
          cooldownMs: spec.cooldownMs,
          severity: 'info',
        });
      }
      return signals;
    },
  };
}
