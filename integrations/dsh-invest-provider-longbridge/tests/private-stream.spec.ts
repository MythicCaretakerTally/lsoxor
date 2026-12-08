import { describe, expect, it } from 'vitest';
import type { ConnectionInit, StreamSpec } from 'dsh-invest';
import type { PushOrderChanged, TradeContext } from 'longbridge';
import { createLongbridgePrivateStream } from '../src/host/private-stream.ts';

type Handler = (error: null | Error, event: PushOrderChanged) => void;

class FakeTradeContext {
  handler: Handler | undefined;
  readonly subscribed: number[][] = [];
  readonly unsubscribed: number[][] = [];
  setOnOrderChanged(handler: Handler): void { this.handler = handler; }
  async accountBalance(): Promise<unknown[]> {
    return [{ currency: 'HKD', totalCash: decimal('1000') }];
  }
  async stockPositions(): Promise<unknown> {
    return { channels: [{ positions: [{ symbol: '700.HK', quantity: decimal('5'), costPrice: decimal('90') }] }] };
  }
  async subscribe(topics: number[]): Promise<void> { this.subscribed.push(topics); }
  async unsubscribe(topics: number[]): Promise<void> { this.unsubscribed.push(topics); }
}

const decimal = (text: string) => ({ toString: () => text });

function event(overrides: Partial<PushOrderChanged> = {}): PushOrderChanged {
  return {
    orderId: 'o1',
    symbol: '700.HK',
    side: 1,
    orderType: 1,
    submittedQuantity: decimal('10'),
    submittedPrice: decimal('100'),
    executedQuantity: decimal('2'),
    executedPrice: decimal('101'),
    status: 11,
    updatedAt: new Date(10),
    ...overrides,
  } as unknown as PushOrderChanged;
}

function spec(channel: 'balance' | 'orders' | 'positions' | 'myTrades', symbol = '700.HK'): StreamSpec {
  return {
    key: `${channel}:${symbol}`,
    series: { venue: 'longbridge', family: 'stock', symbol, timeframe: '1m' },
    channel,
    credentialRef: 'conn-1',
  };
}

function init(specs: readonly StreamSpec[]): ConnectionInit {
  return {
    connKey: 'longbridge#private',
    venue: 'longbridge',
    specs,
    port: { fetchJson: async () => ({ status: 200, body: {} }) },
    signal: new AbortController().signal,
  };
}

async function nextFrame(iterator: AsyncIterator<unknown>): Promise<unknown> {
  const result = await Promise.race([
    iterator.next(),
    new Promise<never>((_resolve, reject) => setTimeout(() => { reject(new Error('等待帧超时')); }, 200)),
  ]);
  return result.value;
}

describe('Longbridge 私有流', () => {
  it('订阅 TopicType.Private，订单变化映射成 orders + 增量 myTrades', async () => {
    const context = new FakeTradeContext();
    const stream = createLongbridgePrivateStream({
      context: async () => context as unknown as TradeContext,
    });
    const driver = await stream.connect(init([spec('balance'), spec('positions'), spec('orders'), spec('myTrades')]));
    expect(context.subscribed).toEqual([[0]]);
    await driver.ready;
    const iterator = driver.frames[Symbol.asyncIterator]();

    expect(await nextFrame(iterator)).toMatchObject({ key: 'balance:700.HK', payload: { total: { HKD: 1000 } } });
    expect(await nextFrame(iterator)).toMatchObject({ key: 'positions:700.HK', payload: { symbol: '700.HK', side: 'long', contracts: 5, entryPrice: 90 } });

    context.handler?.(null, event());
    expect(await nextFrame(iterator)).toMatchObject({
      key: 'orders:700.HK',
      payload: { id: 'o1', symbol: '700.HK', side: 'buy', type: 'limit', price: 100, amount: 10, filled: 2, remaining: 8, status: 'partial', timestamp: 10 },
    });
    expect(await nextFrame(iterator)).toMatchObject({
      key: 'myTrades:700.HK',
      payload: { id: 'o1:2', orderId: 'o1', symbol: '700.HK', side: 'buy', price: 101, amount: 2, timestamp: 10 },
    });

    // 同一订单再成交 1 股：只发增量，不重复整笔。
    context.handler?.(null, event({ executedQuantity: decimal('3') } as unknown as Partial<PushOrderChanged>));
    expect(await nextFrame(iterator)).toMatchObject({ key: 'orders:700.HK', payload: { filled: 3 } });
    expect(await nextFrame(iterator)).toMatchObject({ key: 'myTrades:700.HK', payload: { amount: 1 } });

    await driver.close();
    expect(context.unsubscribed).toEqual([[0]]);
  });

  it('缺 credentialRef / 非私有通道都拒绝', async () => {
    const stream = createLongbridgePrivateStream({ context: async () => new FakeTradeContext() as unknown as TradeContext });
    await expect(stream.connect(init([{ ...spec('orders'), credentialRef: undefined }]))).rejects.toMatchObject({ code: 'bad-args' });
    await expect(stream.connect(init([{ ...spec('orders'), channel: 'ticker' }]))).rejects.toMatchObject({ code: 'bad-args' });
  });
});
