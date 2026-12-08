// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { normalizeOrderForm } from '../src/order-form.ts';

const valid = {
  currency: 'CNY',
  entries: [
    { type: 'limit', fields: ['price'] },
    { type: 'market', reference: 'last', fields: [] },
  ],
  quantity: { unit: 'share', minQty: 100, step: 100 },
  price: { tick: 0.01, bandBps: 1_000, prevClose: 10 },
  settlement: { days: 1 },
  feeds: ['book', 'ticker'],
};

describe('normalizeOrderForm', () => {
  it('接受合法表单并原样返回', () => {
    expect(normalizeOrderForm(valid)).toEqual(valid);
  });

  it('接受条目级数量单位 quote，拒绝词表外的值', () => {
    const withQuote = { ...valid, entries: [{ type: 'notional', fields: [], quantityUnit: 'quote' }] };
    expect(normalizeOrderForm(withQuote)).toEqual(withQuote);
    expect(normalizeOrderForm({ ...valid, entries: [{ type: 'limit', fields: [], quantityUnit: 'lot' }] })).toBeUndefined();
  });

  it('没有下单类型时拒绝', () => {
    expect(normalizeOrderForm({ ...valid, entries: [] })).toBeUndefined();
  });

  it('拒绝词表外的数量单位与字段', () => {
    expect(normalizeOrderForm({ ...valid, quantity: { ...valid.quantity, unit: 'lot' } })).toBeUndefined();
    expect(normalizeOrderForm({ ...valid, entries: [{ type: 'limit', fields: ['news'] }] })).toBeUndefined();
  });

  it('拒绝非正数 tick 与非法 feeds', () => {
    expect(normalizeOrderForm({ ...valid, price: { tick: 0 } })).toBeUndefined();
    expect(normalizeOrderForm({ ...valid, feeds: ['news'] })).toBeUndefined();
  });

  it('允许规格未知：tick 缺席、minQty/step 为 0、bandBps 无 prevClose', () => {
    const unknown = {
      ...valid,
      quantity: { unit: 'coin', minQty: 0, step: 0 },
      price: { bandBps: 500 },
    };
    expect(normalizeOrderForm(unknown)).toEqual(unknown);
  });

  it('拒绝坏的交收周期、杠杆范围与提示数量', () => {
    expect(normalizeOrderForm({ ...valid, settlement: { days: 3 } })).toBeUndefined();
    expect(normalizeOrderForm({ ...valid, leverage: { min: 10, max: 1, step: 1 } })).toBeUndefined();
    expect(normalizeOrderForm({ ...valid, hints: [{ zh: 'a', en: 'a' }, { zh: 'b', en: 'b' }, { zh: 'c', en: 'c' }] })).toBeUndefined();
    expect(normalizeOrderForm({ ...valid, entries: [{ type: 'limit', fields: ['price'], timeInForces: ['DAY'] }] })).toBeUndefined();
  });

  it('接受 session 字段与 sessions 选项；声明了 session 却没有选项被拒', () => {
    const withSession = {
      ...valid,
      entries: [{
        type: 'limit',
        fields: ['price', 'session'],
        sessions: [
          { value: 'regular', label: { zh: '常规时段', en: 'Regular hours' } },
          { value: 'extended', label: { zh: '盘前盘后', en: 'Extended hours' } },
        ],
      }],
    };
    expect(normalizeOrderForm(withSession)).toEqual(withSession);
    expect(normalizeOrderForm({ ...valid, entries: [{ type: 'limit', fields: ['price', 'session'] }] })).toBeUndefined();
    expect(normalizeOrderForm({ ...valid, entries: [{
      type: 'limit',
      fields: ['price', 'session'],
      sessions: [{ value: 'x', label: { zh: 'a', en: 'b' } }, { value: 'x', label: { zh: 'a', en: 'b' } }],
    }] })).toBeUndefined();
  });

  it('拒绝坏标签与非对象', () => {
    expect(normalizeOrderForm(null)).toBeUndefined();
    expect(normalizeOrderForm({ ...valid, entries: [{ type: 'limit', fields: [], label: { zh: 'x' } }] })).toBeUndefined();
  });
});

it('保留合约面值、方向和独立结算币，拒绝错误乘数', () => {
  const form = { ...valid, currency: 'USD', settlement: { days: 0, currency: 'BTC' },
    quantity: { unit: 'contract', minQty: 1, step: 1, contractSize: 100, inverse: true } };
  expect(normalizeOrderForm(form)).toEqual(form);
  for (const contractSize of [0, -1, NaN]) {
    expect(normalizeOrderForm({ ...form, quantity: { ...form.quantity, contractSize } })).toBeUndefined();
  }
});
