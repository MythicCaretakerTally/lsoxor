// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 报价端口与 `ctx.invest.quotes` 门面：有端口就订阅，没端口就明确说「不支持」。
 * @module tests/client/mux/quotes-port
 */

import { describe, expect, test } from 'vitest';
import {
  createMuxQuotesPort,
  installMuxQuotesPort,
  muxQuotesPort,
} from '../../../src/client/mux/port.ts';
import { createInvestQuotesApi } from '../../../src/client/quotes-api.ts';
import type { MuxClient, MuxHandlers, MuxNeed, MuxStreamStatus, MuxSubscription } from '../../../src/client/mux/client.ts';
import type { WatchlistQuote } from '../../../src/shared/watchlist.ts';
import { instrumentRefKey } from '../../../src/shared/invest/identity.ts';

class FakeClient implements MuxClient {
  pushVisibility(): void {}
  onConnError(): () => void { return () => {}; }
  onConnStatus(): () => void { return () => {}; }

  connected = true;
  readonly subs: Array<{ need: MuxNeed; handlers: MuxHandlers }> = [];
  private seq = 0;
  get ready(): boolean { return this.connected; }

  subscribe(need: MuxNeed, handlers: MuxHandlers): MuxSubscription {
    this.seq += 1;
    const entry = { need, handlers };
    this.subs.push(entry);
    return { id: `${need.kind}:${this.seq}`, stop: () => {}, refresh: () => {}, get status(): MuxStreamStatus { return 'retrying'; } };
  }

  onStatus(callback: (connected: boolean) => void): () => void { callback(this.connected); return () => {}; }
  dispose(): void {}
  last(): { need: MuxNeed; handlers: MuxHandlers } {
    const entry = this.subs.at(-1);
    if (entry === undefined) throw new Error('还没有订阅');
    return entry;
  }
}

const QUOTE = {
  key: instrumentRefKey({ venue: 'cn', ticker: '0' }),
  venue: 'cn',
  ticker: '0',
  price: 9,
} as unknown as WatchlistQuote;

describe('端口', () => {
  test('key 带 rows/fields/refreshSec，kind 是 quotes', () => {
    const client = new FakeClient();
    const seen: Array<readonly WatchlistQuote[]> = [];
    createMuxQuotesPort(client).subscribeRows(
      { rows: [{ venue: 'a', ticker: '1', market: 'stock' }], fields: ['turnover'], refreshSec: 5 },
      { onQuotes: (quotes) => seen.push(quotes) },
    );
    expect(client.last().need).toEqual({
      kind: 'quotes',
      key: { rows: [{ venue: 'a', ticker: '1', market: 'stock' }], fields: ['turnover'], refreshSec: 5 },
    });
    client.last().handlers.onFrame({ quotes: [QUOTE] }, {});
    expect(seen).toEqual([[QUOTE]]);
  });

  test('{quotes} 帧交给回调；不是数组就丢掉', () => {
    const client = new FakeClient();
    const seen: Array<readonly WatchlistQuote[]> = [];
    createMuxQuotesPort(client).subscribeRows({ rows: [{ venue: 'cn', ticker: '0' }] }, { onQuotes: (quotes) => seen.push(quotes) });
    const handlers = client.last().handlers;
    handlers.onFrame({ quotes: [QUOTE] }, {});
    handlers.onFrame({ quotes: 'nope' }, {});
    handlers.onFrame(QUOTE, {});
    expect(seen).toEqual([[QUOTE]]);
  });

  test('错误与状态原样转发（页面据此回退 HTTP）', () => {
    const client = new FakeClient();
    const errors: string[] = [];
    const states: string[] = [];
    createMuxQuotesPort(client).subscribeRows({ rows: [{ venue: 'cn', ticker: '0' }] }, {
      onQuotes: () => {},
      onError: (code) => errors.push(code),
      onStatus: (status) => states.push(status),
    });
    const handlers = client.last().handlers;
    handlers.onError?.('upstream-error', '慢点');
    handlers.onStatus?.('down');
    expect(errors).toEqual(['upstream-error']);
    expect(states).toEqual(['down']);
  });
});

describe('ctx.invest.quotes 门面', () => {
  test('没有端口时 subscribeRows 返回 undefined（调用方继续自己轮询）', () => {
    const api = createInvestQuotesApi({ port: () => undefined });
    expect(api.subscribeRows({ rows: [{ venue: 'cn', ticker: '0' }] }, { onQuotes: () => {} })).toBeUndefined();
  });

  test('端口晚到也能用：每次调用时再解析', () => {
    const client = new FakeClient();
    let port = muxQuotesPort();
    const api = createInvestQuotesApi({ port: () => port });
    expect(api.subscribeRows({ rows: [{ venue: 'cn', ticker: '0' }] }, { onQuotes: () => {} })).toBeUndefined();

    port = createMuxQuotesPort(client);
    const quotes: Array<readonly WatchlistQuote[]> = [];
    const stop = api.subscribeRows({ rows: [{ venue: 'cn', ticker: '0' }], refreshSec: 10 }, { onQuotes: (list) => quotes.push(list) });
    expect(stop).toBeTypeOf('function');
    expect(client.last().need).toEqual({
      kind: 'quotes',
      key: { rows: [{ venue: 'cn', ticker: '0' }], refreshSec: 10 },
    });
    client.last().handlers.onFrame({ quotes: [QUOTE] }, {});
    expect(quotes).toEqual([[QUOTE]]);
  });

  test('装配：装上取得到，卸下就缺席', () => {
    const port = createMuxQuotesPort(new FakeClient());
    const remove = installMuxQuotesPort(port);
    expect(muxQuotesPort()).toBe(port);
    remove();
    expect(muxQuotesPort()).toBeUndefined();
  });
});
