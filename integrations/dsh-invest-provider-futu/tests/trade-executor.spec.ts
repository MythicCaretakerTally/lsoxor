// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { OrderIntent, RestingOrder, TradingAccount } from 'dsh-invest';
import { responseFrame } from '../src/host/frame.ts';
import { Writer, bytesField, doubleField, fieldsOf, numberField, uint64Field, type Field } from '../src/host/proto.ts';
import { createFutuExecutor, FUTU_MODIFY_OP, openOrderRowOf } from '../src/host/trade.ts';
import { errorResponse, fakeOpenD, okS2C, type FakeSocket } from './fake-opend.ts';

const ACCOUNT_HK: TradingAccount = {
  id: 'acct-hk', label: 'Futu HK', executorId: 'testnet:futu:stock', mode: 'testnet',
  defaultRiskRuleId: 'full-access', market: 'hk-12345', createdAt: 0, updatedAt: 0,
};

function intentOf(over: Partial<OrderIntent> = {}): OrderIntent {
  return {
    clientOrderId: 'coid_test_1', executorSessionId: 'es_1', accountId: ACCOUNT_HK.id,
    instrument: { venue: 'futu', ticker: '700.HK', market: 'stock' },
    side: 'buy', qty: 100, basis: 'test', type: 'limit', limitPrice: 300.5,
    ...over,
  } as OrderIntent;
}

function restOf(over: Partial<RestingOrder> = {}): RestingOrder {
  return {
    resting: true, clientOrderId: 'coid_test_1', accountId: ACCOUNT_HK.id,
    instrument: { venue: 'futu', ticker: '700.HK', market: 'stock' },
    side: 'buy', type: 'limit', qty: 100, price: 300.5, filledQty: 0,
    venueOrderId: '9007199254740993', createdAt: 0, ...over,
  };
}

function trdHeader(env = 0, acc = 12345n, market = 1): Uint8Array {
  return new Writer().int(1, env).int(2, acc).int(3, market).finish();
}

function accList(accounts: readonly { env: number; acc: bigint; markets: readonly number[] }[]): Uint8Array {
  const s2c = new Writer();
  for (const account of accounts) {
    const w = new Writer().int(1, account.env).int(2, account.acc);
    for (const market of account.markets) w.int(3, market);
    s2c.bytes(1, w.finish());
  }
  return new Writer().int(1, 0).bytes(4, s2c.finish()).finish();
}

function orderBytes(over: Partial<{
  side: number; type: number; status: number; id: bigint; code: string; qty: number;
  price: number; fillQty: number; fillAvgPrice: number; secMarket: number;
  remark: string; updateTimestamp: number; createTimestamp: number; auxPrice: number;
}> = {}): Uint8Array {
  const w = new Writer()
    .int(1, over.side ?? 1)
    .int(2, over.type ?? 1)
    .int(3, over.status ?? 5)
    .int(4, over.id ?? 9007199254740993n)
    .string(5, 'ex')
    .string(6, over.code ?? '00700')
    .string(7, 'Tencent')
    .double(8, over.qty ?? 100);
  if (over.price !== undefined) w.double(9, over.price);
  w.string(10, '2026-01-01 09:30:00').string(11, '2026-01-01 09:30:01');
  if (over.fillQty !== undefined) w.double(12, over.fillQty);
  if (over.fillAvgPrice !== undefined) w.double(13, over.fillAvgPrice);
  if (over.secMarket !== undefined) w.int(15, over.secMarket);
  if (over.createTimestamp !== undefined) w.double(16, over.createTimestamp);
  if (over.updateTimestamp !== undefined) w.double(17, over.updateTimestamp);
  if (over.remark !== undefined) w.string(18, over.remark);
  if (over.auxPrice !== undefined) w.double(21, over.auxPrice);
  return w.finish();
}

function orderList(orders: readonly Uint8Array[], header = trdHeader()): Uint8Array {
  const s2c = new Writer().bytes(1, header);
  for (const order of orders) s2c.bytes(2, order);
  return new Writer().int(1, 0).bytes(4, s2c.finish()).finish();
}

function fundsBody(over: {
  totalAssets?: number; cash?: number; currency?: number;
  cashInfos?: readonly { currency: number; cash: number }[];
  power?: number; frozenCash?: number; availableFunds?: number; unrealizedPL?: number; realizedPL?: number;
} = {}): Uint8Array {
  const funds = new Writer()
    .double(1, over.power ?? 900)
    .double(2, over.totalAssets ?? 150000)
    .double(3, over.cash ?? 120000)
    .double(4, 30000);
  if (over.frozenCash !== undefined) funds.double(5, over.frozenCash);
  if (over.availableFunds !== undefined) funds.double(9, over.availableFunds);
  if (over.unrealizedPL !== undefined) funds.double(10, over.unrealizedPL);
  if (over.realizedPL !== undefined) funds.double(11, over.realizedPL);
  if (over.currency !== undefined) funds.int(8, over.currency);
  for (const info of over.cashInfos ?? []) {
    funds.bytes(15, new Writer().int(1, info.currency).double(2, info.cash).finish());
  }
  return new Writer().int(1, 0).bytes(4, new Writer().bytes(1, trdHeader()).bytes(2, funds.finish()).finish()).finish();
}

function positionBytes(over: Partial<{
  code: string; qty: number; canSell: number; price: number; val: number;
  secMarket: number; averageCostPrice: number; dilutedCostPrice: number; costPrice: number; tdBuyQty: number;
  positionSide: number;
}> = {}): Uint8Array {
  const w = new Writer()
    .int(1, 1)
    .int(2, over.positionSide ?? 0)
    .string(3, over.code ?? '00700')
    .string(4, 'Tencent')
    .double(5, over.qty ?? 100)
    .double(6, over.canSell ?? 80)
    .double(7, over.price ?? 310.5)
    .double(9, over.val ?? 31050);
  if (over.secMarket !== undefined) w.int(12, over.secMarket);
  if (over.costPrice !== undefined) w.double(8, over.costPrice);
  if (over.tdBuyQty !== undefined) w.double(24, over.tdBuyQty);
  if (over.dilutedCostPrice !== undefined) w.double(32, over.dilutedCostPrice);
  if (over.averageCostPrice !== undefined) w.double(33, over.averageCostPrice);
  return w.finish();
}

function positionsBody(rows: readonly Uint8Array[]): Uint8Array {
  const s2c = new Writer().bytes(1, trdHeader());
  for (const row of rows) s2c.bytes(2, row);
  return new Writer().int(1, 0).bytes(4, s2c.finish()).finish();
}

