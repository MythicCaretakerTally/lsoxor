// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 符号归一化与接受判据:交易对 → 币种,以及「什么是加密对」。
 *
 * 这一层没有网络,所以正反例可以直接穷举:A 股、港股、美股代码必须在**请求前**
 * 被拒绝,而不是打到 CoinGecko 再折成 not-covered。
 *
 * @module tests/symbol
 */

import { describe, expect, test } from 'vitest';
import {
  acceptsCryptoPair,
  baseAssetOf,
  sameCoinSymbol,
  stripContractPrefix,
} from '../src/host/symbol.ts';

describe('baseAssetOf', () => {
  test('三种交易对写法都归一成同一个币种', () => {
    expect(baseAssetOf('BTCUSDT')).toBe('BTC');
    expect(baseAssetOf('BTC/USDT')).toBe('BTC');
    expect(baseAssetOf('BINANCE:BTCUSDT')).toBe('BTC');
    expect(baseAssetOf('binance:btc/usdt')).toBe('BTC');
  });

  test('报价后缀按长度优先,不会被短后缀切坏', () => {
    expect(baseAssetOf('BTCFDUSD')).toBe('BTC');
    expect(baseAssetOf('BTCUSDC')).toBe('BTC');
    expect(baseAssetOf('ETHBTC')).toBe('ETH');
    expect(baseAssetOf('BTCEUR')).toBe('BTC');
    expect(baseAssetOf('SOLBNB')).toBe('SOL');
  });

  test('合约乘数 1000 / 1M 剥掉', () => {
    expect(baseAssetOf('1000SHIBUSDT')).toBe('SHIB');
    expect(baseAssetOf('1000SHIB')).toBe('SHIB');
    expect(baseAssetOf('1MBABYDOGEUSDT')).toBe('BABYDOGE');
    expect(baseAssetOf('1000000MOGUSDT')).toBe('MOG');
    expect(stripContractPrefix('1000SATS')).toBe('SATS');
  });

  test('分隔符取前段', () => {
    expect(baseAssetOf('BTC-USDT')).toBe('BTC');
    expect(baseAssetOf('BTC_USDT')).toBe('BTC');
    expect(baseAssetOf('1000SHIB/USDT')).toBe('SHIB');
  });

  test('股票 / 港股 / A 股不是加密对', () => {
    expect(baseAssetOf('600519')).toBeUndefined();
    expect(baseAssetOf('000001')).toBeUndefined();
    expect(baseAssetOf('AAPL')).toBeUndefined();
    expect(baseAssetOf('700.HK')).toBeUndefined();
    expect(baseAssetOf('BRK.B')).toBeUndefined();
    expect(baseAssetOf('TSLA')).toBeUndefined();
  });

  test('空串、裸币种、纯报价资产都不认', () => {
    expect(baseAssetOf('')).toBeUndefined();
    expect(baseAssetOf('   ')).toBeUndefined();
    expect(baseAssetOf('BTC')).toBeUndefined();
    expect(baseAssetOf('ETH')).toBeUndefined();
    expect(baseAssetOf('USDT')).toBeUndefined();
    expect(baseAssetOf('BINANCE:')).toBeUndefined();
  });
});

describe('acceptsCryptoPair', () => {
  test('已知加密 venue 上的交易对都认', () => {
    expect(acceptsCryptoPair('binance', 'BTCUSDT')).toBe(true);
    expect(acceptsCryptoPair('binance', 'BTCUSDT')).toBe(true);
    expect(acceptsCryptoPair('binance-testnet', 'BTCUSDT')).toBe(true);
    expect(acceptsCryptoPair('coinbase', 'BTC/USDT')).toBe(true);
    expect(acceptsCryptoPair('okx', '1000SHIBUSDT')).toBe(true);
  });

  test('长尾 venue 只在显式交易对写法时认', () => {
    expect(acceptsCryptoPair('gate', 'BTC/USDT')).toBe(true);
    expect(acceptsCryptoPair('gate', 'BINANCE:BTCUSDT')).toBe(true);
    expect(acceptsCryptoPair('gate', '1000SHIB')).toBe(true);
    expect(acceptsCryptoPair('gate', 'BTCUSDT')).toBe(false);
    // 连字符也是股票代码分隔符,不能把未知 venue 的 BRK-B 当成 BRK 币。
    expect(acceptsCryptoPair('gate', 'BRK-B')).toBe(false);
  });

  test('已知加密 venue 上的连字符写法仍然认', () => {
    expect(acceptsCryptoPair('binance', 'BTC-USDT')).toBe(true);
  });

  test('股票 / 港股 / A 股一律拒绝(即使 venue 像加密)', () => {
    expect(acceptsCryptoPair('fmp', 'AAPL')).toBe(false);
    expect(acceptsCryptoPair('longbridge', '700.HK')).toBe(false);
    expect(acceptsCryptoPair('tencent', '600519')).toBe(false);
    expect(acceptsCryptoPair('binance', 'AAPL')).toBe(false);
    expect(acceptsCryptoPair('binance', '600519')).toBe(false);
    expect(acceptsCryptoPair('binance', '700.HK')).toBe(false);
    expect(acceptsCryptoPair('binance', '')).toBe(false);
  });
});

describe('sameCoinSymbol', () => {
  test('大小写不敏感,并容忍上游 symbol 还带乘数', () => {
    expect(sameCoinSymbol('btc', 'BTC')).toBe(true);
    expect(sameCoinSymbol('SHIB', 'SHIB')).toBe(true);
    expect(sameCoinSymbol('1000SHIB', 'SHIB')).toBe(true);
    expect(sameCoinSymbol('bch', 'BTC')).toBe(false);
  });
});
