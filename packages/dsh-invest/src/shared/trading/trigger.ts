// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 触发器模型：只看价格/涨幅，只发 Signal，不碰订单。
 *
 * @module dsh-invest/shared/trading/trigger
 */

/** 触发条件。 */
export type TriggerKind = 'price.cross' | 'pct.change';

/** 穿越方向。 */
export type CrossDirection = 'above' | 'below';

/** 一条触发器。 */
export interface TriggerSpec {
  readonly id: string;
  readonly executorSessionId: string;
  readonly instrument: import('./types.ts').OrderInstrumentRef;
  readonly kind: TriggerKind;
  /** 价格穿越的阈值；pct.change 时是百分比。 */
  readonly threshold: number;
  /** price.cross 必填；pct.change 忽略。 */
  readonly direction?: CrossDirection;
  /** pct.change 的基准价；缺省用第一次观察价。 */
  readonly referencePrice?: number;
  readonly cooldownMs: number;
  readonly enabled?: boolean;
}

/** 一次观察。 */
export interface PriceObservation {
  readonly instrument: import('./types.ts').OrderInstrumentRef;
  readonly price: number;
  readonly at: number;
}

/** 触发器运行态。 */
export interface TriggerState {
  readonly id: string;
  readonly fireCount: number;
  readonly lastFiredAt?: number;
  /** 最近触发时刻，最多保留 50 条。 */
  readonly recentFires?: readonly number[];
}