function pushBody(innerField: number, inner: Uint8Array): Uint8Array {
  return new Writer().int(1, 0).bytes(4, new Writer().bytes(1, trdHeader()).bytes(innerField, inner).finish()).finish();
}

function testExecutor(opener: (url: string) => Promise<import('dsh-invest').SocketLike>, now = 1_700_000_000_000) {
  return createFutuExecutor({
    id: 'testnet:futu:stock', mode: 'testnet', openWebSocket: opener, now: () => now, clientId: 'test',
    watchBackoff: { baseMs: 5, maxMs: 20 }, requestTimeoutMs: 2_000,
  });
}

function fakeTradeServer(options: Parameters<typeof fakeOpenD>[0]) {
  return fakeOpenD({
    ...options,
    onSend(cmd, fields, socket) {
      options.onSend(cmd, fields, socket);
      if (socket.answered) return;
      if (cmd === 2201) socket.push(responseFrame({ cmd, body: orderList([], bytesField(fields, 1)!) }));
      if (cmd === 3203) {
        const basic = new Writer().bytes(1, bytesField(fields, 1)!).int(2, 3).int(3, 0).int(5, 100).double(6, 0.01)
          .double(12, 300.5).double(17, 1_700_000_000).finish();
        socket.push(responseFrame({ cmd, body: okS2C((out) => out.bytes(1, new Writer().bytes(1, basic).finish())) }));
      }
      if (cmd === 2111) socket.push(responseFrame({ cmd, body: okS2C((out) =>
        out.bytes(1, bytesField(fields, 1)!).bytes(2, new Writer().double(1, 200).double(3, 100).finish())) }));
      if (cmd === 2001) {
        socket.push(responseFrame({ cmd, body: accList([{ env: 0, acc: 12345n, markets: [1] }]) }));
      }
    },
  });
}

const waitFor = async (cond: () => boolean, timeout = 1_000): Promise<void> => {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeout) throw new Error('waitFor timeout');
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
};

