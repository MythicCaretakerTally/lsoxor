// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 准入门：Signal → 一次 agent 投递的唯一入口。
 *
 * 只做准入策略：TTL、cooldown 合并、每会话预算、暂停、kill switch、agent 缺席。
 * 实际的投递在 {@link WakeupSink}；这样门本身不需要认识 DSH 的 agent 对象，测试
 * 也不需要起一个 agent loop。
 *
 * @module dsh-invest/host/trading/admission
 */

import type {
  AdmissionAck,
  AdmissionRoute,
  Signal,
} from '../../shared/trading/index.ts';
import { routeOf } from '../../shared/trading/index.ts';

/** 投递端口。 */
export interface WakeupSink {
  /** 会话里的 agent 现在在不在、忙不忙。 */
  status(sessionId: string): 'idle' | 'running' | undefined;
  /** 投递一条信号；false 表示 agent 不在（信号不能丢，回 queued）。 */
  deliver(sessionId: string, route: AdmissionRoute, signal: Signal): Promise<boolean>;
}

/** 构造参数。 */
export interface AdmissionOptions {
  readonly sink: WakeupSink;
  readonly now?: () => number;
  /** 每会话每分钟最多唤醒次数。 */
  readonly budgetPerMinute?: number;
  /** 缺省 TTL。 */
  readonly defaultTtlMs?: number;
  /** 人设置的静默时段。 */
  readonly paused?: () => boolean;
  /** 运行中的 kill switch。 */
  readonly killSwitch?: () => boolean;
}

/** 准入上下文。 */
export interface AdmissionContext {
  readonly sessionId?: string;
}

/** 上次投递记录。 */
interface LastDelivery {
  readonly at: number;
}

/** 造一个准入门。 */
export function createAdmissionGate(options: AdmissionOptions): {
  admit(signal: Signal, context: AdmissionContext): Promise<AdmissionAck>;
  reset(): void;
} {
  const now = options.now ?? (() => Date.now());
  const budgetLimit = options.budgetPerMinute ?? 12;
  const defaultTtl = options.defaultTtlMs ?? 60_000;
  const delivered = new Map<string, LastDelivery>();
  const budget = new Map<string, number[]>();

  function ack(
    signal: Signal,
    requested: AdmissionRoute,
    effective: AdmissionRoute,
    delivery: AdmissionAck['delivery'],
    reason?: AdmissionAck['reason'],
    agentPhase?: 'idle' | 'running',
    used?: number,
  ): AdmissionAck {
    return {
      accepted: delivery === 'delivered',
      requestedRoute: requested,
      effectiveRoute: effective,
      delivery,
      ...(reason === undefined ? {} : { reason }),
      ...(agentPhase === undefined ? {} : { agentPhase }),
      ...(used === undefined ? {} : { budget: { used, limit: budgetLimit } }),
    };
  }

  return {
    async admit(signal, context) {
      const requested = routeOf(signal.severity);
      const at = now();
      if (at - signal.at > (signal.ttlMs ?? defaultTtl)) {
        return ack(signal, requested, requested, 'dropped', 'ttl_expired');
      }
      if (options.paused?.() === true) {
        return ack(signal, requested, requested, 'dropped', 'paused');
      }
      if (options.killSwitch?.() === true && signal.severity !== 'risk') {
        return ack(signal, requested, requested, 'dropped', 'kill_switch');
      }
      const last = delivered.get(signal.dedupeKey);
      if (last !== undefined && signal.cooldownMs > 0 && at - last.at < signal.cooldownMs) {
        return ack(signal, requested, requested, 'dropped', 'coalesced');
      }
      const sessionId = context.sessionId;
      if (sessionId === undefined) {
        return ack(signal, requested, requested, 'queued', 'agent_absent');
      }
      const recent = (budget.get(sessionId) ?? []).filter((time) => at - time < 60_000);
      if (recent.length >= budgetLimit) {
        budget.set(sessionId, recent);
        return ack(signal, requested, requested, 'dropped', 'budget_exceeded', undefined, recent.length);
      }
      const phase = options.sink.status(sessionId);
      if (phase === undefined) {
        return ack(signal, requested, requested, 'queued', 'agent_absent');
      }
      let deliveredOk = false;
      try {
        deliveredOk = await options.sink.deliver(sessionId, requested, signal);
      } catch {
        deliveredOk = false;
      }
      if (!deliveredOk) {
        return ack(signal, requested, requested, 'queued', 'agent_absent', phase);
      }
      delivered.set(signal.dedupeKey, { at });
      recent.push(at);
      budget.set(sessionId, recent);
      return ack(signal, requested, requested, 'delivered', undefined, phase, recent.length);
    },

    reset() {
      delivered.clear();
      budget.clear();
    },
  };
}
