// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 硬上限的合并规则。
 *
 * 现在一个 Executor Session 只有一份规则配置(`riskRuleConfig.limits`);`stricterLimits` 留给
 * 需要把多份策略/插件配置叠在一起的调用方。白名单取交集，空数组仍然表示「谁也不许」。
 *
 * @module dsh-invest/shared/trading/limits
 */

import { instrumentKeyOf, type RiskLimits } from './types.ts';

/** 两个可选上限取更严的一个;只有一个时就是它。 */
function stricterOptional(left: number | undefined, right: number | undefined): number | undefined {
  if (left === undefined) return right;
  if (right === undefined) return left;
  return Math.min(left, right);
}

/**
 * 取两个硬上限里更严的那一份。
 *
 * 数值取 min;`reduceOnlyWhenStale` 取或(任一方要求就要求);白名单取交集。
 * @param left - 一方上限。
 * @param right - 另一方上限。
 * @returns 合并后的新对象(不修改入参)。
 */
export function stricterLimits(left: RiskLimits, right: RiskLimits): RiskLimits {
  const maxLeverage = stricterOptional(left.maxLeverage, right.maxLeverage);
  const rightKeys = new Set(right.symbolAllowlist.map(instrumentKeyOf));
  return {
    maxOrderNotional: Math.min(left.maxOrderNotional, right.maxOrderNotional),
    maxDailyNotional: Math.min(left.maxDailyNotional, right.maxDailyNotional),
    maxDailyOrders: Math.min(left.maxDailyOrders, right.maxDailyOrders),
    maxPositionNotional: Math.min(left.maxPositionNotional, right.maxPositionNotional),
    symbolAllowlist: left.symbolAllowlist.filter((instrument) => rightKeys.has(instrumentKeyOf(instrument))),
    ...(maxLeverage === undefined ? {} : { maxLeverage }),
    reduceOnlyWhenStale: left.reduceOnlyWhenStale || right.reduceOnlyWhenStale,
    maxDailyLoss: Math.min(left.maxDailyLoss, right.maxDailyLoss),
    maxDrawdownPct: Math.min(left.maxDrawdownPct, right.maxDrawdownPct),
    pauseAfterConsecutiveLosses: Math.min(left.pauseAfterConsecutiveLosses, right.pauseAfterConsecutiveLosses),
    maxSlippageBps: Math.min(left.maxSlippageBps, right.maxSlippageBps),
  };
}
