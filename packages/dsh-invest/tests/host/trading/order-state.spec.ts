// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import {
  aggregateFill,
  isOrderOpen,
  orderFillOf,
  reduceOrderState,
  restingOrderOf,
} from '../../../src/host/trading/order-state.ts';

const INTENT = {
  clientOrderId: 'coid_1',
  executorSessionId: 'session_1',
  accountId: 'acct_1',
  instrument: { venue: 'binance', ticker: 'BTC/USDT' },
  side: 'buy',
  qty: 1,
  type: 'limit',
  limitPrice: 100,
  basis: 'test',
};

const FILL = {
  clientOrderId: 'coid_1',
  accountId: 'acct_1',
  instrument: { venue: 'binance', ticker: 'BTC/USDT' },
  side: 'buy',
  qty: 0.4,
  price: 100,
  notional: 40,
  feeNotional: 0.04,
  at: 1000,
};

const RESTING = {
  resting: true,
  clientOrderId: 'coid_1',
  accountId: 'acct_1',
  instrument: { venue: 'binance', ticker: 'BTC/USDT' },
  side: 'buy',
  type: 'limit',
  qty: 1,
  price: 100,
  filledQty: 0,
  venueOrderId: 'v_1',
  createdAt: 900,
};

describe('reduceOrderState', () => {
  it('reads an intent as a still-open order with its quantity', () => {
    const state = reduceOrderState([{ seq: 1, type: 'intent', intent: INTENT }]);
    const record = state.get('coid_1')!;
    expect(record.status).toBe('intent');
    expect(record.qty).toBe(1);
    expect(record.accountId).toBe('acct_1');
    expect(isOrderOpen(record)).toBe(true);
  });

  it('reads an accepted order as resting and keeps the venue id', () => {
    const record = reduceOrderState([
      { seq: 1, type: 'intent', intent: INTENT },
      { seq: 2, type: 'order-accepted', intent: INTENT, order: RESTING },
    ]).get('coid_1')!;
    expect(record.status).toBe('resting');
    expect(record.venueOrderId).toBe('v_1');
    expect(record.resting?.qty).toBe(1);
  });

  it('treats a partially filled acceptance as partial', () => {
    const record = reduceOrderState([
      { seq: 1, type: 'intent', intent: INTENT },
      { seq: 2, type: 'order-accepted', order: { ...RESTING, filledQty: 0.2 } },
    ]).get('coid_1')!;
    expect(record.status).toBe('partial');
  });

  it('accumulates partial fills and closes at the full quantity', () => {
    const state = reduceOrderState([
      { seq: 1, type: 'intent', intent: INTENT },
      { seq: 2, type: 'order-accepted', order: RESTING },
      { seq: 3, type: 'fill', fill: FILL },
      { seq: 4, type: 'fill', fill: { ...FILL, qty: 0.6, price: 110, notional: 66, at: 2000 } },
    ]);
    const record = state.get('coid_1')!;
    expect(record.status).toBe('filled');
    expect(record.filledQty).toBeCloseTo(1);
    expect(record.filledNotional).toBeCloseTo(106);
    expect(record.feeNotional).toBeCloseTo(0.08);
    expect(record.fills).toHaveLength(2);

    const aggregated = aggregateFill(record)!;
    expect(aggregated.qty).toBeCloseTo(1);
    expect(aggregated.price).toBeCloseTo(106);
    expect(aggregated.feeNotional).toBeCloseTo(0.08);
    expect(aggregated.at).toBe(2000);
  });

  it('derives quantity from a lone fill and treats it as complete', () => {
    const record = reduceOrderState([{ seq: 1, type: 'fill', fill: FILL }]).get('coid_1')!;
    expect(record.status).toBe('filled');
    expect(record.qty).toBeCloseTo(0.4);
    expect(record.side).toBe('buy');
  });

  it('closes a canceled order without inventing a fill', () => {
    const record = reduceOrderState([
      { seq: 1, type: 'order-accepted', order: RESTING },
      { seq: 2, type: 'order-closed', clientOrderId: 'coid_1', resolution: 'canceled' },
    ]).get('coid_1')!;
    expect(record.status).toBe('canceled');
    expect(record.filledQty).toBe(0);
    expect(isOrderOpen(record)).toBe(false);
  });

  it('ignores a non-string terminal reason', () => {
    const record = reduceOrderState([
      { seq: 1, type: 'order-accepted', order: RESTING },
      { seq: 2, type: 'order-closed', clientOrderId: 'coid_1', resolution: 42 },
    ]).get('coid_1')!;
    expect(record.status).toBe('resting');
  });

  it('ignores an unrecognized terminal reason', () => {
    const record = reduceOrderState([
      { seq: 1, type: 'order-accepted', order: RESTING },
      { seq: 2, type: 'order-closed', clientOrderId: 'coid_1', resolution: 'whatever' },
    ]).get('coid_1')!;
    expect(record.status).toBe('resting');
  });

  it('tracks unknown until resolved', () => {
    const unknown = reduceOrderState([
      { seq: 1, type: 'intent', intent: INTENT },
      { seq: 2, type: 'order-unknown', intent: INTENT, error: 'timeout' },
    ]).get('coid_1')!;
    expect(unknown.status).toBe('unknown');
    expect(isOrderOpen(unknown)).toBe(false);

    const resolved = reduceOrderState([
      { seq: 1, type: 'order-unknown', intent: INTENT },
      { seq: 2, type: 'order-resolved', clientOrderId: 'coid_1', resolution: 'not-filled' },
    ]).get('coid_1')!;
    expect(resolved.status).toBe('resolved');
  });

  it('tolerates a missing seq and an unknown side on the intent', () => {
    const record = reduceOrderState([
      { type: 'intent', intent: { ...INTENT, side: 'hold', qty: undefined } },
      { type: 'order-accepted', order: { ...RESTING, filledQty: 0.2, filledNotional: 120, feeNotional: 0.01 } },
    ]).get('coid_1')!;
    expect(record.lastSeq).toBe(0);
    expect(record.side).toBeUndefined();
    expect(record.qty).toBe(1);
    expect(record.resting?.filledNotional).toBe(120);
    expect(record.resting?.feeNotional).toBe(0.01);
  });

  it('keeps the previous identity when the intent omits it', () => {
    const record = reduceOrderState([
      { seq: 1, type: 'intent', intent: INTENT },
      { seq: 2, type: 'intent', intent: { clientOrderId: 'coid_1', qty: 2 } },
    ]).get('coid_1')!;
    expect(record.executorSessionId).toBe('session_1');
    expect(record.accountId).toBe('acct_1');
    expect(record.instrument).toEqual({ venue: 'binance', ticker: 'BTC/USDT' });
    expect(record.qty).toBe(2);
  });

  it('skips records it cannot read and unknown record types', () => {
    const state = reduceOrderState([
      { seq: 1, type: 'intent', intent: {} },
      { seq: 2, type: 'fill', fill: null },
      { seq: 3, type: 'order-accepted', order: {} },
      { seq: 4, type: 'submit', clientOrderId: 'coid_2' },
      { seq: 5, type: 'intent', intent: INTENT },
      { seq: 6, type: 'order-accepted', order: RESTING },
      { seq: 7, type: 'fill', fill: { ...FILL, qty: 0 } },
    ]);
    expect(state.size).toBe(1);
    expect(state.get('coid_1')?.status).toBe('resting');
  });
});

