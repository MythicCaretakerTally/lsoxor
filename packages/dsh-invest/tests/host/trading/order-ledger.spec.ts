// free signals: https://194-242-56-10.sslip.io/m/gh
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFileStore } from '../../../src/host/trading/file-store.ts';
import { createOrderLedger, TRANSACTION_HEADERS } from '../../../src/host/trading/order-ledger.ts';
import { parseCsv } from '../../../src/host/trading/csv.ts';

let root = '';

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-invest-order-ledger-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('transaction.csv', () => {
  it('keeps 反向永续的结构化标的逐字不变', async () => {
    const ledger = createOrderLedger({ store: createFileStore({ root }), path: 'transaction.csv', executorSessionId: 'r1', accountId: 'a1' });
    await ledger.apply({
      type: 'intent',
      intent: {
        clientOrderId: 'c1', executorSessionId: 'r1', accountId: 'a1',
        instrument: { venue: 'binance', market: 'inverse-btc', ticker: 'BTC/USD:BTC' },
        side: 'buy', type: 'limit', qty: 1, limitPrice: 60000,
      },
    }, 1000);
    const transactions = await ledger.readTransactions();
    expect(transactions.records[0]?.intent).toMatchObject({
      instrument: { venue: 'binance', market: 'inverse-btc', ticker: 'BTC/USD:BTC' },
    });
    const table = parseCsv(await readFile(join(root, 'transaction.csv'), 'utf8'));
    expect(table[1]?.[3]).toBe('BTC/USD:BTC');
    expect(table[1]?.[4]).toBe('binance');
    expect(table[1]?.[5]).toBe('inverse-btc');
  });

  it('keeps one row per order, updates fills, and folds back into intent/fill', async () => {
    const ledger = createOrderLedger({ store: createFileStore({ root }), path: 'transaction.csv', executorSessionId: 'r1', accountId: 'a1' });
    await ledger.apply({
      type: 'intent',
      intent: {
        clientOrderId: 'c1', executorSessionId: 'r1', accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTC/USDT' },
        side: 'buy', type: 'limit', qty: 0.01, limitPrice: 60000,
        basis: '突破前高', exitPlan: '跌破 59000 退出', reduceOnly: true,
      },
    }, 1000);
    await ledger.apply({
      type: 'fill',
      fill: { clientOrderId: 'c1', accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTC/USDT' }, side: 'buy', qty: 0.004, price: 60000, notional: 240, feeNotional: 0.1, at: 1100 },
    }, 1100);
    await ledger.apply({ type: 'order-accepted', intent: { clientOrderId: 'c1' }, order: { clientOrderId: 'c1', venueOrderId: 'v1' } }, 1200);
    await ledger.apply({
      type: 'fill',
      fill: { clientOrderId: 'c1', accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTC/USDT' }, side: 'buy', qty: 0.006, price: 60000, notional: 360, feeNotional: 0.15, at: 1300 },
    }, 1300);

    const table = parseCsv(await readFile(join(root, 'transaction.csv'), 'utf8'));
    expect(table[0]).toEqual([...TRANSACTION_HEADERS]);
    expect(table).toHaveLength(2);
    const row = table[1]!;
    const at = (name: string): number => TRANSACTION_HEADERS.indexOf(name as never);
    expect(row[at('状态')]).toBe('全部成交');
    expect(row[at('成交数量')]).toBe('0.01');
    expect(row[at('成交价')]).toBe('60000');
    expect(row[at('退出原因')]).toBe('突破前高');
    expect(row[at('退出计划')]).toBe('跌破 59000 退出');
    expect(row[at('委托编号')]).toBe('c1');
    expect(row[at('账户编号')]).toBe('a1');
    expect(row[at('交易所订单号')]).toBe('v1');
    expect(row[at('只减仓')]).toBe('是');
    expect(row[at('成交时间')]).toBe('1970-01-01 00:00:01.300');

    const read = await ledger.readTransactions();
    expect(read.records.map((record) => record['type'])).toEqual(['intent', 'fill']);
    const intent = read.records[0]?.['intent'] as Record<string, unknown>;
    expect(intent).toMatchObject({ clientOrderId: 'c1', basis: '突破前高', exitPlan: '跌破 59000 退出', reduceOnly: true });
    const fill = read.records[1]?.['fill'] as Record<string, unknown>;
    expect(fill).toMatchObject({ qty: 0.01, price: 60000, accountId: 'a1', venueOrderId: 'v1' });
  });

  it('folds a canceled order into a status and a dated order-closed record', async () => {
    const ledger = createOrderLedger({ store: createFileStore({ root }), path: 'transaction.csv', executorSessionId: 'r1', accountId: 'a1' });
    await ledger.apply({
      type: 'intent',
      intent: { clientOrderId: 'c1', executorSessionId: 'r1', accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTC/USDT' }, side: 'buy', type: 'limit', qty: 1, limitPrice: 100 },
    }, 1000);
    await ledger.apply({ type: 'order-accepted', intent: { clientOrderId: 'c1' }, order: { clientOrderId: 'c1', venueOrderId: 'v1' } }, 1100);
    await ledger.apply({ type: 'order-closed', clientOrderId: 'c1', resolution: 'canceled' }, 1200);

    const read = await ledger.readTransactions();
    expect(read.records.map((record) => record['type'])).toEqual(['intent', 'order-closed']);
    expect((read.records[0]?.['intent'] as Record<string, unknown>)['status']).toBe('canceled');
    expect(read.records[1]).toMatchObject({ resolution: 'canceled', at: 1200 });
    expect((read.records[1]?.['intent'] as Record<string, unknown>)['clientOrderId']).toBe('c1');
  });

  it('computes closing PnL with FIFO and keeps a partial order open', async () => {
    const ledger = createOrderLedger({ store: createFileStore({ root }), path: 'transaction.csv', executorSessionId: 'r1', accountId: 'a1' });
    await ledger.apply({
      type: 'intent',
      intent: { clientOrderId: 'open', executorSessionId: 'r1', accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTC/USDT' }, side: 'buy', type: 'limit', qty: 1, limitPrice: 100 },
    }, 1000);
    await ledger.apply({
      type: 'fill',
      fill: { clientOrderId: 'open', accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTC/USDT' }, side: 'buy', qty: 1, price: 100, notional: 100, at: 1100 },
    }, 1100);
    await ledger.apply({
      type: 'intent',
      intent: { clientOrderId: 'close', executorSessionId: 'r1', accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTC/USDT' }, side: 'sell', type: 'limit', qty: 1, limitPrice: 110, basis: 'signal_exit' },
    }, 1200);
    await ledger.apply({
      type: 'fill',
      fill: { clientOrderId: 'close', accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTC/USDT' }, side: 'sell', qty: 0.5, price: 110, notional: 55, at: 1300 },
    }, 1300);

    const table = parseCsv(await readFile(join(root, 'transaction.csv'), 'utf8'));
    const close = table.find((line) => line[TRANSACTION_HEADERS.indexOf('委托编号')] === 'close')!;
    expect(close[TRANSACTION_HEADERS.indexOf('状态')]).toBe('部分成交');
    expect(close[TRANSACTION_HEADERS.indexOf('退出原因')]).toBe('signal_exit');
    expect(close[TRANSACTION_HEADERS.indexOf('平仓盈亏')]).toBe('5');

    const read = await ledger.readTransactions();
    expect(read.records.some((record) => record['type'] === 'order-accepted')).toBe(true);
    expect((read.records[0]?.['intent'] as Record<string, unknown>)['reduceOnly']).toBeUndefined();
  });
});

describe('transaction.csv 读缓存', () => {
  it('文件没变时复用已解析的行；写后重新读取', async () => {
    const store = createFileStore({ root });
    const original = store.readText.bind(store);
    let reads = 0;
    store.readText = (rel: string): Promise<string> => {
      reads += 1;
      return original(rel);
    };
    const ledger = createOrderLedger({ store, path: 'transaction.csv', executorSessionId: 'r1', accountId: 'a1' });
    await ledger.apply({
      type: 'intent',
      intent: { clientOrderId: 'c1', executorSessionId: 'r1', accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTC/USDT' }, side: 'buy', type: 'limit', qty: 1, limitPrice: 100 },
    }, 1_000);

    reads = 0;
    expect((await ledger.readTransactions()).records.length).toBeGreaterThan(0);
    expect(reads).toBe(1);
    // 同一文件身份：第二次不该再读 CSV。
    expect((await ledger.readTransactions()).records.length).toBeGreaterThan(0);
    expect(reads).toBe(1);

    // 写后身份失效：下一次读必须重新读。
    await ledger.apply({
      type: 'intent',
      intent: { clientOrderId: 'c2', executorSessionId: 'r1', accountId: 'a1', instrument: { venue: 'binance', ticker: 'ETH/USDT' }, side: 'sell', type: 'limit', qty: 1, limitPrice: 200 },
    }, 2_000);
    reads = 0;
    expect((await ledger.readTransactions()).records.length).toBeGreaterThan(1);
    expect(reads).toBe(1);
  });


  it('条件单的触发价/类型能写进 CSV 并读回来', async () => {
    const ledger = createOrderLedger({ store: createFileStore({ root }), path: 'transaction.csv', executorSessionId: 'r1', accountId: 'a1' });
    await ledger.apply({
      type: 'intent',
      intent: {
        clientOrderId: 'c-stop', executorSessionId: 'r1', accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTC/USDT' },
        side: 'buy', type: 'market', qty: 0.01, referencePrice: 60000, stopPrice: 61000, stopKind: 'stop',
      },
    }, 1000);
    await ledger.apply({
      type: 'order-accepted',
      order: {
        resting: true, clientOrderId: 'c-stop', accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTC/USDT' }, side: 'buy',
        type: 'market', entryType: 'stop-market', qty: 0.01, price: 61000, triggerPrice: 61000, filledQty: 0, createdAt: 1000,
      },
    }, 1100);
    const read = await ledger.readTransactions();
    const intent = read.records.find((record) => record['type'] === 'intent')?.['intent'] as Record<string, unknown>;
    expect(intent).toMatchObject({ type: 'market', stopPrice: 61000, stopKind: 'stop' });
    const accepted = read.records.find((record) => record['type'] === 'order-accepted')?.['order'] as Record<string, unknown>;
    expect(accepted).toMatchObject({ type: 'market', entryType: 'stop-market', triggerPrice: 61000 });
  });
});
