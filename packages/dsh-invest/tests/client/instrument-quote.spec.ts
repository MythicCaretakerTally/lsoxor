// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, test } from 'vitest';
import { detailQuoteOf } from '../../src/client/instrument/quote.ts';

describe('detailQuoteOf', () => {
  test('ticker 的字段折成 header 报价', () => {
    expect(detailQuoteOf({
      last: 101,
      bid: 100.9,
      ask: 101.1,
      open: 99,
      high: 102,
      low: 98,
      prevClose: 100,
      changePct: 1,
      baseVolume: 1_000,
      quoteVolume: 2_000,
      timestamp: 7,
    })).toEqual({
      price: 101,
      changePct: 1,
      change: 1,
      prevClose: 100,
      open: 99,
      high: 102,
      low: 98,
      volume: 1_000,
      amount: 2_000,
      asOf: 7,
    });
  });

  test('没有 changePct 时用 prevClose 推', () => {
    expect(detailQuoteOf({ last: 110, prevClose: 100, timestamp: 7 })).toMatchObject({
      price: 110,
      changePct: 10,
      change: 10,
    });
  });

  test('ticker 缺席时只回 hint', () => {
    expect(detailQuoteOf(undefined, { price: 9.9, changePct: -1 })).toEqual({ price: 9.9, changePct: -1 });
  });

  test('什么都没有时 undefined', () => {
    expect(detailQuoteOf(undefined)).toBeUndefined();
  });
});
