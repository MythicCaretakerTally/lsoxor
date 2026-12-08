// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 详情 kind：按 section 轮询、失败成帧、身份含工作区。
 * @module tests/host/mux/kinds/detail
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import type { DetailResponse, DetailSection } from '../../../../src/shared/detail.ts';
import { createDetailPlanner, normalizeDetailKey } from '../../../../src/host/mux/kinds/detail.ts';
import type { MuxOpenRequest, MuxSink } from '../../../../src/host/mux/server.ts';

function recorder(): { sink: MuxSink; frames: unknown[]; errors: string[]; asOf: number[] } {
  const frames: unknown[] = [];
  const errors: string[] = [];
  const asOf: number[] = [];
  return {
    frames,
    errors,
    asOf,
    sink: {
      push(payload, meta) { frames.push(payload); if (meta?.asOf !== undefined) asOf.push(meta.asOf); return true; },
      status() {},
      error(code) { errors.push(code); },
    },
  };
}

function request(key: unknown): MuxOpenRequest {
  return { kind: 'detail', key, sessionId: 's1', sink: recorder().sink, signal: new AbortController().signal };
}

const SNAPSHOT = { section: 'news', data: [], asOf: 1 } as unknown as DetailResponse<unknown>;

afterEach(() => { vi.useRealTimers(); });

describe('key 归一', () => {
  test('section 与 locale 都校验', () => {
    expect(normalizeDetailKey({ venue: 'v', ticker: 'T', section: 'news', locale: 'zh' }))
      .toEqual({ venue: 'v', ticker: 'T', section: 'news', locale: 'zh' });
    for (const bad of [
      undefined,
      { venue: 'v', ticker: 'T', section: 'nope', locale: 'zh' },
      { venue: 'v', ticker: 'T', section: 'news', locale: 'fr' },
      { venue: '', ticker: 'T', section: 'news', locale: 'zh' },
    ]) {
      expect(() => normalizeDetailKey(bad)).toThrow();
    }
  });
});

describe('轮询与投递', () => {
  test('先读一次，之后按 section 节奏；身份含工作区', async () => {
    vi.useFakeTimers();
    const read = vi.fn(async (_section: DetailSection) => SNAPSHOT);
    const planner = createDetailPlanner({ read, resolveRoot: async () => '/ws', pollMs: { news: 1000 } });
    const rec = recorder();
    const plan = await planner({ ...request({ venue: 'v', ticker: 'T', section: 'news', locale: 'zh' }), sink: rec.sink });
    expect(plan.identity).toBe('/ws\u0000v\u0000T\u0000news\u0000zh');

    const handle = await plan.open(rec.sink);
    expect(handle.mode).toBe('poll');
    expect(handle.intervalMs).toBe(1000);
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledTimes(1);
    expect(rec.frames).toEqual([SNAPSHOT]);

    await vi.advanceTimersByTimeAsync(1000);
    expect(read).toHaveBeenCalledTimes(2);
    expect(rec.frames).toHaveLength(2);

    handle.stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(read).toHaveBeenCalledTimes(2);
  });

  test('读失败只发错误帧，订阅继续', async () => {
    vi.useFakeTimers();
    let calls = 0;
    const read = vi.fn(async () => {
      calls += 1;
      if (calls === 1) throw Object.assign(new Error('上游 502'), { code: 'upstream-error' });
      return SNAPSHOT;
    });
    const planner = createDetailPlanner({ read, resolveRoot: async () => '/ws', pollMs: { news: 1000 } });
    const rec = recorder();
    const plan = await planner(request({ venue: 'v', ticker: 'T', section: 'news', locale: 'zh' }));
    const handle = await plan.open(rec.sink);
    await vi.advanceTimersByTimeAsync(0);
    expect(rec.errors).toEqual(['upstream-error']);
    await vi.advanceTimersByTimeAsync(1000);
    expect(rec.frames).toEqual([SNAPSHOT]);
    handle.stop();
  });

  test('refresh 触发一次立即读', async () => {
    vi.useFakeTimers();
    const read = vi.fn(async () => SNAPSHOT);
    const planner = createDetailPlanner({ read, resolveRoot: async () => '/ws', pollMs: { news: 60_000 } });
    const plan = await planner(request({ venue: 'v', ticker: 'T', section: 'news', locale: 'zh' }));
    const handle = await plan.open(recorder().sink);
    await vi.advanceTimersByTimeAsync(0);
    handle.refresh?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledTimes(2);
    handle.stop();
  });
});