describe('Futu 原生执行器：下单', () => {
  it('place 返回 resting（filledQty=0），C2S 带 connID/serialNo 与正确 header', async () => {
    let c2s: readonly Field[] | undefined;
    const server = fakeTradeServer({
      connId: 777n,
      onSend(cmd, fields, socket) {
        if (cmd !== 2202) return;
        c2s = fields;
        const s2c = new Writer().bytes(1, trdHeader(0, 12345n, 1)).int(2, 9007199254740993n).finish();
        socket.push(responseFrame({ cmd, body: new Writer().int(1, 0).bytes(4, s2c).finish() }));
      },
    });
    const executor = testExecutor(server.opener);
    const result = await executor.place(intentOf(), ACCOUNT_HK) as RestingOrder;
    expect(result.resting).toBe(true);
    expect(result.filledQty).toBe(0);
    expect(result.venueOrderId).toBe('9007199254740993');
    expect(result.price).toBe(300.5);
    expect(result.entryType).toBe('limit');
    expect(result.createdAt).toBe(1_700_000_000_000);
    expect(server.sockets[0]!.sent.map((one) => one.cmd)).toEqual([1001, 2001, 2201, 3203, 2111, 2202]);

    const fields = c2s!;
    const packet = fieldsOf(bytesField(fields, 1)!);
    expect(uint64Field(packet, 1)).toBe(777n);
    expect(numberField(packet, 2)).toBe(1);
    const header = fieldsOf(bytesField(fields, 2)!);
    expect(numberField(header, 1)).toBe(0);
    expect(uint64Field(header, 2)).toBe(12345n);
    expect(numberField(header, 3)).toBe(1);
    expect(numberField(fields, 3)).toBe(1);
    expect(numberField(fields, 4)).toBe(1);
    expect(new TextDecoder().decode(bytesField(fields, 5)!)).toBe('00700');
    expect(numberField(fields, 10)).toBe(1);
    expect(new TextDecoder().decode(bytesField(fields, 11)!)).toBe('coid_test_1');
    expect(numberField(fields, 12)).toBe(0);
  });

  it('止损限价单带 auxPrice；追踪止损写 Ratio 百分比', async () => {
    const captured: (readonly Field[])[] = [];
    const server = fakeTradeServer({
      onSend(cmd, fields, socket) {
        if (cmd === 2001) socket.push(responseFrame({ cmd, body: accList([{ env: 1, acc: 12345n, markets: [1] }]) }));
        if (cmd !== 2202) return;
        captured.push(fields);
        const s2c = new Writer().bytes(1, trdHeader(1)).int(2, 11n).finish();
        socket.push(responseFrame({ cmd, body: new Writer().int(1, 0).bytes(4, s2c).finish() }));
      },
    });
    const account = { ...ACCOUNT_HK, mode: 'live' as const, executorId: 'live:futu:stock' };
    const executor = createFutuExecutor({ id: account.executorId, mode: 'live', openWebSocket: server.opener, now: () => 1_700_000_000_000 });
    await executor.place(intentOf({ clientOrderId: 'c1', stopPrice: 290, stopKind: 'stop' }), account);
    const stop = captured[0]!;
    expect(numberField(stop, 4)).toBe(11);
    expect(doubleField(stop, 14)).toBe(290);
    await executor.place(intentOf({ clientOrderId: 'c2', type: 'market', referencePrice: 300.5, trailingStop: { percent: 5 } }), account);
    const trail = captured[1]!;
    expect(numberField(trail, 4)).toBe(14);
    expect(numberField(trail, 15)).toBe(1);
    expect(doubleField(trail, 16)).toBe(5);
  });

  it('reduceOnly / postOnly / FOK 明确拒绝，不发单', async () => {
    const server = fakeTradeServer({ onSend() { /* 不应发单 */ } });
    const executor = testExecutor(server.opener);
    await expect(executor.place(intentOf({ reduceOnly: true }), ACCOUNT_HK)).rejects.toMatchObject({ code: 'rejected' });
    await expect(executor.place(intentOf({ postOnly: true }), ACCOUNT_HK)).rejects.toMatchObject({ code: 'rejected' });
    await expect(executor.place(intentOf({ timeInForce: 'FOK' }), ACCOUNT_HK)).rejects.toMatchObject({ code: 'rejected' });
    expect(server.sockets).toHaveLength(0);
  });

  it('账户卡 token 与 ticker 市场不匹配时拒绝（not-covered）', async () => {
    const server = fakeTradeServer({ onSend() { throw new Error('不应发单'); } });
    const executor = testExecutor(server.opener);
    await expect(executor.place(intentOf({ instrument: { venue: 'futu', ticker: 'AAPL.US', market: 'stock' } }), ACCOUNT_HK))
      .rejects.toMatchObject({ code: 'not-covered' });
  });

  it('没有 token 的手工账户按 Trd_GetAccList 自动选账户', async () => {
    let placedHeader: readonly Field[] | undefined;
    const server = fakeTradeServer({
      onSend(cmd, fields, socket) {
        if (cmd === 2001) {
          socket.push(responseFrame({ cmd, body: accList([
            { env: 1, acc: 111n, markets: [1] },
            { env: 1, acc: 222n, markets: [2] },
          ]) }));
          return;
        }
        if (cmd === 2202) {
          placedHeader = fieldsOf(bytesField(fields, 2)!);
          const s2c = new Writer().bytes(1, trdHeader(1, 222n, 2)).int(2, 99n).finish();
          socket.push(responseFrame({ cmd, body: new Writer().int(1, 0).bytes(4, s2c).finish() }));
        }
      },
    });
    const executor = createFutuExecutor({ id: 'live:futu:stock', mode: 'live', openWebSocket: server.opener });
    const manual: TradingAccount = {
      id: 'manual', label: 'Futu live', executorId: 'live:futu:stock', mode: 'live',
      defaultRiskRuleId: 'full-access', createdAt: 0, updatedAt: 0,
    };
    const result = await executor.place(intentOf({
      instrument: { venue: 'futu', ticker: 'AAPL.US', market: 'stock' },
      accountId: 'manual',
    }), manual) as RestingOrder;
    expect(result.venueOrderId).toBe('99');
    expect(numberField(placedHeader!, 1)).toBe(1);
    expect(uint64Field(placedHeader!, 2)).toBe(222n);
    expect(numberField(placedHeader!, 3)).toBe(2);
    expect(server.sockets[0]!.sent.map((one) => one.cmd)).toEqual([1001, 2001, 2201, 3203, 2111, 2202]);
  });

  it('凭据里的 accId 可选中多账户里的指定账户', async () => {
    let placedHeader: readonly Field[] | undefined;
    const server = fakeTradeServer({
      onSend(cmd, fields, socket) {
        if (cmd === 2001) {
          socket.push(responseFrame({ cmd, body: accList([
            { env: 0, acc: 111n, markets: [1] },
            { env: 0, acc: 222n, markets: [2] },
          ]) }));
          return;
        }
        if (cmd === 2202) {
          placedHeader = fieldsOf(bytesField(fields, 2)!);
          const s2c = new Writer().bytes(1, trdHeader(0, 222n, 2)).int(2, 5n).finish();
          socket.push(responseFrame({ cmd, body: new Writer().int(1, 0).bytes(4, s2c).finish() }));
        }
      },
    });
    const credentials = {
      read: async () => ({ accId: '222' }),
      write: async () => undefined,
      remove: async () => undefined,
    };
    const executor = createFutuExecutor({
      id: 'testnet:futu:stock', mode: 'testnet', openWebSocket: server.opener, credentials,
    });
    const manual: TradingAccount = {
      id: 'manual', label: 'Futu', executorId: 'testnet:futu:stock', mode: 'testnet',
      defaultRiskRuleId: 'full-access', createdAt: 0, updatedAt: 0,
    };
    await executor.place(intentOf({ accountId: 'manual', instrument: { venue: 'futu', ticker: 'AAPL.US', market: 'stock' } }), manual);
    expect(uint64Field(placedHeader!, 2)).toBe(222n);
    expect(numberField(placedHeader!, 3)).toBe(2);
  });

  it('解锁错误是 unauthorized，不是 rejected', async () => {
    const server = fakeTradeServer({
      onSend(cmd, _fields, socket) {
        if (cmd === 2202) socket.push(responseFrame({ cmd, body: errorResponse(-1, '请先解锁交易') }));
      },
    });
    const executor = testExecutor(server.opener);
    await expect(executor.place(intentOf(), ACCOUNT_HK)).rejects.toMatchObject({ code: 'unauthorized' });
  });

  it('没有可用账户时自动选择失败（unauthorized），不会凭空下单', async () => {
    const server = fakeTradeServer({
      onSend(cmd, _fields, socket) {
        if (cmd === 2001) socket.push(responseFrame({ cmd, body: accList([]) }));
      },
    });
    const executor = testExecutor(server.opener);
    const manual: TradingAccount = {
      id: 'manual', label: 'Futu', executorId: 'testnet:futu:stock', mode: 'testnet',
      defaultRiskRuleId: 'full-access', createdAt: 0, updatedAt: 0,
    };
    await expect(executor.place(intentOf({ accountId: 'manual' }), manual)).rejects.toMatchObject({ code: 'unauthorized' });
    expect(server.sockets[0]!.sent.some((one) => one.cmd === 2202)).toBe(false);
  });
});

