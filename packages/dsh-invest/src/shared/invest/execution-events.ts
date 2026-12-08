// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/** agent 的执行事件提示：dataset `dsh-invest:session-execution-events` 的载荷。 */

/** 产生提示的日志类型。 */
export const SESSION_EXECUTION_EVENT_TYPES = [
  'order/partial',
  'order/filled',
  'order/canceled',
  'order/rejected',
  'order/unknown',
  'order/adopted',
  'fill/fill',
  'risk/liquidation',
] as const;

export type SessionExecutionEventType = (typeof SESSION_EXECUTION_EVENT_TYPES)[number];

/**
 * 一条唤醒提示。
 *
 * 带身份、归属、状态，以及执行器已经写进日志的方向与量价费；持仓与账户余额仍在
 * snapshot 里 —— 提示回答「这一单发生了什么」，不重算账。
 */
export interface SessionExecutionEventHint {
  /** 合并后该组最大事件的日志 seq。 */
  readonly seq: number;
  /** 代表事件的完整日志类型。 */
  readonly eventType: SessionExecutionEventType;
  readonly at: number;
  readonly executorId?: string;
  readonly accountId?: string;
  readonly instrument?: { readonly venue: string; readonly market?: string; readonly ticker: string };
  readonly clientOrderId?: string;
  readonly orderId?: string;
  readonly fillId?: string;
  readonly status?: string;
  readonly source?: string;
  readonly side?: 'buy' | 'sell';
  readonly qty?: number;
  readonly price?: number;
  /** qty × price；成交与订单终态都有。 */
  readonly notional?: number;
  readonly fee?: number;
  readonly filledQty?: number;
  readonly orderType?: string;
  readonly reduceOnly?: boolean;
}
