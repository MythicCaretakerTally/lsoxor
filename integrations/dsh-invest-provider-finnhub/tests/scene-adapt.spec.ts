// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * Finnhub `/etf/holdings` → `instrument:etf-holdings` 的映射。
 *
 * @module tests/scene-adapt
 */

import { describe, expect, it } from 'vitest';
import { finnhubEtfHoldingsOf } from '../src/host/scene-adapt.ts';

describe('finnhubEtfHoldingsOf', () => {
  it('把 holdings 映射成 code/name/weightPercent', () => {
    expect(finnhubEtfHoldingsOf({
      symbol: 'SPY',
      holdings: [
        { symbol: 'AAPL', name: 'Apple Inc', percent: 7.12 },
        { symbol: 'MSFT', name: 'Microsoft Corp', weightPercent: '6.4' },
      ],
    })).toEqual({
      rows: [
        { code: 'AAPL', name: 'Apple Inc', weightPercent: 7.12 },
        { code: 'MSFT', name: 'Microsoft Corp', weightPercent: 6.4 },
      ],
    });
  });

  it('坏行丢掉；没有 holdings 给空表', () => {
    expect(finnhubEtfHoldingsOf({ holdings: [{ name: '缺代码' }, { symbol: 'X', name: '' }] })).toEqual({ rows: [] });
    expect(finnhubEtfHoldingsOf({})).toEqual({ rows: [] });
  });
});
