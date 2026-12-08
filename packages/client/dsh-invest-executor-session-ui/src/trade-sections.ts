/**
 * 订阅内置「交易详情」页的扩展区块。
 *
 * @module dsh-invest-executor-session-ui/trade-sections
 */
import {
  executorTradeSections,
  subscribeExecutorTradeSections,
  type ExecutorTradeSectionContribution,
} from 'dsh-invest-executor-ui';
import { useSyncExternalStore } from 'react';

/**
 * 读取当前交易详情扩展区块。
 * @returns 引用稳定的快照。
 */
export function useTradeSections(): readonly ExecutorTradeSectionContribution[] {
  return useSyncExternalStore(subscribeExecutorTradeSections, executorTradeSections, executorTradeSections);
}