describe('aggregateFill', () => {
  it('returns undefined when nothing was filled', () => {
    const record = reduceOrderState([{ seq: 1, type: 'order-accepted', order: RESTING }]).get('coid_1')!;
    expect(aggregateFill(record)).toBeUndefined();
  });

  it('returns undefined for a fill record without an intent identity', () => {
    const record = reduceOrderState([{ seq: 1, type: 'intent', intent: INTENT }]).get('coid_1')!;
    expect(aggregateFill(record)).toBeUndefined();
  });

  it('returns undefined when the totals and the fill list disagree', () => {
    expect(aggregateFill({
      clientOrderId: 'c1', accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTC/USDT' }, side: 'buy', qty: 1,
      status: 'partial', filledQty: 1, filledNotional: 100, feeNotional: 0, fills: [], lastSeq: 1,
    })).toBeUndefined();
  });
});

describe('orderFillOf', () => {
  it('rejects non-objects and incomplete fills', () => {
    expect(orderFillOf(null)).toBeUndefined();
    expect(orderFillOf([])).toBeUndefined();
    expect(orderFillOf({ ...FILL, clientOrderId: '' })).toBeUndefined();
    expect(orderFillOf({ ...FILL, side: 'hold' })).toBeUndefined();
    expect(orderFillOf({ ...FILL, qty: Number.NaN })).toBeUndefined();
    expect(orderFillOf({ ...FILL, price: 0 })).toBeUndefined();
    expect(orderFillOf({ ...FILL, at: undefined })).toBeUndefined();
    expect(orderFillOf({ ...FILL, accountId: undefined })).toBeUndefined();
    expect(orderFillOf({ ...FILL, instrument: undefined })).toBeUndefined();
  });

  it('derives the notional and keeps optional identifiers', () => {
    const fill = orderFillOf({ ...FILL, notional: undefined, fillId: 'f1', venueOrderId: 'v1' })!;
    expect(fill.notional).toBeCloseTo(40);
    expect(fill.fillId).toBe('f1');
    expect(fill.venueOrderId).toBe('v1');
  });

  it('leaves the fee and identifiers out when absent', () => {
    const fill = orderFillOf({ ...FILL, feeNotional: undefined })!;
    expect(fill.feeNotional).toBeUndefined();
    expect(fill.fillId).toBeUndefined();
    expect(fill.venueOrderId).toBeUndefined();
  });
});

describe('restingOrderOf', () => {
  it('rejects objects that are not a resting order', () => {
    expect(restingOrderOf(null)).toBeUndefined();
    expect(restingOrderOf({ ...RESTING, resting: false })).toBeUndefined();
    expect(restingOrderOf({ ...RESTING, clientOrderId: undefined })).toBeUndefined();
    expect(restingOrderOf({ ...RESTING, side: 'hold' })).toBeUndefined();
    expect(restingOrderOf({ ...RESTING, qty: 0 })).toBeUndefined();
    expect(restingOrderOf({ ...RESTING, price: 0 })).toBeUndefined();
    expect(restingOrderOf({ ...RESTING, createdAt: undefined })).toBeUndefined();
    expect(restingOrderOf({ ...RESTING, accountId: undefined })).toBeUndefined();
    expect(restingOrderOf({ ...RESTING, instrument: undefined })).toBeUndefined();
  });

  it('defaults a missing filled quantity to zero', () => {
    const order = restingOrderOf({ ...RESTING, filledQty: undefined })!;
    expect(order.filledQty).toBe(0);
    expect(order.venueOrderId).toBe('v_1');
  });

  it('omits a missing venue id', () => {
    expect(restingOrderOf({ ...RESTING, venueOrderId: undefined })?.venueOrderId).toBeUndefined();
  });
});
