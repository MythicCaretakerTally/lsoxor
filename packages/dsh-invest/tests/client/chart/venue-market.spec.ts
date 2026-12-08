// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 市场键 → 市场身份的唯一推导处。
 *
 * 钉住两条：`linear-*` / `inverse-*` 必须读成 `perp` + contract（多市场 venue 的
 * 后半段），非合约家族直接映射；读不回来时返回 undefined，而不是猜一个家族。
 *
 * @module tests/client/chart/venue-market
 */

import { describe, expect, it } from 'vitest';
import {
  bareTickerOf,
  marketIdentityIn,
  marketIdentityOfKey,
  marketKeysOf,
  selectedMarketOf,
  tickerWithoutMarket,
  venueMarketOf,
} from '../../../src/client/chart/venue-market.ts';

describe('marketIdentityOfKey', () => {
  it('非合约家族直接映射', () => {
    expect(marketIdentityOfKey('spot')).toEqual({ family: 'spot' });
    expect(marketIdentityOfKey('stock')).toEqual({ family: 'stock' });
    expect(marketIdentityOfKey('etf')).toEqual({ family: 'etf' });
    expect(marketIdentityOfKey(' fx ')).toEqual({ family: 'fx' });
  });

  it('linear-* / inverse-* 读成 perp + contract', () => {
    expect(marketIdentityOfKey('linear-usdt')).toEqual({
      family: 'perp', contract: { margin: 'linear', settle: 'USDT' },
    });
    expect(marketIdentityOfKey('inverse-btc')).toEqual({
      family: 'perp', contract: { margin: 'inverse', settle: 'BTC' },
    });
  });

  it('future / option 的键带回到期日与行权价', () => {
    const future = marketIdentityOfKey('future-linear-usdt-20250328');
    expect(future).toEqual({
      family: 'future',
      contract: { margin: 'linear', settle: 'USDT', expiry: Date.UTC(2025, 2, 28) },
    });
    expect(marketIdentityOfKey('option-inverse-btc-20250328-100000-C')).toEqual({
      family: 'option',
      contract: {
        margin: 'inverse', settle: 'BTC', expiry: Date.UTC(2025, 2, 28), strike: 100_000, right: 'call',
      },
    });
  });

  it('读不回来的键是 undefined,不猜家族', () => {
    for (const key of ['', '  ', 'perp', 'usdt', 'linear', 'linear-', 'future-usdt-20250101', 'option-linear-usdt']) {
      expect(marketIdentityOfKey(key), key).toBeUndefined();
    }
  });
});

describe('marketIdentityIn', () => {
  const info = {
    markets: [{ family: 'perp' as const, contract: { margin: 'linear' as const, settle: 'USDT' } }],
  };

  it('优先读 venue 投影声明给的结构身份', () => {
    expect(marketIdentityIn(info, 'linear-usdt')).toEqual({
      family: 'perp',
      contract: { margin: 'linear', settle: 'USDT' },
    });
  });

  it('投影带声明时不认识的键返回 undefined，没有声明才退回规范键解码', () => {
    expect(marketIdentityIn(info, 'spot')).toBeUndefined();
    expect(marketIdentityIn(undefined, 'linear-usdt')?.family).toBe('perp');
    expect(marketIdentityIn(info, '  ')).toBeUndefined();
  });
});

describe('selectedMarketOf / venueMarketOf', () => {
  it('显式选择 → defaultMarket → 声明的第一个', () => {
    const info = {
      markets: [{ family: 'spot' as const }, { family: 'perp' as const, contract: { margin: 'linear' as const, settle: 'USDT' } }],
      defaultMarket: 'linear-usdt',
    };
    expect(selectedMarketOf(info, 'spot')).toBe('spot');
    expect(selectedMarketOf(info)).toBe('linear-usdt');
    expect(selectedMarketOf({ markets: [{ family: 'stock' }, { family: 'etf' }] })).toBe('stock');
    expect(selectedMarketOf({})).toBeUndefined();
  });

  it('默认市场是 spot 时 family 就是 spot —— marketType 不参与', () => {
    // 合并 venue 的粗 marketType 可能写着 spot,实际的市场轴在 markets/defaultMarket。
    const markets = [{ family: 'spot' as const }, { family: 'perp' as const, contract: { margin: 'linear' as const, settle: 'USDT' } }];
    expect(venueMarketOf({ markets, defaultMarket: 'spot' })).toEqual({ family: 'spot' });
    expect(venueMarketOf({ markets, defaultMarket: 'linear-usdt' }))
      .toEqual({ family: 'perp', contract: { margin: 'linear', settle: 'USDT' } });
  });

  it('市场键从声明现算，去重保序', () => {
    expect(marketKeysOf({
      markets: [
        { family: 'spot' },
        { family: 'spot' },
        { family: 'perp', contract: { margin: 'linear', settle: 'USDT' } },
      ],
    })).toEqual(['spot', 'linear-usdt']);
    expect(marketKeysOf({ markets: [] })).toEqual([]);
  });
});

describe('tickerWithoutMarket', () => {
  it('只剥最前面的市场键，交易对自带的冒号原样保留', () => {
    expect(tickerWithoutMarket('stock:000002')).toBe('000002');
    expect(tickerWithoutMarket('linear-usdt:BTC/USDT:USDT')).toBe('BTC/USDT:USDT');
    expect(tickerWithoutMarket('BTC/USDT:USDT')).toBe('BTC/USDT:USDT');
    expect(tickerWithoutMarket('000002')).toBe('000002');
  });
});

describe('bareTickerOf', () => {
  it('剥掉 venue 与市场段，市场段只在它是市场键时才剥', () => {
    expect(bareTickerOf('tencent:stock:000002')).toBe('000002');
    expect(bareTickerOf('tencent:000002')).toBe('000002');
    expect(bareTickerOf('BINANCE:spot:BTC/USDT')).toBe('BTC/USDT');
    // ccxt 的 ticker 自带冒号：前缀是交易对，不是市场键。
    expect(bareTickerOf('ccxt.bybit:BTC/USDT:USDT')).toBe('BTC/USDT:USDT');
    expect(bareTickerOf('BTCUSDT')).toBe('BTCUSDT');
  });
});
