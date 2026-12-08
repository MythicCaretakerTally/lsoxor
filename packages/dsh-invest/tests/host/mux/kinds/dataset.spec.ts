// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * dataset kind：多版本协商、投影复验、坏载荷成帧，以及目录的三个字段。
 * @module tests/host/mux/kinds/dataset
 */

import { describe, expect, test, vi } from 'vitest';
import { z } from 'zod';
import type { DatasetEvent, DatasetProvider } from '../../../../src/shared/invest/dataset.ts';
import { datasetTopicKey } from '../../../../src/shared/invest/dataset.ts';
import type { DatasetHub } from '../../../../src/host/invest/datasets/hub.ts';
import { createDatasetRegistry } from '../../../../src/host/invest/datasets/registry.ts';
import type { MuxOpenRequest, MuxSink } from '../../../../src/host/mux/server.ts';
import { createDatasetPlanner, normalizeDatasetKey } from '../../../../src/host/mux/kinds/dataset.ts';

/** 记录 sink 收到什么。 */
function recorder(): { sink: MuxSink; frames: Array<{ payload: unknown; meta?: unknown }>; errors: string[]; states: string[] } {
  const frames: Array<{ payload: unknown; meta?: unknown }> = [];
  const errors: string[] = [];
  const states: string[] = [];
  return {
    frames,
    errors,
    states,
    sink: {
      push(payload, meta) {
        frames.push(meta === undefined ? { payload } : { payload, meta });
        return true;
      },
      status(state) { states.push(state); },
      error(code) { errors.push(code); },
    },
  };
}

/** 假 Hub：交出 sink 与 refresh。 */
function fakeHub(): {
  hub: DatasetHub;
  calls: Array<{ dataset: string; params: unknown; workspace: string | undefined; via: string | undefined; sink: { push(event: DatasetEvent): void | boolean; status?(state: string): void; error?(error: { code: string; message: string }): void } }>;
  refresh: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
} {
  const calls: Array<{ dataset: string; params: unknown; workspace: string | undefined; via: string | undefined; sink: never }> = [];
  const refresh = vi.fn();
  const stop = vi.fn();
  return {
    calls: calls as never,
    refresh,
    stop,
    hub: {
      subscribe: async (dataset: string, params: unknown, workspace: string | undefined, sink: never, via?: string) => {
        calls.push({ dataset, params, workspace, via, sink });
        return { key: 'k1', stop };
      },
      refresh,
    } as unknown as DatasetHub,
  };
}

/** v2 比 v1 多一个 turnover。 */
const V1 = z.object({ items: z.array(z.object({ name: z.string() })) });
const Log = z.object({ items: z.array(z.object({ name: z.string(), turnover: z.number() })) });

/** 一个声明了两版的 provider。 */
function provider(overrides: Partial<DatasetProvider> = {}): DatasetProvider {
  return {
    id: 'x:hot',
    title: { zh: '热榜', en: 'Hot list' },
    current: 2,
    versions: { 1: { schema: V1 }, 2: { schema: Log } },
    project: (data, to) => to === 1
      ? { items: (data as { items: Array<{ name: string; turnover: number }> }).items.map(({ turnover, ...rest }) => rest) }
      : data,
    read: async () => ({ items: [] }),
    ...overrides,
  };
}

/** 一条订阅请求。 */
function request(key: unknown, schemaVersion?: number): MuxOpenRequest {
  return {
    kind: 'dataset',
    key,
    ...(schemaVersion === undefined ? {} : { schemaVersion }),
    sessionId: 's1',
    sink: recorder().sink,
    signal: new AbortController().signal,
  };
}

