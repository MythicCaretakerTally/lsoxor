// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import {
  balanceAllowanceOf,
  clobOrderTypeOf,
  clobStatusOf,
  fillOfTradeLeg,
  openOrderOf,
  orderAmountsOf,
  orderStatusViewOf,
  orderWireBodyOf,
  positionRowOf,
  tickRuleOf,
  tradeLegsOf,
} from '../src/host/clob-order.ts';
import { ZERO_BYTES32, type PolymarketOrderFields } from '../src/host/clob-signing.ts';

const TEST_ADDRESS = '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266';
const OTHER_ADDRESS = '0x1234567890123456789012345678901234567890';

describe('tick rules and order amounts', () => {
  it('knows every official tick size', () => {
    expect(tickRuleOf('0.1')).toMatchObject({ priceDecimals: 1, sizeDecimals: 2, amountDecimals: 3 });
    expect(tickRuleOf(0.01)).toMatchObject({ priceDecimals: 2, amountDecimals: 4 });
    expect(tickRuleOf('0.005')).toMatchObject({ priceDecimals: 3, amountDecimals: 5 });
    expect(tickRuleOf('0.0025')).toMatchObject({ priceDecimals: 4, amountDecimals: 6 });
    expect(tickRuleOf('0.001')).toMatchObject({ priceDecimals: 3, amountDecimals: 5 });
    expect(tickRuleOf('0.0001')).toMatchObject({ priceDecimals: 4, amountDecimals: 6 });
    expect(() => tickRuleOf('0.25')).toThrow(/tick-size-unsupported/);
  });

  it('matches the official clob-client-v2 BUY vectors', () => {
    const cases: readonly [string, number, string, string][] = [
      ['0.1', 0.5, '10520000', '21040000'],
      ['0.01', 0.56, '11782400', '21040000'],
      ['0.001', 0.056, '1178240', '21040000'],
      ['0.0001', 0.0056, '117824', '21040000'],
    ];
    for (const [tickSize, price, makerAmount, takerAmount] of cases) {
      const amounts = orderAmountsOf({ side: 'buy', price, size: 21.04, tickSize });
      expect(amounts.makerAmount).toBe(makerAmount);
      expect(amounts.takerAmount).toBe(takerAmount);
      expect(amounts.size).toBe(21.04);
      expect(amounts.price).toBe(price);
    }
  });

  it('reverses maker/taker for SELL', () => {
    const sell = orderAmountsOf({ side: 'sell', price: 0.56, size: 21.04, tickSize: '0.01' });
    expect(sell.makerAmount).toBe('21040000');
    expect(sell.takerAmount).toBe('11782400');
  });

  it('truncates size down to 2 decimals', () => {
    const amounts = orderAmountsOf({ side: 'buy', price: 0.56, size: 21.049, tickSize: '0.01' });
    expect(amounts.size).toBe(21.04);
    expect(amounts.takerAmount).toBe('21040000');
  });

  it('validates min order size after rounding', () => {
    expect(orderAmountsOf({ side: 'buy', price: 0.5, size: 5, tickSize: '0.01', minOrderSize: 5 }).size).toBe(5);
    expect(() => orderAmountsOf({ side: 'buy', price: 0.5, size: 4.99, tickSize: '0.01', minOrderSize: 5 }))
      .toThrow(/below-min-size/);
  });

  it('rejects prices that are not on the tick grid or out of [tick, 1-tick]', () => {
    expect(() => orderAmountsOf({ side: 'buy', price: 0.555, size: 10, tickSize: '0.01' }))
      .toThrow(/not-on-tick/);
    expect(() => orderAmountsOf({ side: 'buy', price: 1, size: 10, tickSize: '0.01' })).toThrow();
    expect(() => orderAmountsOf({ side: 'buy', price: 0.005, size: 10, tickSize: '0.01' })).toThrow();
    expect(() => orderAmountsOf({ side: 'buy', price: 0.99, size: 10, tickSize: '0.01' })).not.toThrow();
  });
});