describe('Futu 原生执行器：查询 / 快照 / 撤单', () => {
  it('orderStatus 返回累计部分成交（fillAvgPrice × fillQty）', async () => {
    const server = fakeTradeServer({
      onSend(cmd, _fields, socket) {
        if (cmd === 2201) {
          socket.push(responseFrame({ cmd, body: orderList([
            orderBytes({ status: 10, fillQty: 50, fillAvgPrice: 301.2, price: 300.5, remark: 'coid_test_1', secMarket: 1 }),
          ]) }));
        }
      },
    });
    const executor = testExecutor(server.opener);
    const view = await executor.orderStatus!(ACCOUNT_HK, restOf());
    expect(view.status).toBe('partial');
    expect(view.filledQty).toBe(50);
    expect(view.filledNotional).toBeCloseTo(15060);
    expect(view.venueOrderId).toBe('9007199254740993');
  });

  it('当天查不到时查历史订单，并按 remark 找到终态', async () => {
    const server = fakeTradeServer({
      onSend(cmd, fields, socket) {
        if (cmd === 2201) {
          socket.push(responseFrame({ cmd, body: orderList([]) }));
          return;
        }
        if (cmd === 2221) {
          const filter = fieldsOf(bytesField(fields, 2)!);
          expect(new TextDecoder().decode(bytesField(filter, 3)!)).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
          expect(bytesField(filter, 4)).toBeDefined();
          socket.push(responseFrame({ cmd, body: orderList([
            orderBytes({ status: 11, fillQty: 100, fillAvgPrice: 301.2, remark: 'coid_test_1' }),
          ]) }));
        }
      },
    });
    const executor = testExecutor(server.opener);
    const view = await executor.orderStatus!(ACCOUNT_HK, restOf());
    expect(view.status).toBe('filled');
    expect(view.filledQty).toBe(100);
    expect(view.filledNotional).toBeCloseTo(30120);
    expect(server.sockets[0]!.sent.map((one) => one.cmd)).toEqual([1001, 2001, 2201, 2221]);
  });

  it('openOrders 只回未终态行，同时带 clientOrderId 与 id', async () => {
    const server = fakeTradeServer({
      onSend(cmd, _fields, socket) {
        if (cmd !== 2201) return;
        socket.push(responseFrame({ cmd, body: orderList([
          orderBytes({ id: 1n, status: 5, remark: 'open-1', price: 10 }),
          orderBytes({ id: 2n, status: 10, fillQty: 20, remark: 'partial-2', price: 11 }),
          orderBytes({ id: 3n, status: 11, fillQty: 100, remark: 'filled-3', price: 12 }),
          orderBytes({ id: 4n, status: 15, remark: 'cancelled-4', price: 13 }),
        ]) }));
      },
    });
    const executor = testExecutor(server.opener);
    const rows = await executor.openOrders!(ACCOUNT_HK) as Record<string, unknown>[];
    expect(rows.map((one) => one['clientOrderId'])).toEqual(['open-1', 'partial-2']);
    expect(rows.map((one) => one['id'])).toEqual(['1', '2']);
    expect(rows[0]!['status']).toBe('open');
    expect(rows[1]!['status']).toBe('partial');
    expect(rows[1]!['filledQty']).toBe(20);
    expect(rows[0]!['instrument']).toEqual({ venue: 'futu', ticker: '00700.HK', market: 'stock' });
    const unnamed = openOrderRowOf({
      trdSide: 1, orderType: 1, orderStatus: 5, orderId: 77n, code: '00700', qty: 100, fillQty: 0,
    }, 1)!;
    expect(unnamed['clientOrderId']).toBe('77');
    expect(unnamed['id']).toBe('77');
  });

  it('snapshot 映射资金与持仓（多币种取主币种，不跨币种求和）', async () => {
    const server = fakeTradeServer({
      onSend(cmd, _fields, socket) {
        if (cmd === 2101) {
          socket.push(responseFrame({ cmd, body: fundsBody({
            currency: 1, cash: 120000, totalAssets: 150000,
            cashInfos: [{ currency: 1, cash: 120000 }, { currency: 2, cash: 5000 }],
            power: 180000, frozenCash: 2500, availableFunds: 98000, unrealizedPL: 1200, realizedPL: -300,
          }) }));
        }
        if (cmd === 2102) {
          socket.push(responseFrame({ cmd, body: positionsBody([
            positionBytes({ code: '00700', qty: 100, canSell: 80, price: 310.5, val: 31050, secMarket: 1, averageCostPrice: 280.25, dilutedCostPrice: 270.5, tdBuyQty: 20 }),
            positionBytes({ code: 'AAPL', qty: 5, canSell: 5, price: 180, val: 900, secMarket: 2, dilutedCostPrice: 170 }),
            positionBytes({ code: 'TSLA', qty: 10, canSell: 10, price: 300, val: 3000, secMarket: 2, averageCostPrice: 320, positionSide: 1 }),
          ]) }));
        }
      },
    });
    const executor = testExecutor(server.opener);
    const snapshot = await executor.snapshot!(ACCOUNT_HK);
    expect(snapshot.cash).toBe(120000);
    expect(snapshot.equity).toBe(150000);
    expect(snapshot.availableCash).toBe(98000);
    expect(snapshot.buyingPower).toBe(180000);
    expect(snapshot.frozenCash).toBe(2500);
    expect(snapshot.unrealizedPnl).toBe(1200);
    expect(snapshot.realizedPnl).toBe(-300);
    // 富途没给的字段保持 undefined，不写成 0。
    expect(snapshot.margin).toBeUndefined();
    expect(snapshot.positions).toHaveLength(3);
    const first = snapshot.positions[0]!;
    expect(first.instrument).toEqual({ venue: 'futu', ticker: '00700.HK', market: 'stock' });
    expect(first.qty).toBe(100);
    expect(first.avgPrice).toBe(280.25);
    expect(first.markPrice).toBe(310.5);
    expect(first.notional).toBe(31050);
    expect(first.sellableQty).toBe(80);
    expect(first.todayQty).toBe(20);
    const second = snapshot.positions[1]!;
    expect(second.avgPrice).toBe(170);
    expect(second.instrument.ticker).toBe('AAPL.US');
    const third = snapshot.positions[2]!;
    expect(third.instrument.ticker).toBe('TSLA.US');
    expect(third.qty).toBe(-10);
    expect(third.avgPrice).toBe(320);
    expect(third.markPrice).toBe(300);
    expect(third.notional).toBe(3000);
  });

  it('资金读取失败会抛错，绝不返回空账户', async () => {
    const server = fakeTradeServer({
      onSend(cmd, _fields, socket) {
        if (cmd === 2101) socket.push(responseFrame({ cmd, body: errorResponse(-1, '查询资金失败') }));
      },
    });
    const executor = testExecutor(server.opener);
    await expect(executor.snapshot!(ACCOUNT_HK)).rejects.toMatchObject({ code: 'venue-error' });
  });

  it('资金响应缺少 s2c 视为畸形，抛错', async () => {
    const server = fakeTradeServer({
      onSend(cmd, _fields, socket) {
        if (cmd === 2101) socket.push(responseFrame({ cmd, body: new Writer().int(1, 0).finish() }));
        if (cmd === 2102) socket.push(responseFrame({ cmd, body: positionsBody([]) }));
      },
    });
    const executor = testExecutor(server.opener);
    await expect(executor.snapshot!(ACCOUNT_HK)).rejects.toThrow(/s2c/);
  });

  it('cancel 用 orderID 发 ModifyOrder(Cancel)，PacketID 同样带 connID', async () => {
    let modify: readonly Field[] | undefined;
    const server = fakeTradeServer({
      onSend(cmd, fields, socket) {
        if (cmd === 2201) {
          socket.push(responseFrame({ cmd, body: orderList([
            orderBytes({ id: 9007199254740993n, status: 5, remark: 'coid_test_1' }),
          ]) }));
        }
        if (cmd === 2205) {
          modify = fields;
          const s2c = new Writer().bytes(1, trdHeader()).int(2, 9007199254740993n).finish();
          socket.push(responseFrame({ cmd, body: new Writer().int(1, 0).bytes(4, s2c).finish() }));
        }
      },
    });
    const executor = testExecutor(server.opener);
    expect(await executor.cancel!(ACCOUNT_HK, 'coid_test_1')).toBe(true);
    const fields = modify!;
    const packet = fieldsOf(bytesField(fields, 1)!);
    expect(uint64Field(packet, 1)).toBe(77n);
    expect(numberField(packet, 2)).toBe(1);
    expect(uint64Field(fields, 3)).toBe(9007199254740993n);
    expect(numberField(fields, 4)).toBe(2);
  });

  it('已终态的订单 cancel 返回 false，不再发 ModifyOrder', async () => {
    const server = fakeTradeServer({
      onSend(cmd, _fields, socket) {
        if (cmd === 2201) {
          socket.push(responseFrame({ cmd, body: orderList([
            orderBytes({ id: 7n, status: 11, fillQty: 100, remark: 'cid-filled' }),
          ]) }));
        }
      },
    });
    const executor = testExecutor(server.opener);
    expect(await executor.cancel!(ACCOUNT_HK, 'cid-filled')).toBe(false);
    expect(server.sockets[0]!.sent.some((one) => one.cmd === 2205)).toBe(false);
  });

  it('上游拒撤后重查为终态则返回 false', async () => {
    let listCalls = 0;
    const server = fakeTradeServer({
      onSend(cmd, _fields, socket) {
        if (cmd === 2201) {
          listCalls += 1;
          const status = listCalls === 1 ? 5 : 11;
          socket.push(responseFrame({ cmd, body: orderList([
            orderBytes({ id: 8n, status, fillQty: status === 11 ? 100 : 0, remark: 'cid-x' }),
          ]) }));
        }
        if (cmd === 2205) socket.push(responseFrame({ cmd, body: errorResponse(-1, '订单已成交') }));
      },
    });
    const executor = testExecutor(server.opener);
    expect(await executor.cancel!(ACCOUNT_HK, 'cid-x')).toBe(false);
    expect(server.sockets[0]!.sent.map((one) => one.cmd)).toEqual([1001, 2001, 2201, 2205, 2201]);
  });
});

