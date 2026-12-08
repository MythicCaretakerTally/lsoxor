// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 执行会话端口：视图按 seq 对齐、缺口要一份快照、日志原样转发、放弃才报错。
 * @module tests/client/mux/executor-port
 */

import { describe, expect, test } from 'vitest';
import { createMuxExecutorPort, installMuxExecutorPort, muxExecutorPort } from '../../../src/client/mux/port.ts';
import type { MuxClient, MuxHandlers, MuxNeed, MuxStreamStatus, MuxSubscription } from '../../../src/client/mux/client.ts';
import type { ExecutorJournalFrame, ExecutorSessionView } from 'dsh-invest-executor-api';
import { SESSION_JOURNAL_DATASET_ID, SESSION_VIEW_DATASET_ID } from '../../../src/shared/invest/session.ts';
import { subscribeExecutorJournal, subscribeExecutorSessionView } from '../../../src/client/executor-session-api.ts';

class FakeClient implements MuxClient {
  pushVisibility(): void {}
  onConnError(): () => void { return () => {}; }
  onConnStatus(): () => void { return () => {}; }

  connected = true;
  readonly subs: Array<{ id: string; need: MuxNeed; handlers: MuxHandlers; refreshed: number; stopped: boolean }> = [];
  private seq = 0;
  private readonly listeners = new Set<(connected: boolean) => void>();
  get ready(): boolean { return this.connected; }

  subscribe(need: MuxNeed, handlers: MuxHandlers): MuxSubscription {
    this.seq += 1;
    const entry = { id: `${need.kind}:${this.seq}`, need, handlers, refreshed: 0, stopped: false };
    this.subs.push(entry);
    return {
      id: entry.id,
      stop: () => { entry.stopped = true; },
      refresh: () => { entry.refreshed += 1; },
      get status(): MuxStreamStatus { return 'retrying'; },
    };
  }

  onStatus(callback: (connected: boolean) => void): () => void {
    this.listeners.add(callback);
    callback(this.connected);
    return () => { this.listeners.delete(callback); };
  }

  dispose(): void {}
  last(): { need: MuxNeed; handlers: MuxHandlers; refreshed: number; stopped: boolean } {
    const entry = this.subs.at(-1);
    if (entry === undefined) throw new Error('还没有订阅');
    return entry;
  }
}

const view = (): ExecutorSessionView => ({ executorSessionId: 'es_1', asOfSeq: 3 } as unknown as ExecutorSessionView);

describe('exec-equity 端口', () => {
  test('订阅 kind 与会话、帧转成点、带 hasOlder、退订即停', () => {
    const client = new FakeClient();
    const batches: Array<{ points: unknown; hasOlder: boolean }> = [];
    const stop = createMuxExecutorPort(client).subscribeEquity('es_1', {
      onPoints: (points, hasOlder) => batches.push({ points, hasOlder }),
    });
    expect(client.last().need).toEqual({ kind: 'exec-equity', key: { sessionId: 'es_1' } });
    client.last().handlers.onFrame({
      points: [{ at: 1, equity: 10, cash: 5, positionsValue: 5, accountId: 'a1' }],
      hasOlder: true,
    }, {});
    expect(batches).toEqual([{
      points: [{ at: 1, equity: 10, cash: 5, positionsValue: 5, accountId: 'a1' }],
      hasOlder: true,
    }]);
    stop();
    expect(client.last().stopped).toBe(true);
  });
});

describe('exec-view 端口', () => {
  test('订阅 key 带会话与游标，走 session-view dataset', () => {
    const client = new FakeClient();
    createMuxExecutorPort(client).subscribeView('es_1', 7, { onView: () => {} });
    expect(client.last().need).toEqual({
      kind: 'dataset',
      key: { dataset: SESSION_VIEW_DATASET_ID, params: { sessionId: 'es_1', fromSeq: 7 } },
    });
  });

  test('replace 重置、patch 按序合并；重复与倒序丢弃', () => {
    const client = new FakeClient();
    const events: string[] = [];
    createMuxExecutorPort(client).subscribeView('es_1', 4, {
      onView: (next) => events.push(`view:${String(next.asOfSeq)}`),
      onPatch: (patch) => events.push(`patch:${String(patch.asOfSeq)}`),
    });
    const handlers = client.last().handlers;
    handlers.onFrame({ type: 'view/replace', seq: 3, view: view() }, {});
    handlers.onFrame({ type: 'view/patch', seq: 4, patch: { asOfSeq: 4 } }, {});
    handlers.onFrame({ type: 'view/patch', seq: 4, patch: { asOfSeq: 4 } }, {});
    handlers.onFrame({ type: 'view/patch', seq: 2, patch: { asOfSeq: 2 } }, {});

    expect(events).toEqual(['view:3', 'patch:4']);
  });

  test('跳号时向宿主要一次快照，拿到 replace 之前不再拼 patch', () => {
    const client = new FakeClient();
    const patches: number[] = [];
    createMuxExecutorPort(client).subscribeView('es_1', 4, {
      onView: () => {},
      onPatch: (patch) => patches.push(Number(patch.asOfSeq)),
    });
    const handlers = client.last().handlers;
    handlers.onFrame({ type: 'view/replace', seq: 3, view: view() }, {});
    handlers.onFrame({ type: 'view/patch', seq: 9, patch: { asOfSeq: 9 } }, {});
    handlers.onFrame({ type: 'view/patch', seq: 10, patch: { asOfSeq: 10 } }, {});

    expect(client.subs).toHaveLength(2);
    expect(client.last().need).toEqual({
      kind: 'dataset',
      key: { dataset: SESSION_VIEW_DATASET_ID, params: { sessionId: 'es_1', fromSeq: 0 } },
    });
    expect(patches).toEqual([]);

    client.last().handlers.onFrame({ type: 'view/replace', seq: 10, view: view() }, {});
    client.last().handlers.onFrame({ type: 'view/patch', seq: 11, patch: { asOfSeq: 11 } }, {});
    expect(patches).toEqual([11]);
  });

  test('只有 down 才报错；retrying 不打扰页面', () => {
    const client = new FakeClient();
    const errors: string[] = [];
    createMuxExecutorPort(client).subscribeView('es_1', 4, { onView: () => {}, onError: (error) => errors.push(error.message) });
    const handlers = client.last().handlers;
    handlers.onStatus?.('retrying');
    expect(errors).toEqual([]);
    handlers.onStatus?.('down');
    expect(errors).toEqual(['executor-stream-down']);
  });

  test('退订之后再报错也不回到页面', () => {
    const client = new FakeClient();
    const errors: string[] = [];
    const stop = createMuxExecutorPort(client).subscribeView('es_1', 4, { onView: () => {}, onError: (error) => errors.push(error.message) });
    const handlers = client.last().handlers;
    stop();
    expect(client.last().stopped).toBe(true);
    handlers.onStatus?.('down');
    expect(errors).toEqual([]);
  });
});

