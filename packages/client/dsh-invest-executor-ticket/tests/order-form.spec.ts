// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import {
  createOrderFormDraft, orderFormCall, orderFormIssueField, orderFormPreviewRequest, orderFormValidation,
} from '../src/order-form.ts';
import type { OrderForm } from 'dsh-invest-executor-api';

const FORM: OrderForm = {
  currency: 'CNY',
  entries: [
    { type: 'limit', fields: ['price'] },
    { type: 'market', reference: 'last', fields: [] },
  ],
  quantity: { unit: 'share', minQty: 100, step: 100, minNotional: 1_000 },
  price: { tick: 0.01, bandBps: 1_000, prevClose: 10 },
  settlement: { days: 1 },
};

describe('order form validation', () => {
  it('requires an instrument, valid qty and lot grid', () => {
    const draft = createOrderFormDraft(FORM);
    expect(orderFormValidation(FORM, draft).ok).toBe(false);
    expect(orderFormValidation(FORM, { ...draft, instrument: '600519' }).ok).toBe(false);
    expect(orderFormValidation(FORM, { ...draft, instrument: '600519', type: 'limit', qty: '50', price: '10' }))
      .toMatchObject({ ok: false, code: 'order-too-small' });
    expect(orderFormValidation(FORM, { ...draft, instrument: '600519', type: 'limit', qty: '105', price: '10' }))
      .toMatchObject({ ok: false, code: 'order-lot-size' });
    expect(orderFormValidation(FORM, { ...draft, instrument: '600519', type: 'limit', qty: '100', price: '10' }).ok).toBe(true);
  });

  it('rejects prices outside the band and market orders without a reference price', () => {
    const draft = createOrderFormDraft(FORM);
    expect(orderFormValidation(FORM, { ...draft, instrument: '600519', type: 'limit', qty: '100', price: '12' }))
      .toMatchObject({ ok: false, code: 'price-limit-exceeded' });
    expect(orderFormValidation(FORM, { ...draft, instrument: '600519', type: 'market', qty: '100' }))
      .toMatchObject({ ok: false, code: 'missing-reference' });
    expect(orderFormValidation(FORM, { ...draft, instrument: '600519', type: 'market', qty: '100' }, { referencePrice: 10 }).ok).toBe(true);
  });

  it('checks minNotional with the reference price for market orders', () => {
    const form: OrderForm = { ...FORM, quantity: { ...FORM.quantity, minNotional: 2_000 } };
    const draft = createOrderFormDraft(form);
    expect(orderFormValidation(form, { ...draft, instrument: '600519', type: 'market', qty: '100' }, { referencePrice: 10 }))
      .toMatchObject({ ok: false, code: 'min-notional' });
  });

  it('maps declared fields into order.place args', () => {
    const form: OrderForm = {
      ...FORM,
      entries: [{
        type: 'limit', fields: ['price', 'timeInForce', 'postOnly', 'reduceOnly', 'leverage'],
        timeInForces: ['GTC', 'IOC'],
      }],
      price: { tick: 0.01 },
      quantity: { unit: 'coin', minQty: 0, step: 0 },
      leverage: { min: 1, max: 10, step: 1 },
    };
    const draft = {
      ...createOrderFormDraft(form),
      instrument: 'BTCUSDT', type: 'limit', qty: '0.5', price: '60000',
      timeInForce: 'IOC' as const, postOnly: true, reduceOnly: true, leverage: '5',
    };
    const result = orderFormCall(form, draft);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.call).toEqual({
      actionName: 'order.place',
      args: {
        instrument: 'BTCUSDT', side: 'buy', type: 'limit', qty: '0.5', price: '60000',
        timeInForce: 'IOC', postOnly: true, reduceOnly: true, leverage: 5,
      },
    });
    const request = orderFormPreviewRequest(form, draft, 'acc-1');
    expect(request).toMatchObject({
      accountId: 'acc-1', ticker: 'BTCUSDT', side: 'buy', type: 'limit', qty: '0.5', price: '60000', leverage: 5, reduceOnly: true,
    });
  });

  it('market orders carry the reference price and no price', () => {
    const form: OrderForm = {
      ...FORM,
      entries: [{ type: 'market', reference: 'last', fields: ['reduceOnly'] }],
    };
    const draft = { ...createOrderFormDraft(form), instrument: '600519', type: 'market', qty: '100', reduceOnly: true };
    const result = orderFormCall(form, draft, { referencePrice: 10 });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.call.args).toEqual({ instrument: '600519', side: 'buy', type: 'market', qty: '100', reduceOnly: true, referencePrice: '10' });
    }
    expect(orderFormPreviewRequest(form, draft, 'acc-1', { referencePrice: 10 })).toMatchObject({ referencePrice: '10', reduceOnly: true });
  });

  it('session 声明后：默认第一项，选择写进 order.place 与预览请求', () => {
    const form: OrderForm = {
      ...FORM,
      entries: [{
        type: 'limit',
        fields: ['price', 'session'],
        sessions: [
          { value: 'regular', label: { zh: '常规时段', en: 'Regular hours' } },
          { value: 'extended', label: { zh: '盘前盘后', en: 'Extended hours' } },
        ],
      }],
    };
    const draft = { ...createOrderFormDraft(form), instrument: '600519', type: 'limit', qty: '100', price: '10' };
    expect(draft.session).toBe('regular');
    const regular = orderFormCall(form, draft);
    expect(regular.ok).toBe(true);
    if (regular.ok) expect(regular.call.args).toMatchObject({ session: 'regular' });
    expect(orderFormPreviewRequest(form, draft, 'acc-1')).toMatchObject({ session: 'regular' });
    const extended = orderFormCall(form, { ...draft, session: 'extended' });
    expect(extended.ok).toBe(true);
    if (extended.ok) expect(extended.call.args).toMatchObject({ session: 'extended' });
    expect(orderFormPreviewRequest(form, { ...draft, session: 'extended' }, 'acc-1')).toMatchObject({ session: 'extended' });
    expect(orderFormValidation(form, { ...draft, session: 'overnight' })).toMatchObject({ ok: false, code: 'unsupported-session' });
  });

  it('routes preview issues to qty, price or banner', () => {
    expect(orderFormIssueField('order-lot-size')).toBe('qty');
    expect(orderFormIssueField('order-too-small')).toBe('qty');
    expect(orderFormIssueField('price-limit-exceeded')).toBe('price');
    expect(orderFormIssueField('price-cage-exceeded')).toBe('price');
    expect(orderFormIssueField('market-closed: next open')).toBe('banner');
  });

  it('rejects unknown types and bad leverage', () => {
    const form: OrderForm = {
      ...FORM,
      entries: [{ type: 'limit', fields: ['price', 'leverage'] }],
      leverage: { min: 1, max: 10, step: 1 },
    };
    const draft = { ...createOrderFormDraft(form), instrument: '600519', type: 'limit', qty: '100', price: '10' };
    expect(orderFormValidation(form, { ...draft, leverage: '' })).toMatchObject({ ok: false, code: 'bad-leverage' });
    expect(orderFormValidation(form, { ...draft, leverage: '11' })).toMatchObject({ ok: false, code: 'bad-leverage' });
    expect(orderFormValidation(form, { ...draft, type: 'stop-limit', leverage: '5' })).toMatchObject({ ok: false, code: 'unsupported-type' });
  });

  it('金额条目以计价币金额为数量，发 notional 而不是 qty', () => {
    const form: OrderForm = {
      ...FORM,
      entries: [{ type: 'notional', quantityUnit: 'quote', reference: 'last', fields: [] }],
      quantity: { unit: 'share', minQty: 100, step: 100, minNotional: 1 },
      price: { tick: 0.01 },
    };
    const draft = { ...createOrderFormDraft(form), instrument: 'AAPL', type: 'notional', qty: '250.5' };
    expect(draft.type).toBe('notional');
    expect(orderFormValidation(form, draft, { referencePrice: 100 }).ok).toBe(true);
    const call = orderFormCall(form, draft, { referencePrice: 100 });
    expect(call.ok).toBe(true);
    if (call.ok) {
      expect(call.call.args).toMatchObject({ type: 'notional', notional: '250.5', referencePrice: '100' });
      expect(call.call.args).not.toHaveProperty('qty');
    }
    expect(orderFormPreviewRequest(form, draft, 'acc-1', { referencePrice: 100 })).toMatchObject({
      type: 'notional', notional: 250.5,
    });
    expect(orderFormValidation(form, { ...draft, qty: '0.5' }, { referencePrice: 100 }))
      .toMatchObject({ ok: false, code: 'order-too-small' });
  });

  it('bracket / OTO / OCO 条目校验腿价并映射成 order.place 参数', () => {
    const form: OrderForm = {
      ...FORM,
      entries: [
        { type: 'bracket', fields: ['price', 'takeProfitPrice', 'stopLossPrice', 'stopLossLimitPrice'] },
        { type: 'oco', fields: ['price', 'stopLossPrice', 'stopLossLimitPrice'] },
        { type: 'oto', fields: ['price', 'takeProfitPrice', 'stopLossPrice', 'stopLossLimitPrice'] },
      ],
      quantity: { unit: 'share', minQty: 1, step: 1, minNotional: 1 },
      price: { tick: 0.01 },
    };
    const draft = createOrderFormDraft(form);
    const base = { instrument: 'AAPL', qty: '2', price: '100' };

    expect(orderFormValidation(form, { ...draft, ...base, type: 'bracket', takeProfitPrice: '110' }))
      .toMatchObject({ ok: false, code: 'missing-stop-loss' });
    expect(orderFormValidation(form, {
      ...draft, ...base, type: 'bracket', takeProfitPrice: '110', stopLossPrice: '90',
    }).ok).toBe(true);
    const bracket = orderFormCall(form, {
      ...draft, ...base, type: 'bracket', takeProfitPrice: '110', stopLossPrice: '90', stopLossLimitPrice: '89',
    });
    expect(bracket.ok).toBe(true);
    if (bracket.ok) {
      expect(bracket.call.args).toMatchObject({
        type: 'bracket', price: '100', takeProfitPrice: '110', stopLossPrice: '90', stopLossLimitPrice: '89',
      });
    }

    const oto = { ...draft, ...base, type: 'oto', takeProfitPrice: '110' };
    expect(orderFormValidation(form, oto).ok).toBe(true);
    const otoCall = orderFormCall(form, oto);
    expect(otoCall.ok).toBe(true);
    if (otoCall.ok) {
      expect(otoCall.call.args).toMatchObject({ type: 'oto', takeProfitPrice: '110' });
      expect(otoCall.call.args).not.toHaveProperty('stopLossPrice');
    }
    expect(orderFormValidation(form, { ...draft, ...base, type: 'oto' }))
      .toMatchObject({ ok: false, code: 'missing-oto-leg' });
    expect(orderFormValidation(form, {
      ...draft, ...base, type: 'oto', takeProfitPrice: '110', stopLossPrice: '90',
    })).toMatchObject({ ok: false, code: 'oto-one-leg-only' });
    expect(orderFormValidation(form, {
      ...draft, ...base, type: 'oco', stopLossPrice: '90',
    }).ok).toBe(true);
    expect(orderFormValidation(form, {
      ...draft, ...base, type: 'bracket', takeProfitPrice: 'abc', stopLossPrice: '90',
    })).toMatchObject({ ok: false, code: 'bad-take-profit' });
    expect(orderFormPreviewRequest(form, {
      ...draft, ...base, type: 'bracket', takeProfitPrice: '110', stopLossPrice: '90',
    }, 'acc-1')).toMatchObject({ type: 'bracket', takeProfitPrice: '110', stopLossPrice: '90' });
  });
});
