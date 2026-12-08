// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 深交所的执行切面：只吃日线的本地模拟盘（`paper:sse:etf`）。
 *
 * 深交所没有下单 API，所以不声明凭据、不挂 exchange adapter。执行器 id 的第三段
 * 是湖的市场键（`etf`），与核心按湖推导的模拟盘 id 一致。
 *
 * @module dsh-invest-provider-sse/host/execution
 */

import type { ExecutionFacet } from 'dsh-invest';
import { executorIdOf } from 'dsh-invest/identity';
import { createSzsePaperExecutor, type SzseMarketRules } from './szse-paper.ts';

/** 境内 ETF 现货规则：100 份一手、T+1、10% 涨跌停、佣金万三最低 5 元，免印花税/过户费。 */
export const SZSE_ETF_RULES: SzseMarketRules = {
  lotSize: 100,
  t1: true,
  priceLimitBps: 1_000,
  commissionBps: 3,
  commissionMin: 5,
  stampDutyBps: 0,
  stampDutyOnSellOnly: true,
  transferBps: 0,
};

/**
 * 造深交所的模拟盘执行切面。
 * @param venue - venue id（`sse`）。
 * @param market - 湖的市场键（`etf`）。
 * @returns 只含 `paper` 的执行切面。
 */
export function szseExecutionFacet(venue: string, market: string): ExecutionFacet {
  return {
    perMarket: true,
    caps: { modes: ['paper'], markets: [market], methods: ['createOrder', 'cancelOrder', 'fetchBalance', 'fetchPositions'] },
    credential: [],
    modesFor: () => ['paper'],
    executorId: (mode, one) => executorIdOf(mode, venue, one),
    createIn: (mode, one, scope) => createSzsePaperExecutor({
      id: `${mode}:${venue}:${one}`,
      venue,
      marketType: one,
      scope,
      rules: SZSE_ETF_RULES,
      timeframe: '1d',
      now: scope.now,
    }),
  };
}
