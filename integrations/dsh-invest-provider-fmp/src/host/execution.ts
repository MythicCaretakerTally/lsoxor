// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * FMP 的执行切面：一个只吃 **1d** 数据的本地模拟盘（`paper:fmp:stock`）。
 *
 * FMP 没有下单 API，所以不声明凭据、不挂 exchange adapter，只有 `paper`。
 * 执行器 id 的第三段是湖的市场键（`stock`），与核心按湖推导的模拟盘 id 一致。
 *
 * @module dsh-invest-provider-fmp/host/execution
 */

import type { ExecutionFacet } from 'dsh-invest';
import { executorIdOf } from 'dsh-invest/identity';
import { createFmpPaperExecutor } from './fmp-paper.ts';

/**
 * 造 FMP 的模拟盘执行切面。
 * @param venue - venue id（`fmp`）。
 * @param market - 湖的市场键（`stock`）。
 * @returns 只含 `paper` 的执行切面。
 */
export function fmpExecutionFacet(
  venue: string,
  market: string,
  executorId?: (mode: 'paper' | 'testnet' | 'live', market: string) => string,
  timeframe?: string,
): ExecutionFacet {
  const idOf = executorId ?? ((mode: string, one: string) => executorIdOf(mode as 'paper' | 'testnet' | 'live', venue, one));
  return {
    perMarket: true,
    caps: {
      modes: ['paper'],
      markets: [market],
      methods: ['createOrder', 'cancelOrder', 'fetchBalance', 'fetchPositions'],
    },
    credential: [],
    modesFor: () => ['paper'],
    executorId: (mode, one) => idOf(mode, one),
    createIn: (mode, one, scope) => createFmpPaperExecutor({
      id: idOf(mode, one),
      venue,
      marketType: one,
      scope,
      ...(timeframe === undefined ? {} : { timeframe }),
      now: scope.now,
    }),
  };
}
