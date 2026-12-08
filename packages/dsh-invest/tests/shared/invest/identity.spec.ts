import { describe, expect, it } from 'vitest';
import {
  marketKey,
  marketOfKey,
  parseInstrument,
  parseInstrumentRef,
  splitTickerMarket,
  velaSymbolOf,
  venueId,
} from '../../../src/shared/invest/identity.ts';

describe('marketKey', () => {
  it('现货/股票/预测市场等只用 family', () => {
    expect(marketKey('spot')).toBe('spot');
    expect(marketKey('etf')).toBe('etf');
    // 预测市场是事件合约:outcome 身份在 ticker 里,market 轴就是 `prediction`。
    expect(marketKey('prediction')).toBe('prediction');
    expect(marketOfKey('prediction')).toEqual({ family: 'prediction' });
  });
  it('永续带 margin 与 settle', () => {
    expect(marketKey('perp', { margin: 'linear', settle: 'USDT' })).toBe('linear-usdt');
    expect(marketKey('perp', { margin: 'inverse', settle: 'BTC' })).toBe('inverse-btc');
  });
  it('交割多一个 UTC 到期日', () => {
    expect(marketKey('future', { margin: 'linear', settle: 'USDT', expiry: Date.UTC(2025, 2, 28) }))
      .toBe('future-linear-usdt-20250328');
  });
  it('期权带行权价与方向', () => {
    expect(marketKey('option', {
      margin: 'inverse', settle: 'BTC', expiry: Date.UTC(2024, 11, 27), strike: 100000, right: 'call',
    })).toBe('option-inverse-btc-20241227-100000-C');
  });
  it('perp 缺合约条款直接抛', () => {
    expect(() => marketKey('perp')).toThrow(/contract/i);
  });
  it('非合约族给了 contract 也抛，不静默忽略', () => {
    expect(() => marketKey('spot', { margin: 'linear', settle: 'USDT' })).toThrow(/contract/i);
  });
  it('settle 为空或含分隔符 "-" → 抛错（否则键读不回来）', () => {
    expect(() => marketKey('perp', { margin: 'linear', settle: '  ' })).toThrow(/settle/i);
    expect(() => marketKey('perp', { margin: 'linear', settle: 'US-DT' })).toThrow(/settle/i);
    expect(() => marketKey('future', {
      margin: 'linear', settle: 'US-DT', expiry: Date.UTC(2025, 2, 28),
    })).toThrow(/settle/i);
  });
  it('option 的 strike 必须为正数', () => {
    for (const strike of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => marketKey('option', {
        margin: 'inverse', settle: 'BTC', expiry: Date.UTC(2024, 11, 27), strike, right: 'call',
      }), String(strike)).toThrow(/strike/i);
    }
  });
});

describe('marketOfKey', () => {
  it('非合约家族与 perp 能读回', () => {
    expect(marketOfKey('spot')).toEqual({ family: 'spot' });
    expect(marketOfKey('margin')).toEqual({ family: 'margin' });
    expect(marketOfKey('stock')).toEqual({ family: 'stock' });
    expect(marketOfKey('etf')).toEqual({ family: 'etf' });
    expect(marketOfKey('fund')).toEqual({ family: 'fund' });
    expect(marketOfKey('fx')).toEqual({ family: 'fx' });
    expect(marketOfKey(' fx ')).toEqual({ family: 'fx' });
    expect(marketOfKey('linear-usdt')).toEqual({
      family: 'perp', contract: { margin: 'linear', settle: 'USDT' },
    });
    expect(marketOfKey('inverse-btc')).toEqual({
      family: 'perp', contract: { margin: 'inverse', settle: 'BTC' },
    });
  });

  it('future / option 与 marketKey 往返一致', () => {
    const futureContract = { margin: 'linear' as const, settle: 'USDT', expiry: Date.UTC(2025, 2, 28) };
    expect(marketOfKey(marketKey('future', futureContract))).toEqual({
      family: 'future', contract: futureContract,
    });
    const optionContract = {
      margin: 'inverse' as const, settle: 'BTC', expiry: Date.UTC(2024, 11, 27), strike: 100_000, right: 'call' as const,
    };
    expect(marketOfKey(marketKey('option', optionContract))).toEqual({
      family: 'option', contract: optionContract,
    });
  });

  it('非规范日期 / 行权价写法不读回（键与合同不自洽）', () => {
    // Date.UTC 会把 2 月 30 日滚成 3 月 2 日；只校验数字会让它读成一个不同的到期日。
    expect(marketOfKey('future-linear-usdt-20250230')).toBeUndefined();
    // 闰日是真实的，不能被误杀。
    expect(marketOfKey('future-linear-usdt-20240229')).toBeDefined();
    // Number('1e3') / 前导零不是 marketKey 会写出的写法。
    expect(marketOfKey('option-inverse-btc-20241227-1e3-C')).toBeUndefined();
    expect(marketOfKey('option-inverse-btc-20241227-0100-C')).toBeUndefined();
    expect(marketOfKey('option-inverse-btc-20241227-100-C')).toBeDefined();
  });

  it('读不回来的键是 undefined，不猜家族', () => {
    for (const key of ['', '  ', 'perp', 'future', 'option', 'usdt', 'linear', 'linear-', 'future-usdt-20250101', 'option-linear-usdt']) {
      expect(marketOfKey(key), key).toBeUndefined();
    }
  });
});