describe('order type mapping', () => {
  it('maps core time-in-force to CLOB order types', () => {
    expect(clobOrderTypeOf({ type: 'limit' })).toBe('GTC');
    expect(clobOrderTypeOf({ type: 'limit', timeInForce: 'IOC' })).toBe('FAK');
    expect(clobOrderTypeOf({ type: 'limit', timeInForce: 'FOK' })).toBe('FOK');
    expect(clobOrderTypeOf({ type: 'market' })).toBe('FAK');
    expect(clobOrderTypeOf({ type: 'market', timeInForce: 'GTC' })).toBe('FAK');
    expect(clobOrderTypeOf({ type: 'market', timeInForce: 'IOC' })).toBe('FAK');
    expect(clobOrderTypeOf({ type: 'market', timeInForce: 'FOK' })).toBe('FOK');
  });

  it('only allows post-only on GTC limit orders', () => {
    expect(clobOrderTypeOf({ type: 'limit', postOnly: true })).toBe('GTC');
    expect(() => clobOrderTypeOf({ type: 'limit', postOnly: true, timeInForce: 'FOK' })).toThrow(/post-only-requires-gtc/);
    expect(() => clobOrderTypeOf({ type: 'market', postOnly: true })).toThrow(/post-only-requires-limit/);
  });
});

const ORDER: PolymarketOrderFields = {
  salt: '479249096354',
  maker: TEST_ADDRESS,
  signer: TEST_ADDRESS,
  tokenId: '1234',
  makerAmount: '100000000',
  takerAmount: '50000000',
  side: 'buy',
  signatureType: 0,
  timestamp: '1780449126930',
  metadata: ZERO_BYTES32,
  builder: ZERO_BYTES32,
};

describe('order wire body', () => {
  it('serializes salt as a number, side as BUY/SELL and expiration "0"', () => {
    const body = orderWireBodyOf({
      order: ORDER,
      signature: '0xdeadbeef',
      owner: 'api-key',
      orderType: 'GTC',
    });
    expect(body.deferExec).toBe(false);
    expect(body.owner).toBe('api-key');
    expect(body.orderType).toBe('GTC');
    expect(body.order.salt).toBe(479249096354);
    expect(body.order.side).toBe('BUY');
    expect(body.order.expiration).toBe('0');
    expect(body.order.signature).toBe('0xdeadbeef');
    expect(body.order.metadata).toBe(ZERO_BYTES32);
    expect('taker' in body.order).toBe(false);
    expect('postOnly' in body).toBe(false);
  });

  it('includes postOnly only when requested and rejects non-GTC combinations', () => {
    const body = orderWireBodyOf({
      order: ORDER,
      signature: '0xdead',
      owner: 'key',
      orderType: 'GTC',
      postOnly: true,
    });
    expect(body.postOnly).toBe(true);
    expect(() => orderWireBodyOf({
      order: ORDER,
      signature: '0xdead',
      owner: 'key',
      orderType: 'FOK',
      postOnly: true,
    })).toThrow(/post-only/);
  });

  it('requires an expiration for GTD and rejects one elsewhere', () => {
    expect(() => orderWireBodyOf({ order: ORDER, signature: '0xdead', owner: 'k', orderType: 'GTD' }))
      .toThrow(/gtd/);
    expect(() => orderWireBodyOf({ order: ORDER, signature: '0xdead', owner: 'k', orderType: 'GTC', expiration: '100' }))
      .toThrow(/expiration/);
    expect(orderWireBodyOf({ order: ORDER, signature: '0xdead', owner: 'k', orderType: 'GTD', expiration: '1800000000' }).order.expiration)
      .toBe('1800000000');
  });

  it('rejects a salt outside Number.MAX_SAFE_INTEGER', () => {
    expect(() => orderWireBodyOf({
      order: { ...ORDER, salt: '9007199254740993' },
      signature: '0xdead',
      owner: 'k',
      orderType: 'GTC',
    })).toThrow(/salt-unsafe/);
  });
});

