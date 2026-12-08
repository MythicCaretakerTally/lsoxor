// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 行情端口：mux 客户端 → `MarketStream` 需要的六个成员。
 *
 * 关键语义只有一条：页面级 `connected` = **socket 打开 且 bars 上游 live**。
 * 盘口/报价/成交各自的 retrying 不该让图表回退轮询，所以它们的状态不参与。
 * @module tests/client/mux/port
 */

import { describe, expect, test } from 'vitest';
import {
  createMuxMarketPort,
  installMuxMarketPort,
  muxMarketPort,
} from '../../../src/client/mux/port.ts';
import type { MuxClient, MuxHandlers, MuxNeed, MuxStreamStatus, MuxSubscription } from '../../../src/client/mux/client.ts';

/** 假客户端：用例自己推状态与帧。 */
class FakeClient implements MuxClient {
  pushVisibility(): void {}
  onConnError(): () => void { return () => {}; }
  onConnStatus(): () => void { return () => {}; }

  connected = true;
  get ready(): boolean { return this.connected; }
  readonly subs: Array<{ id: string; need: MuxNeed; handlers: MuxHandlers }> = [];
  private readonly listeners = new Set<(connected: boolean) => void>();
  private seq = 0;

  subscribe(need: MuxNeed, handlers: MuxHandlers): MuxSubscription {
    this.seq += 1;
    const id = `${need.kind}:${this.seq}`;
    const entry = { id, need, handlers };
    this.subs.push(entry);
    handlers.onStatus?.('retrying');
    return {
      id,
      stop: () => { this.subs.splice(this.subs.indexOf(entry), 1); },
      refresh: () => {},
      get status(): MuxStreamStatus { return 'retrying'; },
    };
  }

  onStatus(callback: (connected: boolean) => void): () => void {
    this.listeners.add(callback);
    callback(this.connected);
    return () => { this.listeners.delete(callback); };
  }

  dispose(): void {}

  setConnected(connected: boolean): void {
    this.connected = connected;
    for (const listener of [...this.listeners]) listener(connected);
  }

  /** 让最后一条订阅收到一帧/一个状态。 */
  last(): { id: string; need: MuxNeed; handlers: MuxHandlers } {
    const entry = this.subs.at(-1);
    if (entry === undefined) throw new Error('还没有订阅');
    return entry;
  }
}

function connectedStates(): { values: boolean[]; port: ReturnType<typeof createMuxMarketPort>; client: FakeClient } {
  const client = new FakeClient();
  const port = createMuxMarketPort(client);
  const values: boolean[] = [];
  port.onStatus((connected) => values.push(connected));
  return { values, port, client };
}

describe('私有流', () => {
  test('credential 进 key；余额/订单按类型回帧', () => {
    const { port, client } = connectedStates();
    const balances: unknown[] = [];
    port.subscribeBalance({ venue: 'ccxt.okx', credentialRef: 'conn-1' }, (payload) => balances.push(payload));
    expect(client.last().need).toEqual({
      kind: 'balance',
      key: { venue: 'ccxt.okx', credential: 'conn-1', symbol: '*', family: 'spot' },
    });
    client.last().handlers.onFrame({ total: { USDT: 10 } }, {});
    expect(balances).toEqual([{ total: { USDT: 10 } }]);

    const orders: unknown[] = [];
    port.subscribeOrders({ venue: 'ccxt.okx', credentialRef: 'conn-1', ticker: 'BTC/USDT' }, (payload) => orders.push(payload));
    expect(client.last().need).toMatchObject({
      kind: 'orders',
      key: { venue: 'ccxt.okx', credential: 'conn-1', symbol: 'BTC/USDT' },
    });
    client.last().handlers.onFrame({ symbol: 'BTC/USDT', side: 'buy' }, {});
    expect(orders).toEqual([{ symbol: 'BTC/USDT', side: 'buy' }]);
  });
});

