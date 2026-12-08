// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `ctx.investAsset` 的实现:把核心的组合订阅面折成给其它插件读的持仓快照。
 *
 * 组合订阅由宿主按身份合流、按变更推送，多个消费者只看一条上游；这里不持有
 * 轮询节奏，也不发 HTTP。
 *
 * @module dsh-invest-asset/client/invest-asset
 */

import type { InvestPortfoliosApi, PortfolioView } from 'dsh-invest/client/service';
import type {
  InvestAssetDelta,
  InvestAssetHandlers,
  InvestAssetPortfolio,
  InvestAssetService,
  InvestAssetSubscribeOptions,
  InvestAssetSubscription,
} from './service.ts';

/** 造服务的依赖。 */
export interface InvestAssetServiceOptions {
  /** 核心的组合订阅面；服务构造时它可能还没到，所以做成 getter。 */
  readonly portfolios: () => InvestPortfoliosApi | undefined;
}

/** 把一帧组合折成契约面（只留下游会用到的字段）。 */
function portfolioOf(portfolio: PortfolioView): InvestAssetPortfolio {
  return {
    id: portfolio.id,
    label: portfolio.label,
    scope: portfolio.scope,
    asOf: portfolio.asOf,
    ...(portfolio.executor?.marketType === undefined ? {} : { marketType: portfolio.executor.marketType }),
    positions: portfolio.positions.map((position) => {
      const market = position.instrument.market ?? portfolio.executor?.marketType;
      return {
        venue: position.instrument.venue,
        ticker: position.instrument.ticker,
        ...(market === undefined ? {} : { market }),
        qty: position.qty,
        avgPrice: position.avgPrice,
        markPrice: position.markPrice,
        notional: position.notional,
        unrealizedPnl: position.unrealizedPnl,
        weight: position.weight,
      };
    }),
  };
}

/**
 * 造 `ctx.investAsset`。
 * @param options - 组合订阅面的 getter。
 * @returns 只读服务面。
 */
export function createInvestAssetService(options: InvestAssetServiceOptions): InvestAssetService {
  return {
    subscribe(
      subOptions: InvestAssetSubscribeOptions,
      handlers: InvestAssetHandlers,
    ): InvestAssetSubscription | undefined {
      const api = options.portfolios();
      if (api === undefined) return undefined;
      return api.subscribe(subOptions, {
        onPortfolios(frame, meta) {
          handlers.onPortfolios({
            portfolios: frame.portfolios.map(portfolioOf),
            failures: frame.failures.map((failure) => ({ id: failure.id, message: failure.message })),
          }, meta);
        },
        ...(handlers.onDelta === undefined
          ? {}
          : {
            onDelta(delta, meta) {
              const mapped: InvestAssetDelta = {
                upsert: delta.upsert.map(portfolioOf),
                remove: delta.remove,
                failures: delta.failures.map((failure) => ({ id: failure.id, message: failure.message })),
                base: delta.base,
                seq: delta.seq,
              };
              handlers.onDelta?.(mapped, meta);
            },
          }),
        ...(handlers.onStatus === undefined ? {} : { onStatus: handlers.onStatus }),
        ...(handlers.onError === undefined ? {} : { onError: handlers.onError }),
      });
    },
  };
}
