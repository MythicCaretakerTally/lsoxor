// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { Writer, bytesField, fieldsOf, numberField, uint64Field } from '../src/host/proto.ts';
import {
  FUTU_MODIFY_OP,
  FUTU_ORDER_TYPE,
  FUTU_TIME_IN_FORCE,
  encodeModifyOrderC2S,
  encodePacketId,
  encodePlaceOrderC2S,
  encodeTrdHeader,
  entryTypeOfIntent,
  futuAccountMarketToken,
  orderStatusOf,
  orderStatusViewOf,
  orderTypeOfIntent,
  parseFutuAccountMarketToken,
  remarkOf,
  timeInForceOfIntent,
  tradeCodeOf,
  type FutuOrder,
} from '../src/host/trade.ts';
import { futuSymbolOf } from '../src/host/symbol.ts';
import type { OrderIntent, RestingOrder } from 'dsh-invest';

const header = { trdEnv: 0, accId: 7n, trdMarket: 1 };
const packet = { connId: 123n, serialNo: 4 };

function intentOf(over: Partial<OrderIntent> = {}): OrderIntent {
  const base = {
    clientOrderId: 'cid-1',
    executorSessionId: 'es',
    accountId: 'acc',
    instrument: { venue: 'futu', ticker: '700.HK', market: 'stock' },
    side: 'buy' as const,
    qty: 100,
    basis: 'test',
  };
  return { ...base, type: 'limit' as const, limitPrice: 300, ...over } as OrderIntent;
}

describe('Futu 交易请求编码', () => {
  it('PacketID / TrdHeader 保留 64 位精度', () => {
    const connId = 9007199254740993n;
    const packetFields = fieldsOf(encodePacketId({ connId, serialNo: 2 }));
    expect(uint64Field(packetFields, 1)).toBe(connId);
    expect(numberField(packetFields, 2)).toBe(2);

    const headerFields = fieldsOf(encodeTrdHeader({ trdEnv: 1, accId: connId, trdMarket: 2 }));
    expect(numberField(headerFields, 1)).toBe(1);
    expect(uint64Field(headerFields, 2)).toBe(connId);
    expect(numberField(headerFields, 3)).toBe(2);
  });

  it('Trd_PlaceOrder.C2S 的 field 1 是 PacketID，带齐交易参数', () => {
    const c2s = encodePlaceOrderC2S({
      packet, header, side: 'sell', orderType: FUTU_ORDER_TYPE.StopLimit,
      code: '00700', qty: 200, price: 299.5, secMarket: 1,
      remark: 'cid-1', timeInForce: FUTU_TIME_IN_FORCE.GTC, auxPrice: 301.25,
    });
    const fields = fieldsOf(c2s);
    const packetFields = fieldsOf(bytesField(fields, 1)!);
    expect(uint64Field(packetFields, 1)).toBe(123n);
    expect(numberField(packetFields, 2)).toBe(4);
    const headerFields = fieldsOf(bytesField(fields, 2)!);
    expect(numberField(headerFields, 1)).toBe(0);
    expect(uint64Field(headerFields, 2)).toBe(7n);
    expect(numberField(headerFields, 3)).toBe(1);
    expect(numberField(fields, 3)).toBe(2);
    expect(numberField(fields, 4)).toBe(11);
    expect(fields.find((one) => one.field === 5 && one.wire === 2)?.value).toBeInstanceOf(Uint8Array);
    expect(new TextDecoder().decode(bytesField(fields, 5)!)).toBe('00700');
    expect(fields.find((one) => one.field === 6)).toBeDefined();
    expect(numberField(fields, 10)).toBe(1);
    expect(new TextDecoder().decode(bytesField(fields, 11)!)).toBe('cid-1');
    expect(numberField(fields, 12)).toBe(1);
    // auxPrice / price 是 double：按字节里能找到写好的 64-bit 值即可。
    expect(fields.some((one) => one.field === 7)).toBe(true);
    expect(fields.some((one) => one.field === 14)).toBe(true);
  });

  it('Trd_ModifyOrder.C2S 带 PacketID 与 Cancel op', () => {
    const fields = fieldsOf(encodeModifyOrderC2S({
      packet, header, orderId: 9007199254740995n, modifyOrderOp: FUTU_MODIFY_OP.Cancel,
    }));
    const packetFields = fieldsOf(bytesField(fields, 1)!);
    expect(uint64Field(packetFields, 1)).toBe(123n);
    expect(numberField(packetFields, 2)).toBe(4);
    expect(uint64Field(fields, 3)).toBe(9007199254740995n);
    expect(numberField(fields, 4)).toBe(2);
  });

  it('港股补足 5 位，A 股补足 6 位，美股原样', () => {
    expect(tradeCodeOf(futuSymbolOf('700.HK')!)).toBe('00700');
    expect(tradeCodeOf(futuSymbolOf('00700.HK')!)).toBe('00700');
    expect(tradeCodeOf(futuSymbolOf('1.SH')!)).toBe('000001');
    expect(tradeCodeOf(futuSymbolOf('600519.SH')!)).toBe('600519');
    expect(tradeCodeOf(futuSymbolOf('AAPL.US')!)).toBe('AAPL');
  });

  it('clientOrderId 写入 remark 前按 UTF-8 字节校验（不超过 64）', () => {
    expect(remarkOf('coid_abcd')).toBe('coid_abcd');
    expect(() => remarkOf('a'.repeat(62) + '你')).toThrow(/64 bytes/);
    expect(remarkOf('a'.repeat(64))).toHaveLength(64);
  });
});

