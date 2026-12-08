// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 执行器 id 的构造 —— host 半与浏览器半共用这一份。
 *
 * 格式是 `<mode>:<venue>:<marketType>`，但 `marketType` 允许自带 `:`（日线变体是
 * `paper:binance:spot:1d`）。这个串只用于注册、持久化与路由寻址；读身份一律读
 * `TradingExecutor` / `ExecutorFactory` / `TradingAccount` 上的结构字段
 * （`mode` / `venue` / `marketType`），不从 id 反解。
 *
 * @module dsh-invest/shared/trading/executor-id
 */

import type { ExecutionMode } from './types.ts';

/** 已知执行模式。 */
export const EXECUTION_MODES: readonly ExecutionMode[] = ['paper', 'testnet', 'live'];

/**
 * 判断一个字符串是不是已知执行模式。
 * @param value - 待判定的段。
 * @returns 是模式时为 true。
 */
export function isExecutionMode(value: string): value is ExecutionMode {
  return (EXECUTION_MODES as readonly string[]).includes(value);
}

/**
 * 拼一个执行器 id。
 *
 * `testnet` / `live` 共用实现但必须是两个 id；否则凭据、账户、账本会互相覆盖。
 * @param mode - 执行模式。
 * @param venue - 行情 venue。
 * @param marketType - 规范市场键。
 * @returns `<mode>:<venue>:<marketType>`。
 * @throws venue / marketType 为空或含 `:` 时抛错 —— 那会让 id 读不回来。
 */
export function executorIdOf(mode: ExecutionMode, venue: string, marketType: string): string {
  if (venue === '' || marketType === '' || venue.includes(':')) {
    throw new TypeError('executor id invalid');
  }
  return `${mode}:${venue}:${marketType}`;
}