describe('key 归一', () => {
  test('dataset 只认 <plugin>:<local>，params 必须是对象', () => {
    expect(normalizeDatasetKey({ dataset: 'x:y' })).toEqual({ dataset: 'x:y' });
    expect(normalizeDatasetKey({ dataset: 'x:y', params: { limit: 1 } })).toEqual({ dataset: 'x:y', params: { limit: 1 } });
    for (const bad of [undefined, [], {}, { dataset: 'nope' }, { dataset: 'x:y', params: [] }, { dataset: 'x:y', params: 1 }]) {
      expect(() => normalizeDatasetKey(bad)).toThrow();
    }
    // 场景 id 多一段平面,不带 scene 标记时按 dataset 形状拒绝。
    expect(() => normalizeDatasetKey({ dataset: 'home:ranking:eastmoney.a-share-gainers' })).toThrow(/dataset/u);
  });

  test('scene: true 时 key 是场景 id，允许多段', () => {
    expect(normalizeDatasetKey({ dataset: 'home:ranking:eastmoney.a-share-gainers', scene: true }))
      .toEqual({ dataset: 'home:ranking:eastmoney.a-share-gainers', scene: true });
    expect(normalizeDatasetKey({ dataset: 'market:global', scene: true }))
      .toEqual({ dataset: 'market:global', scene: true });
    expect(() => normalizeDatasetKey({ dataset: 'home:ranking:eastmoney.a-share-gainers', scene: 'yes' })).toThrow();
    expect(() => normalizeDatasetKey({ dataset: 'nope', scene: true })).toThrow(/场景/u);
  });
});

describe('版本协商', () => {
  test('不带版本服务 current；带旧版本给出 version 与投影', async () => {
    const { hub } = fakeHub();
    const plan = createDatasetPlanner({ hub, providerOf: () => provider() })(request({ dataset: 'x:hot' }, 1));
    const resolved = await plan;
    expect(resolved.version).toBe(1);
    expect(resolved.identity).toBe(datasetTopicKey(undefined, 'x:hot', undefined));
    expect(resolved.project?.({ items: [{ name: 'a', turnover: 3 }] })).toEqual({ items: [{ name: 'a' }] });
  });

  test('要一个没声明的版本 → schema-version-unsupported，带可选版本', async () => {
    const { hub } = fakeHub();
    const planner = createDatasetPlanner({ hub, providerOf: () => provider() });
    await expect(planner(request({ dataset: 'x:hot' }, 9))).rejects.toMatchObject({
      code: 'schema-version-unsupported',
      details: { versions: [1, 2] },
    });
  });

  test('投影后的形状过不了目标 schema → 抛（broker 折成 dataset-invalid）', async () => {
    const { hub } = fakeHub();
    const broken = provider({ project: () => ({ items: [{ name: 'a', turnover: 1 }] }) });
    const plan = await createDatasetPlanner({ hub, providerOf: () => broken })(request({ dataset: 'x:hot' }, 1));
    // V1 的 object 默认 strip，多出的 turnover 会被剥掉——所以换一个真错的投影：
    const wrong = provider({ project: () => ({ items: [{ turnover: 1 }] }) });
    const plan2 = await createDatasetPlanner({ hub, providerOf: () => wrong })(request({ dataset: 'x:hot' }, 1));
    expect(() => plan.project?.({ items: [] })).not.toThrow();
    expect(() => plan2.project?.({ items: [] })).toThrow();
  });

  test('未注册的 dataset → not-covered', async () => {
    const { hub } = fakeHub();
    await expect(createDatasetPlanner({ hub, providerOf: () => undefined })(request({ dataset: 'x:none' })))
      .rejects.toMatchObject({ code: 'not-covered' });
  });

  test('scene: true 的 key 只查场景表，并把 via=scene 交给 hub', async () => {
    const { hub, calls } = fakeHub();
    const rec = recorder();
    const plan = await createDatasetPlanner({
      hub,
      providerOf: () => provider(),
      scenes: { has: (id) => id === 'home:ranking:eastmoney.a-share-gainers', floorMs: () => 5_000 },
    })({ ...request({ dataset: 'home:ranking:eastmoney.a-share-gainers', scene: true, params: { limit: 100 } }), sink: rec.sink });
    const handle = await plan.open(rec.sink);
    expect(calls[0]?.dataset).toBe('home:ranking:eastmoney.a-share-gainers');
    expect(calls[0]?.via).toBe('scene');
    expect(handle.mode).toBe('poll');
    expect(handle.intervalMs).toBeGreaterThanOrEqual(1_000);
    handle.stop();
  });

  test('已注册的场景 id 不带 scene 标记时按 dataset 解析（不探测场景）', async () => {
    const { hub } = fakeHub();
    const planner = createDatasetPlanner({
      hub,
      providerOf: () => undefined,
      scenes: { has: (id) => id === 'market:global', floorMs: () => 5_000 },
    });
    await expect(planner(request({ dataset: 'market:global' }))).rejects.toMatchObject({ code: 'not-covered' });
  });

  test('scene: true 但没有注册这个场景 → not-covered', async () => {
    const { hub } = fakeHub();
    const planner = createDatasetPlanner({
      hub,
      providerOf: () => undefined,
      scenes: { has: () => false, floorMs: () => 5_000 },
    });
    await expect(planner(request({ dataset: 'market:missing', scene: true })))
      .rejects.toMatchObject({ code: 'not-covered' });
  });
});

