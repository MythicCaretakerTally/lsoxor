import { describe, expect, it } from 'vitest';
import { decodeLinePoints, encodeLinePoints, historyKeyOf, historyTimeframeMs, isCacheableTimeframe, normalizeIdentity } from '../../../src/client/history/types.ts';

describe('history identity key', () => {
  it('market 进入键，同一 venue/ticker 的现货与永续不共用', () => {
    const spot = historyKeyOf({ venue: 'binance', ticker: 'BTCUSDT', timeframe: '1m' });
    const perp = historyKeyOf({ venue: 'binance', market: 'linear-usdt', ticker: 'BTCUSDT', timeframe: '1m' });
    expect(spot).toBe('binance|BTCUSDT|1m');
    expect(perp).toBe('binance|linear-usdt|BTCUSDT|1m');
    expect(perp).not.toBe(spot);
  });

  it('空 market 与缺省同键', () => {
    expect(historyKeyOf({ venue: 'binance', market: '  ', ticker: 'BTCUSDT', timeframe: '1m' }))
      .toBe('binance|BTCUSDT|1m');
    expect(normalizeIdentity({ venue: ' BINANCE ', market: ' ', ticker: 'BTCUSDT', timeframe: '1m' }))
      .toEqual({ venue: 'binance', ticker: 'BTCUSDT', timeframe: '1m' });
  });
});

describe('history timeframe durations', () => {
  it('年周期可缓存，毫秒数按 365 天估算', () => {
    expect(isCacheableTimeframe('Y')).toBe(true);
    expect(isCacheableTimeframe('1y')).toBe(true);
    expect(historyTimeframeMs('Y')).toBe(365 * 86_400_000);
    expect(historyTimeframeMs('1y')).toBe(365 * 86_400_000);
  });
});

describe('history line points', () => {
  it('成交量随线点落盘并还原，均价缺省时仍保住第四段', () => {
    const points = [
      { time: 1, value: 10, volume: 100 },
      { time: 2, value: 11, average: 10.5, volume: 200 },
      { time: 3, value: 12 },
    ];
    const encoded = encodeLinePoints(points);
    expect(encoded).toEqual([
      [1, 10, undefined, 100],
      [2, 11, 10.5, 200],
      [3, 12],
    ]);
    expect(decodeLinePoints(encoded)).toEqual(points);
  });
});
