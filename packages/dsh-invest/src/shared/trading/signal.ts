// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 上行信号与准入结果。
 *
 * 触发器只产生 Signal；它不含买卖方向，也不拿订单门。Signal 进准入门后，由
 * `AdmissionAck` 说明「有没有叫醒 agent、为什么没叫」。
 *
 * @module dsh-invest/shared/trading/signal
 */

/** 事件来源类别。 */
export type SignalKind = 'price.cross' | 'pct.change' | 'bar.close' | 'account.risk' | 'order.fill' | 'order.rejected';

/** 严重程度；risk 只能用于通知，不能用于开仓。 */
export type SignalSeverity = 'info' | 'attention' | 'risk';

/** 投递语义。 */
export type AdmissionRoute = 'steer' | 'followup' | 'inject';

/** 一条信号。 */
export interface Signal {
  readonly id: string;
  readonly executorSessionId?: string;
  readonly instrument: import('./types.ts').OrderInstrumentRef;
  readonly kind: SignalKind;
  readonly at: number;
  /** 依据的 journal 区间；agent 可以按它回查。 */
  readonly pointer: { readonly fromSeq: number; readonly toSeq: number };
  /** 一行话，给 agent 看；不直接进系统提示词。 */
  readonly digest: string;
  readonly dedupeKey: string;
  readonly cooldownMs: number;
  /** 过期时间；缺省由准入门给默认值。 */
  readonly ttlMs?: number;
  readonly severity: SignalSeverity;
}

/** 准入门的答复；每个字段都可回放。 */
export interface AdmissionAck {
  readonly accepted: boolean;
  readonly requestedRoute: AdmissionRoute;
  readonly effectiveRoute: AdmissionRoute;
  readonly delivery: 'delivered' | 'queued' | 'dropped';
  readonly reason?:
    | 'agent_absent'
    | 'ttl_expired'
    | 'coalesced'
    | 'budget_exceeded'
    | 'rate_limited'
    | 'paused'
    | 'kill_switch'
    | 'duplicate';
  readonly agentPhase?: 'idle' | 'running';
  readonly budget?: { readonly used: number; readonly limit: number };
}

/** 一条信号是「通知」还是「必须重新决策」。 */
export function routeOf(severity: SignalSeverity): AdmissionRoute {
  return severity === 'risk' ? 'followup' : severity === 'attention' ? 'followup' : 'steer';
}
