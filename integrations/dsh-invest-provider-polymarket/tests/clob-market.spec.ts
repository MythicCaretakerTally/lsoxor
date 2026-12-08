// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import {
  conditionMarketsUrl,
  marketForCondition,
  marketOutcomeOf,
  marketablePriceOf,
  outcomeAssetOf,
  outcomeIndexOfAsset,
  parseBook,
  parseGammaMarketInfo,
} from '../src/host/clob-market.ts';

const V1 = {
  id: '559652',
  conditionId: '0x' + 'ab'.repeat(32),
  version: 'v1',
  outcomes: '["Yes","No"]',
  clobTokenIds: '["111","222"]',
  orderPriceMinTickSize: 0.01,
  orderMinSize: 5,
  negRisk: false,
  closed: false,
  acceptingOrders: true,
};

const V2 = {
  id: '700001',
  conditionId: '0x' + 'cd'.repeat(32),
  version: 'v2',
  outcomes: '["Yes","No"]',
  clobTokenIds: '["old-1","old-2"]',
  positionIds: ['1001', '1002'],
  orderPriceMinTickSize: 0.001,
  orderMinSize: 10,
  negRisk: true,
  closed: false,
};

describe('Gamma market parsing', () => {
  it('uses clobTokenIds for CTF and positionIds for Protocol V2', () => {
    const v1 = parseGammaMarketInfo(V1, '559652');
    expect(v1?.clobTokenIds).toEqual(['111', '222']);
    expect(prepare(v1, 1)).toBe('222');
    const v2 = parseGammaMarketInfo(V2, '700001');
    expect(v2?.positionIds).toEqual(['1001', '1002']);
    expect(v2?.version).toBe('v2');
    expect(prepare(v2, 0)).toBe('1001');
    expect(marketOutcomeOf(v2!, 1)).toMatchObject({
      assetId: '1002',
      outcome: 'No',
      ticker: '700001.1',
    });
  });

  it('rejects unsupported versions and mismatched ids', () => {
    expect(parseGammaMarketInfo({ ...V2, version: 'v3' })).toBeUndefined();
    expect(parseGammaMarketInfo(V1, '559653')).toBeUndefined();
    expect(parseGammaMarketInfo({ ...V2, positionIds: ['only-one'] })).toBeUndefined();
    expect(outcomeAssetOf(parseGammaMarketInfo(V1)!, 5)).toBeUndefined();
  });

  it('maps an asset id or outcome label back to an outcome index', () => {
    const v2 = parseGammaMarketInfo(V2)!;
    expect(outcomeIndexOfAsset(v2, '1002')).toBe(1);
    expect(outcomeIndexOfAsset(v2, 'nope', 'No')).toBe(1);
    expect(outcomeIndexOfAsset(v2, 'old-1')).toBe(0);
    expect(outcomeIndexOfAsset(v2, 'nope')).toBeUndefined();
  });

  it('picks the matching condition out of a Gamma list response', () => {
    const list = [{ ...V1, id: '1', conditionId: '0x' + '01'.repeat(32) }, V2];
    expect(marketForCondition(list, V2.conditionId)?.marketId).toBe('700001');
    expect(marketForCondition(list, '0x' + 'ff'.repeat(32))).toBeUndefined();
    expect(marketForCondition({}, V2.conditionId)).toBeUndefined();
  });
});

describe('CLOB book parsing', () => {
  it('parses constraints and sorts both sides', () => {
    const book = parseBook({
      asset_id: '1001',
      version: 'v2',
      neg_risk: true,
      tick_size: '0.01',
      min_order_size: '5',
      bids: [{ price: '0.49', size: '20' }, { price: '0.50', size: '10' }],
      asks: [{ price: '0.52', size: '10' }, { price: '0.51', size: '5' }],
    });
    expect(book).toEqual({
      assetId: '1001',
      version: 'v2',
      negRisk: true,
      tickSize: '0.01',
      minOrderSize: '5',
      bids: [{ price: 0.5, size: 10 }, { price: 0.49, size: 20 }],
      asks: [{ price: 0.51, size: 5 }, { price: 0.52, size: 10 }],
    });
    expect(parseBook({ bids: [], asks: [] })).toMatchObject({ negRisk: false, bids: [], asks: [] });
    expect(parseBook({ bids: [] })).toBeUndefined();
    expect(parseBook(null)).toBeUndefined();
  });

  it('derives a marketable limit price by walking the book', () => {
    const book = parseBook({
      bids: [{ price: '0.50', size: '10' }, { price: '0.49', size: '20' }],
      asks: [{ price: '0.51', size: '5' }, { price: '0.52', size: '10' }],
    })!;
    expect(marketablePriceOf(book, 'buy', 5)).toBe(0.51);
    expect(marketablePriceOf(book, 'buy', 10)).toBe(0.52);
    expect(marketablePriceOf(book, 'buy', 100)).toBe(0.52);
    expect(marketablePriceOf(book, 'sell', 10)).toBe(0.5);
    expect(marketablePriceOf(book, 'sell', 20)).toBe(0.49);
    expect(marketablePriceOf({ ...book, asks: [], bids: [] }, 'buy', 1)).toBeUndefined();
  });
});

describe('condition lookup URL', () => {
  it('asks Gamma for closed and open markets by condition id', () => {
    const url = new URL(conditionMarketsUrl('https://gamma.test', '0xabc'));
    expect(url.pathname).toBe('/markets');
    expect(url.searchParams.get('condition_ids')).toBe('0xabc');
    expect(url.searchParams.get('closed')).toBe('any');
    expect(url.searchParams.get('limit')).toBe('10');
  });
});

function prepare(market: ReturnType<typeof parseGammaMarketInfo>, index: number): string | undefined {
  return market === undefined ? undefined : outcomeAssetOf(market, index)?.assetId;
}
