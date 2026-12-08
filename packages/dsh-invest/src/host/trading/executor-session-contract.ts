// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import type { ActionCall } from 'dsh-invest-executor';

/** 一轮账户侧对账的计数；不表达差异明细（那在日志里）。 */
export interface ReconcileReport {
  readonly checked: number;
  readonly drift: number;
  readonly resolved: number;
  readonly failed: number;
}

/** 只有不唤醒 loop 的那一档不用在提交后补一次 manual tick。 */
export function shouldWakeOnSubmit(admission: ActionCall['admission']): boolean {
  return admission !== 'inject';
}
