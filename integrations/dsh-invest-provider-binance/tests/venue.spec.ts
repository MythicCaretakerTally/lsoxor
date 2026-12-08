import { describe, expect, it } from 'vitest';
import { binanceManifests } from '../src/shared/manifest.ts';
import {
  BINANCE_INTERVALS,
  binanceCoinmBars,
  binanceCoinmSymbols,
  binanceCoinmTickers,
  binanceCoinmVenue,
  binanceFuturesVenue,
  binanceTestnetVenue,
  binanceTickers,
  binanceVenue,
} from '../src/host/venue.ts';

const BINANCE = binanceVenue('https://data-api.binance.vision');
const BINANCE_FUTURES = binanceFuturesVenue('https://fapi.binance.com');

/** 一行 6 列 K 线(现货形状)。 */
function kline(time: number, close = '1.5'): unknown[] {
  return [time, '1', '2', '0.5', close, '100'];
}

describe('Binance venue 元数据', () => {
  it('现货与 USDⓈ-M 共用 binance 身份,测试网是独立一份', () => {
    expect(BINANCE.id).toBe('binance');
    expect(BINANCE.provider).toBe('binance');
    // 上游不同,但合并后是同一个 venue;区别只在端点与 marketType。
    expect(BINANCE_FUTURES.id).toBe('binance');
    expect(BINANCE_FUTURES.provider).toBe('binance');
    expect(BINANCE_FUTURES.lake?.marketType).toBe('linear-usdt');
    expect(binanceTestnetVenue('https://testnet.binance.vision').id).toBe('binance-testnet');
  });

  it('timeframes 是 Vela 的规范字符串', () => {
    expect(BINANCE.timeframes).toContain('60');
    expect(BINANCE.timeframes).toContain('D');
  });

  it('manifest 声明加密标的图标模板', () => {
    const icon = 'https://crypto-icons.ledger.com/{base}.png';
    const [main, testnet] = binanceManifests();
    expect(main!.symbolIcon).toBe(icon);
    expect(testnet!.symbolIcon).toBe(icon);
  });
});

describe('Binance venue 请求构造', () => {
  it('把 Vela 周期映射成 interval,并带上 startTime/endTime', () => {
    const request = BINANCE.request!({
      ticker: 'BTCUSDT',
      timeframe: '240',
      from: 1_600_000_000_000,
      to: 1_600_100_000_000,
      limit: 200,
    });
    const url = new URL(request.url);
    expect(url.origin).toBe('https://data-api.binance.vision');
    expect(url.pathname).toBe('/api/v3/klines');
    expect(url.searchParams.get('symbol')).toBe('BTCUSDT');
    expect(url.searchParams.get('interval')).toBe('4h');
    expect(url.searchParams.get('limit')).toBe('200');
    expect(url.searchParams.get('startTime')).toBe('1600000000000');
    expect(url.searchParams.get('endTime')).toBe('1600100000000');
    expect(request.init).toBeUndefined();
  });
});

describe('Binance venue 解析', () => {
  it('字符串数字转成 number,时间戳原样(毫秒)', () => {
    expect(BINANCE.parse!([kline(1_600_000_000_000, '1.5')])).toEqual([{
      time: 1_600_000_000_000,
      open: 1,
      high: 2,
      low: 0.5,
      close: 1.5,
      volume: 100,
    }]);
  });

  it('有第 8 列时读出真实计价成交额', () => {
    const row = [...kline(1_600_000_000_000), 1_600_000_059_999, '1234.5', 7, '600', '700', '0'];
    expect(BINANCE.parse!([row])[0]?.quoteVolume).toBe(1_234.5);
  });

  it('响应不是数组 / 行不是数组 / 字段不是数字都抛错', () => {
    expect(() => BINANCE.parse!({})).toThrow();
    expect(() => BINANCE.parse!([1])).toThrow();
    expect(() => BINANCE.parse!([['not-a-number', 1, 2, 0.5, 1.5, 100]])).toThrow();
  });

  it('null / 空串 / 布尔 / 数组字段抛错,不把 0 当价格', () => {
    for (const bad of [null, '', false, []]) {
      expect(() => BINANCE.parse!([[1, bad, '2', '0.5', '1.5', '100']]), String(bad)).toThrow();
    }
  });
});