describe('Futu 原生执行器：probe / watch', () => {
  it('拒绝跨模式、账户错配和停用账户，不发送交易请求', async () => {
    const server = fakeOpenD({
      onSend(cmd, _fields, socket) {
        if (cmd !== 2001) throw new Error('unexpected command');
        const disabled = new Writer().int(1, 0).int(2, 12345n).int(3, 1).int(9, 1).finish();
        socket.push(responseFrame({ cmd, body: new Writer().int(1, 0).bytes(4, new Writer().bytes(1, disabled).finish()).finish() }));
      },
    });
    const executor = testExecutor(server.opener);
    await expect(executor.place(intentOf(), { ...ACCOUNT_HK, mode: 'live' })).rejects.toMatchObject({ code: 'unauthorized' });
    await expect(executor.place(intentOf({ accountId: 'other' }), ACCOUNT_HK)).rejects.toMatchObject({ code: 'unauthorized' });
    expect(server.sockets).toHaveLength(0);
    await expect(executor.place(intentOf(), ACCOUNT_HK)).rejects.toMatchObject({ code: 'unauthorized' });
    expect(server.sockets[0]!.sent.map((request) => request.cmd)).toEqual([1001, 2001]);
  });

  it('probe 只读 Trd_GetAccList', async () => {
    const server = fakeTradeServer({
      onSend(cmd, _fields, socket) {
        if (cmd === 2001) {
          socket.push(responseFrame({ cmd, body: accList([{ env: 0, acc: 12345n, markets: [1] }]) }));
        }
      },
    });
    const executor = testExecutor(server.opener);
    expect(await executor.probe!(ACCOUNT_HK)).toMatchObject({ state: 'connected' });
    expect(server.sockets[0]!.sent.map((one) => one.cmd)).toEqual([1001, 2001]);
  });

  it('probe：解锁/权限错误 → unauthorized；连不上 → unreachable', async () => {
    const locked = fakeTradeServer({
      onSend(cmd, _fields, socket) {
        if (cmd === 2001) socket.push(responseFrame({ cmd, body: errorResponse(-1, '请先解锁交易') }));
      },
    });
    expect(await testExecutor(locked.opener).probe!(ACCOUNT_HK)).toMatchObject({ state: 'unauthorized' });
    const down = fakeTradeServer({ onSend() {}, failOpen: new Error('ECONNREFUSED') });
    expect(await testExecutor(down.opener).probe!(ACCOUNT_HK)).toMatchObject({ state: 'unreachable' });
    const noAccounts = fakeTradeServer({
      onSend(cmd, _fields, socket) {
        if (cmd === 2001) socket.push(responseFrame({ cmd, body: accList([]) }));
      },
    });
    expect(await testExecutor(noAccounts.opener).probe!(ACCOUNT_HK)).toMatchObject({ state: 'unauthorized' });
  });

  it('reconcile 复用 probe：connected 时 ok，未授权时说明原因', async () => {
    const ready = fakeTradeServer({
      onSend(cmd, _fields, socket) {
        if (cmd === 2001) socket.push(responseFrame({ cmd, body: accList([{ env: 0, acc: 12345n, markets: [1] }]) }));
      },
    });
    expect(await testExecutor(ready.opener).reconcile!(ACCOUNT_HK)).toEqual({ ok: true });
    const locked = fakeTradeServer({
      onSend(cmd, _fields, socket) {
        if (cmd === 2001) socket.push(responseFrame({ cmd, body: errorResponse(-1, '请先解锁交易') }));
      },
    });
    expect(await testExecutor(locked.opener).reconcile!(ACCOUNT_HK)).toMatchObject({ ok: false });
  });

  it('watch 先分发 2208 推送再处理 2008 响应，断线退避重连并重订阅，退订清理', async () => {
    const events: { kind: string; at: number; clientOrderId?: string }[] = [];
    let subRequests = 0;
    let socketsCreated = 0;
    const server = fakeTradeServer({
      connId: 5n,
      onSend(cmd, fields, socket) {
        if (cmd !== 2008) return;
        subRequests += 1;
        expect(uint64Field(fields, 1)).toBe(12345n);
        const order = orderBytes({
          status: 5, id: 555n, remark: 'cid-watch', updateTimestamp: 1_700_000_001,
        });
        const wrongAccount = new Writer().bytes(1, trdHeader(1)).bytes(2, order).finish();
        socket.push(responseFrame({ cmd: 2208, body: new Writer().int(1, 0).bytes(4, wrongAccount).finish() }));
        // 推送先于 SubAccPush 的响应。
        socket.push(responseFrame({ cmd: 2208, body: pushBody(2, order) }));
        socket.push(responseFrame({ cmd: 2008, body: new Writer().int(1, 0).finish() }));
        if (subRequests === 1) setTimeout(() => socket.kill(), 8);
      },
    });
    const wrappedOpener = async (url: string) => {
      const socket = await server.opener(url) as FakeSocket;
      socketsCreated += 1;
      return socket;
    };
    const executor = testExecutor(wrappedOpener);
    const unsub = executor.watch!(ACCOUNT_HK, (event) => { events.push(event); });
    try {
      await waitFor(() => events.length >= 1);
      expect(events[0]).toMatchObject({ kind: 'order', clientOrderId: 'cid-watch' });
      expect(events[0]!.at).toBe(1_700_000_001_000);

      // 断线后重连并重新 Trd_SubAccPush。
      await waitFor(() => socketsCreated >= 2 && subRequests >= 2, 2_000);
      const second = server.sockets[1]!;
      expect(second.sent.some((one) => one.cmd === 2008)).toBe(true);

      await waitFor(() => events.some((event) => event.kind === 'account'));
      expect(events.filter((event) => event.kind === 'order')).toHaveLength(1);
      // 成交推送用 orderID 找回 clientOrderId。
      const fill = new Writer()
        .int(1, 1).int(2, 6001n).string(3, 'exfill').int(4, 555n).string(5, 'ex').string(6, '00700')
        .string(7, 'Tencent').double(8, 100).double(9, 300).string(10, '2026-01-01 09:30:00')
        .double(14, 1_700_000_002).finish();
      second.push(responseFrame({ cmd: 2218, body: pushBody(2, fill) }));
      await waitFor(() => events.some((event) => event.at === 1_700_000_002_000));
      expect(events.find((event) => event.at === 1_700_000_002_000)).toMatchObject({
        kind: 'order', clientOrderId: 'cid-watch',
      });
    } finally {
      unsub();
    }
    const socketsAtUnsub = socketsCreated;
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(socketsCreated).toBe(socketsAtUnsub);
  });

  it('连接断开时进行中的交易请求失败，不静默成功', async () => {
    const server = fakeTradeServer({
      onSend(cmd, _fields, socket) {
        if (cmd === 2101) socket.kill('连接中断');
      },
    });
    const executor = testExecutor(server.opener);
    await expect(executor.snapshot!(ACCOUNT_HK)).rejects.toMatchObject({ code: 'venue-error' });
  });
});

