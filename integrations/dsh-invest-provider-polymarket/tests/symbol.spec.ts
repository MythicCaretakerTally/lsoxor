// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import {
  acceptsPolymarketTicker,
  parseTicker,
  tickerOf,
} from '../src/host/symbol.ts';

describe('polymarket ticker 语法', () => {
  it('裸 market id = 第一个 outcome', () => {
    expect(parseTicker('559652')).toEqual({ marketId: '559652', outcomeIndex: 0 });
  });

  it('带下标时按 outcome index 解析', () => {
    expect(parseTicker('559652.1')).toEqual({ marketId: '559652', outcomeIndex: 1 });
    expect(parseTicker(' 559652.2 ')).toEqual({ marketId: '559652', outcomeIndex: 2 });
  });

  it('非规范写法一律拒绝(否则同一身份会有两个 ticker)', () => {
    for (const raw of ['0559652', '559652.01', '559652.', '.1', 'abc', '559652.1.2', '', '  ', '559652.1234', '-1']) {
      expect(parseTicker(raw), raw).toBeUndefined();
    }
  });

  it('tickerOf 与 parseTicker 往返', () => {
    expect(tickerOf('559652', 0)).toBe('559652');
    expect(tickerOf('559652', 3)).toBe('559652.3');
    expect(parseTicker(tickerOf('559652', 3))).toEqual({ marketId: '559652', outcomeIndex: 3 });
  });

  it('accepts 是纯谓词:认得出的为 true,其余为 false', () => {
    expect(acceptsPolymarketTicker('559652')).toBe(true);
    expect(acceptsPolymarketTicker('559652', { type: 'prediction' })).toBe(true);
    expect(acceptsPolymarketTicker('559652', { type: 'equity' })).toBe(false);
    expect(acceptsPolymarketTicker('BTCUSDT')).toBe(false);
  });
});
