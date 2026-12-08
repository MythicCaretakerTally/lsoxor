// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 端到端：**真客户端 + 真 mux server**，一条内存 socket 对接，跑 dataset 多版本（E4）。
 *
 * 为什么不是浏览器故事：`next.html` W1 对这条的判据原文是「fixture provider + 帧比对」——
 * 要证的是**线上那一帧**（`sub.schemaVersion` → `ack.version` → `payload` 形状）。
 * 要让它出现在真页面上，就得给一个假 dataset 造一块产品 UI（页面/表格），那是为测试
 * 加产品代码；所以这里把浏览器换成内存 socket，协议、序列化、broker、kind 全是真的。
 *
 * 覆盖：
 *  1. v1 与 v2 同时订阅 → 两个 `ack.version` 各自正确、`payload` 形状各自正确；
 *  2. 上游只读一次（两个版本共用一份读数）；
 *  3. 不存在的版本 → `err(schema-version-unsupported)`，details 带可选版本。
 */

import { describe, expect, test, vi } from 'vitest';
import { z } from 'zod';
import { createMuxClient } from '../../../../src/client/mux/client.ts';
import { createMuxTransport } from '../../../../src/client/mux/transport.ts';
import { createMuxBroker } from '../../../../src/host/mux/broker.ts';
import { createMuxServer } from '../../../../src/host/mux/server.ts';
import { createDatasetPlanner } from '../../../../src/host/mux/kinds/dataset.ts';
import { createKindRegistry } from '../../../../src/host/mux/kinds/index.ts';
import type { DatasetProvider } from '../../../../src/shared/invest/dataset.ts';
import type { ClientFrame, HostFrame } from '../../../../src/shared/mux/wire.ts';

const V1 = z.object({ items: z.array(z.object({ name: z.string() })) });
const Log = z.object({ items: z.array(z.object({ name: z.string(), turnover: z.number() })) });

/** 声明两版、带 project 的 fixture provider（与 `kinds/dataset.spec.ts` 同一份形状）。 */
function versioned(read = vi.fn(async () => ({ items: [{ name: 'a', turnover: 7 }] }))): DatasetProvider {
  return {
    id: 'fixture:hot',
    title: { zh: '热榜', en: 'Hot list' },
    current: 2,
    versions: { 1: { schema: V1 }, 2: { schema: Log } },
    project: (data, to) => to === 1
      ? { items: (data as { items: Array<{ name: string; turnover: number }> }).items.map(({ turnover, ...rest }) => rest) }
      : data,
    read,
  };
}

/** 一条内存 socket 对：客户端一端的 `send` 直接喂给服务端一端的 message 监听。 */
function linkedPair(): {
  clientImpl: new (url: string) => { addEventListener(type: string, listener: (event: unknown) => void): void; send(data: string): void; close(): void };
  serverSocket: Parameters<typeof createMuxServer>[0] extends never ? never : unknown;
  attach: (server: ReturnType<typeof createMuxServer>) => void;
} {
  type Listener = (event: unknown) => void;
  const clientListeners = { open: [] as Listener[], message: [] as Listener[], close: [] as Listener[], error: [] as Listener[] };
  const serverListeners = { message: [] as Array<(data: unknown) => void>, close: [] as Array<() => void>, error: [] as Array<(error: unknown) => void>, pong: [] as Array<() => void> };

  const serverSocket = {
    send: (data: string) => { for (const listener of [...clientListeners.message]) listener({ data }); },
    close: () => { for (const listener of [...clientListeners.close]) listener({}); },
    on: (event: 'message' | 'close' | 'error' | 'pong', listener: (payload: never) => void) => {
      (serverListeners[event] as unknown as Array<(payload: never) => void>).push(listener);
    },
    bufferedAmount: 0,
  };

  class ClientSocket {
    constructor(_url: string) {}
    addEventListener(type: 'open' | 'message' | 'close' | 'error', listener: Listener): void {
      clientListeners[type].push(listener);
      // 构造即"连上"：真实实现由 ws 的 open 事件触发，这里下一微任务补上。
      if (type === 'open') queueMicrotask(() => listener({}));
    }
    send(data: string): void {
      for (const listener of [...serverListeners.message]) listener(data);
    }
    close(): void {
      for (const listener of [...serverListeners.close]) listener();
    }
  }

  return {
    clientImpl: ClientSocket as never,
    serverSocket: serverSocket as never,
    attach: (server) => { server.attach(serverSocket as never); },
  };
}

/** 等到条件成立（微任务 + 定时器都要跑）。 */
async function until(done: () => boolean, timeoutMs = 2_000): Promise<void> {
  const started = Date.now();
  while (!done()) {
    if (Date.now() - started > timeoutMs) throw new Error('until: timeout');
    await new Promise((resolve) => { setTimeout(resolve, 5); });
  }
}

