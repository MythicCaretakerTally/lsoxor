// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 东方财富的执行切面：只有一个本地模拟盘（`paper`）。
 *
 * 没有实盘/模拟网：东财没有可下单的公开交易 API，所以这里不声明凭据、不挂
 * exchange adapter、也不提供 live/testnet 模式。执行器 id 的第三段是**湖的市场键**
 * （`etf` / `stock`），与核心按湖推导的模拟盘 id（`paper:<venue>:<marketType>`）
 * 指向同一份数据；换成资产类别（`spot`）会与它匹配不上。
 *
 * `perMarket: true` 是因为一个 venue 一个市场：`caps.markets` 只有本 venue 的
 * 湖市场键，`createIn` 收到的就是它。
 *
 * @module dsh-invest-provider-eastmoney/host/execution
 */

import type { ExecutionFacet } from 'dsh-invest';
import { executorIdOf } from 'dsh-invest/identity';
import { createEastmoneyPaperExecutor } from './eastmoney-paper.ts';

/**
 * 造一个 venue 的模拟盘执行切面。
 * @param venue - venue id（`eastmoney.sh.etf` 这类）。
 * @param market - 湖的市场键（`lakeMarketTypeOf(venue)`）。
 * @returns 只含 `paper` 的执行切面。
 */
export function eastmoneyExecutionFacet(venue: string, market: string): ExecutionFacet {
  return {
    perMarket: true,
    caps: {
      modes: ['paper'],
      markets: [market],
      methods: ['createOrder', 'cancelOrder', 'fetchBalance', 'fetchPositions'],
    },
    // 本地模拟盘不碰任何交易所凭据。
    credential: [],
    modesFor: () => ['paper'],
    executorId: (mode, one) => executorIdOf(mode, venue, one),
    createIn: (mode, one, scope) => createEastmoneyPaperExecutor({
      id: `${mode}:${venue}:${one}`,
      venue,
      market: one,
      scope,
      timeframe: '1d',
    }),
  };
}
