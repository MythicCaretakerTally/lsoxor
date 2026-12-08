// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 客户端 store:刷新节奏、可见窗口行情、写冲突。
 *
 * 这里的断言都是「**没有**发生什么」:隐藏之后没有请求、同一可见窗口不重复取、
 * 409 之后本地文档没被覆盖。它们比「有数据」更难在手工验收里看出来。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { instrumentRefKey } from 'dsh-invest/identity';
import type { ReadResult, WatchlistApi, WriteResult } from '../../src/client/api.ts';
import { createWatchlistStore, clampRefreshSec, type WatchlistQuotesStream } from '../../src/client/store.ts';
import { createWatchlistCache, watchlistCache } from '../../src/client/cache.ts';
import type { WatchlistChangesStream, WatchlistChangesStatus } from '../../src/client/changes.ts';
import type { WatchlistDocument, WatchlistQuote } from 'dsh-invest/client/service';
import type { WatchlistRowKey } from '../../src/client/store.ts';

/** 'venue:ticker' / 'venue:market:ticker' → 结构化标的。 */
function refOf(id: string): { venue: string; market?: string; ticker: string } {
  const parts = id.split(':');
  if (parts.length >= 3) return { venue: parts[0]!, market: parts[1]!, ticker: parts.slice(2).join(':') };
  return { venue: parts[0]!, ticker: parts.slice(1).join(':') };
}

/** 对齐键。 */
function keyOf(id: string): string {
  return instrumentRefKey(refOf(id));
}

/** 可见窗口行。 */
function rowsOf(...ids: string[]): WatchlistRowKey[] {
  return ids.map(refOf);
}

/** 造一份文档。 */
function documentOf(items = 0, revision = 0): WatchlistDocument {
  return {
    schemaVersion: 3,
    revision,
    createdAt: 1,
    updatedAt: 1,
    groups: [{ id: 'g', name: '自选', parentId: null, order: 0 }],
    items: Array.from({ length: items }, (_, index) => ({
      id: `i-${index}`,
      venue: 'cn',
      ticker: String(index),
      groupId: 'g',
      order: index,
      addedAt: 1,
    })),
  };
}

/** 一只行情。 */
function quoteOf(id: string, price = 1): WatchlistQuote {
  return {
    key: keyOf(id),
    venue: refOf(id).venue,
    ticker: refOf(id).ticker,
    price,
    prevClose: 1,
    pct: 0,
    chg: 0,
    providerId: 'test:x',
    asOf: 1,
    fetchedAt: 1,
    stale: false,
  };
}

/** 一个可编程的假 API。 */
function fakeApi(initial: WatchlistDocument = documentOf(1, 3)) {
  const state = {
    document: initial,
    readCalls: 0,
    quoteCalls: [] as string[][],
    writeCalls: [] as Array<Record<string, unknown>>,
    readResult: null as ReadResult | null,
    writeResult: null as WriteResult | null,
    quoteResult: null as { ok: true; quotes: readonly WatchlistQuote[] } | { ok: false; code: string; message: string } | null,
  };
  const api: WatchlistApi = {
    async read() {
      state.readCalls += 1;
      return state.readResult ?? { ok: true, document: state.document, revision: state.document.revision, source: 'file' };
    },
    async write(_scope, body) {
      state.writeCalls.push(body as never);
      if (state.writeResult !== null) return state.writeResult;
      state.document = { ...state.document, revision: state.document.revision + 1 };
      return { ok: true, document: state.document, revision: state.document.revision };
    },
    // 目录/快照不在本文件的判据里,但接口要求它们在。
    async symbols() { return []; },
    async catalogSearch() { return { ok: true as const, q: '', rows: [], total: 0, limit: 0 }; },
    async catalogStatus() { return { ok: false as const, code: 'unavailable', message: 'test' }; },
    async catalogWarm() { return { ok: false as const, code: 'unavailable', message: 'test' }; },
    async tickers() { return []; },
    async fields() { return []; },
    async quotes(_scope, targets) {
      const ids = targets.map((target) => [target.venue, target.market, target.ticker].filter((one) => one !== undefined).join(':'));
      state.quoteCalls.push([...ids]);
      return state.quoteResult ?? { ok: true, quotes: ids.map((id) => quoteOf(id)) };
    },
  };
  return { api, state };
}

/** 一个可编程的变更推送面。 */
function fakeChanges() {
  const state = {
    onChange: undefined as (() => void) | undefined,
    status: undefined as ((status: WatchlistChangesStatus) => void) | undefined,
    subscribes: 0,
    stops: 0,
  };
  const stream: WatchlistChangesStream = {
    subscribe(onChange, onStatus) {
      state.onChange = onChange;
      state.status = onStatus;
      state.subscribes += 1;
      return () => { state.stops += 1; };
    },
  };
  return { stream, state };
}

/** 造一个 store(注入假定时器)。 */
function makeStore(options: {
  sec?: number;
  api?: ReturnType<typeof fakeApi>;
  quotesStream?: WatchlistQuotesStream;
  changesStream?: WatchlistChangesStream;
  changesRetryMs?: number;
  scope?: 'workspace' | 'global';
  onFields?: (fields: readonly { readonly id: string }[]) => void;
} = {}) {
  const target = options.api ?? fakeApi();
  const store = createWatchlistStore({
    api: target.api,
    refreshSec: options.sec ?? 5,
    now: () => 1000,
    ...(options.scope === undefined ? {} : { scope: options.scope }),
    ...(options.quotesStream === undefined ? {} : { quotesStream: options.quotesStream }),
    ...(options.changesStream === undefined ? {} : { changesStream: options.changesStream }),
    ...(options.changesRetryMs === undefined ? {} : { changesRetryMs: options.changesRetryMs }),
    ...(options.onFields === undefined ? {} : { onFields: options.onFields as never }),
  });
  return { store, ...target };
}