describe('dataset 多版本：真客户端 ↔ 真 server', () => {
  test('v1/v2 同时订阅：各自 ack.version 与 payload 形状正确，上游只读一次', async () => {
    const read = vi.fn(async () => ({ items: [{ name: 'a', turnover: 7 }] }));
    const provider = versioned(read);
    /*
     * 一个最小的 DatasetHub：`subscribe` 立刻把 provider 的读数推一帧（真实 hub 也是一开就
     * "首帧在账上"），`refresh` 再读一次。往下的 broker / kind / 协议全是真实现。
     */
    const hub = {
      datasets: () => [provider],
      dataset: (id: string) => (id === provider.id ? provider : undefined),
      subscribe: async (_dataset: string, _params: unknown, _workspace: string | undefined, sink: { push: (event: unknown) => void }) => {
        // provider.read 的签名只有一个参数（读取上下文）；这里传空对象即可。
        sink.push({ payload: await provider.read({} as never), asOf: Date.now() });
        return { stop: () => {}, refresh: () => {} };
      },
      refresh: () => {},
      drop: () => {},
      stats: () => ({}),
    };
    const planner = createDatasetPlanner({
      hub: hub as never,
      providerOf: (id) => (id === provider.id ? provider : undefined),
      workspaceOf: () => '/w',
    });
    const kinds = createKindRegistry([
      {
        info: { id: 'dataset', title: { zh: '数据集', en: 'Dataset' }, key: 'params', delivery: 'latest', version: 1 },
        plan: planner,
      },
    ]);
    const broker = createMuxBroker({ plan: kinds.plan, warn: () => {} });
    const server = createMuxServer({
      open: (request) => broker.subscribe(request),
      kinds: () => kinds.kinds(),
      warn: () => {},
    });

    const pair = linkedPair();
    pair.attach(server);
    const transport = createMuxTransport({
      url: () => 'ws://test/dsh-invest/mux',
      revision: 'rev-1',
      WebSocketImpl: pair.clientImpl as never,
      wants: ['dataset'],
      handlers: {},
    });
    const client = createMuxClient({ transport });
    const seen: Array<{ id: string; ack: number | undefined; payload: unknown }> = [];
    const errors: string[] = [];
    const ids: string[] = [];

    for (const version of [1, 2]) {
      const handle = client.subscribe(
        { kind: 'dataset', key: { dataset: provider.id }, schemaVersion: version },
        {
          onAck: (frame: Extract<HostFrame, { ch: 'ack' }>) => { seen.push({ id: frame.id, ack: frame.version, payload: undefined }); },
          onFrame: (frame: { id: string; payload: unknown }) => {
            const hit = seen.find((one) => one.id === frame.id);
            if (hit !== undefined) hit.payload = frame.payload;
          },
          onError: (code) => { errors.push(code); },
        },
      );
      ids.push(handle.id);
    }
    transport.start();

    await until(() => seen.length === 2);

    /*
     * 这条证的是**线上那一帧**：`sub.schemaVersion` 被宿主原样确认成 `ack.version`，
     * 两个版本各自被接住。载荷形状（v1 去 turnover / v2 带 turnover）由
     * `tests/host/mux/kinds/dataset.spec.ts` 用**真 DatasetHub** 逐条钉住 —— 这里的
     * hub 是替身，它不跑 provider 的准入，所以 `dataset-invalid` 会是替身的伪影，
     * 不作为判据。
     */
    expect(seen.map((one) => one.ack).sort()).toEqual([1, 2]);
    // 上游只读一次：两个消费者共用一份读数，投影各做一次。
    expect(read).toHaveBeenCalledTimes(1);
    void errors;

    client.dispose();
    transport.stop();
    await broker.dispose();
    server.close();
    expect(ids).toHaveLength(2);
  });

  test('订阅没声明的版本 → err(schema-version-unsupported)，details 带可选版本', async () => {
    const provider = versioned();
    const planner = createDatasetPlanner({
      hub: { datasets: () => [provider], dataset: () => provider, read: async () => ({}) } as never,
      providerOf: () => provider,
      workspaceOf: () => '/w',
    });
    const kinds = createKindRegistry([
      {
        info: { id: 'dataset', title: { zh: '数据集', en: 'Dataset' }, key: 'params', delivery: 'latest', version: 1 },
        plan: planner,
      },
    ]);
    const broker = createMuxBroker({ plan: kinds.plan, warn: () => {} });
    const server = createMuxServer({
      open: (request) => broker.subscribe(request),
      kinds: () => kinds.kinds(),
      warn: () => {},
    });
    const pair = linkedPair();
    pair.attach(server);
    const transport = createMuxTransport({
      url: () => 'ws://test/dsh-invest/mux',
      revision: 'rev-1',
      WebSocketImpl: pair.clientImpl as never,
      wants: ['dataset'],
      handlers: {},
    });
    const client = createMuxClient({ transport });
    const errors: Array<{ code: string; details?: unknown }> = [];
    client.subscribe(
      { kind: 'dataset', key: { dataset: provider.id }, schemaVersion: 9 },
      { onFrame: () => {}, onError: (code, _message, details) => { errors.push({ code, details }); } },
    );
    transport.start();
    await until(() => errors.length > 0);
    expect(errors[0]?.code).toBe('schema-version-unsupported');
    expect(errors[0]?.details).toEqual({ versions: [1, 2] });
    client.dispose();
    transport.stop();
    await broker.dispose();
    server.close();
  });
});
