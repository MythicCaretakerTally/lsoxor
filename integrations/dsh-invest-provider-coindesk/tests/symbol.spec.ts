/**
 * 交易对归一化、别名匹配与 venue 判定。
 *
 * @module tests/symbol
 */

import { describe, expect, test } from 'vitest';
import {
  createHeadlineMatcher,
  createHeadlineMatcherPool,
  cryptoPairOf,
  cryptoPlaneOf,
  isCryptoVenue,
  PATTERN_CACHE_LIMIT,
  termsFor,
} from '../src/host/symbol.ts';

describe('cryptoPairOf', () => {
  test('裸写法 / 斜杠写法 / 带 venue 的写法都归一到同一对', () => {
    expect(cryptoPairOf('BTCUSDT')).toEqual({ symbol: 'BTCUSDT', base: 'BTC', quote: 'USDT' });
    expect(cryptoPairOf('BTC/USDT')).toEqual({ symbol: 'BTCUSDT', base: 'BTC', quote: 'USDT' });
    expect(cryptoPairOf('BTC/USDT:USDT')).toEqual({ symbol: 'BTCUSDT', base: 'BTC', quote: 'USDT' });
    expect(cryptoPairOf('BINANCE:BTCUSDT')).toEqual({ symbol: 'BTCUSDT', base: 'BTC', quote: 'USDT' });
    expect(cryptoPairOf('BINANCE:BTCUSDT')).toEqual({ symbol: 'BTCUSDT', base: 'BTC', quote: 'USDT' });
  });

  test('大小写不敏感,长报价后缀优先', () => {
    expect(cryptoPairOf('btc/usdt')).toEqual({ symbol: 'BTCUSDT', base: 'BTC', quote: 'USDT' });
    expect(cryptoPairOf('BTCFDUSD')).toEqual({ symbol: 'BTCFDUSD', base: 'BTC', quote: 'FDUSD' });
    expect(cryptoPairOf('ETHBTC')).toEqual({ symbol: 'ETHBTC', base: 'ETH', quote: 'BTC' });
  });

  test('合约乘数前缀保留在 base 里(别名匹配时再剥)', () => {
    expect(cryptoPairOf('1000SHIBUSDT')?.base).toBe('1000SHIB');
  });

  test('拒绝 A 股、美股、港股与不成对的代码', () => {
    for (const ticker of [
      '600519', '000001', '000001.SZ', 'AAPL', '700.HK', 'BRK.B',
      '', '   ', 'BTC', 'BTC USDT', 'BTC-USD', 'BTC/USDT/USDC',
    ]) {
      expect(cryptoPairOf(ticker), ticker).toBeUndefined();
    }
  });
});

describe('createHeadlineMatcher', () => {
  const matcher = createHeadlineMatcher();

  test('代码与别名都不区分大小写', () => {
    expect(matcher.matches('Bitcoin Tops $80K', 'BTC')).toBe(true);
    expect(matcher.matches('BTC tops $80K', 'BTC')).toBe(true);
    expect(matcher.matches('bitcoin tops $80K', 'BTC')).toBe(true);
    expect(matcher.matches('Ethereum Upgrade', 'ETH')).toBe(true);
    expect(matcher.matches('Ether rallies', 'ETH')).toBe(true);
    expect(matcher.matches('Solana high', 'SOL')).toBe(true);
    expect(matcher.matches('Ripple wins', 'XRP')).toBe(true);
  });

  test('按词边界,不把常见词误当成代码', () => {
    expect(matcher.matches('Solution architecture for banks', 'SOL')).toBe(false);
    expect(matcher.matches('The Fed holds rates', 'BTC')).toBe(false);
    expect(matcher.matches('BTCUSDT pair listed', 'BTC')).toBe(false);
  });

  test('多词别名与合约乘数前缀', () => {
    expect(matcher.matches('Bitcoin Cash rallies', 'BCH')).toBe(true);
    expect(matcher.matches('Shiba Inu burns tokens', '1000SHIB')).toBe(true);
    expect(termsFor('1000SHIB')).toContain('SHIB');
    expect(termsFor('XBT')).toContain('Bitcoin');
  });
});

describe('isCryptoVenue', () => {
  test('已知加密交易所与 ccxt 长尾', () => {
    for (const venue of ['binance', 'binance', 'binance-testnet', 'coinbase', 'gate', 'kucoin', 'some-new-exchange']) {
      expect(isCryptoVenue(venue), venue).toBe(true);
    }
  });

  test('已知传统市场一律排除', () => {
    for (const venue of ['tencent', 'eastmoney', 'sse', 'szse', 'fmp', 'longbridge', 'nasdaq', '']) {
      expect(isCryptoVenue(venue), venue).toBe(false);
    }
  });
});

describe('正则缓存有界且按实例隔离', () => {
  test('看过超过上限的标的后，缓存条目不超过上限', () => {
    const matcher = createHeadlineMatcher();
    for (let index = 0; index < PATTERN_CACHE_LIMIT + 50; index += 1) {
      matcher.matches(`Asset ${index}`, `TESTASSET${index}`);
    }
    expect(matcher.size()).toBeLessThanOrEqual(PATTERN_CACHE_LIMIT);
  });

  test('两个实例不共享缓存', () => {
    const first = createHeadlineMatcher();
    const second = createHeadlineMatcher();
    expect(first.matches('TESTASSET0 is up', 'TESTASSET0')).toBe(true);
    expect(first.size()).toBeGreaterThan(0);
    // 模块级 memo 会让这里也 > 0；每个 provider 一份才是隔离的。
    expect(second.size()).toBe(0);
    expect(second.matches('TESTASSET1 is up', 'TESTASSET1')).toBe(true);
    expect(second.size()).toBeGreaterThan(0);
  });

  test('淘汰后重新匹配仍然正确（缓存不是正确性来源）', () => {
    const matcher = createHeadlineMatcher();
    for (let index = 0; index < PATTERN_CACHE_LIMIT + 50; index += 1) {
      matcher.matches(`Asset ${index}`, `TESTASSET${index}`);
    }
    // TESTASSET0 已被挤出缓存；再匹配必须重新建 pattern 并给出正确结果。
    expect(matcher.matches('TESTASSET0 is up', 'TESTASSET0')).toBe(true);
    expect(matcher.matches('TESTASSET1 is up', 'TESTASSET0')).toBe(false);
  });
});


describe('HeadlineMatcherPool', () => {
  test('两个工作区不共享正则缓存', () => {
    const pool = createHeadlineMatcherPool();
    const workspaceA = {};
    const workspaceB = {};
    expect(pool.for(workspaceA)).not.toBe(pool.for(workspaceB));
    expect(pool.for(workspaceA)).toBe(pool.for(workspaceA));

    expect(pool.for(workspaceA).matches('TESTASSET0 is up', 'TESTASSET0')).toBe(true);
    expect(pool.for(workspaceA).size()).toBeGreaterThan(0);
    // 模块级/实例级缓存会让这里也 > 0；按工作区分桶才是隔离的。
    expect(pool.for(workspaceB).size()).toBe(0);
  });
});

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
