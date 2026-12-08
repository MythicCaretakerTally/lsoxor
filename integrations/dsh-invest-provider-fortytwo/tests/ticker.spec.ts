// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { acceptsFortytwoTicker, parseTicker, tickerOf } from '../src/host/ticker.ts';

const ADDRESS = '0x38D8CA35d8662b2c6C94199497d787c93Aa34fEE';

describe('fortytwo ticker', () => {
  it('折成小写地址与去前导零的 token id', () => {
    expect(parseTicker(`${ADDRESS}.002`)).toEqual({
      market: ADDRESS.toLowerCase(),
      tokenId: '2',
    });
    expect(tickerOf(ADDRESS, '0002')).toBe(`${ADDRESS.toLowerCase()}.2`);
    expect(parseTicker(`${ADDRESS}.0`)).toEqual({ market: ADDRESS.toLowerCase(), tokenId: '0' });
  });

  it('坏形状返回 undefined', () => {
    expect(parseTicker('')).toBeUndefined();
    expect(parseTicker('0x123')).toBeUndefined();
    expect(parseTicker(`${ADDRESS}`)).toBeUndefined();
    expect(parseTicker(`${ADDRESS}.`)).toBeUndefined();
    expect(parseTicker(`${ADDRESS}.abc`)).toBeUndefined();
    expect(parseTicker(`fortytwo:${ADDRESS}.2`)).toBeUndefined();
  });

  it('只认 prediction 上下文', () => {
    expect(acceptsFortytwoTicker(`${ADDRESS}.2`)).toBe(true);
    expect(acceptsFortytwoTicker(`${ADDRESS}.2`, { type: 'prediction' })).toBe(true);
    expect(acceptsFortytwoTicker(`${ADDRESS}.2`, { type: 'equity' })).toBe(false);
  });
});
