import type { AssetFailure, AssetPortfolio } from '../../../src/client/types.ts';

/**
 * 测试夹具:核心组合视图（`portfolios` 帧）的形状。
 *
 * 数值刻意不平衡(权益 ≠ 现金 + 市值):组合视图是**核心算好的派生结果**,
 * 这里只验证资产页不改写它,不在这里重算一遍。
 *
 * @module tests/client/helpers/fixtures
 */

/** 一个账户切片。 */
export const ACCOUNT_WIRE = {
  id: 'acct:paper-main',
  scope: { kind: 'account', accountId: 'paper-main' },
  label: 'Paper · Main',
  asOf: 1_760_000_000_000,
  cash: 500,
  equity: 10_500,
  positions: [
    { instrument: { venue: 'binance', ticker: 'BTC/USDT' }, qty: 0.1, avgPrice: 60_000, markPrice: 65_000, notional: 6_500, unrealizedPnl: 500, weight: 0.619047619 },
    { instrument: { venue: 'binance', ticker: 'ETH/USDT' }, qty: -1, avgPrice: 3_000, markPrice: 2_800, notional: -2_800, unrealizedPnl: 200, weight: -0.266666667 },
  ],
  exposure: { net: 3_700, gross: 9_300 },
  reconciliation: [
    { instrument: { venue: 'binance', ticker: 'BTC/USDT' }, oursQty: 0.1, venueQty: 0.1, diffQty: 0 },
    { instrument: { venue: 'binance', ticker: 'ETH/USDT' }, oursQty: 1, venueQty: 2, diffQty: 1 },
  ],
  realizedPnl: 120,
  unrealizedPnl: 700,
} as const;

/** 一个策略切片(没有现金与权益)。 */
export const STRATEGY_WIRE = {
  id: 'strat:btc-momentum',
  scope: { kind: 'strategy', strategyId: 'btc-momentum' },
  label: 'BTC 动量',
  asOf: 1_760_000_000_000,
  positions: [
    { instrument: { venue: 'binance', ticker: 'SOL/USDT' }, qty: 10, avgPrice: 100, markPrice: 110, notional: 1_100, unrealizedPnl: 100, weight: 1 },
  ],
  exposure: { net: 1_100, gross: 1_100 },
  realizedPnl: 30,
  unrealizedPnl: 100,
} as const;

/** 一次成功响应。 */
export const BODY_WIRE = {
  portfolios: [ACCOUNT_WIRE, STRATEGY_WIRE],
  failures: [{ id: 'acct:broken', message: '账户快照读不到' }],
} as const;

/** 与 HTTP 响应同形的组合帧。 */
export interface PortfoliosFrameFixture {
  readonly portfolios: readonly AssetPortfolio[];
  readonly failures: readonly AssetFailure[];
}

/** 一份可直接交给订阅回调的帧。 */
export const BODY: PortfoliosFrameFixture = BODY_WIRE;