describe('Binance venue 标的枚举', () => {
  it('现货:只留 TRADING,description 是 BASE / QUOTE', () => {
    expect(BINANCE.symbolsRequest?.().url).toBe('https://data-api.binance.vision/api/v3/exchangeInfo');
    expect(BINANCE.parseSymbols?.({
      symbols: [
        { symbol: 'BTCUSDT', status: 'TRADING', baseAsset: 'BTC', quoteAsset: 'USDT' },
        { symbol: 'OLDUSDT', status: 'BREAK', baseAsset: 'OLD', quoteAsset: 'USDT' },
      ],
    })).toEqual([{ ticker: 'BTC/USDT', market: 'spot', description: 'BTC / USDT', type: 'crypto' }]);
  });

  it('永续:走 fapi,只留 PERPETUAL/TRADING,type=futures', () => {
    expect(BINANCE_FUTURES.symbolsRequest?.().url).toBe('https://fapi.binance.com/fapi/v1/exchangeInfo');
    expect(BINANCE_FUTURES.parseSymbols?.({
      symbols: [
        { symbol: 'BTCUSDT', contractType: 'PERPETUAL', status: 'TRADING', baseAsset: 'BTC', quoteAsset: 'USDT' },
        { symbol: 'BTCUSDT_240628', contractType: 'CURRENT_QUARTER', status: 'TRADING', baseAsset: 'BTC', quoteAsset: 'USDT' },
        { symbol: 'ETHUSDT', contractType: 'PERPETUAL', status: 'SETTLING', baseAsset: 'ETH', quoteAsset: 'USDT' },
        { symbol: 'AAPLUSDT', contractType: 'TRADIFI_PERPETUAL', status: 'TRADING', baseAsset: 'AAPL', quoteAsset: 'USDT' },
      ],
    })).toEqual([
      { ticker: 'BTC/USDT:USDT', market: 'linear-usdt', description: 'BTC / USDT Perpetual', type: 'crypto' },
      { ticker: 'AAPL/USDT:USDT', market: 'linear-usdt', description: 'AAPL / USDT Perpetual', type: 'crypto' },
    ]);
  });

  it('最小价格变动读 PRICE_FILTER.tickSize', () => {
    const binance = BINANCE.parseSymbols?.({
      symbols: [{
        symbol: 'BTCUSDT',
        status: 'TRADING',
        baseAsset: 'BTC',
        quoteAsset: 'USDT',
        filters: [
          { filterType: 'LOT_SIZE', stepSize: '0.0001' },
          { filterType: 'PRICE_FILTER', tickSize: '0.01000000' },
        ],
      }],
    });
    expect(binance?.[0]?.mintick).toBe(0.01);
  });

  it('tick 读不出来只是缺席,不该毁掉整份列表', () => {
    const parsed = BINANCE.parseSymbols?.({
      symbols: [{
        symbol: 'ETHUSDT',
        status: 'TRADING',
        baseAsset: 'ETH',
        quoteAsset: 'USDT',
        filters: [{ filterType: 'PRICE_FILTER', tickSize: 'not-a-number' }],
      }],
    });
    expect(parsed).toEqual([{ ticker: 'ETH/USDT', market: 'spot', description: 'ETH / USDT', type: 'crypto' }]);
  });

  it('形状不对/缺字段 → 整份列表作废', () => {
    expect(() => BINANCE.parseSymbols?.({})).toThrow();
    expect(() => BINANCE.parseSymbols?.({ symbols: [{ status: 'TRADING' }] })).toThrow();
  });
});

describe('24 小时快照', () => {
  it('现货与永续各用自己的端点,解析同一份形状', () => {
    const row = { symbol: 'BTCUSDT', lastPrice: '100.5', priceChangePercent: '1.25', quoteVolume: '9999' };
    for (const [venue, url, ticker] of [
      [binanceVenue('https://data-api.binance.vision'), 'https://data-api.binance.vision/api/v3/ticker/24hr', 'BTC/USDT'],
      [binanceFuturesVenue('https://fapi.binance.com'), 'https://fapi.binance.com/fapi/v1/ticker/24hr', 'BTC/USDT:USDT'],
    ] as const) {
      expect(venue.tickers?.request().url).toBe(url);
      // 快照行是**规范标的**（不带市场键）：Router 会先剥 instrument 的市场键再比对。
      expect(venue.tickers?.parse([row])).toEqual([
        { ticker, price: 100.5, changePct: 1.25, quoteVolume: 9999 },
      ]);
    }
  });

  it('坏行丢掉,不让一行毁掉整份', () => {
    const venue = binanceVenue('https://data-api.binance.vision');
    expect(venue.tickers?.parse([
      { symbol: 'BTCUSDT', lastPrice: '1' },
      { symbol: '', lastPrice: '1' },
      { lastPrice: '1' },
      { symbol: 'ETHUSDT', lastPrice: 'not-a-number' },
      null,
      'x',
    ])).toEqual([{ ticker: 'BTC/USDT', price: 1 }]);
  });

  it('测试网的快照打测试网端点,不会串到线上', () => {
    const venue = binanceTestnetVenue('https://testnet.binance.vision');
    expect(venue.tickers?.request().url).toBe('https://testnet.binance.vision/api/v3/ticker/24hr');
    // 湖是线上行情:测试网必须摘掉,快照则用自己那个 base。
    expect(venue.lake).toBeUndefined();
  });
});


