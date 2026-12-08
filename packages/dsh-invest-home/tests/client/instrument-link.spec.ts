// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 热榜行 → 标的详情的身份映射。
 */

import { describe, expect, it } from 'vitest';
import { aShareInstrumentOf, cryptoInstrumentOf } from '../../src/client/instrument-link.ts';

describe('aShareInstrumentOf', () => {
  it('上游 market 有就给腾讯 venue，没有就给裸代码让核心解析', () => {
    expect(aShareInstrumentOf('600519', 'sh')).toEqual({ venue: 'tencent', ticker: 'sh600519' });
    expect(aShareInstrumentOf('000001', 'sz')).toEqual({ venue: 'tencent', ticker: 'sz000001' });
    expect(aShareInstrumentOf('920001', 'bj')).toEqual({ venue: 'tencent', ticker: 'bj920001' });
    // 缺 market 时不按代码段猜交易所：交给核心的目录解析。
    expect(aShareInstrumentOf('600519')).toEqual({ ticker: '600519' });
    expect(aShareInstrumentOf('920001')).toEqual({ ticker: '920001' });
  });

  it('不是 6 位代码时不猜', () => {
    expect(aShareInstrumentOf('60051')).toBeUndefined();
    expect(aShareInstrumentOf('AAPL')).toBeUndefined();
    expect(aShareInstrumentOf('')).toBeUndefined();
  });
});

describe('cryptoInstrumentOf', () => {
  it('币种符号 → 裸符号，交易对由目录解析', () => {
    expect(cryptoInstrumentOf('btc')).toEqual({ ticker: 'BTC' });
    expect(cryptoInstrumentOf(' eth ')).toEqual({ ticker: 'ETH' });
  });

  it('计价币与非法符号不拼', () => {
    expect(cryptoInstrumentOf('usdt')).toBeUndefined();
    expect(cryptoInstrumentOf('usdc')).toBeUndefined();
    expect(cryptoInstrumentOf('a')).toBeUndefined();
    expect(cryptoInstrumentOf('btc/usdt')).toBeUndefined();
  });
});
