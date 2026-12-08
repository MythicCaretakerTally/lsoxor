/**
 * 入口：首页加密两榜的 dataset 与场景绑定。
 *
 * @module tests/apply
 */

import { describe, expect, it } from 'vitest';
import type { InvestHostCtx } from 'dsh-invest';
import { apply } from '../src/index.ts';
import { BINANCE_TOP_TICKERS_DATASET } from '../src/host/top-tickers.ts';

/** 只记录注册的宿主替身。 */
function host() {
  const datasets: Array<{ id: string }> = [];
  const bindings: Array<{ scene: string; source: string; sceneVersion: number }> = [];
  const ctx = {
    effect: (fn: () => (() => void) | void) => { fn(); },
    invest: {
      provideVenues: () => () => {},
      provideDatasets: (batch: readonly { id: string }[]) => {
        datasets.push(...batch);
        return () => {};
      },
      provideSceneBinding: (binding: { scene: string; source: string; sceneVersion: number }) => {
        bindings.push(binding);
        return () => {};
      },
    },
    logger: () => ({ warn: () => {}, info: () => {} }),
  } as unknown as InvestHostCtx;
  return { ctx, datasets, bindings };
}

describe('binance apply', () => {
  it('注册 24h ticker dataset 与首页加密两榜', () => {
    const fake = host();
    apply(fake.ctx);
    expect(fake.datasets.map((one) => one.id)).toContain(BINANCE_TOP_TICKERS_DATASET);
    // 成交额与涨幅两榜：涨幅榜的市值列 Binance 没有，消费端会按实际数据隐藏。
    expect(fake.bindings.map((one) => one.scene)).toEqual([
      'home:ranking:dsh-invest-home.crypto-volume',
      'home:ranking:dsh-invest-home.crypto-gainers',
    ]);
    expect(fake.bindings.every((one) => one.source === BINANCE_TOP_TICKERS_DATASET)).toBe(true);
  });
});
