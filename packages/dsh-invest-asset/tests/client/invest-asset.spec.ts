/**
 * `ctx.investAsset`:把核心的组合订阅折成下游可用的持仓快照。
 */

import { describe, expect, it, vi } from 'vitest';
import type { InvestPortfoliosApi } from 'dsh-invest/client/service';
import { createInvestAssetService } from '../../src/client/invest-asset.ts';
import { BODY_WIRE } from './helpers/fixtures.ts';

/** 一帧与 HTTP 响应同形的组合数据。 */
const FRAME = {
  portfolios: BODY_WIRE.portfolios,
  failures: BODY_WIRE.failures,
};

describe('createInvestAssetService', () => {
  it('订阅核心的组合面，把帧折成契约并透传工作区/节流', () => {
    const handle = { stop: vi.fn(), refresh: vi.fn() };
    const subscribe = vi.fn((
      _options: unknown,
      handlers: { onPortfolios(frame: unknown, meta: unknown): void },
    ) => {
      handlers.onPortfolios(FRAME, { asOf: 1_760_000_000_000 });
      return handle;
    });
    const portfolios = { subscribe } as unknown as InvestPortfoliosApi;
    const onPortfolios = vi.fn();
    const service = createInvestAssetService({ portfolios: () => portfolios });

    const sub = service.subscribe({ workspace: '/work/demo' }, { onPortfolios });
    expect(sub).toBe(handle);
    expect(subscribe).toHaveBeenCalledTimes(1);
    const [options] = subscribe.mock.calls[0] as unknown as [Record<string, unknown>];
    expect(options).toEqual({ workspace: '/work/demo' });

    expect(onPortfolios).toHaveBeenCalledWith({
      portfolios: [
        {
          id: 'acct:paper-main',
          label: 'Paper · Main',
          scope: { kind: 'account', accountId: 'paper-main' },
          asOf: 1_760_000_000_000,
          positions: [
            { venue: 'binance', ticker: 'BTC/USDT', qty: 0.1, avgPrice: 60_000, markPrice: 65_000, notional: 6_500, unrealizedPnl: 500, weight: 0.619047619 },
            { venue: 'binance', ticker: 'ETH/USDT', qty: -1, avgPrice: 3_000, markPrice: 2_800, notional: -2_800, unrealizedPnl: 200, weight: -0.266666667 },
          ],
        },
        {
          id: 'strat:btc-momentum',
          label: 'BTC 动量',
          scope: { kind: 'strategy', strategyId: 'btc-momentum' },
          asOf: 1_760_000_000_000,
          positions: [
            { venue: 'binance', ticker: 'SOL/USDT', qty: 10, avgPrice: 100, markPrice: 110, notional: 1_100, unrealizedPnl: 100, weight: 1 },
          ],
        },
      ],
      failures: [{ id: 'acct:broken', message: '账户快照读不到' }],
    }, { asOf: 1_760_000_000_000 });
  });

  it('delta 订阅透传选项并把增量映射成契约面', () => {
    const subscribe = vi.fn((
      _options: unknown,
      _handlers: {
        onPortfolios(frame: unknown, meta: unknown): void;
        onDelta?(delta: unknown, meta: unknown): void;
      },
    ) => ({ stop: vi.fn(), refresh: vi.fn() }));
    const service = createInvestAssetService({
      portfolios: () => ({ subscribe } as unknown as InvestPortfoliosApi),
    });
    const onDelta = vi.fn();
    service.subscribe({ workspace: '/work/demo', delta: true }, { onPortfolios: () => undefined, onDelta });
    const [options, handlers] = subscribe.mock.calls[0] as unknown as [Record<string, unknown>, {
      onDelta(delta: unknown, meta: unknown): void;
    }];
    expect(options).toEqual({ workspace: '/work/demo', delta: true });
    handlers.onDelta({
      upsert: [{
        id: 'acct:paper-main',
        label: 'Paper · Main',
        scope: { kind: 'account', accountId: 'paper-main' },
        asOf: 1,
        positions: [{ instrument: { venue: 'binance', ticker: 'BTC/USDT' }, qty: 1, avgPrice: 1, markPrice: 1, notional: 1, unrealizedPnl: 0, weight: 1 }],
      }],
      remove: ['acct:old'],
      failures: [],
      base: 0,
      seq: 1,
    }, { asOf: 2 });
    expect(onDelta).toHaveBeenCalledWith(expect.objectContaining({
      remove: ['acct:old'],
      base: 0,
      seq: 1,
      upsert: [expect.objectContaining({ id: 'acct:paper-main' })],
    }), { asOf: 2 });
  });

  it('账户执行器的市场键进契约面', () => {
    const subscribe = vi.fn((
      _options: unknown,
      handlers: { onPortfolios(frame: unknown, meta: unknown): void },
    ) => {
      handlers.onPortfolios({
        portfolios: [{
          ...FRAME.portfolios[0],
          executor: { executorId: 'live:binance:linear-usdt', pluginId: 'binance', kind: 'perp', venue: 'binance', mode: 'live', marketType: 'linear-usdt' },
        }],
        failures: [],
      }, { asOf: 1 });
      return { stop: vi.fn(), refresh: vi.fn() };
    });
    const service = createInvestAssetService({
      portfolios: () => ({ subscribe } as unknown as InvestPortfoliosApi),
    });
    const onPortfolios = vi.fn();
    service.subscribe({ workspace: '/work/demo' }, { onPortfolios });
    expect(onPortfolios).toHaveBeenCalledWith(expect.objectContaining({
      portfolios: [expect.objectContaining({ marketType: 'linear-usdt' })],
    }), { asOf: 1 });
  });

  it('核心还没有组合订阅面时返回 undefined（而不是永远没有帧的订阅）', () => {
    const service = createInvestAssetService({ portfolios: () => undefined });
    expect(service.subscribe({}, { onPortfolios: () => undefined })).toBeUndefined();
  });

  it('订阅句柄的 stop/refresh 原样交给调用方', () => {
    const handle = { stop: vi.fn(), refresh: vi.fn() };
    const service = createInvestAssetService({
      portfolios: () => ({ subscribe: () => handle } as unknown as InvestPortfoliosApi),
    });
    const sub = service.subscribe({}, { onPortfolios: () => undefined });
    sub?.stop();
    sub?.refresh();
    expect(handle.stop).toHaveBeenCalledTimes(1);
    expect(handle.refresh).toHaveBeenCalledTimes(1);
  });
});