describe('Futu 下单表单与预演', () => {
  it('orderForm 按市场给出币种，并声明全部已支持的原生订单类型', async () => {
    const executor = testExecutor(async () => { throw new Error('orderForm 不应建连'); });
    const hk = await executor.orderForm!({ account: ACCOUNT_HK, ticker: '700.HK' });
    expect(hk?.currency).toBe('HKD');
    expect(hk?.entries.map((entry) => entry.type)).toEqual(['limit', 'market']);
    expect(hk?.quantity).toMatchObject({ unit: 'share', minQty: 1, step: 1 });
    expect(hk?.entries[0]?.fields).toEqual(['price']);
    const live = createFutuExecutor({ id: 'live:futu:stock', mode: 'live', openWebSocket: async () => { throw new Error('no network'); } });
    const us = await live.orderForm!({ account: { ...ACCOUNT_HK, mode: 'live', executorId: live.id, market: 'us-1' }, ticker: 'AAPL.US' });
    expect(us?.entries.map((entry) => entry.type)).toEqual([
      'limit', 'market', 'stop-limit', 'stop-market', 'take-profit-limit', 'take-profit-market', 'trailing-stop',
    ]);
    expect(us?.entries[0]?.sessions?.map((opt) => opt.value)).toEqual(['RTH', 'ETH']);
    expect((await live.orderForm!({ account: { ...ACCOUNT_HK, mode: 'live', executorId: live.id, market: 'hkcc-1' }, ticker: '600519.SH' }))
      ?.entries.map((entry) => entry.type)).toEqual(['limit']);
    expect((await executor.orderForm!({ account: { ...ACCOUNT_HK, market: 'us-1' }, ticker: 'AAPL.US' }))?.currency).toBe('USD');
    expect((await executor.orderForm!({ account: { ...ACCOUNT_HK, market: 'cn-1' }, ticker: '600519.SH' }))?.currency).toBe('CNY');
    await expect(executor.orderForm!({ account: ACCOUNT_HK, ticker: 'NOPE' })).rejects.toMatchObject({ code: 'not-covered' });
  });

  it('previewOrder 独立计算名义并报告不支持的下单语义', async () => {
    const executor = testExecutor(async () => { throw new Error('previewOrder 不应建连'); });
    expect(await executor.previewOrder!(intentOf({ qty: 3, limitPrice: 0.1 + 0.2 }), ACCOUNT_HK)).toMatchObject({ price: 0.3, notional: 0.9 });
    const good = await executor.previewOrder!(intentOf({ qty: 3, limitPrice: 12.5 }), ACCOUNT_HK);
    expect(good).toMatchObject({ qty: 3, price: 12.5, notional: 37.5 });
    expect(good?.issues).toBeUndefined();
    const bad = await executor.previewOrder!(intentOf({
      postOnly: true, reduceOnly: true, timeInForce: 'FOK',
    } as Partial<OrderIntent>), ACCOUNT_HK);
    expect(bad?.issues?.join(' ')).toContain('post-only');
    expect(bad?.issues?.join(' ')).toContain('reduce-only');
    expect(bad?.issues?.join(' ')).toContain('FOK');
  });
});

