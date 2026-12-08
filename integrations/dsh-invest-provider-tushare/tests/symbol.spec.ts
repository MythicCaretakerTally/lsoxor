// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import {
  acceptsOnExchange,
  exchangeOfCode,
  parseTushareTicker,
  symbolRowOf,
  tsCodeOf,
} from '../src/host/symbol.ts';

describe('tushare 标的语法（裸码；交易所属于 venue）', () => {
  it('裸码 → 号段给出交易所 → 上游 ts_code', () => {
    const ticker = parseTushareTicker('600519');
    expect(ticker).toEqual({ code: '600519', exchange: 'SH' });
    expect(tsCodeOf(ticker!.code, ticker!.exchange)).toBe('600519.SH');
    expect(tsCodeOf('000001', 'SZ')).toBe('000001.SZ');
    expect(tsCodeOf('920982', 'BJ')).toBe('920982.BJ');
  });

  it('号段：北交所 92 先判，再看首位', () => {
    expect(exchangeOfCode('920982')).toBe('BJ');
    expect(exchangeOfCode('900901')).toBe('SH');
    expect(exchangeOfCode('600519')).toBe('SH');
    expect(exchangeOfCode('000001')).toBe('SZ');
    expect(exchangeOfCode('300750')).toBe('SZ');
    expect(exchangeOfCode('430047')).toBe('BJ');
    expect(exchangeOfCode('830799')).toBe('BJ');
    expect(exchangeOfCode('110000')).toBeUndefined();
    expect(exchangeOfCode('510050')).toBeUndefined();
  });

  it('用户粘进来的上游写法也认，但规范写法是裸码', () => {
    for (const raw of ['600519', '600519.SH', '600519SH', 'sh600519', ' SH600519 ']) {
      expect(parseTushareTicker(raw)).toEqual({ code: '600519', exchange: 'SH' });
    }
  });

  it('后缀与号段打架时不猜（000001.SH 是上证指数，不是本包的标的）', () => {
    expect(parseTushareTicker('000001.SH')).toBeUndefined();
    expect(parseTushareTicker('600519.SZ')).toBeUndefined();
    expect(parseTushareTicker('sh000001')).toBeUndefined();
  });

  it('号段决定这只票属于哪个 venue', () => {
    expect(acceptsOnExchange('SH', '600519')).toBe(true);
    expect(acceptsOnExchange('SH', '000001')).toBe(false);
    expect(acceptsOnExchange('SZ', '000001')).toBe(true);
    expect(acceptsOnExchange('BJ', '920982')).toBe(true);
    expect(acceptsOnExchange('SH', '510050')).toBe(false);
    expect(acceptsOnExchange('SH', 'BTCUSDT')).toBe(false);
  });

  it('目录行：ticker 是裸码，描述带中文名与板块', () => {
    const row = symbolRowOf({
      ts_code: '600519.SH',
      symbol: '600519',
      name: '贵州茅台',
      market: '主板',
      exchange: 'SSE',
    }, 'SH');
    expect(row).toEqual({
      ticker: '600519',
      description: '贵州茅台 · 主板',
      type: 'stock',
      mintick: 0.01,
    });
  });

  it('串号的行按坏行丢掉；缺名的也丢', () => {
    // 沪市目录里出现深市代码：丢掉。
    expect(symbolRowOf({ symbol: '000001', name: '平安银行' }, 'SH')).toBeUndefined();
    expect(symbolRowOf({ ts_code: '600519.SH', name: '贵州茅台' }, 'SH')?.ticker).toBe('600519');
    expect(symbolRowOf({ ts_code: '600519.SH' }, 'SH')).toBeUndefined();
    expect(symbolRowOf({ symbol: '510050', name: '50ETF' }, 'SH')).toBeUndefined();
  });
});
