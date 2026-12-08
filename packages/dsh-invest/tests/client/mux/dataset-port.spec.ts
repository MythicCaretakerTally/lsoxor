// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * dataset 端口：mux 帧 → `DatasetEvent`，以及两条状态层次（订阅 / 页面）。
 * @module tests/client/mux/dataset-port
 */

import { describe, expect, test } from 'vitest';
import { createMuxDatasetPort } from '../../../src/client/mux/port.ts';
import type { MuxClient, MuxHandlers, MuxNeed, MuxStreamStatus, MuxSubscription } from '../../../src/client/mux/client.ts';
import type { DatasetEvent } from '../../../src/shared/invest/dataset.ts';
import type { DataError } from '../../../src/shared/market/result.ts';

/** 假客户端。 */
class FakeClient implements MuxClient {
  pushVisibility(): void {}
  onConnError(): () => void { return () => {}; }
  onConnStatus(): () => void { return () => {}; }

  connected = true;
  readonly refreshed: string[] = [];
  readonly subs: Array<{ id: string; need: MuxNeed; handlers: MuxHandlers }> = [];
  private readonly listeners = new Set<(connected: boolean) => void>();
  private seq = 0;

  get ready(): boolean { return this.connected; }

  subscribe(need: MuxNeed, handlers: MuxHandlers): MuxSubscription {
    this.seq += 1;
    const id = `${need.kind}:${this.seq}`;
    const entry = { id, need, handlers };
    this.subs.push(entry);
    handlers.onStatus?.('retrying');
    return {
      id,
      stop: () => { this.subs.splice(this.subs.indexOf(entry), 1); },
      refresh: () => { this.refreshed.push(id); },
      get status(): MuxStreamStatus { return 'retrying'; },
    };
  }

  onStatus(callback: (connected: boolean) => void): () => void {
    this.listeners.add(callback);
    callback(this.connected);
    return () => { this.listeners.delete(callback); };
  }

  dispose(): void {}

  last(): { id: string; need: MuxNeed; handlers: MuxHandlers } {
    const entry = this.subs.at(-1);
    if (entry === undefined) throw new Error('还没有订阅');
    return entry;
  }
}

describe('dataset 端口', () => {
  test('映射成 kind=dataset；帧补回 asOf/stale', () => {
    const client = new FakeClient();
    const port = createMuxDatasetPort(client);
    const events: DatasetEvent[] = [];
    port.subscribeDataset('ths:hot-list', { limit: 20 }, 'dataset', (event) => events.push(event));

    expect(client.last().need).toEqual({
      kind: 'dataset',
      key: { dataset: 'ths:hot-list', params: { limit: 20 } },
    });
    client.last().handlers.onFrame({ items: [] }, { asOf: 42, stale: true });
    expect(events).toEqual([{ data: { items: [] }, asOf: 42, stale: true }]);
  });

  test('params 缺省折成 {}（与 store 的归一一致）', () => {
    const client = new FakeClient();
    createMuxDatasetPort(client).subscribeDataset('x:y', undefined, 'dataset', () => {});
    expect(client.last().need).toEqual({ kind: 'dataset', key: { dataset: 'x:y', params: {} } });
  });

  test('场景订阅在 wire key 上带 scene: true', () => {
    const client = new FakeClient();
    createMuxDatasetPort(client).subscribeDataset(
      'home:ranking:eastmoney.a-share-gainers',
      { limit: 100 },
      'scene',
      () => {},
    );
    expect(client.last().need).toEqual({
      kind: 'dataset',
      key: {
        dataset: 'home:ranking:eastmoney.a-share-gainers',
        params: { limit: 100 },
        scene: true,
      },
    });
  });

  test('错误码折成 DataError；未知码按 upstream-error（可重试）', () => {
    const client = new FakeClient();
    const port = createMuxDatasetPort(client);
    const errors: DataError[] = [];
    port.subscribeDataset('x:y', {}, 'dataset', () => {}, (error) => errors.push(error));
    client.last().handlers.onError?.('rate-limited', '慢点');
    client.last().handlers.onError?.('weird', '未知');
    expect(errors.map((error) => [error.code, error.retryable])).toEqual([
      ['rate-limited', true],
      ['upstream-error', true],
    ]);
  });

  test('句柄状态跟着订阅走；onStatus 立即回调一次', () => {
    const client = new FakeClient();
    const seen: string[] = [];
    const handle = createMuxDatasetPort(client).subscribeDataset('x:y', {}, 'dataset', () => {});
    handle.onStatus((status) => seen.push(status));
    expect(seen).toEqual(['retrying']);
    client.last().handlers.onStatus?.('live');
    expect(seen).toEqual(['retrying', 'live']);
  });

  test('refresh 与 stop 转发到 mux 订阅', () => {
    const client = new FakeClient();
    const handle = createMuxDatasetPort(client).subscribeDataset('x:y', {}, 'dataset', () => {});
    handle.refresh();
    expect(client.refreshed).toEqual(['dataset:1']);
    handle.stop();
    expect(client.subs).toHaveLength(0);
  });

  test('页面状态只看连接；连上即 live，断开即 retrying', () => {
    const client = new FakeClient();
    const port = createMuxDatasetPort(client);
    expect(port.connected).toBe(true);
    expect(port.status).toBe('live');
    client.connected = false;
    expect(port.connected).toBe(false);
    expect(port.status).toBe('retrying');
  });
});