describe('parseInstrumentRef / velaSymbolOf', () => {
  it('字符串 ⇄ 结构化标的：venue 小写、市场段只在认得时占一段', () => {
    expect(parseInstrumentRef('TENCENT:stock:000002'))
      .toEqual({ venue: 'tencent', market: 'stock', ticker: '000002' });
    expect(parseInstrumentRef('BINANCE:BTCUSDT')).toEqual({ venue: 'binance', ticker: 'BTCUSDT' });
    // 交易对自带的冒号不是市场段。
    expect(parseInstrumentRef('ccxt.bybit:BTC/USDT:USDT'))
      .toEqual({ venue: 'ccxt.bybit', ticker: 'BTC/USDT:USDT' });
    // 给了 venue 声明表时只认表里的市场键。
    expect(parseInstrumentRef('tencent:etf:510050', ['stock', 'etf']))
      .toEqual({ venue: 'tencent', market: 'etf', ticker: '510050' });
    expect(parseInstrumentRef('tencent:etf:510050', ['stock']))
      .toEqual({ venue: 'tencent', ticker: 'etf:510050' });
    expect(parseInstrumentRef('btcusdt')).toBeUndefined();
  });

  it('Vela 串只留 provider:ticker，市场轴由结构另行携带', () => {
    expect(velaSymbolOf({ venue: 'tencent', ticker: '000002' })).toBe('tencent:000002');
    expect(velaSymbolOf({ venue: 'binance', ticker: 'BTC/USDT' })).toBe('binance:BTC/USDT');
  });
});

describe('splitTickerMarket', () => {
  it('只剥 venue 声明过的市场键，别的冒号段原样保留', () => {
    expect(splitTickerMarket('stock:000002', ['stock', 'etf']))
      .toEqual({ ticker: '000002', market: 'stock' });
    // 大小写不敏感（文档里的市场段历史上有大写）。
    expect(splitTickerMarket('STOCK:000002', ['stock']))
      .toEqual({ ticker: '000002', market: 'stock' });
    // 前缀不是这个 venue 的市场键：ccxt 的交易对不能被误剥。
    expect(splitTickerMarket('BTC/USDT:USDT', ['spot', 'linear-usdt']))
      .toEqual({ ticker: 'BTC/USDT:USDT' });
    // 没有声明表时不做任何剥离。
    expect(splitTickerMarket('stock:000002', undefined)).toEqual({ ticker: 'stock:000002' });
    expect(splitTickerMarket('000002', ['stock'])).toEqual({ ticker: '000002' });
  });
});

describe('venueId / parseInstrument', () => {
  it('trim 后校验小写 id 规则;`.` 是合法的命名空间分隔符', () => {
    expect(venueId(' sse ')).toBe('sse');
    // 聚合器的 venue 用 `.` 分层(`ccxt.coinbase`);冒号会被符号本身用掉。
    expect(venueId(' ccxt.coinbase ')).toBe('ccxt.coinbase');
    expect(() => venueId('SSE')).toThrow(/venue id/i);
    expect(() => venueId('  ')).toThrow(/venue id/i);
    expect(() => venueId('ccxt:coinbase')).toThrow(/venue id/i);
  });
  it('只拆 venue 与 symbol，不猜 family', () => {
    expect(parseInstrument(' BINANCE:BTCUSDT ')).toEqual({ venue: 'binance', symbol: 'BTCUSDT' });
    // 命名空间在 venue 段里,冒号仍然是 venue 与 ticker 的分界;ticker 里的冒号原样保留。
    expect(parseInstrument('CCXT.COINBASE:BTC/USDT'))
      .toEqual({ venue: 'ccxt.coinbase', symbol: 'BTC/USDT' });
    expect(parseInstrument('ccxt.polymarket:SP500/USD:PUSD'))
      .toEqual({ venue: 'ccxt.polymarket', symbol: 'SP500/USD:PUSD' });
    expect(parseInstrument('btcusdt')).toBeUndefined();
    expect(parseInstrument(':BTCUSDT')).toBeUndefined();
  });
});
