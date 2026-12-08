// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  createNeedBus,
  needKeyOf,
  wireNeedOf,
  type NeedTransport,
  type WireNeed,
} from '../../../src/client/mux/needs.ts';
import type { MuxStreamStatus } from '../../../src/client/mux/client.ts';
import type { WatchlistQuote } from '../../../src/shared/watchlist.ts';
import { instrumentRefKey } from '../../../src/shared/invest/identity.ts';
import { SESSION_JOURNAL_DATASET_ID, SESSION_VIEW_DATASET_ID } from '../../../src/shared/invest/session.ts';

interface Call {
  readonly need: WireNeed;
  readonly handlers: Parameters<NeedTransport['subscribe']>[1];
  stopped: boolean;
}

function fakeTransport(): { transport: NeedTransport; calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    transport: {
      subscribe(need, handlers) {
        const call: Call = { need, handlers, stopped: false };
        calls.push(call);
        return {
          stop() { call.stopped = true; },
          refresh() { /* no-op */ },
          get status(): MuxStreamStatus { return 'live'; },
        };
      },
    },
  };
}

function target(venue: string, ticker: string, market?: string): { venue: string; ticker: string; market?: string } {
  return { venue, ticker, ...(market === undefined ? {} : { market }) };
}

function quote(venue: string, ticker: string, price: number): WatchlistQuote {
  return {
    key: instrumentRefKey({ venue, ticker }),
    venue,
    ticker,
    price,
    prevClose: price,
    pct: 0,
    chg: 0,
    providerId: 'test',
    asOf: 1,
    fetchedAt: 1,
  } as unknown as WatchlistQuote;
}