describe('order status mapping', () => {
  it('maps CLOB statuses into the closed core enum', () => {
    expect(clobStatusOf('LIVE')).toBe('open');
    expect(clobStatusOf('DELAYED')).toBe('open');
    expect(clobStatusOf('MATCHED')).toBe('filled');
    expect(clobStatusOf('CANCELED')).toBe('canceled');
    expect(clobStatusOf('CANCELLED')).toBe('canceled');
    expect(clobStatusOf('CANCELED_MARKET_RESOLVED')).toBe('canceled');
    expect(clobStatusOf('INVALID')).toBe('rejected');
    expect(clobStatusOf('what')).toBe('unknown');
  });

  it('derives partial from LIVE + size_matched', () => {
    const view = orderStatusViewOf({
      id: '0xord',
      status: 'LIVE',
      original_size: '10',
      size_matched: '4',
      price: '0.5',
      order_type: 'GTC',
    });
    expect(view).toEqual({
      status: 'partial',
      filledQty: 4,
      filledNotional: 2,
      venueOrderId: '0xord',
    });
  });

  it('treats MATCHED partial as partial for GTC and canceled for FAK/FOK', () => {
    const base = { id: 'o', status: 'MATCHED', original_size: '10', size_matched: '4', price: '0.5' };
    expect(orderStatusViewOf({ ...base, order_type: 'GTC' })?.status).toBe('partial');
    expect(orderStatusViewOf({ ...base, order_type: 'GTD' })?.status).toBe('partial');
    expect(orderStatusViewOf({ ...base, order_type: 'FAK' })?.status).toBe('canceled');
    expect(orderStatusViewOf({ ...base, order_type: 'FOK' })?.status).toBe('canceled');
  });

  it('maps a full MATCHED to filled', () => {
    const view = orderStatusViewOf({
      id: '0xord',
      status: 'MATCHED',
      original_size: '10',
      size_matched: '10',
      price: '0.52',
      order_type: 'GTC',
    });
    expect(view).toMatchObject({ status: 'filled', filledQty: 10, filledNotional: 5.2 });
  });
});

describe('open orders and fills mapping', () => {
  it('maps a live order row and drops terminal rows', () => {
    const row = {
      id: '0xorder',
      status: 'LIVE',
      side: 'BUY',
      original_size: '10',
      size_matched: '2',
      price: '0.52',
      order_type: 'GTC',
      market: '0xcond',
      asset_id: '123',
      outcome: 'Yes',
    };
    const mapped = openOrderOf(row, {
      clientOrderId: 'local-1',
      instrument: { venue: 'polymarket', ticker: '559652', market: 'prediction' },
    });
    expect(mapped).toMatchObject({
      clientOrderId: 'local-1',
      venueOrderId: '0xorder',
      id: '0xorder',
      side: 'buy',
      qty: 10,
      price: 0.52,
      filledQty: 2,
      status: 'partial',
      type: 'limit',
    });
    expect(mapped?.instrument?.ticker).toBe('559652');
    expect(openOrderOf({ ...row, status: 'MATCHED', size_matched: '10' })).toBeUndefined();
    expect(openOrderOf({ ...row, status: 'CANCELED' })).toBeUndefined();
  });

  it('maps a taker trade row to one fill leg', () => {
    const legs = tradeLegsOf({
      id: 'trade-1',
      taker_order_id: '0xorder',
      market: '0xcond',
      asset_id: '123',
      side: 'BUY',
      size: '10',
      price: '0.52',
      outcome: 'Yes',
      status: 'CONFIRMED',
      match_time: '1700000000',
      trader_side: 'TAKER',
      transaction_hash: '0xhash',
    }, TEST_ADDRESS);
    expect(legs).toEqual([{
      tradeId: 'trade-1',
      venueOrderId: '0xorder',
      conditionId: '0xcond',
      outcome: 'Yes',
      assetId: '123',
      side: 'buy',
      qty: 10,
      price: 0.52,
      at: 1700000000000,
      status: 'CONFIRMED',
      transactionHash: '0xhash',
    }]);
  });

  it('picks only our maker orders for a MAKER trade', () => {
    const legs = tradeLegsOf({
      id: 'trade-2',
      market: '0xcond',
      asset_id: '123',
      side: 'BUY',
      size: '10',
      price: '0.52',
      outcome: 'Yes',
      match_time: '1700000000',
      trader_side: 'MAKER',
      maker_address: TEST_ADDRESS,
      maker_orders: [
        { order_id: 'ours', maker_address: TEST_ADDRESS, side: 'SELL', matched_amount: '6', price: '0.51', outcome: 'Yes', asset_id: '123' },
        { order_id: 'other', maker_address: OTHER_ADDRESS, side: 'SELL', matched_amount: '4', price: '0.52', outcome: 'Yes', asset_id: '123' },
      ],
    }, TEST_ADDRESS);
    expect(legs).toHaveLength(1);
    expect(legs[0]).toMatchObject({ venueOrderId: 'ours', side: 'sell', qty: 6, price: 0.51 });
  });

  it('falls back to the whole row when an old maker response has no maker_orders', () => {
    const legs = tradeLegsOf({
      id: 'trade-3',
      market: '0xcond',
      asset_id: '123',
      side: 'SELL',
      size: '5',
      price: '0.4',
      outcome: 'Yes',
      match_time: '1700000000',
      trader_side: 'MAKER',
      maker_address: TEST_ADDRESS,
      taker_order_id: 'taker',
    }, TEST_ADDRESS);
    expect(legs).toHaveLength(1);
    expect(legs[0]).toMatchObject({ side: 'sell', qty: 5, price: 0.4 });
  });

  it('maps a fill leg to OrderFill', () => {
    const fill = fillOfTradeLeg({
      tradeId: 't',
      venueOrderId: 'o',
      side: 'buy',
      qty: 10,
      price: 0.52,
      at: 1700000000000,
    }, {
      clientOrderId: 'c',
      accountId: 'a',
      instrument: { venue: 'polymarket', ticker: '559652', market: 'prediction' },
    });
    expect(fill).toMatchObject({
      clientOrderId: 'c',
      venueOrderId: 'o',
      fillId: 't',
      accountId: 'a',
      side: 'buy',
      qty: 10,
      price: 0.52,
      notional: 5.2,
      at: 1700000000000,
    });
  });
});

