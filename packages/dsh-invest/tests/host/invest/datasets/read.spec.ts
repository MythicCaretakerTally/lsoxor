// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主 dataset 读路径：缓存 / 单飞 / 负缓存 / stale / 超时 / 载荷上限。
 *
 * 每条用例对应一次真实故障：同一张卡片被画两次却打两次上游（单飞）、一次 429 被
 * 固化到进程结束（负缓存）、一次刷新失败把已读到的数据换成白屏（stale）、一个挂死的
 * 上游让卡片永远转圈（8s 超时）、一个 provider 返回 600 KiB 把宿主内存打满（载荷上限）。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DatasetReadContext } from '../../../../src/shared/invest/dataset.ts';
import { createDatasetReader } from '../../../../src/host/invest/datasets/read.ts';

const port = { fetchJson: async () => ({ status: 200, body: {} }) };
const makeProvider = () => ({ id: 'x:y', title: { zh: 'x', en: 'x' }, read: vi.fn(async () => ({ rows: [] })) });

afterEach(() => {
  // 用例里凡是装过假定时器的阶段都必须还原，否则后面的用例会继承一个不走时的钟。
  vi.useRealTimers();
});

it('single-flights concurrent reads and caches for 5s', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000);
  const provider = makeProvider();
  const reader = createDatasetReader({ port });
  const [a, b] = await Promise.all([reader.read(provider, {}), reader.read(provider, {})]);
  expect(provider.read).toHaveBeenCalledTimes(1);
  expect(a).toMatchObject({ ok: true });
  expect(b).toMatchObject({ ok: true });
  vi.setSystemTime(5_999);
  await reader.read(provider, {});
  expect(provider.read).toHaveBeenCalledTimes(1);
  vi.setSystemTime(6_001);
  await reader.read(provider, {});
  expect(provider.read).toHaveBeenCalledTimes(2);
});

it('counts cache hits and misses for /health', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000);
  const provider = makeProvider();
  const reader = createDatasetReader({ port });
  expect(reader.stats()).toMatchObject({ cacheHits: 0, cacheMisses: 0 });

  await reader.read(provider, {});
  expect(reader.stats()).toMatchObject({ cacheHits: 0, cacheMisses: 1 });

  // 5s TTL 内的第二次:命中正缓存,不打上游。
  await reader.read(provider, {});
  expect(reader.stats()).toMatchObject({ cacheHits: 1, cacheMisses: 1 });

  vi.setSystemTime(6_001);
  await reader.read(provider, {});
  expect(reader.stats()).toMatchObject({ cacheHits: 1, cacheMisses: 2 });
});

it('bypasses cache for control datasets', async () => {
  const provider = makeProvider();
  // `control` 的字面量类型是 `true`；这里显式收窄，与契约一致。
  const control = { ...provider, id: 'x:control', control: true as const };
  const reader = createDatasetReader({ port });
  await reader.read(control, {});
  await reader.read(control, {});
  expect(provider.read).toHaveBeenCalledTimes(2);
});

it('returns stale old data when a later refresh fails', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000);
  let fail = false;
  const provider = { ...makeProvider(), read: vi.fn(async () => { if (fail) throw new Error('up'); return { rows: [] }; }) };
  const reader = createDatasetReader({ port });
  await reader.read(provider, {});
  fail = true;
  vi.setSystemTime(10_000); // 跨过 5s TTL，缓存过期但 last-good 还在
  // asOf 必须是旧值取到的时刻，不是「这次失败的时刻」—— 否则界面会把旧数据报成新数据。
  expect(await reader.read(provider, {})).toMatchObject({ ok: true, stale: true, asOf: 1_000 });
});

it('rejects a non-JSON or oversized payload', async () => {
  const provider = { ...makeProvider(), read: async () => ({ big: 'x'.repeat(600 * 1024) }) };
  const reader = createDatasetReader({ port });
  expect(await reader.read(provider, {})).toMatchObject({ ok: false, error: { code: 'upstream-error' } });
});

it('rejects a payload that is not JSON-serializable', async () => {
  const circular: Record<string, unknown> = {};
  circular.self = circular;
  const provider = { ...makeProvider(), read: async () => circular };
  const reader = createDatasetReader({ port });
  expect(await reader.read(provider, {})).toMatchObject({ ok: false, error: { code: 'upstream-error' } });
  // 顶层 undefined 的 JSON.stringify 结果不是字符串，同样不算 JSON。
  // 换一个 id：key 以 id 为身份，同 id 的第二次读取会命中上一条负缓存而不打 provider。
  const undefinedProvider = { ...makeProvider(), id: 'x:undef', read: async () => undefined };
  expect(await reader.read(undefinedProvider, {})).toMatchObject({ ok: false, error: { code: 'upstream-error' } });
});