describe('NeedBus', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  test('同一只股票的 price 在页面内只发一条 quotes 订阅', () => {
    const { transport, calls } = fakeTransport();
    const bus = createNeedBus({ transport: () => transport, graceMs: 1000, debounceMs: 20 });
    const a = bus.createStore({ kind: 'price', target: target('eastmoney', '600519') });
    const b = bus.createStore({ kind: 'price', target: target('eastmoney', '600519') });
    a.attach();
    b.attach();
    vi.advanceTimersByTime(25);

    expect(calls).toHaveLength(1);
    expect(calls[0]!.need).toMatchObject({
      kind: 'quotes',
      key: { rows: [{ venue: 'eastmoney', ticker: '600519' }], refreshSec: 5, global: false },
    });

    calls[0]!.handlers.onFrame({ quotes: [quote('eastmoney', '600519', 12.5)] });
    expect(a.getSnapshot()).toMatchObject({ status: 'ready', value: { price: 12.5 } });
    expect(b.getSnapshot()).toMatchObject({ status: 'ready', value: { price: 12.5 } });
    bus.dispose();
  });

  test('wireNeedOf 带 fields', () => {
    expect(wireNeedOf({ kind: 'price', target: target('a', '1'), fields: ['turnover', 'price'] }).key)
      .toMatchObject({ rows: [{ venue: 'a', ticker: '1' }], fields: ['price', 'turnover'] });
  });

  test('fields 取并集并排序', () => {
    const { transport, calls } = fakeTransport();
    const bus = createNeedBus({ transport: () => transport, graceMs: 1000, debounceMs: 20 });
    const a = bus.createStore({ kind: 'quote-batch', targets: [target('a', '1')], fields: ['turnover', 'price'] });
    const b = bus.createStore({ kind: 'quote-batch', targets: [target('b', '1')], fields: ['pct', 'turnover'] });
    a.attach();
    b.attach();
    vi.advanceTimersByTime(25);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.need.key).toMatchObject({
      rows: [{ venue: 'a', ticker: '1' }, { venue: 'b', ticker: '1' }],
      fields: ['pct', 'price', 'turnover'],
    });
    bus.dispose();
  });

  test('不同 id 取并集；只在 id 集变化时重订阅一次', () => {
    const { transport, calls } = fakeTransport();
    const bus = createNeedBus({ transport: () => transport, graceMs: 1000, debounceMs: 20 });
    const a = bus.createStore({ kind: 'price', target: target('eastmoney', '600519') });
    const b = bus.createStore({ kind: 'price', target: target('eastmoney', '000001') });
    a.attach();
    vi.advanceTimersByTime(25);
    expect(calls).toHaveLength(1);

    b.attach();
    vi.advanceTimersByTime(25);
    expect(calls).toHaveLength(2);
    expect(calls[0]!.stopped).toBe(true);
    expect(calls[1]!.need).toMatchObject({
      kind: 'quotes',
      key: { rows: [{ venue: 'eastmoney', ticker: '000001' }, { venue: 'eastmoney', ticker: '600519' }] },
    });

    calls[1]!.handlers.onFrame({ quotes: [quote('eastmoney', '600519', 10), quote('eastmoney', '000001', 20)] });
    expect((a.getSnapshot() as { value: WatchlistQuote }).value.price).toBe(10);
    expect((b.getSnapshot() as { value: WatchlistQuote }).value.price).toBe(20);
    bus.dispose();
  });

  test('quote-batch 只把本卡的 slice 交给它，并标出缺失的 id', () => {
    const { transport, calls } = fakeTransport();
    const bus = createNeedBus({ transport: () => transport });
    const a = bus.createStore<{ byId: ReadonlyMap<string, WatchlistQuote>; missing: ReadonlySet<string> }>({
      kind: 'quote-batch',
      targets: [target('a', '1'), target('a', '2')],
    });
    a.attach();
    vi.advanceTimersByTime(5);
    calls[0]!.handlers.onFrame({ quotes: [quote('a', '1', 1)] });
    const state = a.getSnapshot();
    expect(state.status).toBe('ready');
    if (state.status === 'ready') {
      expect(state.value.byId.get(instrumentRefKey(target('a', '1')))?.price).toBe(1);
      expect(state.value.missing.has(instrumentRefKey(target('a', '2')))).toBe(true);
    }
    bus.dispose();
  });

  test('news 的精确组合并；不同 locale 不合并', () => {
    const { transport, calls } = fakeTransport();
    const bus = createNeedBus({ transport: () => transport });
    const zh = bus.createStore({ kind: 'news', venue: 'tencent', symbol: '600519', locale: 'zh' });
    const zh2 = bus.createStore({ kind: 'news', venue: 'tencent', symbol: '600519', locale: 'zh' });
    const en = bus.createStore({ kind: 'news', venue: 'tencent', symbol: '600519', locale: 'en' });
    zh.attach();
    zh2.attach();
    en.attach();
    vi.advanceTimersByTime(5);
    expect(calls).toHaveLength(2);
    expect(calls.map((call) => call.need.kind)).toEqual(['dataset', 'dataset']);
    expect(calls[0]!.need).toMatchObject({
      key: {
        dataset: 'dsh-invest:detail-news',
        params: { venue: 'tencent', ticker: '600519', locale: 'zh' },
      },
    });
    bus.dispose();
  });


  test('session-view/journal 归一到 dataset，旧宿主回退到 exec kind', () => {
    expect(wireNeedOf({ kind: 'session-view', sessionId: 'es1' })).toMatchObject({
      kind: 'dataset',
      key: { dataset: SESSION_VIEW_DATASET_ID, params: { sessionId: 'es1', fromSeq: 0 } },
    });
    expect(wireNeedOf({ kind: 'session-journal', sessionId: 'es1' })).toMatchObject({
      kind: 'dataset',
      key: { dataset: SESSION_JOURNAL_DATASET_ID, params: { sessionId: 'es1', fromSeq: 1 } },
    });

    const { transport, calls } = fakeTransport();
    const bus = createNeedBus({ transport: () => transport });
    const store = bus.createStore({ kind: 'session-view', sessionId: 'es1' });
    store.attach();
    vi.advanceTimersByTime(5);
    expect(calls[0]!.need.kind).toBe('dataset');
    calls[0]!.handlers.onError?.('not-covered', '没有注册 dataset');
    vi.advanceTimersByTime(5);
    expect(calls[1]!.need).toMatchObject({ kind: 'exec-view', key: { sessionId: 'es1', fromSeq: 0 } });
    bus.dispose();
  });

  test('旧宿主没有 detail dataset 时回退到 detail kind', () => {
    const { transport, calls } = fakeTransport();
    const bus = createNeedBus({ transport: () => transport });
    const store = bus.createStore({ kind: 'news', venue: 'tencent', symbol: '600519', locale: 'zh' });
    store.attach();
    vi.advanceTimersByTime(5);
    expect(calls[0]!.need.kind).toBe('dataset');
    calls[0]!.handlers.onError?.('not-covered', '没有注册 dataset');
    vi.advanceTimersByTime(5);
    expect(calls).toHaveLength(2);
    expect(calls[0]!.stopped).toBe(true);
    expect(calls[1]!.need.kind).toBe('detail');
    calls[1]!.handlers.onFrame({ ok: true, section: 'news', data: { items: [] } });
    expect(store.getSnapshot().status).toBe('ready');
    bus.dispose();
  });

  test('最后一个 store 离开后等宽限再停；期间回来复用', () => {
    const { transport, calls } = fakeTransport();
    const bus = createNeedBus({ transport: () => transport, graceMs: 100 });
    const a = bus.createStore({ kind: 'price', target: target('a', '1') });
    a.attach();
    vi.advanceTimersByTime(5);
    a.detach();
    vi.advanceTimersByTime(50);
    expect(calls[0]!.stopped).toBe(false);
    const b = bus.createStore({ kind: 'price', target: target('a', '1') });
    b.attach();
    vi.advanceTimersByTime(200);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.stopped).toBe(false);
    b.detach();
    vi.advanceTimersByTime(150);
    expect(calls[0]!.stopped).toBe(true);
    bus.dispose();
  });

  test('wire 键只含身份：need 对象重建不产生第二条订阅', () => {
    const { transport, calls } = fakeTransport();
    const bus = createNeedBus({ transport: () => transport });
    const first = bus.createStore({ kind: 'orderbook', venue: 'binance', symbol: 'BTCUSDT', depth: 5 });
    first.attach();
    vi.advanceTimersByTime(5);
    const key = needKeyOf({ kind: 'orderbook', venue: 'binance', symbol: 'BTCUSDT', depth: 5 });
    expect(key).toBe(needKeyOf({ kind: 'orderbook', venue: 'binance', symbol: 'BTCUSDT', depth: 5 }));
    expect(wireNeedOf({ kind: 'orderbook', venue: 'binance', symbol: 'BTCUSDT' }).kind).toBe('orderbook');
    expect(calls).toHaveLength(1);
    bus.dispose();
  });

  test('ticker need 映射到 ticker kind，asOf 取 timestamp', () => {
    const { transport, calls } = fakeTransport();
    const bus = createNeedBus({ transport: () => transport });
    const store = bus.createStore<{ readonly last?: number; readonly timestamp: number }>({
      kind: 'ticker',
      venue: 'tencent',
      symbol: '600519',
      family: 'stock',
    });
    store.attach();
    vi.advanceTimersByTime(5);
    expect(calls[0]!.need).toEqual({
      kind: 'ticker',
      key: { venue: 'tencent', symbol: '600519', timeframe: '1m', family: 'stock' },
    });
    calls[0]!.handlers.onFrame({ last: 10, timestamp: 9 });
    const snapshot = store.getSnapshot();
    expect(snapshot.status).toBe('ready');
    if (snapshot.status === 'ready') expect(snapshot.asOf).toBe(9);
    bus.dispose();
  });

  test('dataset 载荷里的 ok:false 只是载荷字段，不是 detail 的失败信封', () => {
    const { transport, calls } = fakeTransport();
    const bus = createNeedBus({ transport: () => transport });
    const store = bus.createStore({ kind: 'dataset', id: 'demo:payload' });
    store.attach();
    vi.advanceTimersByTime(5);
    calls[0]!.handlers.onFrame({ ok: false, value: 1 });
    expect(store.getSnapshot()).toMatchObject({ status: 'ready', value: { ok: false, value: 1 } });
    bus.dispose();
  });

  test('detail 的 ok:false 折成 error，不当作数据', () => {
    const { transport, calls } = fakeTransport();
    const bus = createNeedBus({ transport: () => transport });
    const store = bus.createStore({ kind: 'news', venue: 'tencent', symbol: '600519', locale: 'zh' });
    store.attach();
    vi.advanceTimersByTime(5);
    calls[0]!.handlers.onFrame({ ok: false, code: 'not-covered', message: '没有资讯源' });
    expect(store.getSnapshot()).toMatchObject({ status: 'error', code: 'not-covered' });
    bus.dispose();
  });

  test('setTransport 后旧订阅停掉，下一次 flush 重新订阅', () => {
    const first = fakeTransport();
    const second = fakeTransport();
    let current = first.transport;
    const bus = createNeedBus({ transport: () => current });
    const store = bus.createStore({ kind: 'price', target: target('a', '1') });
    store.attach();
    vi.advanceTimersByTime(5);
    expect(first.calls).toHaveLength(1);

    current = second.transport;
    bus.setTransport(() => current);
    vi.advanceTimersByTime(25);
    expect(first.calls[0]!.stopped).toBe(true);
    expect(second.calls).toHaveLength(1);
    bus.dispose();
  });

  test('quotes 的 refreshSec/global 进分组键，不跨节奏合并', () => {
    const { transport, calls } = fakeTransport();
    const bus = createNeedBus({ transport: () => transport });
    const fast = bus.createStore({ kind: 'price', target: target('a', '1'), refreshSec: 5 });
    const slow = bus.createStore({ kind: 'price', target: target('a', '1'), refreshSec: 10 });
    const global = bus.createStore({ kind: 'price', target: target('a', '1'), global: true });
    fast.attach();
    slow.attach();
    global.attach();
    vi.advanceTimersByTime(5);
    expect(calls).toHaveLength(3);
    expect(new Set(calls.map((call) => `${String(call.need.key['refreshSec'])}/${String(call.need.key['global'])}`)))
      .toEqual(new Set(['5/false', '10/false', '5/true']));
    bus.dispose();
  });
});