describe('positions and balance mapping', () => {
  it('maps Data API v2 position rows', () => {
    const row = positionRowOf({
      condition_id: '0xcond',
      outcome_index: 1,
      token_id: '123',
      outcome: 'No',
      current_size: 10,
      avg_price: 0.4,
      current_price: 0.55,
      current_value: 5.5,
    });
    expect(row).toEqual({
      conditionId: '0xcond',
      outcomeIndex: 1,
      assetId: '123',
      outcome: 'No',
      qty: 10,
      avgPrice: 0.4,
      markPrice: 0.55,
      notional: 5.5,
    });
    expect(positionRowOf({ token_id: 'x', current_size: 0 })).toBeUndefined();
    expect(positionRowOf({ current_size: 1 })).toBeUndefined();
  });

  it('parses balance and allowances with six-decimal collateral', () => {
    const parsed = balanceAllowanceOf({
      balance: '1234567',
      allowances: { '0xABC': '1000000', '0xdef': '0' },
    });
    expect(parsed).toEqual({
      balanceRaw: '1234567',
      balance: 1.234567,
      allowances: { '0xabc': '1000000', '0xdef': '0' },
    });
    expect(balanceAllowanceOf({ balance: 'oops' })).toBeUndefined();
    expect(balanceAllowanceOf({ balance: '1', allowances: [] })).toEqual({
      balanceRaw: '1',
      balance: 0.000001,
      allowances: {},
    });
  });
});

it('excludes failed trades and never attributes anonymous maker legs to the account', () => {
  const row = { id: 't', status: 'FAILED', trader_side: 'TAKER', side: 'BUY', size: '4', price: '0.4' };
  expect(tradeLegsOf(row, TEST_ADDRESS)).toEqual([]);
  expect(tradeLegsOf({ ...row, status: 'CONFIRMED', trader_side: 'MAKER', maker_address: TEST_ADDRESS,
    maker_orders: [{ side: 'BUY', matched_amount: '4', price: '0.4' }] }, TEST_ADDRESS)).toEqual([]);
});
