/**
 * 自选文档端口与 `ctx.invest.watchlistDocument` 门面。
 * @module tests/client/mux/watchlist-port
 */

import { describe, expect, test } from 'vitest';
import {
  createMuxWatchlistPort,
  installMuxWatchlistPort,
  muxWatchlistPort,
} from '../../../src/client/mux/port.ts';
import { createInvestWatchlistDocumentApi } from '../../../src/client/watchlist-document-api.ts';
import type { MuxClient, MuxHandlers, MuxNeed, MuxStreamStatus, MuxSubscription } from '../../../src/client/mux/client.ts';
import { createEmptyWatchlist } from '../../../src/host/watchlist/shape.ts';

class FakeClient implements MuxClient {
  pushVisibility(): void {}
  onConnError(): () => void { return () => {}; }
  onConnStatus(): () => void { return () => {}; }
  connected = true;
  readonly subs: Array<{ need: MuxNeed; handlers: MuxHandlers }> = [];
  readonly calls: string[] = [];
  private seq = 0;
  get ready(): boolean { return this.connected; }
  subscribe(need: MuxNeed, handlers: MuxHandlers): MuxSubscription {
    this.seq += 1;
    this.subs.push({ need, handlers });
    return {
      id: `${need.kind}:${this.seq}`,
      stop: () => { this.calls.push('stop'); },
      refresh: () => { this.calls.push('refresh'); },
      get status(): MuxStreamStatus { return 'live'; },
    };
  }
  onStatus(callback: (connected: boolean) => void): () => void { callback(this.connected); return () => {}; }
  dispose(): void {}
  last(): { need: MuxNeed; handlers: MuxHandlers } {
    const entry = this.subs.at(-1);
    if (entry === undefined) throw new Error('还没有订阅');
    return entry;
  }
}

const DOCUMENT = createEmptyWatchlist(0);

describe('自选文档端口', () => {
  test('kind 是 watchlist；全局只带 scope，工作区带 workspace', () => {
    const client = new FakeClient();
    const port = createMuxWatchlistPort(client);
    port.subscribe({ scope: 'global' }, { onDocument: () => {} });
    expect(client.last().need).toEqual({ kind: 'watchlist', key: { scope: 'global' } });
    port.subscribe({ workspace: '/work/demo' }, { onDocument: () => {} });
    expect(client.last().need).toEqual({ kind: 'watchlist', key: { workspace: '/work/demo' } });
  });

  test('文档帧交给回调；形状不符就丢掉', () => {
    const client = new FakeClient();
    const seen: unknown[] = [];
    createMuxWatchlistPort(client).subscribe({}, { onDocument: (frame) => { seen.push(frame); } });
    const handlers = client.last().handlers;
    handlers.onFrame({ document: DOCUMENT, revision: 0, source: 'file' }, { asOf: 1 });
    handlers.onFrame({ document: DOCUMENT, revision: '0', source: 'file' }, {});
    handlers.onFrame({ document: DOCUMENT, revision: 0, source: 'nope' }, {});
    handlers.onFrame({}, {});
    expect(seen).toEqual([{ document: DOCUMENT, revision: 0, source: 'file' }]);
  });

  test('refresh/stop 透传；门面在没有端口时返回 undefined', () => {
    const client = new FakeClient();
    const handle = createMuxWatchlistPort(client).subscribe({}, { onDocument: () => {} });
    handle.refresh();
    handle.stop();
    expect(client.calls).toEqual(['refresh', 'stop']);
    expect(createInvestWatchlistDocumentApi({ port: () => undefined }).subscribe({}, { onDocument: () => {} }))
      .toBeUndefined();
  });

  test('装上端口后门面按参数订阅', () => {
    const client = new FakeClient();
    const remove = installMuxWatchlistPort(createMuxWatchlistPort(client));
    try {
      const sub = createInvestWatchlistDocumentApi({ port: () => muxWatchlistPort() })
        .subscribe({ workspace: '/w' }, { onDocument: () => {} });
      expect(sub).toBeDefined();
      expect(client.last().need).toEqual({ kind: 'watchlist', key: { workspace: '/w' } });
    } finally {
      remove();
    }
    expect(muxWatchlistPort()).toBeUndefined();
  });
});
