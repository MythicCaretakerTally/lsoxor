// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * hub 的场景模式：scene id 走选择层，普通 dataset id 仍走 provider。
 *
 * 这一层只验“接线”：实际的探测/回退/熔断在场景 runtime 的单测里。这里钉的是
 * 首帧、地板、刷新带 force、帧带 source、以及未知 scene 的回落。
 *
 * @module tests/host/invest/datasets/hub-scene
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createDatasetHub,
  type DatasetHubOptions,
} from '../../../../src/host/invest/datasets/hub.ts';
import type {
  DatasetReader,
  DatasetReadOptions,
  DatasetReadResult,
} from '../../../../src/host/invest/datasets/read.ts';
import type { DatasetEvent, DatasetProvider } from '../../../../src/shared/invest/dataset.ts';

const schedule = (fn: () => void, ms: number): (() => void) => {
  const timer = setTimeout(fn, ms);
  return () => clearTimeout(timer);
};

/** 一个永远不该被调用的 reader（场景模式下由 scene port 读）。 */
function makeReader(): DatasetReader {
  return {
    read: vi.fn(async (provider: DatasetProvider, _params: unknown, _options?: DatasetReadOptions): Promise<DatasetReadResult> => ({ ok: true, data: await provider.read({} as never), asOf: 0 })),
    invalidate: vi.fn(),
    stats: () => ({ entries: 0, bytes: 0, inFlight: 0, failures: 0, cacheHits: 0, cacheMisses: 0 }),
    dispose: () => {},
  };
}

type SceneRead = (scene: string, params: unknown, options: { force?: boolean }) => Promise<DatasetReadResult>;

/** 一个只认 `market:global` 的场景端口。 */
function makeScenes(
  read: SceneRead,
  extra: { floorMs?: number; configured?: () => Promise<boolean | undefined> } = {},
) {
  return {
    has: (id: string) => id === 'market:global',
    floorMs: () => extra.floorMs ?? 5_000,
    read,
    ...(extra.configured === undefined ? {} : { configured: extra.configured }),
  };
}

/** 记录帧与错误。 */
function collector() {
  const frames: DatasetEvent[] = [];
  const errors: Array<{ code: string; message: string }> = [];
  return {
    frames,
    errors,
    sink: {
      push: (frame: DatasetEvent) => { frames.push(frame); return true; },
      error: (failure: { code: string; message: string }) => { errors.push(failure); },
    },
  };
}

/** 一个普通 provider。 */
function provider(): DatasetProvider {
  return { id: 'x:y', title: { zh: 'x', en: 'x' }, read: async () => ({ from: 'provider' }) };
}

function makeHub(
  scenes: ReturnType<typeof makeScenes>,
  reader: DatasetReader,
  extra: Partial<DatasetHubOptions> = {},
) {
  return createDatasetHub({
    providerOf: (id) => (id === 'x:y' ? provider() : undefined),
    reader,
    schedule,
    scenes: scenes as DatasetHubOptions['scenes'],
    ...extra,
  });
}

afterEach(() => {
  vi.useRealTimers();
});