describe('打开与投递', () => {
  test('current 载荷原样下发（带 asOf/stale）；校验在 DatasetHub，planner 不重复验', async () => {
    const { hub, calls, refresh, stop } = fakeHub();
    const rec = recorder();
    const plan = await createDatasetPlanner({
      hub,
      providerOf: () => provider(),
      workspaceOf: async () => 'ws1',
    })({ ...request({ dataset: 'x:hot', params: { limit: 20 } }), sink: rec.sink });

    const handle = await plan.open(rec.sink);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.dataset).toBe('x:hot');
    expect(calls[0]?.via).toBe('dataset');
    expect(calls[0]?.params).toEqual({ limit: 20 });
    expect(calls[0]?.workspace).toBe('ws1');
    expect(handle.mode).toBe('poll');
    expect(handle.intervalMs).toBeGreaterThanOrEqual(5000);

    const sink = calls[0]?.sink;
    sink?.push({ data: { items: [{ name: 'a', turnover: 1 }] }, asOf: 10 });
    expect(rec.frames).toEqual([{ payload: { items: [{ name: 'a', turnover: 1 }] }, meta: { asOf: 10 } }]);

    sink?.push({ data: { items: [{ name: 1 }] }, asOf: 11 });
    expect(rec.errors).toEqual([]);
    expect(rec.frames).toHaveLength(2);

    handle.refresh?.();
    expect(refresh).toHaveBeenCalledWith('k1');
    handle.stop();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  test('control provider 用 stream 模式、无轮询间隔', async () => {
    const { hub } = fakeHub();
    const plan = await createDatasetPlanner({ hub, providerOf: () => provider({ control: true }) })(request({ dataset: 'x:hot' }));
    const handle = await plan.open(recorder().sink);
    expect(handle.mode).toBe('stream');
    expect(handle.intervalMs).toBe(0);
  });
});

describe('注册期版本校验与目录', () => {
  test('声明旧版本却没有 project → 注册被拒', () => {
    const registry = createDatasetRegistry();
    expect(() => registry.provide(provider({ project: undefined }))).toThrow(/没有 project/);
  });

  test('versions 不含 current / schema 不是 zod → 注册被拒', () => {
    const registry = createDatasetRegistry();
    expect(() => registry.provide(provider({ versions: { 1: { schema: V1 } } }))).toThrow(/必须包含 current/);
    expect(() => registry.provide(provider({ versions: { 2: { schema: { nope: true } } } }))).toThrow(/zod/);
  });

  test('目录带 current/versions/schemas；未声明 schema 的是 opaque', () => {
    const registry = createDatasetRegistry();
    registry.provide(provider({
      versions: {
        1: { schema: V1, columns: [{ key: 'name', label: { zh: '名称', en: 'Name' }, type: 'string' }] },
        2: { schema: Log },
      },
    }));
    registry.provide({ id: 'x:plain', title: { zh: '普通', en: 'Plain' }, read: async () => ({}) });

    const info = registry.info();
    const hot = info.find((entry) => entry.id === 'x:hot');
    expect(hot?.current).toBe(2);
    expect(hot?.versions).toEqual([1, 2]);
    expect(hot?.schemas).toMatchObject({ 1: { type: 'object' }, 2: { type: 'object' } });
    expect(hot?.columns?.[1]?.[0]?.key).toBe('name');

    const plain = info.find((entry) => entry.id === 'x:plain');
    expect(plain?.current).toBe(1);
    expect(plain?.versions).toEqual([1]);
    expect(plain?.schemas).toBe('opaque');
  });
});
