// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 详情端口：请求映射、快照回调、卸载只退订。
 * @module tests/client/mux/detail-port
 */

import { describe, expect, test } from 'vitest';
import { createMuxDetailPort } from '../../../src/client/mux/port.ts';
import type { MuxClient, MuxHandlers, MuxNeed, MuxStreamStatus, MuxSubscription } from '../../../src/client/mux/client.ts';
import type { DetailResponse } from '../../../src/shared/detail.ts';

class FakeClient implements MuxClient {
  pushVisibility(): void {}
  onConnError(): () => void { return () => {}; }
  onConnStatus(): () => void { return () => {}; }

  connected = true;
  readonly subs: Array<{ id: string; need: MuxNeed; handlers: MuxHandlers }> = [];
  private seq = 0;
  get ready(): boolean { return this.connected; }

  subscribe(need: MuxNeed, handlers: MuxHandlers): MuxSubscription {
    this.seq += 1;
    const id = `${need.kind}:${this.seq}`;
    const entry = { id, need, handlers };
    this.subs.push(entry);
    return { id, stop: () => { this.subs.splice(this.subs.indexOf(entry), 1); }, refresh: () => {}, get status(): MuxStreamStatus { return 'retrying'; } };
  }

  onStatus(callback: (connected: boolean) => void): () => void { callback(this.connected); return () => {}; }
  dispose(): void {}
  last(): { handlers: MuxHandlers; need: MuxNeed } {
    const entry = this.subs.at(-1);
    if (entry === undefined) throw new Error('还没有订阅');
    return entry;
  }
}

describe('详情端口', () => {
  test('news 映射到 detail-news dataset', () => {
    const client = new FakeClient();
    createMuxDetailPort(client).subscribe(
      { venue: 'v', ticker: 'T', section: 'news', locale: 'zh' },
      () => {},
    );
    expect(client.last().need).toEqual({
      kind: 'dataset',
      key: {
        dataset: 'dsh-invest:detail-news',
        params: { venue: 'v', ticker: 'T', locale: 'zh' },
      },
    });
  });

  test('dataset 不存在时回退 detail kind', () => {
    const client = new FakeClient();
    const errors: string[] = [];
    createMuxDetailPort(client).subscribe(
      { venue: 'v', ticker: 'T', section: 'news', locale: 'zh' },
      () => {},
      (code) => { errors.push(code); },
    );
    client.last().handlers.onError?.('not-covered', '没有注册 dataset');
    // FakeClient 的 stop 会摘掉旧条目，所以这里只剩回退后的那一条。
    expect(client.subs).toHaveLength(1);
    expect(client.last().need).toMatchObject({
      kind: 'detail',
      key: { venue: 'v', ticker: 'T', section: 'news', locale: 'zh' },
    });
    expect(errors).toEqual([]);
  });

  test('帧转成快照回调；错误原样转发', () => {
    const client = new FakeClient();
    const snapshots: DetailResponse<unknown>[] = [];
    const errors: Array<[string, string]> = [];
    createMuxDetailPort(client).subscribe(
      { venue: 'v', ticker: 'T', section: 'news', locale: 'en' },
      (response) => snapshots.push(response),
      (code, message) => errors.push([code, message]),
    );
    const snapshot = { ok: true, section: 'news', data: {} } as unknown as DetailResponse<unknown>;
    client.last().handlers.onFrame(snapshot, {});
    client.last().handlers.onError?.('upstream-error', '慢点');
    expect(snapshots).toEqual([snapshot]);
    expect(errors).toEqual([['upstream-error', '慢点']]);
  });

  test('退订只退这一条；dispose 不关连接', () => {
    const client = new FakeClient();
    const port = createMuxDetailPort(client);
    const off = port.subscribe({ venue: 'v', ticker: 'T', section: 'news', locale: 'zh' }, () => {});
    expect(client.subs).toHaveLength(1);
    off();
    expect(client.subs).toHaveLength(0);
    port.dispose();
    expect(port.connected).toBe(true);
  });
});