describe('DatasetHub 场景模式', () => {
  it('订阅 scene id 时由场景端口供数，帧带实际 source', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const read = vi.fn<SceneRead>(async () => ({
      ok: true,
      data: { v: 1 },
      asOf: 0,
      source: 'sina:global',
    }));
    const hub = makeHub(makeScenes(read), makeReader());
    const { frames, sink } = collector();
    await hub.subscribe('market:global', {}, undefined, sink, 'scene');
    expect(frames).toHaveLength(1);
    expect(frames[0]).toMatchObject({ source: 'sina:global', data: { v: 1 } });
    expect(read).toHaveBeenCalledTimes(1);
    hub.dispose();
  });

  it('订阅时 configured=false 先发 unconfigured；source 仍会轮询，补完配置后恢复', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const read = vi.fn<SceneRead>(async () => ({
      ok: true, data: { v: 1 }, asOf: 0, source: 'sina:global',
    }));
    const configured = vi.fn(async () => false);
    const hub = makeHub(makeScenes(read, { configured }), makeReader());
    const { frames, errors, sink } = collector();
    await hub.subscribe('market:global', {}, undefined, sink, 'scene');
    expect(configured).toHaveBeenCalledTimes(1);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ code: 'unconfigured' });
    // 不因为首帧未配置就永久失订：首拍仍然会读，成功帧照常到。
    expect(frames).toHaveLength(1);
    expect(read).toHaveBeenCalledTimes(1);
    hub.dispose();
  });

  it('refreshScenes 只重读活着的场景 topic', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const read = vi.fn<SceneRead>(async () => ({
      ok: true, data: { v: 1 }, asOf: 0, source: 'sina:global',
    }));
    const hub = makeHub(makeScenes(read), makeReader());
    const { sink } = collector();
    await hub.subscribe('market:global', {}, undefined, sink, 'scene');
    expect(read).toHaveBeenCalledTimes(1);
    hub.refreshScenes();
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledTimes(2);
    hub.dispose();
  });

  it('首拍 unconfigured 不会停掉 source，下一拍成功照常恢复', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    let calls = 0;
    const read = vi.fn<SceneRead>(async () => {
      calls += 1;
      if (calls === 1) {
        return { ok: false, error: { code: 'unconfigured', message: 'missing token', retryable: false } };
      }
      return { ok: true, data: { v: 1 }, asOf: 0, source: 'sina:global' };
    });
    const hub = makeHub(makeScenes(read), makeReader());
    const { frames, errors, sink } = collector();
    await hub.subscribe('market:global', {}, undefined, sink, 'scene');
    expect(errors[0]).toMatchObject({ code: 'unconfigured' });
    await vi.advanceTimersByTimeAsync(6_000);
    expect(read).toHaveBeenCalledTimes(2);
    expect(frames).toHaveLength(1);
    expect(frames[0]).toMatchObject({ source: 'sina:global', data: { v: 1 } });
    hub.dispose();
  });

  it('刷新走 force，并且不调用 dataset reader 的 invalidate', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const read = vi.fn<SceneRead>(async () => ({
      ok: true, data: { v: 1 }, asOf: 0, source: 'sina:global',
    }));
    const reader = makeReader();
    const hub = makeHub(makeScenes(read), reader);
    const { sink } = collector();
    const sub = await hub.subscribe('market:global', {}, undefined, sink, 'scene');
    hub.refresh(sub.key);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(read.mock.calls.some(([, , options]) => (options as { force?: boolean }).force === true)).toBe(true);
    expect(reader.invalidate).not.toHaveBeenCalled();
    hub.dispose();
  });

  it('结果里的 floorMs 决定下一拍，而不是固定 5s', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const read = vi.fn<SceneRead>(async () => ({
      ok: true, data: { v: 1 }, asOf: 0, source: 'sina:global', floorMs: 30_000,
    }));
    const hub = makeHub(makeScenes(read), makeReader(), {});
    const { sink } = collector();
    await hub.subscribe('market:global', {}, undefined, sink, 'scene');
    await vi.advanceTimersByTimeAsync(5_000);
    expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(25_000);
    expect(read).toHaveBeenCalledTimes(2);
    hub.dispose();
  });

  it('失败帧交给 sink.error，并保留 code', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const read = vi.fn<SceneRead>(async () => ({
      ok: false,
      error: { code: 'not-covered', message: '没有候选', retryable: false },
    }));
    const hub = makeHub(makeScenes(read), makeReader());
    const { errors, sink } = collector();
    await hub.subscribe('market:global', {}, undefined, sink, 'scene');
    expect(errors[0]?.code).toBe('not-covered');
    hub.dispose();
  });

  it('dataset 订阅不查场景表，照常走 provider', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const scenes = makeScenes(async () => ({ ok: true, data: {}, asOf: 0 }));
    const hub = makeHub(scenes, makeReader());
    const { frames, sink } = collector();
    await hub.subscribe('x:y', {}, undefined, sink);
    await vi.advanceTimersByTimeAsync(0);
    expect(frames[0]?.data).toEqual({ from: 'provider' });
    hub.dispose();
  });

  it('scene 模式的 id 没注册场景 → not-covered，不回落到 provider', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const scenes = makeScenes(async () => ({ ok: true, data: {}, asOf: 0 }));
    const hub = makeHub(scenes, makeReader());
    const { sink } = collector();
    await expect(hub.subscribe('x:y', {}, undefined, sink, 'scene'))
      .rejects.toMatchObject({ code: 'not-covered' });
    hub.dispose();
  });

  it('dispose 停掉场景轮询', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const read = vi.fn<SceneRead>(async () => ({ ok: true, data: { v: 1 }, asOf: 0, source: 'sina:global' }));
    const hub = makeHub(makeScenes(read), makeReader());
    const { sink } = collector();
    await hub.subscribe('market:global', {}, undefined, sink, 'scene');
    hub.dispose();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(read).toHaveBeenCalledTimes(1);
  });
});
