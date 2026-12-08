// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 预警事件的 host 订阅面。
 *
 * 这是 mux `alerts` kind 与 schedule 价格预警之间的窄契约：core 不认识价格预警的
 * 字段，只转发 `{ type, alertId, at, payload }`；schedule 负责 payload 的形状。
 * 没有历史、没有补发 —— 事件日志仍是 `price_hits`。
 *
 * @module dsh-invest/shared/invest/alerts
 */

/** 事件类型。 */
export type InvestAlertEventType = 'hit' | 'changed' | 'status';

/** 一条预警事件。 */
export interface InvestAlertEvent {
  readonly type: InvestAlertEventType;
  readonly alertId: string;
  /** 事件发生时刻（ISO）。 */
  readonly at: string;
  /** 事件载荷；hit 带 title/rule/hit，changed 带完整 view，status 就是状态视图。 */
  readonly payload: unknown;
}

/** 订阅的过滤键。空对象 = 全部预警。 */
export interface InvestAlertStreamKey {
  readonly alertId?: string;
}

/** 一条订阅。 */
export interface InvestAlertStreamHandle {
  stop(): void;
}

/** 预警事件流。 */
export interface InvestAlertStream {
  /** 投给匹配的订阅者；返回投递条数。监听器抛错只坏它自己。 */
  publish(event: InvestAlertEvent): number;
  /** 订阅；`{}` = 全部。 */
  subscribe(key: InvestAlertStreamKey, listener: (event: InvestAlertEvent) => void): InvestAlertStreamHandle;
}
