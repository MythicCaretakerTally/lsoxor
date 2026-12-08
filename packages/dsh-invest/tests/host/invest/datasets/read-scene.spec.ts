// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * reader 为场景选择新增的三个信号：缓存命中、stale 的失败原因、载荷校验。
 *
 * 没有这三个信号，场景层就无法区分“没打上游”“打输了但有旧值”“打了但形状不对”，
 * 样本账本会记出一堆假成功。
 *
 * @module tests/host/invest/datasets/read-scene
 */

import { describe, expect, it, vi } from 'vitest';
import { createDatasetReader } from '../../../../src/host/invest/datasets/read.ts';
import type { DatasetProvider } from '../../../../src/shared/invest/dataset.ts';

const port = { fetchJson: async () => ({ status: 200, body: {} }) };

/** 一个 provider。 */
function provider(read: () => Promise<unknown>): DatasetProvider {
  return { id: 's:g', title: { zh: 's', en: 's' }, read };
}

describe('dataset reader 的场景信号', () => {
  it('正缓存命中时标记 cached，场景层据此不记样本', async () => {
    let now = 1_000;
    const p = provider(vi.fn(async () => ({ v: 1 })));
    const reader = createDatasetReader({ port, now: () => now });
    const first = await reader.read(p, {});
    now = 2_000;
    const second = await reader.read(p, {});
    expect(first).toMatchObject({ ok: true });
    expect(first).not.toMatchObject({ cached: true });
    expect(second).toMatchObject({ ok: true, cached: true });
    expect(p.read).toHaveBeenCalledTimes(1);
    reader.dispose();
  });

  it('force 绕过新鲜缓存，重新打上游', async () => {
    let now = 1_000;
    const p = provider(vi.fn(async () => ({ v: 1 })));
    const reader = createDatasetReader({ port, now: () => now });
    await reader.read(p, {});
    now = 2_000;
    await reader.read(p, {}, { force: true });
    expect(p.read).toHaveBeenCalledTimes(2);
    reader.dispose();
  });

  it('stale 回退同时带出这次失败的原因', async () => {
    let now = 1_000;
    let fail = false;
    const p = provider(async () => {
      if (fail) throw Object.assign(new Error('upstream 503'), { code: 'upstream-error' });
      return { v: 1 };
    });
    const reader = createDatasetReader({ port, now: () => now });
    await reader.read(p, {});
    fail = true;
    now = 7_000;
    const result = await reader.read(p, {});
    expect(result).toMatchObject({ ok: true, stale: true });
    expect(result.ok && result.error?.code).toBe('upstream-error');
    reader.dispose();
  });

  it('accept 拒绝的载荷不写正缓存，下一次会重新打上游', async () => {
    let now = 1_000;
    let good = false;
    let calls = 0;
    const p = provider(async () => {
      calls += 1;
      return { ok: good };
    });
    const reader = createDatasetReader({ port, now: () => now });
    const rejected = await reader.read(p, {}, {
      accept: (data) => (data as { ok: boolean }).ok ? true : '形状不对',
    });
    expect(rejected).toMatchObject({ ok: false });
    expect(rejected.ok === false && rejected.error.message).toContain('形状不对');

    good = true;
    // 拒绝会进 5s 负缓存；等它过期再读，才是“下一次”。
    now = 7_000;
    const accepted = await reader.read(p, {}, {
      accept: (data) => (data as { ok: boolean }).ok ? true : '形状不对',
    });
    expect(accepted).toMatchObject({ ok: true });
    expect(calls).toBe(2);
    reader.dispose();
  });

  it('accept 自己抛错也只折成一次失败', async () => {
    const p = provider(async () => ({ v: 1 }));
    const reader = createDatasetReader({ port });
    const result = await reader.read(p, {}, {
      accept: () => { throw new Error('validator boom'); },
    });
    expect(result).toMatchObject({ ok: false });
    expect(result.ok === false && result.error.message).toContain('validator boom');
    reader.dispose();
  });
});