describe('exec-view 端口的断流语义', () => {
  test('可重试错误不拆订阅，宿主自愈后帧继续到达', () => {
    const client = new FakeClient();
    const errors: string[] = [];
    createMuxExecutorPort(client).subscribeView('es_1', 4, {
      onView: () => {},
      onError: (error) => errors.push(error.message),
    });
    const handlers = client.last().handlers;
    handlers.onError?.('upstream-error', '暂时读不到');
    expect(client.last().stopped).toBe(false);
    expect(errors).toEqual(['executor-session-stream-upstream-error:暂时读不到']);
    handlers.onFrame({ type: 'view/patch', seq: 5, patch: { asOfSeq: 5 } }, {});
  });

  test('链路级 down 保留订阅；宿主终结才停订阅', () => {
    const client = new FakeClient();
    const errors: string[] = [];
    createMuxExecutorPort(client).subscribeView('es_1', 4, { onView: () => {}, onError: (error) => errors.push(error.message) });
    const handlers = client.last().handlers;
    client.connected = false;
    handlers.onStatus?.('down');
    expect(client.last().stopped).toBe(false);
    expect(errors).toEqual([]);
    // 链路恢复后宿主判终结：这一次才是真的不再产帧。
    client.connected = true;
    handlers.onStatus?.('down');
    expect(client.last().stopped).toBe(true);
    expect(errors).toEqual(['executor-stream-down']);
  });

  test('宿主判终结的错误码才停订阅', () => {
    const client = new FakeClient();
    const errors: string[] = [];
    createMuxExecutorPort(client).subscribeView('es_1', 4, { onView: () => {}, onError: (error) => errors.push(error.message) });
    client.last().handlers.onError?.('not-found', '没有这条会话');
    expect(client.last().stopped).toBe(true);
    expect(errors).toEqual(['executor-session-stream-not-found:没有这条会话']);
  });

  test('exec-equity 的可重试错误也不拆订阅', () => {
    const client = new FakeClient();
    const errors: string[] = [];
    createMuxExecutorPort(client).subscribeEquity('es_1', {
      onPoints: () => {},
      onError: (error) => errors.push(error.message),
    });
    const handlers = client.last().handlers;
    handlers.onError?.('upstream-error', '暂时读不到');
    expect(client.last().stopped).toBe(false);
    expect(errors).toEqual(['executor-equity-upstream-error:暂时读不到']);
  });
});

describe('exec-journal 端口', () => {
  test('kind、key 与帧转发；opened/entry 都原样给出去', () => {
    const client = new FakeClient();
    const frames: ExecutorJournalFrame[] = [];
    createMuxExecutorPort(client).subscribeJournal('es_1', 6, { onFrame: (frame) => frames.push(frame) });
    expect(client.last().need).toEqual({
      kind: 'dataset',
      key: { dataset: SESSION_JOURNAL_DATASET_ID, params: { sessionId: 'es_1', fromSeq: 6 } },
    });

    const opened: ExecutorJournalFrame = { type: 'opened', cursor: 6, entries: [], hasMore: false, projections: {}, chatBaseline: {} } as unknown as ExecutorJournalFrame;
    const entry: ExecutorJournalFrame = { type: 'entry', entry: { seq: 7 } } as unknown as ExecutorJournalFrame;
    client.last().handlers.onFrame(opened, {});
    client.last().handlers.onFrame(entry, {});
    expect(frames).toEqual([opened, entry]);
  });

  test('宿主 err 折成错误对象；终态只报一次', () => {
    const client = new FakeClient();
    const errors: string[] = [];
    createMuxExecutorPort(client).subscribeJournal('es_1', 6, { onFrame: () => {}, onError: (error) => errors.push(error.message) });
    const handlers = client.last().handlers;
    handlers.onError?.('not-found', '没有这条会话');
    handlers.onStatus?.('down');
    expect(errors).toEqual(['executor-journal-not-found:没有这条会话']);
  });
});

describe('装配', () => {
  test('装了端口之后 executor-session-api 走订阅面', () => {
    const client = new FakeClient();
    const remove = installMuxExecutorPort(createMuxExecutorPort(client));
    try {
      const stopView = subscribeExecutorSessionView('es_1', 4, { onView: () => {} });
      expect(client.last().need.kind).toBe('dataset');
      const stopJournal = subscribeExecutorJournal('es_1', 4, { onFrame: () => {} });
      expect(client.last().need.kind).toBe('dataset');
      stopView();
      stopJournal();
    } finally {
      remove();
    }
    expect(muxExecutorPort()).toBeUndefined();
  });
});