describe('订单类型 / 状态 / 账户 token 映射', () => {
  it('limit / market / 止损 / 止盈 / 追踪止损映射到 Futu OrderType', () => {
    expect(orderTypeOfIntent(intentOf())).toBe(FUTU_ORDER_TYPE.Normal);
    expect(orderTypeOfIntent(intentOf({ type: 'market', referencePrice: 10, limitPrice: undefined } as never))).toBe(FUTU_ORDER_TYPE.Market);
    expect(orderTypeOfIntent(intentOf({ stopPrice: 290, stopKind: 'stop' }))).toBe(FUTU_ORDER_TYPE.StopLimit);
    expect(orderTypeOfIntent(intentOf({ type: 'market', referencePrice: 10, stopPrice: 290, stopKind: 'stop' }))).toBe(FUTU_ORDER_TYPE.Stop);
    expect(orderTypeOfIntent(intentOf({ stopPrice: 310, stopKind: 'take-profit' }))).toBe(FUTU_ORDER_TYPE.LimitifTouched);
    expect(orderTypeOfIntent(intentOf({ type: 'market', referencePrice: 310, stopPrice: 310, stopKind: 'take-profit' }))).toBe(FUTU_ORDER_TYPE.MarketifTouched);
    expect(orderTypeOfIntent(intentOf({ trailingStop: { percent: 5 } }))).toBe(FUTU_ORDER_TYPE.TrailingStopLimit);
    expect(orderTypeOfIntent(intentOf({ type: 'market', referencePrice: 10, trailingStop: { percent: 5 } }))).toBe(FUTU_ORDER_TYPE.TrailingStop);
    expect(entryTypeOfIntent(intentOf({ trailingStop: { percent: 5 } }))).toBe('trailing-stop');
    expect(entryTypeOfIntent(intentOf({ stopPrice: 290 }))).toBe('stop-limit');
  });

  it('TimeInForce 只映射 DAY / GTC，股票 IOC 和 FOK 明确拒绝', () => {
    expect(timeInForceOfIntent(intentOf())).toBe(FUTU_TIME_IN_FORCE.DAY);
    expect(timeInForceOfIntent(intentOf({ timeInForce: 'GTC' }))).toBe(FUTU_TIME_IN_FORCE.GTC);
    expect(() => timeInForceOfIntent(intentOf({ timeInForce: 'IOC' }))).toThrow(/IOC/);
    expect(() => timeInForceOfIntent(intentOf({ timeInForce: 'FOK' }))).toThrow(/FOK/);
  });

  it('Futu OrderStatus → 核心状态：部分成交 / 终态 / 未知 / 全撤', () => {
    expect(orderStatusOf(5)).toBe('open');
    expect(orderStatusOf(10)).toBe('partial');
    expect(orderStatusOf(12)).toBe('partial');
    expect(orderStatusOf(11)).toBe('filled');
    expect(orderStatusOf(14)).toBe('canceled');
    expect(orderStatusOf(15)).toBe('canceled');
    expect(orderStatusOf(21)).toBe('rejected');
    expect(orderStatusOf(22)).toBe('expired');
    expect(orderStatusOf(23)).toBe('canceled');
    expect(orderStatusOf(4)).toBe('unknown');
    expect(orderStatusOf(24)).toBe('unknown');
    expect(orderStatusOf(999)).toBe('unknown');
  });

  it('累计成交量与成交额不会被误当成新增；Cancel+Part 也带累计成交量', () => {
    const order = {
      trdSide: 1, orderType: 1, orderStatus: 14, orderId: 42n, code: '00700', qty: 100,
      fillQty: 30, fillAvgPrice: 12.5,
    } satisfies FutuOrder;
    expect(orderStatusViewOf(order)).toEqual({
      status: 'canceled', filledQty: 30, filledNotional: 375, venueOrderId: '42',
    });
  });

  it('账户卡 token 往返', () => {
    expect(futuAccountMarketToken(1, 123n)).toBe('hk-123');
    expect(parseFutuAccountMarketToken('hk-123')).toEqual({ accId: 123n, trdMarket: 1 });
    expect(parseFutuAccountMarketToken('cn-9')).toEqual({ accId: 9n, trdMarket: 3 });
    expect(parseFutuAccountMarketToken('stock')).toBeUndefined();
  });
});