beforeEach(() => {
  // 单例缓存跨用例共享;不清理会让上一个用例的文档被下一个用例水合。
  watchlistCache.clear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('首次加载', () => {
  it('初始是 loading,没有文档', () => {
    const { store } = makeStore();
    const snapshot = store.getSnapshot();
    expect(snapshot.status).toBe('loading');
    expect(snapshot.document).toBeUndefined();
    expect(snapshot.selected).toBeNull();
    store.dispose();
  });

  it('refresh 成功 → ready + 文档 + 行情只取可见窗口', async () => {
    const { store, state } = makeStore();
    store.setVisible(true);
    store.setQuotesVisible([
      refOf('cn:0'),
      refOf('cn:0'),
      refOf('cn:1'),
    ]);
    await vi.waitFor(() => { expect(store.getSnapshot().status).toBe('ready'); });
    await vi.waitFor(() => { expect(state.quoteCalls.length).toBeGreaterThan(0); });
    expect(store.getSnapshot().document?.revision).toBe(3);
    // 去重后的可见窗口,按原顺序。
    expect(state.quoteCalls[0]).toEqual(['cn:0', 'cn:1']);
    expect(store.getSnapshot().quotes.get(keyOf('cn:0'))?.price).toBe(1);
    store.dispose();
  });

  it('0 / 1 / 1,234 / 10,000 行都能 ready', async () => {
    for (const count of [0, 1, 1234, 10_000]) {
      vi.useRealTimers();
      const target = fakeApi(documentOf(count, count));
      const { store } = makeStore({ api: target });
      store.setVisible(true);
      await vi.waitFor(() => { expect(store.getSnapshot().status).toBe('ready'); });
      expect(store.getSnapshot().document?.items).toHaveLength(count);
      store.dispose();
    }
  }, 30_000);

  it('刷新失败且没有文档 → unavailable + 可重试错误', async () => {
    const target = fakeApi();
    target.state.readResult = { ok: false, code: 'invalid', message: '文件坏了', retryable: true };
    const { store } = makeStore({ api: target });
    store.setVisible(true);
    await vi.waitFor(() => { expect(store.getSnapshot().status).toBe('unavailable'); });
    expect(store.getSnapshot().error).toMatchObject({ code: 'invalid', retryable: true });
    expect(store.getSnapshot().refreshing).toBe(false);
    store.dispose();
  });

  it('刷新失败但有旧文档 → 保持 ready,错误可见', async () => {
    const target = fakeApi();
    const { store } = makeStore({ api: target });
    store.setVisible(true);
    await vi.waitFor(() => { expect(store.getSnapshot().status).toBe('ready'); });
    target.state.readResult = { ok: false, code: 'unreadable', message: '磁盘', retryable: true };
    await store.refresh();
    expect(store.getSnapshot().status).toBe('ready');
    expect(store.getSnapshot().document).toBeDefined();
    expect(store.getSnapshot().error?.code).toBe('unreadable');
    store.dispose();
  });

  it('source=backup 时 stale 为真', async () => {
    const target = fakeApi();
    target.state.readResult = { ok: true, document: documentOf(1), revision: 0, source: 'backup' };
    const { store } = makeStore({ api: target });
    store.setVisible(true);
    await vi.waitFor(() => { expect(store.getSnapshot().status).toBe('ready'); });
    expect(store.getSnapshot().stale).toBe(true);
    expect(store.getSnapshot().source).toBe('backup');
    store.dispose();
  });
});

describe('刷新节奏', () => {
  it('默认 5 秒;不到点不请求,到点请求一次', async () => {
    vi.useFakeTimers();
    const { store, state } = makeStore();
    store.setVisible(true);
    await vi.advanceTimersByTimeAsync(0);
    const afterFirst = state.readCalls;
    await vi.advanceTimersByTimeAsync(4999);
    expect(state.readCalls).toBe(afterFirst);
    await vi.advanceTimersByTimeAsync(1);
    expect(state.readCalls).toBe(afterFirst + 1);
    store.dispose();
  });

  it('隐藏 → 停表;恢复 → 立即刷新一次,然后按间隔继续', async () => {
    vi.useFakeTimers();
    const { store, state } = makeStore();
    store.setVisible(true);
    await vi.advanceTimersByTimeAsync(0);
    const afterFirst = state.readCalls;
    store.setVisible(false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(state.readCalls).toBe(afterFirst);
    store.setVisible(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(state.readCalls).toBe(afterFirst + 1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(state.readCalls).toBe(afterFirst + 2);
    store.dispose();
  });

  it('setRefreshSec 夹到 1–300,并重排定时器', async () => {
    vi.useFakeTimers();
    const { store, state } = makeStore();
    store.setVisible(true);
    await vi.advanceTimersByTimeAsync(0);
    const afterFirst = state.readCalls;
    store.setRefreshSec(30);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(state.readCalls).toBe(afterFirst);
    await vi.advanceTimersByTimeAsync(1);
    expect(state.readCalls).toBe(afterFirst + 1);
    expect(clampRefreshSec(0)).toBe(1);
    expect(clampRefreshSec(301)).toBe(300);
    expect(clampRefreshSec(Number.NaN)).toBe(5);
    expect(clampRefreshSec(12.4)).toBe(12);
    store.dispose();
  });

  it('手动 refresh 不叠加并发(共享同一个在途请求)', async () => {
    const target = fakeApi();
    let release: (() => void) | undefined;
    const original = target.api.read;
    target.api.read = async (scope) => {
      await new Promise<void>((resolve) => { release = resolve; });
      return original(scope);
    };
    const { store, state } = makeStore({ api: target });
    const first = store.refresh();
    const second = store.refresh();
    expect(second).toBe(first);
    release?.();
    await first;
    expect(state.readCalls).toBe(1);
    store.dispose();
  });

  it('dispose 后不再请求,也不再通知', async () => {
    vi.useFakeTimers();
    const { store, state } = makeStore();
    let notified = 0;
    store.subscribe(() => { notified += 1; });
    store.setVisible(true);
    await vi.advanceTimersByTimeAsync(0);
    store.dispose();
    const calls = state.readCalls;
    const seen = notified;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(state.readCalls).toBe(calls);
    expect(notified).toBe(seen);
  });
});

describe('文档 diff', () => {
  it('内容没变时保留旧引用:轮询不会把整张表重建一遍', async () => {
    const target = fakeApi(documentOf(2, 3));
    const { store } = makeStore({ api: target });
    store.setVisible(true);
    await vi.waitFor(() => { expect(store.getSnapshot().status).toBe('ready'); });
    const before = store.getSnapshot().document;
    // 服务端每次返回一份新解析的对象:引用不同、内容相同。
    target.state.document = JSON.parse(JSON.stringify(target.state.document));
    await store.refresh();
    expect(store.getSnapshot().document).toBe(before);
    // 后台轮询不再闪「正在刷新」。
    expect(store.getSnapshot().refreshing).toBe(false);
    store.dispose();
  });

  it('内容不变、revision +1 时仍用最新 revision 提交(不产生假 409)', async () => {
    const target = fakeApi(documentOf(1, 3));
    const { store } = makeStore({ api: target });
    store.setVisible(true);
    await vi.waitFor(() => { expect(store.getSnapshot().status).toBe('ready'); });
    const before = store.getSnapshot().document;
    target.state.document = { ...JSON.parse(JSON.stringify(target.state.document)), revision: 4 };
    await store.refresh();
    expect(store.getSnapshot().document).toBe(before);
    await store.pin(['i-0'], true);
    expect(target.state.writeCalls.at(-1)).toMatchObject({ baseRevision: 4 });
    store.dispose();
  });

  it('内容变了才换引用', async () => {
    const target = fakeApi(documentOf(1, 3));
    const { store } = makeStore({ api: target });
    store.setVisible(true);
    await vi.waitFor(() => { expect(store.getSnapshot().status).toBe('ready'); });
    const before = store.getSnapshot().document;
    const next = JSON.parse(JSON.stringify(target.state.document));
    next.revision = 4;
    next.items.push({ ...next.items[0], id: 'i-1', ticker: 'new' });
    target.state.document = next;
    await store.refresh();
    expect(store.getSnapshot().document).not.toBe(before);
    expect(store.getSnapshot().document?.items).toHaveLength(2);
    store.dispose();
  });

  it('revision 倒退的旧响应被丢掉,不会盖掉刚写下的内容', async () => {
    const target = fakeApi(documentOf(1, 3));
    const { store } = makeStore({ api: target });
    store.setVisible(true);
    await vi.waitFor(() => { expect(store.getSnapshot().status).toBe('ready'); });
    const before = store.getSnapshot().document;
    target.state.document = { ...JSON.parse(JSON.stringify(target.state.document)), revision: 2, items: [] };
    await store.refresh();
    expect(store.getSnapshot().document).toBe(before);
    store.dispose();
  });
});

describe('行情', () => {
  it('隐藏时不取行情;恢复后取一次', async () => {
    vi.useFakeTimers();
    const { store, state } = makeStore();
    store.setQuotesVisible(rowsOf('cn:0'));
    await vi.advanceTimersByTimeAsync(200);
    expect(state.quoteCalls).toHaveLength(0);
    store.setVisible(true);
    await vi.advanceTimersByTimeAsync(200);
    expect(state.quoteCalls.length).toBeGreaterThan(0);
    store.dispose();
  });

  it('同一可见窗口不重复请求;窗口变化才取', async () => {
    vi.useFakeTimers();
    const { store, state } = makeStore();
    store.setVisible(true);
    await vi.advanceTimersByTimeAsync(0);
    store.setQuotesVisible(rowsOf('cn:0'));
    await vi.advanceTimersByTimeAsync(100);
    const afterFirst = state.quoteCalls.length;
    store.setQuotesVisible(rowsOf('cn:0'));
    await vi.advanceTimersByTimeAsync(100);
    expect(state.quoteCalls.length).toBe(afterFirst);
    store.setQuotesVisible(rowsOf('cn:1'));
    await vi.advanceTimersByTimeAsync(100);
    expect(state.quoteCalls.length).toBe(afterFirst + 1);
    store.dispose();
  });

  it('空窗口不发请求', async () => {
    vi.useFakeTimers();
    const { store, state } = makeStore();
    store.setVisible(true);
    await vi.advanceTimersByTimeAsync(0);
    store.setQuotesVisible([]);
    await vi.advanceTimersByTimeAsync(200);
    expect(state.quoteCalls).toHaveLength(0);
    store.dispose();
  });

  it('行情失败保留文档,只标 stale + error', async () => {
    vi.useFakeTimers();
    const target = fakeApi();
    target.state.quoteResult = { ok: false, code: 'quote-failed', message: '上游' };
    const { store } = makeStore({ api: target });
    store.setVisible(true);
    store.setQuotesVisible(rowsOf('cn:0'));
    await vi.advanceTimersByTimeAsync(200);
    expect(store.getSnapshot().status).toBe('ready');
    expect(store.getSnapshot().error?.code).toBe('quote-failed');
    expect(store.getSnapshot().stale).toBe(true);
    store.dispose();
  });

  it('行情更新会合并进 quotes;stale 取任一', async () => {
    vi.useFakeTimers();
    const target = fakeApi();
    target.state.quoteResult = {
      ok: true,
      quotes: [{ ...quoteOf('cn:0', 9), stale: true }],
    };
    const { store } = makeStore({ api: target });
    store.setVisible(true);
    store.setQuotesVisible(rowsOf('cn:0'));
    await vi.advanceTimersByTimeAsync(200);
    expect(store.getSnapshot().quotes.get(keyOf('cn:0'))?.price).toBe(9);
    expect(store.getSnapshot().stale).toBe(true);
    store.dispose();
  });
});

describe('行情订阅（核心的 ctx.invest.quotes）', () => {
  interface StreamCall {
    window: {
      readonly rows: readonly WatchlistRowKey[];
      readonly fields: readonly string[];
      readonly refreshSec: number;
    };
    onQuotes: (quotes: readonly WatchlistQuote[]) => void;
    onError?: (error: { readonly code: string; readonly message: string }) => void;
    onStatus?: (status: 'live' | 'retrying' | 'down') => void;
    onDelta?: (delta: { readonly upsert: readonly WatchlistQuote[]; readonly base: number; readonly seq: number }) => void;
    stopped: boolean;
  }

  function fakeStream(): { calls: StreamCall[]; stream: WatchlistQuotesStream; last: () => StreamCall } {
    const calls: StreamCall[] = [];
    return {
      calls,
      stream: {
        subscribe(window, onQuotes, onError, onStatus, onDelta) {
          const call: StreamCall = {
            window,
            onQuotes,
            stopped: false,
            ...(onError === undefined ? {} : { onError }),
            ...(onStatus === undefined ? {} : { onStatus }),
            ...(onDelta === undefined ? {} : { onDelta }),
          };
          calls.push(call);
          if (window.rows.length === 0) return undefined;
          return () => { call.stopped = true; };
        },
      },
      last() {
        const call = calls.at(-1);
        if (call === undefined) throw new Error('还没有订阅');
        return call;
      },
    };
  }

  it('有推送面就不发 HTTP：帧直接合并进 quotes', async () => {
    vi.useFakeTimers();
    const fake = fakeStream();
    const target = fakeApi();
    const { store } = makeStore({ api: target, quotesStream: fake.stream });
    store.setVisible(true);
    store.setQuotesVisible(rowsOf('cn:0', 'cn:1'));
    await vi.advanceTimersByTimeAsync(300);

    expect(target.state.quoteCalls).toHaveLength(0);
    expect(fake.last().window.rows).toEqual(rowsOf('cn:0', 'cn:1'));
    expect(fake.last().window.refreshSec).toBe(5);

    fake.last().onQuotes([{ ...quoteOf('cn:0', 7), stale: false }]);
    expect(store.getSnapshot().quotes.get(keyOf('cn:0'))?.price).toBe(7);
    expect(store.getSnapshot().lastUpdated).toBeGreaterThan(0);
    store.dispose();
    expect(fake.last().stopped).toBe(true);
  });

  it('报价流报的错在下一帧报价到达后消失', async () => {
    vi.useFakeTimers();
    const fake = fakeStream();
    const { store } = makeStore({ api: fakeApi(), quotesStream: fake.stream });
    store.setVisible(true);
    store.setQuotesVisible(rowsOf('cn:0'));
    await vi.advanceTimersByTimeAsync(300);
    fake.last().onError!({ code: 'upstream-error', message: '所有报价源都没有返回这批标的' });
    expect(store.getSnapshot().error?.message).toBe('所有报价源都没有返回这批标的');
    fake.last().onQuotes([{ ...quoteOf('cn:0', 7) }]);
    expect(store.getSnapshot().error).toBeUndefined();
    store.dispose();
  });

  it('订阅首帧就报错 → 退回 HTTP 轮询,错误随报价消失', async () => {
    vi.useFakeTimers();
    const fake = fakeStream();
    const target = fakeApi();
    const { store } = makeStore({ api: target, quotesStream: fake.stream });
    store.setVisible(true);
    store.setQuotesVisible(rowsOf('cn:0'));
    await vi.advanceTimersByTimeAsync(300);
    const first = fake.last();
    first.onError!({ code: 'upstream-error', message: '所有报价源都没有返回这批标的' });
    await vi.advanceTimersByTimeAsync(200);
    expect(first.stopped).toBe(true);
    expect(target.state.quoteCalls.length).toBeGreaterThan(0);
    expect(store.getSnapshot().error).toBeUndefined();
    store.dispose();
  });

  it('报价流报的错,一帧增量也能清掉', async () => {
    vi.useFakeTimers();
    const fake = fakeStream();
    const { store } = makeStore({ api: fakeApi(), quotesStream: fake.stream });
    store.setVisible(true);
    store.setQuotesVisible(rowsOf('cn:0'));
    await vi.advanceTimersByTimeAsync(300);
    fake.last().onQuotes([{ ...quoteOf('cn:0', 7) }]);
    fake.last().onError!({ code: 'upstream-error', message: '所有报价源都没有返回这批标的' });
    expect(store.getSnapshot().error?.code).toBe('upstream-error');
    fake.last().onDelta!({ upsert: [], base: 0, seq: 1 });
    expect(store.getSnapshot().error).toBeUndefined();
    store.dispose();
  });

  it('文档读不到的错误不会被报价帧清掉', async () => {
    vi.useFakeTimers();
    const fake = fakeStream();
    const target = fakeApi();
    target.state.readResult = { ok: false, code: 'invalid', message: '文件坏了', retryable: true };
    const { store } = makeStore({ api: target, quotesStream: fake.stream });
    store.setVisible(true);
    store.setQuotesVisible(rowsOf('cn:0'));
    await vi.advanceTimersByTimeAsync(300);
    expect(store.getSnapshot().error?.code).toBe('invalid');
    fake.last().onQuotes([{ ...quoteOf('cn:0', 7) }]);
    expect(store.getSnapshot().error?.code).toBe('invalid');
    store.dispose();
  });

  it('慢字段的 HTTP 快照不重置增量序号：不会把下一帧 delta 误判成漏帧', async () => {
    vi.useFakeTimers();
    const fake = fakeStream();
    const target = fakeApi();
    let releaseHttp: () => void = () => { /* 由下面的 Promise 赋值 */ };
    const httpGate = new Promise<void>((resolve) => { releaseHttp = resolve; });
    const quotes = target.api.quotes.bind(target.api);
    target.api.quotes = async (...args) => {
      await httpGate;
      return quotes(...args);
    };
    target.state.quoteResult = { ok: true, quotes: [{ ...quoteOf('cn:0', 99) }] };
    const { store } = makeStore({ api: target, quotesStream: fake.stream });
    store.setVisible(true);
    store.setQuotesFields(['price', 'spark']);
    store.setQuotesVisible(rowsOf('cn:0'));
    await Promise.resolve();
    expect(fake.calls).toHaveLength(1);

    fake.last().onQuotes([{ ...quoteOf('cn:0', 7) }]);
    fake.last().onDelta!({ upsert: [{ ...quoteOf('cn:0', 8) }], base: 0, seq: 1 });
    releaseHttp();
    await vi.advanceTimersByTimeAsync(300);

    fake.last().onDelta!({ upsert: [{ ...quoteOf('cn:0', 9) }], base: 1, seq: 2 });
    expect(fake.calls).toHaveLength(1);
    expect(store.getSnapshot().quotes.get(keyOf('cn:0'))?.price).toBe(9);
    store.dispose();
  });

  it('价格帧缺开高低时保留慢字段快照里的开高低', async () => {
    vi.useFakeTimers();
    const fake = fakeStream();
    const target = fakeApi();
    target.state.quoteResult = {
      ok: true,
      quotes: [{ ...quoteOf('cn:0', 99), open: 90, high: 100, low: 80 }],
    };
    const { store } = makeStore({ api: target, quotesStream: fake.stream });
    store.setVisible(true);
    store.setQuotesFields(['price', 'open', 'high', 'low', 'spark']);
    store.setQuotesVisible(rowsOf('cn:0'));
    await vi.advanceTimersByTimeAsync(300);
    fake.last().onQuotes([{ ...quoteOf('cn:0', 90) }]);
    expect(store.getSnapshot().quotes.get(keyOf('cn:0'))).toMatchObject({
      price: 90,
      open: 90,
      high: 100,
      low: 80,
    });
    store.dispose();
  });

  it('价格帧的现价越过慢字段高/低时,按现价单调补齐', async () => {
    vi.useFakeTimers();
    const fake = fakeStream();
    const target = fakeApi();
    target.state.quoteResult = {
      ok: true,
      quotes: [{ ...quoteOf('cn:0', 99), open: 90, high: 100, low: 80 }],
    };
    const { store } = makeStore({ api: target, quotesStream: fake.stream });
    store.setVisible(true);
    store.setQuotesFields(['price', 'open', 'high', 'low', 'spark']);
    store.setQuotesVisible(rowsOf('cn:0'));
    await vi.advanceTimersByTimeAsync(300);
    fake.last().onQuotes([{ ...quoteOf('cn:0', 105) }]);
    expect(store.getSnapshot().quotes.get(keyOf('cn:0'))).toMatchObject({ price: 105, high: 105, low: 80 });
    fake.last().onQuotes([{ ...quoteOf('cn:0', 70) }]);
    expect(store.getSnapshot().quotes.get(keyOf('cn:0'))).toMatchObject({ price: 70, high: 105, low: 70 });
    store.dispose();
  });

  it('跨交易日不保留上一场的 spark 与开高低;加密的滚动 spark 不清', async () => {
    vi.useFakeTimers();
    const tomorrow = 86_400_000;
    const initialSpark = { spark: [1, 2], sparkAverage: [1, 1.5], sparkVolume: [10, 20], sparkTimes: [1, 2], sparkAxis: { windows: [[1, 2]] as const } };
    const fakeA = fakeStream();
    const targetA = fakeApi();
    targetA.state.quoteResult = {
      ok: true,
      quotes: [{ ...quoteOf('cn:0', 99), ...initialSpark, open: 90, high: 100, low: 80 }],
    };
    const { store: storeA } = makeStore({ api: targetA, quotesStream: fakeA.stream });
    storeA.setVisible(true);
    storeA.setQuotesFields(['price', 'open', 'high', 'low', 'spark']);
    storeA.setQuotesVisible(rowsOf('cn:0'));
    await vi.advanceTimersByTimeAsync(300);
    fakeA.last().onQuotes([{ ...quoteOf('cn:0', 99), asOf: tomorrow }]);
    const nextA = storeA.getSnapshot().quotes.get(keyOf('cn:0'));
    expect(nextA).toMatchObject({ price: 99 });
    expect(nextA?.open).toBeUndefined();
    expect(nextA?.spark).toBeUndefined();
    expect(nextA?.sparkAxis).toBeUndefined();
    expect(nextA?.sparkVolume).toBeUndefined();
    storeA.dispose();

    const fakeC = fakeStream();
    const targetC = fakeApi();
    targetC.state.quoteResult = {
      ok: true,
      quotes: [{ ...quoteOf('cn:0', 99), spark: [1, 2], sparkAverage: [1, 1.5], sparkVolume: [10, 20], open: 90, high: 100, low: 80 }],
    };
    const { store: storeC } = makeStore({ api: targetC, quotesStream: fakeC.stream });
    storeC.setVisible(true);
    storeC.setQuotesFields(['price', 'open', 'high', 'low', 'spark']);
    storeC.setQuotesVisible(rowsOf('cn:0'));
    await vi.advanceTimersByTimeAsync(300);
    fakeC.last().onQuotes([{ ...quoteOf('cn:0', 99), asOf: tomorrow }]);
    const nextC = storeC.getSnapshot().quotes.get(keyOf('cn:0'));
    expect(nextC).toMatchObject({ price: 99, spark: [1, 2], sparkAverage: [1, 1.5], sparkVolume: [10, 20] });
    expect(nextC?.open).toBeUndefined();
    expect(nextC?.high).toBeUndefined();
    expect(nextC?.low).toBeUndefined();
    storeC.dispose();
  });

  it('同一批标的重复 setQuotesVisible 不重订；换一批才重订，且旧的被退掉', async () => {
    vi.useFakeTimers();
    const fake = fakeStream();
    const { store } = makeStore({ api: fakeApi(), quotesStream: fake.stream });
    store.setVisible(true);
    store.setQuotesVisible(rowsOf('cn:1', 'cn:0'));
    store.setQuotesVisible(rowsOf('cn:0', 'cn:1'));
    await Promise.resolve();
    expect(fake.calls).toHaveLength(1);

    store.setQuotesVisible(rowsOf('cn:1'));
    await Promise.resolve();
    expect(fake.calls).toHaveLength(2);
    expect(fake.calls[0]?.stopped).toBe(true);
    store.dispose();
  });

  it('不可见 = 退订（宿主的宽限期自己收上游）；恢复才重订', async () => {
    vi.useFakeTimers();
    const fake = fakeStream();
    const { store } = makeStore({ api: fakeApi(), quotesStream: fake.stream });
    store.setVisible(true);
    store.setQuotesVisible(rowsOf('cn:0'));
    await Promise.resolve();
    expect(fake.calls).toHaveLength(1);

    store.setVisible(false);
    expect(fake.last().stopped).toBe(true);
    store.setVisible(true);
    await Promise.resolve();
    expect(fake.calls).toHaveLength(2);
    store.dispose();
  });

  it('行情 Map 超过 500 行时只留可见窗口所在的尾部', async () => {
    const fake = fakeStream();
    const { store } = makeStore({ api: fakeApi(), quotesStream: fake.stream });
    store.setVisible(true);
    store.setQuotesVisible(rowsOf('cn:0'));
    await Promise.resolve();
    fake.last().onQuotes(Array.from({ length: 600 }, (_, index) => quoteOf(`cn:${index}`)));
    const quotes = store.getSnapshot().quotes;
    expect(quotes.size).toBe(500);
    expect(quotes.has(keyOf('cn:0'))).toBe(true);
    store.dispose();
  });

  it('节奏变了就重订，并把新的 refreshSec 交出去', async () => {
    const fake = fakeStream();
    const { store } = makeStore({ api: fakeApi(), quotesStream: fake.stream });
    store.setVisible(true);
    store.setQuotesVisible(rowsOf('cn:0'));
    await Promise.resolve();
    store.setRefreshSec(30);
    await Promise.resolve();
    expect(fake.calls).toHaveLength(2);
    expect(fake.last().window.refreshSec).toBe(30);
    store.dispose();
  });

  it('推送面说「不支持」（subscribe 返回 undefined）→ 该次起回退 HTTP 轮询', async () => {
    vi.useFakeTimers();
    const target = fakeApi();
    target.state.quoteResult = { ok: true, quotes: [{ ...quoteOf('cn:0', 3) }] };
    const stream: WatchlistQuotesStream = { subscribe: () => undefined };
    const { store } = makeStore({ api: target, quotesStream: stream });
    store.setVisible(true);
    store.setQuotesVisible(rowsOf('cn:0'));
    await vi.advanceTimersByTimeAsync(300);
    expect(target.state.quoteCalls.length).toBeGreaterThan(0);
    expect(store.getSnapshot().quotes.get(keyOf('cn:0'))?.price).toBe(3);
    store.dispose();
  });

  it('实测间隔进快照：两帧之后界面说得出「比设置慢」', async () => {
    let clock = 1_000;
    const fake = fakeStream();
    const store = createWatchlistStore({
      api: fakeApi().api,
      refreshSec: 5,
      now: () => clock,
      quotesStream: fake.stream,
    });
    store.setVisible(true);
    store.setQuotesVisible(rowsOf('cn:0'));
    await Promise.resolve();
    // 第一帧没有「间隔」可言。
    fake.last().onQuotes([quoteOf('cn:0', 1)]);
    expect(store.getSnapshot().quoteGapMs).toBeUndefined();

    clock += 12_000;
    fake.last().onQuotes([quoteOf('cn:0', 2)]);
    expect(store.getSnapshot().quoteGapMs).toBe(12_000);
    store.dispose();
  });

  it('cells 随行合并进 snapshot', async () => {
    const fake = fakeStream();
    const { store } = makeStore({ api: fakeApi(), quotesStream: fake.stream });
    store.setVisible(true);
    store.setQuotesVisible(rowsOf('cn:0'));
    await Promise.resolve();
    fake.last().onQuotes([{ ...quoteOf('cn:0'), cells: { turnover: 1.5 } }]);
    expect(store.getSnapshot().quotes.get(keyOf('cn:0'))?.cells).toEqual({ turnover: 1.5 });
    store.dispose();
  });

  it('可见行 + 可见列组成一次订阅；行/列变化才重订', async () => {
    const fake = fakeStream();
    const { store } = makeStore({ api: fakeApi(), quotesStream: fake.stream });
    store.setVisible(true);
    store.setQuotesVisible([
      { venue: 'x', ticker: 'b', market: 'stock' }, { venue: 'x', ticker: 'a' },
    ]);
    store.setQuotesFields(['turnover', 'price']);
    await Promise.resolve();
    expect(fake.calls).toHaveLength(1);
    expect(fake.last().window.rows).toEqual([
      { venue: 'x', ticker: 'a' }, { venue: 'x', ticker: 'b', market: 'stock' },
    ]);
    expect(fake.last().window.fields).toEqual(['price', 'turnover']);

    store.setQuotesFields(['price']);
    await Promise.resolve();
    expect(fake.calls).toHaveLength(2);

    store.setQuotesVisible([
      { venue: 'x', ticker: 'a' }, { venue: 'x', ticker: 'b', market: 'stock' },
    ]);
    await Promise.resolve();
    expect(fake.calls).toHaveLength(2);
    store.dispose();
  });

  it('增量帧按 seq 合并；空增量推进 lastUpdated；base 对不上重订', async () => {
    vi.useFakeTimers();
    const fake = fakeStream();
    const { store } = makeStore({ api: fakeApi(), quotesStream: fake.stream });
    store.setVisible(true);
    store.setQuotesVisible(rowsOf('cn:0'));
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.calls).toHaveLength(1);

    fake.last().onQuotes([quoteOf('cn:0', 1)]);
    expect(store.getSnapshot().quotes.get(keyOf('cn:0'))?.price).toBe(1);

    fake.last().onDelta?.({ upsert: [quoteOf('cn:0', 2)], base: 0, seq: 1 });
    expect(store.getSnapshot().quotes.get(keyOf('cn:0'))?.price).toBe(2);

    const before = store.getSnapshot().lastUpdated;
    fake.last().onDelta?.({ upsert: [], base: 1, seq: 2 });
    expect(store.getSnapshot().quotes.get(keyOf('cn:0'))?.price).toBe(2);
    expect(store.getSnapshot().lastUpdated).toBeGreaterThanOrEqual(before);

    fake.last().onDelta?.({ upsert: [quoteOf('cn:0', 3)], base: 99, seq: 100 });
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.calls.length).toBeGreaterThan(1);
    store.dispose();
  });

  it('全部列隐藏时仍订行契约（字段为空，宿主补四字段）', async () => {
    const fake = fakeStream();
    const { store } = makeStore({ api: fakeApi(), quotesStream: fake.stream });
    store.setVisible(true);
    store.setQuotesVisible(rowsOf('cn:0'));
    store.setQuotesFields([]);
    await Promise.resolve();
    expect(fake.calls).toHaveLength(1);
    expect(fake.last().window.rows).toEqual(rowsOf('cn:0'));
    expect(fake.last().window.fields).toEqual([]);
    store.dispose();
  });

  it('空可见窗口不订阅', async () => {
    const fake = fakeStream();
    const { store } = makeStore({ api: fakeApi(), quotesStream: fake.stream });
    store.setVisible(true);
    store.setQuotesVisible([]);
    await Promise.resolve();
    expect(fake.calls).toHaveLength(0);
    store.dispose();
  });

  it('订阅进终态（down）→ 回退 HTTP 拉一次，不让行情永远停住', async () => {
    vi.useFakeTimers();
    const target = fakeApi();
    target.state.quoteResult = { ok: true, quotes: [{ ...quoteOf('cn:0', 4) }] };
    const fake = fakeStream();
    const { store } = makeStore({ api: target, quotesStream: fake.stream });
    store.setVisible(true);
    store.setQuotesVisible(rowsOf('cn:0'));
    await Promise.resolve();
    expect(target.state.quoteCalls).toHaveLength(0);

    fake.last().onStatus?.('down');
    await vi.advanceTimersByTimeAsync(200);
    expect(target.state.quoteCalls.length).toBeGreaterThan(0);
    expect(fake.last().stopped).toBe(true);
    store.dispose();
  });
});

describe('写', () => {
  it('add/remove/move/pin/setView/patch/replace 都带 baseRevision', async () => {
    const { store, state } = makeStore();
    store.setVisible(true);
    await vi.waitFor(() => { expect(store.getSnapshot().document).toBeDefined(); });
    const base = store.getSnapshot().document?.revision ?? 0;
    expect(await store.add([{ venue: 'cn', ticker: '1', groupId: 'g' }])).toBe(true);
    expect(await store.remove(['i-0'])).toBe(true);
    expect(await store.move(['i-0'], 'g')).toBe(true);
    expect(await store.pin(['i-0'], true)).toBe(true);
    expect(await store.setView({ sort: { key: 'pct', dir: 'desc' }, columns: [] })).toBe(true);
    expect(await store.patch(() => ({ groups: [] }))).toBe(true);
    expect(await store.replace(documentOf(2))).toBe(true);
    expect(state.writeCalls).toHaveLength(7);
    // 每次写都带 baseRevision(服务端每次成功写会推进 revision,所以只钉第一条)。
    expect(state.writeCalls[0]?.['baseRevision']).toBe(base);
    for (const call of state.writeCalls) expect(call['baseRevision']).toBeTypeOf('number');
    // patch 只发改动的字段;整份替换才发 document。
    expect(state.writeCalls[5]?.['patch']).toEqual({ groups: [] });
    expect(state.writeCalls[5]?.['document']).toBeUndefined();
    expect(state.writeCalls[6]?.['document']).toBeDefined();
    store.dispose();
  });

  it('removeInstrument 走 remove-instrument', async () => {
    const { store, state } = makeStore();
    store.setVisible(true);
    await vi.waitFor(() => { expect(store.getSnapshot().document).toBeDefined(); });
    await store.removeInstrument({ venue: 'cn', ticker: '0' });
    expect((state.writeCalls[0]?.['ops'] as Array<{ kind: string }>)[0]?.kind).toBe('remove-instrument');
    store.dispose();
  });

  it('409 → error 带 stale-revision,本地文档不被覆盖', async () => {
    const target = fakeApi();
    const { store } = makeStore({ api: target });
    store.setVisible(true);
    await vi.waitFor(() => { expect(store.getSnapshot().document).toBeDefined(); });
    const before = store.getSnapshot().document;
    target.state.writeResult = { ok: false, code: 'stale-revision', message: '冲突', revision: 9 };
    expect(await store.add([{ venue: 'cn', ticker: '1', groupId: 'g' }])).toBe(false);
    expect(store.getSnapshot().document).toBe(before);
    expect(store.getSnapshot().error).toMatchObject({ code: 'stale-revision', retryable: false });
    expect(store.getSnapshot().refreshing).toBe(false);
    store.dispose();
  });

  it('没有文档时写直接 false(不猜 baseRevision)', async () => {
    const { store, state } = makeStore();
    expect(await store.add([{ venue: 'cn', ticker: '1', groupId: 'g' }])).toBe(false);
    expect(state.writeCalls).toHaveLength(0);
    store.dispose();
  });

  it('写成功清掉错误、采用核心返回的文档', async () => {
    const target = fakeApi();
    const { store } = makeStore({ api: target });
    store.setVisible(true);
    await vi.waitFor(() => { expect(store.getSnapshot().document).toBeDefined(); });
    target.state.writeResult = { ok: true, document: documentOf(2, 8), revision: 8 };
    expect(await store.remove(['i-0'])).toBe(true);
    expect(store.getSnapshot().document?.revision).toBe(8);
    expect(store.getSnapshot().error).toBeUndefined();
    store.dispose();
  });
});

describe('选中与通知', () => {
  it('select 变化才通知', () => {
    const { store } = makeStore();
    let notified = 0;
    store.subscribe(() => { notified += 1; });
    store.select('i-0');
    store.select('i-0');
    expect(notified).toBe(1);
    expect(store.getSnapshot().selected).toBe('i-0');
    store.select(null);
    expect(notified).toBe(2);
    store.dispose();
  });

  it('坏订阅者被隔离', () => {
    const { store } = makeStore();
    const seen: string[] = [];
    store.subscribe(() => { seen.push('bad'); throw new Error('boom'); });
    store.subscribe(() => { seen.push('good'); });
    store.select('i-1');
    expect(seen).toEqual(['bad', 'good']);
    store.dispose();
  });

  it('setVisible 的幂等与通知', () => {
    const { store } = makeStore();
    let notified = 0;
    store.subscribe(() => { notified += 1; });
    store.setVisible(true);
    store.setVisible(true);
    // 可见性一次 + 刷新开始一次(refreshing=true);第二次 setVisible 是无操作。
    expect(notified).toBe(2);
    expect(store.getSnapshot().visible).toBe(true);
    store.dispose();
  });
});

describe('文档帧应用', () => {
  it('完整帧直接采用，不再发 HTTP 读', async () => {
    const { store, state } = makeStore();
    store.setVisible(true);
    await store.refresh();
    expect(state.readCalls).toBe(1);
    store.applyDocumentFrame({ revision: 9, source: 'file', document: documentOf(2, 9) });
    expect(state.readCalls).toBe(1);
    expect(store.getSnapshot().document?.revision).toBe(9);
    expect(store.getSnapshot().document?.items).toHaveLength(2);
    store.dispose();
  });

  it('帧里的字段目录交给 onFields', async () => {
    const onFields = vi.fn();
    const { store } = makeStore({ onFields });
    store.setVisible(true);
    await store.refresh();
    const base = store.getSnapshot().document?.revision ?? 0;
    store.applyDocumentFrame({
      revision: base,
      source: 'file',
      delta: { baseRevision: base },
      fields: [{ id: 'open', kind: 'price' }],
    });
    expect(onFields).toHaveBeenCalledWith([{ id: 'open', kind: 'price' }]);
    store.dispose();
  });

  it('基准匹配时应用增量；基准不匹配时回整份读取', async () => {
    const { store, state } = makeStore();
    store.setVisible(true);
    await store.refresh();
    expect(state.readCalls).toBe(1);
    const base = store.getSnapshot().document?.revision ?? 0;
    const changed = { ...documentOf(1, base + 1).items[0]!, order: 7 };
    store.applyDocumentFrame({
      revision: base + 1,
      source: 'file',
      delta: { baseRevision: base, items: { upsert: [changed] } },
    });
    expect(state.readCalls).toBe(1);
    expect(store.getSnapshot().document?.revision).toBe(base + 1);
    expect(store.getSnapshot().document?.items[0]?.order).toBe(7);

    store.applyDocumentFrame({
      revision: base + 2,
      source: 'file',
      delta: { baseRevision: base + 99, items: { remove: ['i-0'] } },
    });
    await vi.waitFor(() => { expect(state.readCalls).toBeGreaterThan(1); });
    store.dispose();
  });
});

describe('文档变更推送', () => {
  it('推送在管时不按 refreshSec 轮询;一次变更只读一次文档', async () => {
    vi.useFakeTimers();
    const changes = fakeChanges();
    const { store, state } = makeStore({ sec: 5, changesStream: changes.stream });
    store.setVisible(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(state.readCalls).toBe(1);
    expect(changes.state.subscribes).toBe(1);

    // 跨过两个刷新周期:没有推送就一次文档请求都不发。
    await vi.advanceTimersByTimeAsync(12_000);
    expect(state.readCalls).toBe(1);

    changes.state.onChange?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(state.readCalls).toBe(2);
    store.dispose();
  });

  it('推送断开后退回轮询,并按重连间隔重新订阅', async () => {
    vi.useFakeTimers();
    const changes = fakeChanges();
    const { store, state } = makeStore({ sec: 5, changesStream: changes.stream, changesRetryMs: 30_000 });
    store.setVisible(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(state.readCalls).toBe(1);

    changes.state.status?.('down');
    await vi.advanceTimersByTimeAsync(5_000);
    expect(state.readCalls).toBe(2);

    // 30s 后重连;再连上就停止轮询。
    await vi.advanceTimersByTimeAsync(25_000);
    expect(changes.state.subscribes).toBe(2);
    changes.state.status?.('live');
    const reads = state.readCalls;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(state.readCalls).toBe(reads);
    store.dispose();
  });

  it('不可见时退订，恢复时重新订阅', async () => {
    const changes = fakeChanges();
    const { store } = makeStore({ changesStream: changes.stream });
    store.setVisible(true);
    await vi.waitFor(() => { expect(changes.state.subscribes).toBe(1); });
    store.setVisible(false);
    expect(changes.state.stops).toBe(1);
    store.setVisible(true);
    await vi.waitFor(() => { expect(changes.state.subscribes).toBe(2); });
    store.dispose();
  });
});

describe('缓存', () => {
  it('缓存命中时首帧直接给出文档与行情', () => {
    const cache = createWatchlistCache();
    cache.rememberDocument('workspace', { document: documentOf(2, 5), revision: 5, source: 'file' });
    cache.rememberQuotes('workspace', [quoteOf('cn:0', 9)]);
    const { api } = fakeApi(documentOf(2, 6));
    const store = createWatchlistStore({ api, cache });
    const snapshot = store.getSnapshot();
    expect(snapshot.status).toBe('ready');
    expect(snapshot.document?.revision).toBe(5);
    expect(snapshot.quotes.get(keyOf('cn:0'))?.price).toBe(9);
    store.dispose();
  });

  it('挂载后才写进缓存的行情，在第一次需要行情时补读', async () => {
    const { store } = makeStore({ api: fakeApi(), quotesStream: undefined });
    watchlistCache.rememberQuotes('workspace', [quoteOf('cn:0', 9)]);
    store.setVisible(true);
    store.setQuotesVisible(rowsOf('cn:0'));
    await Promise.resolve();
    expect(store.getSnapshot().quotes.get(keyOf('cn:0'))?.price).toBe(9);
    store.dispose();
  });

  it('水合后未完成首次读时，写要等读返回再发', async () => {
    const cache = createWatchlistCache();
    cache.rememberDocument('workspace', { document: documentOf(1, 4), revision: 4, source: 'file' });
    const { api, state } = fakeApi(documentOf(1, 7));
    let release = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const read = api.read.bind(api);
    api.read = async (scope) => {
      await gate;
      return read(scope);
    };
    const store = createWatchlistStore({ api, cache });
    const writing = store.pin(['i-0'], true);
    await Promise.resolve();
    expect(state.writeCalls).toHaveLength(0);
    release();
    expect(await writing).toBe(true);
    expect(state.writeCalls[0]?.['baseRevision']).toBe(7);
    store.dispose();
  });

  it('缓存里的文档来自备份时,水合后仍标记 stale', () => {
    const cache = createWatchlistCache();
    cache.rememberDocument('workspace', { document: documentOf(1, 3), revision: 3, source: 'backup' });
    const { api } = fakeApi(documentOf(1, 3));
    const store = createWatchlistStore({ api, cache });
    expect(store.getSnapshot().stale).toBe(true);
    expect(store.getSnapshot().source).toBe('backup');
    store.dispose();
  });

  it('水合后派生写用的是服务端读到的新文档，不是缓存那份', async () => {
    const cachedDoc = documentOf(1, 4);
    const cache = createWatchlistCache();
    cache.rememberDocument('workspace', { document: cachedDoc, revision: 4, source: 'file' });
    const server = {
      ...documentOf(1, 7),
      groups: [...documentOf(1, 7).groups, { id: 'g-new', name: '别的窗口加的', parentId: null, order: 1 }],
    };
    const { api, state } = fakeApi(server);
    const store = createWatchlistStore({ api, cache });
    const ok = await store.patch((document) => ({ groups: document.groups }));
    expect(ok).toBe(true);
    const patch = state.writeCalls[0]?.['patch'] as { groups: Array<{ id: string }> };
    expect(patch.groups.map((one) => one.id)).toEqual(['g', 'g-new']);
    store.dispose();
  });

  it('createGroup 不会把服务端新增的分组覆盖掉', async () => {
    const cache = createWatchlistCache();
    cache.rememberDocument('workspace', { document: documentOf(1, 4), revision: 4, source: 'file' });
    const server = {
      ...documentOf(1, 7),
      groups: [...documentOf(1, 7).groups, { id: 'g-new', name: '别的窗口加的', parentId: null, order: 1 }],
    };
    const { api, state } = fakeApi(server);
    const store = createWatchlistStore({ api, cache });
    const id = await store.createGroup('新组');
    expect(id).toBeDefined();
    const patch = state.writeCalls[0]?.['patch'] as { groups: Array<{ id: string }> };
    expect(patch.groups.map((one) => one.id)).toContain('g-new');
    expect(patch.groups).toHaveLength(3);
    store.dispose();
  });

  it('写成功后把新文档写回缓存', async () => {
    const cache = createWatchlistCache();
    const { api } = fakeApi(documentOf(1, 4));
    const store = createWatchlistStore({ api, cache });
    store.setVisible(true);
    await store.refresh();
    expect(cache.document('workspace')?.revision).toBe(4);
    expect(await store.pin(['i-0'], true)).toBe(true);
    expect(cache.document('workspace')?.revision).toBe(5);
    store.dispose();
  });

  it('服务端 revision 比缓存旧时仍能水合并写', async () => {
    const cache = createWatchlistCache();
    cache.rememberDocument('workspace', { document: documentOf(1, 10), revision: 10, source: 'file' });
    const { api, state } = fakeApi(documentOf(1, 3));
    const store = createWatchlistStore({ api, cache });
    store.setVisible(true);
    await store.refresh();
    expect(await store.pin(['i-0'], true)).toBe(true);
    expect(state.writeCalls[0]?.['baseRevision']).toBe(3);
    store.dispose();
  });

  it('写前等待首读时先进入 refreshing', async () => {
    const cache = createWatchlistCache();
    cache.rememberDocument('workspace', { document: documentOf(1, 4), revision: 4, source: 'file' });
    const { api } = fakeApi(documentOf(1, 7));
    let release = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const read = api.read.bind(api);
    api.read = async (scope) => { await gate; return read(scope); };
    const store = createWatchlistStore({ api, cache });
    const writing = store.pin(['i-0'], true);
    await Promise.resolve();
    await Promise.resolve();
    expect(store.getSnapshot().refreshing).toBe(true);
    release();
    await writing;
    store.dispose();
  });

  it('水合后的第一帧不把缓存年龄算成实测间隔', async () => {
    const cache = createWatchlistCache({ now: () => 1000 });
    cache.rememberDocument('workspace', { document: documentOf(1, 1), revision: 1, source: 'file' });
    cache.rememberQuotes('workspace', [quoteOf('cn:0', 9)]);
    const { api } = fakeApi(documentOf(1, 1));
    const store = createWatchlistStore({ api, cache, now: () => 60_000 });
    store.setVisible(true);
    store.setQuotesVisible(rowsOf('cn:0'));
    await store.refresh();
    // 缓存是 59 秒前写的;那不是「相邻两帧的实测间隔」,不能报成慢。
    expect(store.getSnapshot().quoteGapMs).toBeUndefined();
    store.dispose();
  });

  it('读到的新文档与行情帧写回缓存', async () => {
    const cache = createWatchlistCache();
    const { api } = fakeApi(documentOf(1, 8));
    const store = createWatchlistStore({ api, cache });
    store.setVisible(true);
    store.setQuotesVisible(rowsOf('cn:0'));
    store.setQuotesFields(['price']);
    await store.refresh();
    expect(cache.document('workspace')?.revision).toBe(8);
    const frame = cache.quotes('workspace');
    expect(frame?.quotes.map((one) => one.key)).toEqual([keyOf('cn:0')]);
    store.dispose();
  });
});