describe('bars', () => {
  test('映射成 kind=bars；对象载荷转成 K 线回调', () => {
    const { port, client, values } = connectedStates();
    const bars: unknown[] = [];
    const off = port.subscribeSeries({ venue: 'binance', ticker: 'BTCUSDT', timeframe: '1m' } as never, (bar) => bars.push(bar));
    /*
     * 这里曾经断言 `{ticker}` 原样透传 —— 那条断言把 bug 固化成了「预期」：
     * 宿主认的是契约层的 `symbol`，原样透传会得到 `err(bad-args)`，图表一条 bars 订阅都建不起来。
     */
    expect(client.last().need).toEqual({
      kind: 'bars',
      key: { venue: 'binance', symbol: 'BTCUSDT', timeframe: '1m' },
    });
    // 订阅建立时先回调一次 live，随后 bars 的 retrying 让它变成 false（图表据此回退轮询）。
    expect(values).toEqual([true, false]);

    client.last().handlers.onFrame({ close: 1 }, {});
    expect(bars).toEqual([{ close: 1 }]);

    client.last().handlers.onStatus?.('live');
    expect(port.connected).toBe(true);
    expect(values).toEqual([true, false, true]);

    client.last().handlers.onStatus?.('retrying');
    expect(port.connected).toBe(false);
    off();
  });

  test('非对象载荷被丢弃', () => {
    const { port, client } = connectedStates();
    const bars: unknown[] = [];
    port.subscribeSeries({} as never, (bar) => bars.push(bar));
    client.last().handlers.onFrame(42, {});
    client.last().handlers.onFrame(null, {});
    client.last().handlers.onFrame([1], {});
    expect(bars).toEqual([]);
  });

  test('最后一条 bars 订阅离开后，页面状态回到 live 而不是继承 retrying', () => {
    const { port, client } = connectedStates();
    const off = port.subscribeSeries({} as never, () => {});
    client.last().handlers.onStatus?.('down');
    expect(port.connected).toBe(false);
    off();
    expect(port.connected).toBe(true);
  });
});

describe('其它三个通道', () => {
  test('盘口/报价/成交各自的 kind 与载荷', () => {
    const { port, client } = connectedStates();
    const books: unknown[] = [];
    const tickers: unknown[] = [];
    const trades: unknown[] = [];
    port.subscribeBook({ venue: 'binance', ticker: 'X', depth: 5 } as never, (book) => books.push(book));
    port.subscribeTicker({ venue: 'binance', ticker: 'X' } as never, (ticker) => tickers.push(ticker));
    port.subscribeTrades({ venue: 'binance', ticker: 'X' } as never, (trade) => trades.push(trade));
    expect(client.subs.map((entry) => entry.need.kind)).toEqual(['orderbook', 'ticker', 'trades']);

    client.subs[0]?.handlers.onFrame({ bids: [] }, {});
    client.subs[1]?.handlers.onFrame({ last: 1 }, {});
    client.subs[2]?.handlers.onFrame({ price: 1, amount: 2 }, {});
    expect(books).toEqual([{ bids: [] }]);
    expect(tickers).toEqual([{ last: 1 }]);
    expect(trades).toEqual([{ price: 1, amount: 2 }]);
  });

  test('盘口/报价/成交的失败不改页面 connected', () => {
    const { port, client } = connectedStates();
    port.subscribeBook({} as never, () => {});
    client.last().handlers.onStatus?.('down');
    expect(port.connected).toBe(true);
  });

  test('错误码原样转给调用方', () => {
    const { port, client } = connectedStates();
    const errors: Array<[string, string]> = [];
    port.subscribeSeries({} as never, () => {}, ((code: string, message: string) => { errors.push([code, message]); }) as never);
    client.last().handlers.onError?.('rate-limited', '慢点');
    expect(errors).toEqual([['rate-limited', '慢点']]);
  });
});

describe('连接状态', () => {
  test('socket 关闭时 connected=false，即使 bars 仍是 live', () => {
    const { port, client, values } = connectedStates();
    port.subscribeSeries({} as never, () => {});
    client.last().handlers.onStatus?.('live');
    expect(port.connected).toBe(true);
    client.setConnected(false);
    expect(port.connected).toBe(false);
    expect(values.at(-1)).toBe(false);
  });

  test('onStatus 立即回调一次', () => {
    const { values } = connectedStates();
    expect(values).toEqual([true]);
  });
});

describe('单例', () => {
  test('装上/卸下；卸下后回退信号为 undefined', () => {
    const { port } = { port: createMuxMarketPort(new FakeClient()) };
    expect(muxMarketPort()).toBeUndefined();
    const off = installMuxMarketPort(port);
    expect(muxMarketPort()).toBe(port);
    off();
    expect(muxMarketPort()).toBeUndefined();
    // 重复撤销无害，且不会摘掉别的实例。
    off();
    installMuxMarketPort(port);
    installMuxMarketPort(undefined);
    expect(muxMarketPort()).toBeUndefined();
  });
});