describe('Binance COIN-M venue', () => {
  const COINM = binanceCoinmVenue('https://dapi.binance.com');

  it('请求打 /dapi/v1/klines，symbol 保留下划线', () => {
    const request = COINM.request!({
      ticker: 'BTCUSD_PERP',
      timeframe: '240',
      from: 1_600_000_000_000,
      to: 1_600_100_000_000,
      limit: 200,
    });
    const url = new URL(request.url);
    expect(url.origin).toBe('https://dapi.binance.com');
    expect(url.pathname).toBe('/dapi/v1/klines');
    expect(url.searchParams.get('symbol')).toBe('BTCUSD_PERP');
    expect(url.searchParams.get('interval')).toBe('4h');
    expect(COINM.maxLimit).toBe(1500);
    // 与现货同一张周期表：合并后的 timeframe 交集不会因为多一个市场缩水。
    expect(COINM.timeframes).toEqual(Object.keys(BINANCE_INTERVALS));
  });

  it('目录只留 contractStatus=TRADING 的 PERPETUAL，交割合约不进选择器', () => {
    const rows = binanceCoinmSymbols({
      symbols: [
        {
          symbol: 'BTCUSD_PERP', pair: 'BTCUSD', contractType: 'PERPETUAL', contractStatus: 'TRADING',
          baseAsset: 'BTC', quoteAsset: 'USD', contractSize: 100,
          filters: [{ filterType: 'PRICE_FILTER', tickSize: '0.1' }],
        },
        {
          symbol: 'AAVEUSD_PERP', pair: 'AAVEUSD', contractType: 'PERPETUAL', contractStatus: 'TRADING',
          baseAsset: 'AAVE', quoteAsset: 'USD', contractSize: 10,
          filters: [{ filterType: 'PRICE_FILTER', tickSize: '0.01' }],
        },
        {
          symbol: 'BNBUSD_261225', pair: 'BNBUSD', contractType: 'CURRENT_QUARTER', contractStatus: 'TRADING',
          baseAsset: 'BNB', quoteAsset: 'USD', filters: [],
        },
        {
          symbol: 'XRPUSD_PERP', pair: 'XRPUSD', contractType: 'PERPETUAL', contractStatus: 'SETTLING',
          baseAsset: 'XRP', quoteAsset: 'USD', filters: [],
        },
      ],
    });
    expect(rows.map((row) => row.ticker)).toEqual(['BTCUSD_PERP', 'AAVEUSD_PERP']);
    expect(rows[0]).toMatchObject({ description: 'BTC / USD Perpetual', type: 'crypto', mintick: 0.1 });
  });

  it('K 线的量取第 8 列（币），不把币量当计价成交额', () => {
    const bars = binanceCoinmBars([[
      1795046400000, '62953.7', '63980.7', '61312.2', '61881.5',
      '7318999', 1795132799999, '11655.39461613', '220766', '3486547', '5549.68363826', '0',
    ]]);
    expect(bars[0]).toEqual({
      time: 1795046400000,
      open: 62953.7,
      high: 63980.7,
      low: 61312.2,
      close: 61881.5,
      volume: 11655.39461613,
    });
    expect(bars[0]!.quoteVolume).toBeUndefined();
  });

  it('快照的成交额 = baseVolume × weightedAvgPrice（USD）；缺字段时省略', () => {
    const [row, missing] = binanceCoinmTickers([
      {
        symbol: 'BTCUSD_PERP', lastPrice: '59099.7', priceChangePercent: '-6.173',
        baseVolume: '20706.9', weightedAvgPrice: '61270.42007260', volume: '12687218',
      },
      { symbol: 'ETHUSD_PERP', lastPrice: '2000', priceChangePercent: '1' },
    ]);
    expect(row).toMatchObject({ ticker: 'BTCUSD_PERP', price: 59099.7, changePct: -6.173 });
    expect(Math.round(row!.quoteVolume! / 1e6)).toBe(1269);
    expect(missing?.quoteVolume).toBeUndefined();
  });
});

describe('binanceTickers', () => {
  it('解析 open/high/low/prevClose/volume', () => {
    const [row] = binanceTickers([{
      symbol: 'BTCUSDT', lastPrice: '10', priceChangePercent: '1', quoteVolume: '100',
      openPrice: '9', highPrice: '11', lowPrice: '8', prevClosePrice: '9.5', volume: '5',
    }]);
    expect(row).toMatchObject({
      ticker: 'BTCUSDT', price: 10, open: 9, high: 11, low: 8, prevClose: 9.5, volume: 5,
    });
  });
});