describe('Futu 原生改单', () => {
  it('ModifyOrder(Normal) 带 qty/price 与 PacketID，随后查今日订单取回新状态', async () => {
    let modify: readonly Field[] | undefined;
    const server = fakeTradeServer({
      onSend(cmd, fields, socket) {
        if (cmd === 2201) {
          socket.push(responseFrame({ cmd, body: orderList([
            orderBytes({ id: 9007199254740993n, status: 5, remark: 'coid_test_1', qty: modify ? 200 : 100, price: modify ? 301.5 : 300.5 }),
          ]) }));
        }
        if (cmd === 2205) {
          modify = fields;
          const s2c = new Writer().bytes(1, trdHeader()).int(2, 9007199254740993n).finish();
          socket.push(responseFrame({ cmd, body: new Writer().int(1, 0).bytes(4, s2c).finish() }));
        }
      },
    });
    const executor = testExecutor(server.opener);
    const view = await executor.modify!(ACCOUNT_HK, restOf(), { qty: 200, price: 301.5 });
    const fields = modify!;
    expect(numberField(fields, 4)).toBe(FUTU_MODIFY_OP.Normal);
    expect(uint64Field(fields, 3)).toBe(9007199254740993n);
    expect(doubleField(fields, 8)).toBeCloseTo(200, 10);
    expect(doubleField(fields, 9)).toBeCloseTo(301.5, 10);
    expect(uint64Field(fieldsOf(bytesField(fields, 1)!), 1)).toBe(77n);
    expect(view).toMatchObject({ venueOrderId: '9007199254740993', status: 'open', filledQty: 0 });
  });

  it('改单找不到订单 / 已终态时拒绝，不支持语义不发网络请求', async () => {
    const server = fakeTradeServer({
      onSend(cmd, _fields, socket) {
        if (cmd === 2201 || cmd === 2221) socket.push(responseFrame({ cmd, body: orderList([]) }));
      },
    });
    const executor = testExecutor(server.opener);
    await expect(executor.modify!(ACCOUNT_HK, restOf(), { price: 301 })).rejects.toMatchObject({ code: 'rejected' });
    await expect(executor.modify!(ACCOUNT_HK, restOf(), { postOnly: true })).rejects.toMatchObject({ code: 'not-covered' });
    await expect(executor.modify!(ACCOUNT_HK, restOf(), { timeInForce: 'GTC' })).rejects.toMatchObject({ code: 'not-covered' });
    expect(server.sockets[0]!.sent.some((one) => one.cmd === 2205)).toBe(false);
  });

  it('已成交订单的改单被拒（终态检查在发 ModifyOrder 之前）', async () => {
    const server = fakeTradeServer({
      onSend(cmd, _fields, socket) {
        if (cmd === 2201) {
          socket.push(responseFrame({ cmd, body: orderList([
            orderBytes({ id: 9007199254740993n, status: 11, remark: 'coid_test_1' }),
          ]) }));
        }
        if (cmd === 2221) socket.push(responseFrame({ cmd, body: orderList([]) }));
      },
    });
    const executor = testExecutor(server.opener);
    await expect(executor.modify!(ACCOUNT_HK, restOf(), { price: 301 })).rejects.toMatchObject({ code: 'rejected' });
    expect(server.sockets[0]!.sent.some((one) => one.cmd === 2205)).toBe(false);
  });
});

describe('OpenD 下单前只读校验与断线恢复', () => {
  it.each([
    [{ qty: 0.5 }, 'quantity'],
    [{ qty: 101 }, 'lot'],
    [{ qty: 300 }, 'insufficient-cash'],
    [{ qty: 200, side: 'sell' }, 'insufficient-sellable'],
    [{ limitPrice: 300.501 }, 'tick'],
    [{ limitPrice: 300.5001 }, 'price'],
    [{ stopPrice: 320 }, 'conditional'],
    [{ timeInForce: 'GTC' }, 'tif'],
    [{ timeInForce: 'IOC' }, 'tif'],
    [{ type: 'market', referencePrice: 1 }, 'reference'],
  ] as const)('拒绝 %j，不发单', async (over, issue) => {
    const server = fakeTradeServer({ onSend() {} });
    await expect(testExecutor(server.opener).place(intentOf(over), ACCOUNT_HK)).rejects.toThrow(issue);
    expect(server.sockets.flatMap((one) => one.sent).some((request) => request.cmd === 2202)).toBe(false);
  });

  it('写入断线、并发提交、重建执行器后按 remark 查重，均只写一次', async () => {
    let sent = 0;
    const server = fakeTradeServer({
      onSend(cmd, _fields, socket) {
        if (cmd === 2201 && sent > 0) {
          socket.push(responseFrame({ cmd, body: orderList([orderBytes({ remark: 'coid_test_1' })]) }));
        }
        if (cmd === 2202) {
          sent += 1;
          socket.kill();
        }
      },
    });
    const executor = testExecutor(server.opener);
    const attempts = await Promise.allSettled([executor.place(intentOf(), ACCOUNT_HK), executor.place(intentOf(), ACCOUNT_HK)]);
    expect(attempts).toMatchObject([{ status: 'rejected', reason: { code: 'unknown' } }, { status: 'rejected', reason: { code: 'unknown' } }]);
    await expect(testExecutor(server.opener).place(intentOf(), ACCOUNT_HK)).rejects.toMatchObject({ code: 'unknown' });
    expect(sent).toBe(1);
    expect(server.sockets.every((socket) => socket.closed)).toBe(true);
  });

  it('已知上游单号不能按重复的 remark 撤另一张单', async () => {
    const server = fakeTradeServer({
      onSend(cmd, _fields, socket) {
        if (cmd === 2201) socket.push(responseFrame({ cmd, body: orderList([
          orderBytes({ id: 12n, remark: 'same' }), orderBytes({ id: 13n, remark: 'same' }),
        ]) }));
      },
    });
    const executor = testExecutor(server.opener);
    await expect(executor.cancel!(ACCOUNT_HK, 'same')).rejects.toMatchObject({ code: 'unknown' });
    expect(await executor.cancel!(ACCOUNT_HK, 'same', '14')).toBe(false);
    expect(server.sockets.flatMap((one) => one.sent).some((request) => request.cmd === 2205)).toBe(false);
  });

  it.each([
    [0, 1, 'hk', '700.HK', '00700', 1, 1],
    [0, 2, 'us', 'AAPL.US', 'AAPL', 11, 2],
    [0, 3, 'cn', '600519.SH', '600519', 21, 31],
    [0, 3, 'cn', '000001.SZ', '000001', 22, 32],
    [1, 1, 'hk', '700.HK', '00700', 1, 1],
    [1, 2, 'us', 'AAPL.US', 'AAPL', 11, 2],
    [1, 4, 'hkcc', '600519.SH', '600519', 21, 31],
    [1, 4, 'hkcc', '000001.SZ', '000001', 22, 32],
  ] as const)('环境 %i 交易市场 %i %s %s 的限价买卖与委托路由', async (env, market, token, ticker, code, qot, sec) => {
    const mode = env === 1 ? 'live' as const : 'testnet' as const;
    const account = { ...ACCOUNT_HK, mode, executorId: mode + ':futu:stock', market: token + '-12345' };
    const server = fakeTradeServer({
      onSend(cmd, fields, socket) {
        if (cmd === 2001) socket.push(responseFrame({ cmd, body: accList([{ env, acc: 12345n, markets: [market] }]) }));
        if (cmd === 3203) expect(numberField(fieldsOf(bytesField(fields, 1)!), 1)).toBe(qot);
        if (cmd === 2202) {
          const side = numberField(fields, 3)!;
          socket.push(responseFrame({ cmd, body: okS2C((s2c) => s2c.bytes(1, trdHeader(env, 12345n, market)).int(2, side)) }));
        }
      },
    });
    const executor = createFutuExecutor({ id: account.executorId, mode, openWebSocket: server.opener });
    for (const side of ['buy', 'sell'] as const) {
      const extended = mode === 'live' && token === 'us';
      const result = await executor.place(intentOf({
        side, clientOrderId: side, instrument: { venue: 'futu', ticker, market: 'stock' },
        ...(extended ? { session: 'ETH' } : {}),
      }), account);
      expect(result).toMatchObject({ venueOrderId: side === 'buy' ? '1' : '2', price: 300.5, filledQty: 0 });
      const requests = server.sockets.at(-1)!.sent;
      const c2s = requests.find((one) => one.cmd === 2202)!.c2s;
      expect(bytesField(c2s, 2)).toEqual(trdHeader(env, 12345n, market));
      expect(new TextDecoder().decode(bytesField(c2s, 5))).toBe(code);
      expect(numberField(c2s, 10)).toBe(sec);
      expect(numberField(c2s, 18)).toBe(extended ? 2 : undefined);
      expect(numberField(requests.find((one) => one.cmd === 2111)!.c2s, 10)).toBe(extended ? 2 : undefined);
    }
  });
});

