// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 资讯平面的判定：结构优先，ticker 形状只是旧目标的兜底。
 *
 * @module tests/symbol
 */

import { describe, expect, test } from 'vitest';
import { cryptoPlaneOf } from '../src/host/symbol.ts';

describe('cryptoPlaneOf', () => {
  test('结构化 family/market 优先于 ticker 形状', () => {
    expect(cryptoPlaneOf('BTCUSDT', 'perp')).toBe('crypto:perp');
    expect(cryptoPlaneOf('BTCUSDT', undefined, 'linear-usdt')).toBe('crypto:perp');
    expect(cryptoPlaneOf('BTC/USDT:USDT', 'spot')).toBe('crypto:spot');
    expect(cryptoPlaneOf('BTC/USDT:USDT', undefined, 'spot')).toBe('crypto:spot');
  });

  test('缺结构时退回 ticker 形状（旧目标）', () => {
    expect(cryptoPlaneOf('BTC/USDT:USDT')).toBe('crypto:perp');
    expect(cryptoPlaneOf('LINEAR-USDT:BTCUSDT')).toBe('crypto:perp');
    expect(cryptoPlaneOf('BTCUSDT')).toBe('crypto:spot');
  });
});
