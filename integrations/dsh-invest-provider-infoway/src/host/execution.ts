/**
 * 执行切面:Infoway 的本地模拟盘(`paper:<venue>:<market>`)。
 *
 * Infoway 只有行情、没有下单 API,所以这里**只声明 `paper`**、不声明凭据、也不挂
 * exchange adapter —— 校验允许「投影出的执行器全是 paper」的切面不带 adapter,
 * 因为没有任何交易所连接可挂。真实的 testnet/live 需要券商,不在这条数据源里。
 *
 * 一条 manifest 只把**现货型**市场交给执行面:
 *  - 股票(`stock`)、外汇/贵金属(`fx`)与加密现货(`spot`)是现金账户、只做多;
 *  - 加密永续(`linear-usdt` / `linear-usdc`)不注册 —— 这里的模拟盘没有保证金、
 *    资金费与强平模型,挂一个 `perp` 执行器会假装有。
 *
 * @module dsh-invest-provider-infoway/host/execution
 */

import type { ExecutionFacet, HistoryFacet, MarketKey } from 'dsh-invest';
import { marketKey } from 'dsh-invest/identity';
import type { MarketSpec, VenueSpec } from '../shared/markets.ts';
import { createInfowayCnPaperExecutor, createInfowayPaperExecutor } from './paper.ts';

/** 能交给模拟盘的市场族(现金、只做多);其余(perp 等)不注册执行器。 */
const CASH_FAMILIES: ReadonlySet<string> = new Set(['stock', 'spot', 'fx']);

/** 市场键(与身份的唯一拼法)。 */
function keyOf(market: MarketSpec): MarketKey {
  return marketKey(market.family, market.contract);
}

/**
 * 造 Infoway 的执行切面。
 * @param spec - venue 声明(身份、记账币与市场)。
 * @param history - 独立运行时提供日线的 history 切面。
 * @returns 只含 `paper` 的执行切面。
 */
export function infowayExecutionFacet(spec: VenueSpec, history: HistoryFacet): ExecutionFacet {
  const tradable = spec.markets.filter((market) => CASH_FAMILIES.has(market.family));
  return {
    perMarket: true,
    caps: {
      modes: ['paper'],
      markets: tradable.map(keyOf),
      methods: ['createOrder', 'cancelOrder', 'fetchBalance', 'fetchPositions'],
    },
    // 模拟盘不需要凭据:没有交易所连接可连。
    credential: [],
    modesFor: (market) => tradable.some((one) => keyOf(one) === market) ? ['paper'] : [],
    createIn: (mode, market, scope) => {
      if (mode !== 'paper') throw new Error(`infoway 不支持 ${mode} 交易`);
      const decl = tradable.find((one) => keyOf(one) === market);
      if (decl === undefined) throw new Error(`infoway 没有 ${market} 的现金市场`);
      // A 股单独走「一手/T+1/涨跌停/费用」的现金账户引擎；其余市场保持通用口径。
      if (spec.id === 'infoway.cn' && decl.family === 'stock') {
        return createInfowayCnPaperExecutor({
          scope,
          id: `${mode}:${spec.id}:${market}`,
          venue: spec.id,
          marketType: market,
          history,
          label: spec.display,
          now: scope.now,
        });
      }
      return createInfowayPaperExecutor({
        scope,
        id: `${mode}:${spec.id}:${market}`,
        venue: spec.id,
        marketType: market,
        family: decl.family,
        settleCurrency: spec.settleCurrency,
        history,
        label: spec.display,
      });
    },
  };
}