it('times out a hanging read with a retryable error', async () => {
  vi.useFakeTimers();
  const provider = { ...makeProvider(), read: () => new Promise(() => {}) };
  const reader = createDatasetReader({ port, readTimeoutMs: 8_000 });
  const pending = reader.read(provider, {});
  await vi.advanceTimersByTimeAsync(8_000);
  expect(await pending).toMatchObject({ ok: false, error: { code: 'upstream-error', retryable: true } });
});

it('treats missing params as an empty object when keying and validating', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000);
  const provider = makeProvider();
  const reader = createDatasetReader({ port });
  await reader.read(provider, undefined);
  await reader.read(provider, {});
  expect(provider.read).toHaveBeenCalledTimes(1);
});

it('passes port, signal, workspace and params to provider.read', async () => {
  const seen: DatasetReadContext[] = [];
  const provider = {
    ...makeProvider(),
    read: vi.fn(async (ctx: DatasetReadContext) => {
      seen.push(ctx);
      return { rows: [] };
    }),
  };
  const reader = createDatasetReader({ port });
  await reader.read(provider, { limit: 2 }, { workspace: 'ws-1' });
  expect(seen).toHaveLength(1);
  expect(seen[0]?.port).toBe(port);
  expect(seen[0]?.params).toEqual({ limit: 2 });
  expect(seen[0]?.workspace).toBe('ws-1');
  expect(seen[0]?.signal).toBeInstanceOf(AbortSignal);
  expect(seen[0]?.signal.aborted).toBe(false);
});

it('rejects params that canonicalParams refuses', async () => {
  const provider = makeProvider();
  const reader = createDatasetReader({ port });
  expect(await reader.read(provider, { a: undefined })).toMatchObject({
    ok: false,
    error: { code: 'bad-request', retryable: false },
  });
  expect(provider.read).not.toHaveBeenCalled();
});

it('keys reads by workspace', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000);
  const provider = makeProvider();
  const reader = createDatasetReader({ port });
  await reader.read(provider, {}, { workspace: 'ws-1' });
  await reader.read(provider, {}, { workspace: 'ws-2' });
  expect(provider.read).toHaveBeenCalledTimes(2);
});

it('negative-caches failures for 5s', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000);
  const provider = { ...makeProvider(), read: vi.fn(async () => { throw new Error('up'); }) };
  const reader = createDatasetReader({ port });
  expect(await reader.read(provider, {})).toMatchObject({ ok: false, error: { code: 'upstream-error' } });
  vi.setSystemTime(5_000);
  expect(await reader.read(provider, {})).toMatchObject({ ok: false, error: { code: 'upstream-error' } });
  expect(provider.read).toHaveBeenCalledTimes(1);
  vi.setSystemTime(6_001);
  await reader.read(provider, {});
  expect(provider.read).toHaveBeenCalledTimes(2);
});

it('maps a provider error code through datasetErrorOf', async () => {
  const provider = { ...makeProvider(), read: vi.fn(async () => { throw { code: 'rate-limited' }; }) };
  const reader = createDatasetReader({ port });
  expect(await reader.read(provider, {})).toMatchObject({
    ok: false,
    error: { code: 'rate-limited', retryable: true },
  });
});

it('honors classifyError before the structural code', async () => {
  const provider = {
    ...makeProvider(),
    read: vi.fn(async () => { throw new Error('boom'); }),
    classifyError: () => 'not-covered' as const,
  };
  const reader = createDatasetReader({ port });
  expect(await reader.read(provider, {})).toMatchObject({ error: { code: 'not-covered' } });
});

it('invalidates every cached entry of a dataset', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000);
  const provider = makeProvider();
  const reader = createDatasetReader({ port });
  await reader.read(provider, { i: 1 });
  await reader.read(provider, { i: 2 });
  await reader.read(provider, { i: 1 });
  expect(provider.read).toHaveBeenCalledTimes(2);
  reader.invalidate('x:y');
  await reader.read(provider, { i: 1 });
  expect(provider.read).toHaveBeenCalledTimes(3);
});

it('caps the cache at 128 keys', async () => {
  const provider = makeProvider();
  const reader = createDatasetReader({ port });
  for (let i = 0; i < 129; i += 1) await reader.read(provider, { i });
  expect(reader.stats()).toMatchObject({ entries: 128 });
});

it('keeps the cache payload under 512 KiB', async () => {
  const chunk = 'x'.repeat(300 * 1024);
  const provider = { ...makeProvider(), read: vi.fn(async () => ({ chunk })) };
  const reader = createDatasetReader({ port });
  await reader.read(provider, { i: 1 });
  await reader.read(provider, { i: 2 });
  expect(reader.stats().entries).toBe(1);
  expect(reader.stats().bytes).toBeLessThanOrEqual(512 * 1024);
});
