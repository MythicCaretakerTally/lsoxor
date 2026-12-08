// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import type { TradingAccount } from '../../../packages/dsh-invest/src/shared/trading/index.ts';
import {
  createBinanceExecutor, type BinanceFetch, type BinanceFetchResponse,
} from '../src/host/binance-spot.ts';
import { createBinanceFuturesExecutor } from '../src/host/binance-futures.ts';
import { createBinanceCoinmExecutor } from '../src/host/binance-coinm.ts';
import {
  watchBinanceUserStream, type BinanceSocket,
} from '../src/host/binance-user-stream.ts';

function account(mode: TradingAccount['mode']): TradingAccount {
  return {
    id: 'a1', label: 'binance', executorId: 'binance', mode,
    defaultRiskRuleId: 'full-access', state: 'connected', createdAt: 1, updatedAt: 1,
  } as TradingAccount;
}

function reply(body: unknown): BinanceFetchResponse {
  return { ok: true, status: 200, async json() { return body; } };
}

class FakeSocket implements BinanceSocket {
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { readonly data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onclose: ((event: unknown) => void) | null = null;
  closed = false;
  close(): void {
    this.closed = true;
    this.onclose?.({});
  }
}

function socketFactory(): {
  sockets: FakeSocket[];
  urls: string[];
  connectOf: (url: string) => BinanceSocket;
} {
  const sockets: FakeSocket[] = [];
  const urls: string[] = [];
  return {
    sockets,
    urls,
    connectOf: (url) => {
      urls.push(url);
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket;
    },
  };
}

async function until(ready: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 300; attempt += 1) {
    if (ready()) return;
    await new Promise<void>((resolve) => setTimeout(resolve, 2));
  }
  throw new Error('timed out waiting for the user data stream');
}

const SPOT_ENV = { BINANCE_TESTNET_API_KEY: 'key', BINANCE_TESTNET_API_SECRET: 'secret' };
const SPOT_LIVE_ENV = { BINANCE_API_KEY: 'key', BINANCE_API_SECRET: 'secret' };
const FUTURES_ENV = { BINANCE_FUTURES_TESTNET_API_KEY: 'key', BINANCE_FUTURES_TESTNET_API_SECRET: 'secret' };
const FUTURES_LIVE_ENV = { BINANCE_FUTURES_API_KEY: 'key', BINANCE_FUTURES_API_SECRET: 'secret' };
const COINM_ENV = { BINANCE_COINM_TESTNET_API_KEY: 'key', BINANCE_COINM_TESTNET_API_SECRET: 'secret' };
const COINM_LIVE_ENV = { BINANCE_COINM_API_KEY: 'key', BINANCE_COINM_API_SECRET: 'secret' };

function userStreamFetch(path: string, listenKey: string): {
  fetch: BinanceFetch;
  calls: { method: string; url: URL }[];
} {
  const calls: { method: string; url: URL }[] = [];
  const fetch: BinanceFetch = async (raw, init) => {
    const url = new URL(raw);
    const method = init?.method ?? 'GET';
    calls.push({ method, url });
    if (url.pathname !== path) throw new Error(`unexpected path ${url.pathname}`);
    if (method === 'POST') return reply({ listenKey });
    if (method === 'PUT') return reply({});
    throw new Error(`unexpected method ${method}`);
  };
  return { fetch, calls };
}