describe('OpenD 实盘成交明细和累计费用', () => {
  const live = { ...ACCOUNT_HK, mode: 'live' as const, executorId: 'live:futu:stock' };

  it('成交按 64 位编号去重，保留最新更正；历史区间使用市场本地时间', async () => {
    const fill = (updated: number, qty: number, status: number) => new Writer()
      .int(1, 1).int(2, 9007199254740993n).int(4, 9007199254740999n).string(6, '00700')
      .double(8, qty).double(9, 301).double(15, updated).int(16, status).finish();
    const server = fakeTradeServer({
      onSend(cmd, fields, socket) {
        if (cmd === 2001) socket.push(responseFrame({ cmd, body: accList([{ env: 1, acc: 12345n, markets: [1] }]) }));
        if (cmd === 2211 || cmd === 2222) {
          if (cmd === 2222) {
            const filter = fieldsOf(bytesField(fields, 2)!);
            expect(new TextDecoder().decode(bytesField(filter, 3))).toBe('2026-01-01 08:00:00');
            expect(new TextDecoder().decode(bytesField(filter, 4))).toBe('2026-01-02 08:00:00');
          }
          socket.push(responseFrame({ cmd, body: orderList([fill(20, 30, 2), fill(10, 10, 0), fill(10, 10, 0)], trdHeader(1)) }));
        }
      },
    });
    const executor = createFutuExecutor({ id: live.executorId, mode: live.mode, openWebSocket: server.opener });
    expect(testExecutor(server.opener).listFills).toBeUndefined();
    const actual = await executor.listFills!(live);
    expect(actual).toEqual([expect.objectContaining({ fillId: 9007199254740993n, qty: 30, price: 301, status: 2 })]);
    expect(await executor.listFills!(live, { from: Date.UTC(2026, 0, 1), to: Date.UTC(2026, 0, 2) })).toEqual(actual);
    await expect(executor.listFills!(live, { from: 0, to: 91 * 86_400_000 })).rejects.toMatchObject({ code: 'rejected' });
    expect(server.sockets.flatMap((socket) => socket.sent.map(({ cmd }) => cmd))).toEqual([1001, 2001, 2211, 1001, 2001, 2222]);
  });

  it.each([true, false])('部分成交后撤单，依扩展订单号核算费用，可用=%s', async (available) => {
    const server = fakeTradeServer({
      onSend(cmd, fields, socket) {
        if (cmd === 2001) socket.push(responseFrame({ cmd, body: accList([{ env: 1, acc: 12345n, markets: [1] }]) }));
        if (cmd === 2201) socket.push(responseFrame({ cmd, body: orderList([
          orderBytes({ status: 14, fillQty: 40, fillAvgPrice: 300.25, price: 305 }),
        ], trdHeader(1)) }));
        if (cmd === 2225) {
          expect(new TextDecoder().decode(bytesField(fields, 2))).toBe('ex');
          socket.push(responseFrame({ cmd, body: available ? orderList([
            new Writer().string(1, 'other').double(2, 99).finish(), new Writer().string(1, 'ex').double(2, 4.25).finish(),
          ], trdHeader(1)) : errorResponse(-1, 'fee unavailable') }));
        }
      },
    });
    const executor = createFutuExecutor({ id: live.executorId, mode: live.mode, openWebSocket: server.opener });
    const view = await executor.orderStatus!(live, restOf());
    expect(view).toMatchObject({ status: 'canceled', filledQty: 40, filledNotional: 12_010 });
    expect(view.feeNotional).toBe(available ? 4.25 : undefined);
  });

  it('拒绝把另一账户的订单或缺失均价当作成交', async () => {
    for (const header of [trdHeader(0, 999n), trdHeader()]) {
      const server = fakeTradeServer({
        onSend(cmd, _fields, socket) {
          if (cmd === 2201) socket.push(responseFrame({ cmd, body: orderList([
            orderBytes({ status: 11, fillQty: 100, price: 300 }),
          ], header) }));
        },
      });
      await expect(testExecutor(server.opener).orderStatus!(ACCOUNT_HK, restOf())).rejects.toMatchObject({ code: 'venue-error' });
    }
  });
});

it('同一券商编号对应另一标的或备注时不记账，备注冲突不撤单', async () => {
  const server = fakeTradeServer({
    onSend(cmd, _fields, socket) {
      if (cmd === 2201) socket.push(responseFrame({ cmd, body: orderList([
        orderBytes({ code: '00005', remark: 'coid_test_1' }),
      ]) }));
    },
  });
  const executor = testExecutor(server.opener);
  await expect(executor.orderStatus!(ACCOUNT_HK, restOf())).rejects.toMatchObject({ code: 'unknown' });
  await expect(executor.cancel!(ACCOUNT_HK, 'other', restOf().venueOrderId)).rejects.toMatchObject({ code: 'unknown' });
  expect(server.sockets.flatMap(socket => socket.sent.map(row => row.cmd))).not.toContain(2205);
});