describe('Binance 用户数据流', () => {
  it('现货 testnet：userDataStream → 测试网 WS，executionReport / balanceUpdate 折成事件', async () => {
    const { fetch, calls } = userStreamFetch('/api/v3/userDataStream', 'lk-spot');
    const factory = socketFactory();
    const events: unknown[] = [];
    const executor = createBinanceExecutor({
      env: SPOT_ENV, fetch, now: () => 1_000, connectOf: factory.connectOf,
    });
    const stop = executor.watch!(account('testnet'), (event) => { events.push(event); });
    await until(() => factory.sockets.length === 1);

    expect(factory.urls).toEqual(['wss://stream.testnet.binance.vision/ws/lk-spot']);
    expect(calls[0]?.method).toBe('POST');
    expect(calls[0]?.url.searchParams.get('signature')).not.toBeNull();

    factory.sockets[0]!.onmessage?.({ data: JSON.stringify({ e: 'executionReport', E: 11, c: 'c1' }) });
    factory.sockets[0]!.onmessage?.({ data: JSON.stringify({ e: 'balanceUpdate', E: 12, a: 'USDT' }) });
    factory.sockets[0]!.onmessage?.({ data: JSON.stringify({ e: 'listStatus', E: 13 }) });
    expect(events).toEqual([
      { kind: 'order', at: 11, clientOrderId: 'c1' },
      { kind: 'account', at: 12 },
    ]);

    stop();
    expect(factory.sockets[0]!.closed).toBe(true);
  });

  it('现货 live：走线上 WS 主机', async () => {
    const { fetch } = userStreamFetch('/api/v3/userDataStream', 'lk-live');
    const factory = socketFactory();
    const executor = createBinanceExecutor({
      env: SPOT_LIVE_ENV, fetch, now: () => 1_000, connectOf: factory.connectOf,
    });
    const stop = executor.watch!(account('live'), () => undefined);
    await until(() => factory.sockets.length === 1);
    expect(factory.urls).toEqual(['wss://stream.binance.com:9443/ws/lk-live']);
    stop();
  });

  it('永续 testnet：走 stream.binancefuture.com 的旧 /ws 路径', async () => {
    const { fetch } = userStreamFetch('/fapi/v1/listenKey', 'lk-fut');
    const factory = socketFactory();
    const events: unknown[] = [];
    const executor = createBinanceFuturesExecutor({
      env: FUTURES_ENV, fetch, now: () => 1_000, connectOf: factory.connectOf,
    });
    const stop = executor.watch!(account('testnet'), (event) => { events.push(event); });
    await until(() => factory.sockets.length === 1);
    expect(factory.urls).toEqual(['wss://stream.binancefuture.com/ws/lk-fut']);

    factory.sockets[0]!.onmessage?.({
      data: JSON.stringify({ e: 'ORDER_TRADE_UPDATE', E: 21, o: { c: 'f1' } }),
    });
    factory.sockets[0]!.onmessage?.({ data: JSON.stringify({ e: 'ACCOUNT_UPDATE', E: 22 }) });
    expect(events).toEqual([
      { kind: 'order', at: 21, clientOrderId: 'f1' },
      { kind: 'account', at: 22 },
    ]);
    stop();
  });

  it('永续 live：USDⓈ-M 走 /private/ws（旧的根 /ws 已下线）', async () => {
    const { fetch } = userStreamFetch('/fapi/v1/listenKey', 'lk-fut-live');
    const factory = socketFactory();
    const executor = createBinanceFuturesExecutor({
      env: FUTURES_LIVE_ENV, fetch, now: () => 1_000, connectOf: factory.connectOf,
    });
    const stop = executor.watch!(account('live'), () => undefined);
    await until(() => factory.sockets.length === 1);
    expect(factory.urls).toEqual(['wss://fstream.binance.com/private/ws/lk-fut-live']);
    stop();
  });

  it('COIN-M testnet 与 live：/dapi listenKey 与各自的 WS 主机', async () => {
    const testnetFetch = userStreamFetch('/dapi/v1/listenKey', 'lk-coinm');
    const testnetFactory = socketFactory();
    const testnet = createBinanceCoinmExecutor({
      env: COINM_ENV, fetch: testnetFetch.fetch, now: () => 1_000, connectOf: testnetFactory.connectOf,
    });
    const stopTestnet = testnet.watch!(account('testnet'), () => undefined);
    await until(() => testnetFactory.sockets.length === 1);
    expect(testnetFactory.urls).toEqual(['wss://stream.binancefuture.com/ws/lk-coinm']);
    stopTestnet();

    const liveFetch = userStreamFetch('/dapi/v1/listenKey', 'lk-coinm-live');
    const liveFactory = socketFactory();
    const live = createBinanceCoinmExecutor({
      env: COINM_LIVE_ENV, fetch: liveFetch.fetch, now: () => 1_000, connectOf: liveFactory.connectOf,
    });
    const stopLive = live.watch!(account('live'), () => undefined);
    await until(() => liveFactory.sockets.length === 1);
    expect(liveFactory.urls).toEqual(['wss://dstream.binance.com/ws/lk-coinm-live']);
    stopLive();
  });

  it('按 listenKey 续期，现货的 PUT 带 listenKey 参数', async () => {
    const factory = socketFactory();
    const puts: Record<string, string>[] = [];
    let posts = 0;
    const stop = watchBinanceUserStream({
      account: account('testnet'),
      credentials: { key: 'k', secret: 's' },
      request: async (_account, method, path, params) => {
        if (path !== '/api/v3/userDataStream') throw new Error('unexpected path');
        if (method === 'POST') { posts += 1; return { listenKey: 'lk-keep' }; }
        puts.push(params ?? {});
        return {};
      },
      listenPath: '/api/v3/userDataStream',
      wsUrlOf: (listenKey) => `wss://example.test/${listenKey}`,
      keepAliveParamsOf: (listenKey) => ({ listenKey }),
      parse: () => undefined,
      onEvent: () => undefined,
      connectOf: factory.connectOf,
      keepAliveMs: 10,
    });
    await until(() => factory.sockets.length === 1 && puts.length >= 1);
    expect(posts).toBe(1);
    expect(puts[0]).toEqual({ listenKey: 'lk-keep' });
    stop();
  });

  it('断开后按退避重新取 listenKey 并重连', async () => {
    vi.useFakeTimers();
    try {
      const sockets: FakeSocket[] = [];
      const urls: string[] = [];
      let posts = 0;
      const stop = watchBinanceUserStream({
        account: account('testnet'),
        credentials: { key: 'k', secret: 's' },
        request: async (_account, method) => {
          if (method === 'POST') { posts += 1; return { listenKey: `lk-${String(posts)}` }; }
          return {};
        },
        listenPath: '/fapi/v1/listenKey',
        wsUrlOf: (listenKey) => `wss://example.test/${listenKey}`,
        parse: () => undefined,
        onEvent: () => undefined,
        connectOf: (url) => {
          urls.push(url);
          const socket = new FakeSocket();
          sockets.push(socket);
          return socket;
        },
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(sockets).toHaveLength(1);
      sockets[0]!.onclose?.({});
      await vi.advanceTimersByTimeAsync(1_000);
      expect(posts).toBe(2);
      expect(sockets).toHaveLength(2);
      expect(urls).toEqual(['wss://example.test/lk-1', 'wss://example.test/lk-2']);
      stop();
    } finally {
      vi.useRealTimers();
    }
  });
});
