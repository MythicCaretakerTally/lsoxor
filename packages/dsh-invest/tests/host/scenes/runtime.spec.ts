// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 场景 runtime：选择 → 尝试 → 记账 → 回退。这是“数据驱动”真正落地的一层。
 *
 * 用真 reader（缓存/超时/校验）+ 真统计（`:memory:`）+ 假 provider，验的是完整
 * 路径，而不是又一层 mock。
 *
 * @module tests/host/scenes/runtime
 */

import { describe, expect, it, vi } from 'vitest';
import { createSceneRegistry } from '../../../src/host/invest/scenes/registry.ts';
import { createSceneRuntime } from '../../../src/host/invest/scenes/runtime.ts';
import { createSceneStatsStore } from '../../../src/host/invest/scenes/stats.ts';
import { createDatasetReader } from '../../../src/host/invest/datasets/read.ts';
import { FeedError } from '../../../src/host/feed/index.ts';
import type { DatasetProvider } from '../../../src/shared/invest/dataset.ts';
import type { SceneBinding, SceneDeclaration } from '../../../src/shared/invest/scene.ts';

/** 一个 provider。 */
function provider(id: string, read: () => Promise<unknown>): DatasetProvider {
  return { id, title: { zh: id, en: id }, read };
}

/** 一个场景。 */
function scene(extra: Partial<SceneDeclaration> = {}): SceneDeclaration {
  return {
    id: 'market:global',
    version: 1,
    title: { zh: '全球', en: 'global' },
    validate: (data) => (data as { ok?: boolean }).ok === true ? true : '形状不对',
    ...extra,
  };
}

/** 一个绑定。 */
function binding(source: string): SceneBinding {
  return { scene: 'market:global', sceneVersion: 1, source };
}

/** 搭一套：真注册表 + 真账本 + 真 reader + 假 provider。 */
function makeRuntime(options: {
  providers: readonly DatasetProvider[];
  bindings?: readonly SceneBinding[];
  scene?: SceneDeclaration;
  now?: () => number;
  excluded?: readonly string[];
  pinned?: string;
  mode?: 'auto' | 'declared';
  availabilityTimeoutMs?: number;
}) {
  let now = 0;
  const clock = options.now ?? (() => now);
  const registry = createSceneRegistry();
  registry.provideScene(options.scene ?? scene());
  for (const bind of options.bindings ?? options.providers.map((one) => binding(one.id))) {
    registry.provideBinding(bind);
  }
  const stats = createSceneStatsStore({ file: ':memory:', now: clock });
  const byId = new Map(options.providers.map((one) => [one.id, one]));
  const reader = createDatasetReader({
    port: { fetchJson: async () => ({ status: 200, body: {} }) },
    now: clock,
  });
  const runtime = createSceneRuntime({
    registry,
    stats,
    reader,
    providerOf: (id) => byId.get(id),
    now: clock,
    ...(options.excluded === undefined
      ? {}
      : { excludedOf: () => options.excluded ?? [] }),
    ...(options.pinned === undefined ? {} : { pinnedOf: () => options.pinned }),
    ...(options.mode === undefined ? {} : { mode: options.mode }),
    ...(options.availabilityTimeoutMs === undefined
      ? {}
      : { availabilityTimeoutMs: options.availabilityTimeoutMs }),
    warn: () => {},
  });
  return {
    runtime,
    stats,
    registry,
    reader,
    /** 让测试推进假时钟。 */
    advance(ms: number) { now += ms; },
    setNow(value: number) { now = value; },
  };
}

describe('SceneRuntime', () => {
  it('单候选成功：返回数据、source，并记一条 ok 样本', async () => {
    const harness = makeRuntime({
      providers: [provider('sina:global', async () => ({ ok: true, v: 1 }))],
    });
    const result = await harness.runtime.read('market:global', {}, { topic: 't1' });
    expect(result).toMatchObject({
      ok: true,
      source: 'sina:global',
      data: { ok: true, v: 1 },
    });
    expect(harness.stats.window('market:global', 1, 'sina:global', 10, 0))
      .toEqual([{ at: 0, ms: 0, outcome: 'ok' }]);
    harness.reader.dispose();
    harness.stats.dispose();
  });

  it('首选失败时顺序回退第二个候选，两次尝试各记一条样本', async () => {
    const harness = makeRuntime({
      providers: [
        provider('sina:global', async () => { throw new Error('boom'); }),
        provider('alt:global', async () => ({ ok: true, from: 'b' })),
      ],
    });
    const result = await harness.runtime.read('market:global', {}, { topic: 't1' });
    expect(result).toMatchObject({
      ok: true,
      source: 'alt:global',
      degraded: true,
      data: { ok: true, from: 'b' },
    });
    expect(harness.stats.window('market:global', 1, 'sina:global', 10, 0))
      .toEqual([{ at: 0, ms: 0, outcome: 'error', code: 'upstream-error' }]);
    expect(harness.stats.window('market:global', 1, 'alt:global', 10, 0))
      .toEqual([{ at: 0, ms: 0, outcome: 'ok' }]);
    harness.reader.dispose();
    harness.stats.dispose();
  });

  it('有 last-good 时不现场回退：返回 stale，并记一条失败样本', async () => {
    let fail = false;
    const harness = makeRuntime({
      providers: [provider('sina:global', async () => {
        if (fail) throw new Error('boom');
        return { ok: true, v: 1 };
      })],
    });
    await harness.runtime.read('market:global', {}, { topic: 't1' });
    harness.advance(6_000);
    fail = true;
    const second = await harness.runtime.read('market:global', {}, { topic: 't1' });
    expect(second).toMatchObject({ ok: true, stale: true, source: 'sina:global' });
    const samples = harness.stats.window('market:global', 1, 'sina:global', 10, 0);
    expect(samples.at(-1)).toMatchObject({ outcome: 'error', stale: true });
    harness.reader.dispose();
    harness.stats.dispose();
  });

  it('载荷被 validate 拒绝时记 malformed，并回退到下一个候选', async () => {
    const harness = makeRuntime({
      providers: [
        provider('sina:global', async () => ({ ok: false, bad: true })),
        provider('alt:global', async () => ({ ok: true })),
      ],
    });
    const result = await harness.runtime.read('market:global', {}, { topic: 't1' });
    expect(result).toMatchObject({ ok: true, source: 'alt:global', degraded: true });
    expect(harness.stats.window('market:global', 1, 'sina:global', 10, 0)[0])
      .toMatchObject({ outcome: 'malformed' });
    harness.reader.dispose();
    harness.stats.dispose();
  });

  it('绑定带 adapt：校验与返回值都是映射后的载荷，缓存命中也照映射', async () => {
    const harness = makeRuntime({
      providers: [provider('alt:global', async () => ({ raw: true }))],
      bindings: [{
        scene: 'market:global',
        sceneVersion: 1,
        source: 'alt:global',
        adapt: (data) => ({ ok: (data as { raw?: boolean }).raw === true }),
      }],
    });
    const first = await harness.runtime.read('market:global', {}, { topic: 't1' });
    expect(first).toMatchObject({ ok: true, data: { ok: true } });
    const second = await harness.runtime.read('market:global', {}, { topic: 't1' });
    expect(second).toMatchObject({ ok: true, cached: true, data: { ok: true } });
    harness.reader.dispose();
    harness.stats.dispose();
  });

  it('adapt 抛错折成一次失败，不把读路径打穿', async () => {
    const harness = makeRuntime({
      providers: [provider('alt:global', async () => ({ ok: true }))],
      bindings: [{
        scene: 'market:global',
        sceneVersion: 1,
        source: 'alt:global',
        adapt: () => { throw new Error('映射写坏了'); },
      }],
    });
    const result = await harness.runtime.read('market:global', {}, { topic: 't1' });
    expect(result.ok).toBe(false);
    expect(result.ok ? {} : result.error.code).toBe('upstream-error');
    harness.reader.dispose();
    harness.stats.dispose();
  });

  it('一次尝试已经花掉预算时不回退', async () => {
    let now = 0;
    const harness = makeRuntime({
      providers: [
        provider('sina:global', async () => {
          now += 2_500;
          throw new Error('slow failure');
        }),
        provider('alt:global', async () => ({ ok: true })),
      ],
      now: () => now,
      scene: scene({ budgetMs: 2_000 }),
    });
    const result = await harness.runtime.read('market:global', {}, { topic: 't1' });
    expect(result.ok).toBe(false);
    expect(harness.stats.window('market:global', 1, 'alt:global', 10, 0)).toEqual([]);
    harness.reader.dispose();
    harness.stats.dispose();
  });

  it('排除的候选不参与选择', async () => {
    const harness = makeRuntime({
      providers: [
        provider('sina:global', async () => ({ ok: true, fast: true })),
        provider('alt:global', async () => ({ ok: true, slow: true })),
      ],
      excluded: ['sina:global'],
    });
    const result = await harness.runtime.read('market:global', {}, { topic: 't1' });
    expect(result).toMatchObject({ ok: true, source: 'alt:global' });
    harness.reader.dispose();
    harness.stats.dispose();
  });

  it('没有候选时返回 not-covered', async () => {
    const harness = makeRuntime({ providers: [], bindings: [] });
    const result = await harness.runtime.read('market:global', {}, { topic: 't1' });
    expect(result).toMatchObject({ ok: false });
    expect(result.ok === false && result.error.code).toBe('not-covered');
    harness.reader.dispose();
    harness.stats.dispose();
  });

  it('provider 缺席时记一次失败并回退，而不是抛错', async () => {
    const harness = makeRuntime({
      providers: [
        // 绑定里有 a，但 providerOf 没有它。
        provider('alt:global', async () => ({ ok: true })),
      ],
      bindings: [binding('sina:global'), binding('alt:global')],
    });
    const result = await harness.runtime.read('market:global', {}, { topic: 't1' });
    expect(result).toMatchObject({ ok: true, source: 'alt:global', degraded: true });
    expect(harness.stats.window('market:global', 1, 'sina:global', 10, 0)[0])
      .toMatchObject({ outcome: 'error', code: 'not-covered' });
    harness.reader.dispose();
    harness.stats.dispose();
  });
});

describe('SceneRuntime.report', () => {
  it('给出 next、权重与样本读数，排除项照实标出', async () => {
    const harness = makeRuntime({
      providers: [
        provider('sina:global', async () => ({ ok: true, v: 1 })),
        provider('alt:global', async () => ({ ok: true, v: 2 })),
      ],
    });
    await harness.runtime.read('market:global', {}, { topic: 't1' });
    const report = harness.runtime.report('market:global');
    expect(report?.next).not.toBeNull();
    expect(report?.candidates).toHaveLength(2);
    const weights = report?.candidates.map((one) => one.weight) ?? [];
    expect(weights.reduce((sum, value) => sum + value, 0)).toBeCloseTo(1, 6);
    expect(report?.candidates[0]?.okRate).not.toBeNull();

    const excluded = makeRuntime({
      providers: [provider('sina:global', async () => ({ ok: true }))],
      excluded: ['sina:global'],
    });
    const excludedReport = excluded.runtime.report('market:global');
    expect(excludedReport?.candidates[0]?.excluded).toBe(true);
    excluded.reader.dispose();
    excluded.stats.dispose();
    harness.reader.dispose();
    harness.stats.dispose();
  });
});

describe('SceneRuntime 取消', () => {
  it('调用方已取消的读取不记样本、不降级候选', async () => {
    const harness = makeRuntime({
      providers: [provider('sina:global', async () => ({ ok: true }))],
    });
    const controller = new AbortController();
    controller.abort();
    const result = await harness.runtime.read('market:global', {}, { topic: 't1', signal: controller.signal });
    expect(result.ok).toBe(false);
    expect(harness.stats.window('market:global', 1, 'sina:global', 10, 0)).toEqual([]);
    harness.reader.dispose();
    harness.stats.dispose();
  });
});

describe('SceneRuntime 校验器抛错', () => {
  it('validate 自己抛错也记 malformed，并回退', async () => {
    const harness = makeRuntime({
      providers: [
        provider('sina:global', async () => ({ ok: false })),
        provider('alt:global', async () => ({ ok: true })),
      ],
      scene: scene({
        validate: (data) => {
          if ((data as { ok?: boolean }).ok === true) return true;
          throw new Error('validator boom');
        },
      }),
    });
    const result = await harness.runtime.read('market:global', {}, { topic: 't1' });
    expect(result).toMatchObject({ ok: true, source: 'alt:global', degraded: true });
    expect(harness.stats.window('market:global', 1, 'sina:global', 10, 0)[0])
      .toMatchObject({ outcome: 'malformed' });
    harness.reader.dispose();
    harness.stats.dispose();
  });
});


describe('SceneRuntime declared 模式', () => {
  it('只按先验顺序取第一个，不探测、不回退、不记账', async () => {
    const harness = makeRuntime({
      providers: [
        provider('sina:global', async () => { throw new Error('first fails'); }),
        provider('alt:global', async () => ({ ok: true })),
      ],
      mode: 'declared',
    });
    const result = await harness.runtime.read('market:global', {}, { topic: 't1' });
    expect(result.ok).toBe(false);
    expect(harness.stats.window('market:global', 1, 'sina:global', 10, 0)).toEqual([]);
    expect(harness.stats.window('market:global', 1, 'alt:global', 10, 0)).toEqual([]);
    harness.reader.dispose();
    harness.stats.dispose();
  });

  it('第一个成功时直接用，哪怕第二个历史更好', async () => {
    const harness = makeRuntime({
      providers: [
        provider('sina:global', async () => ({ ok: true, from: 'first' })),
        provider('alt:global', async () => ({ ok: true, from: 'second' })),
      ],
      mode: 'declared',
    });
    const result = await harness.runtime.read('market:global', {}, { topic: 't1' });
    expect(result).toMatchObject({ ok: true, source: 'sina:global', data: { ok: true, from: 'first' } });
    harness.reader.dispose();
    harness.stats.dispose();
  });
});

describe('SceneRuntime 熔断', () => {
  it('not-covered 不进熔断，但仍更新最近尝试', async () => {
    const harness = makeRuntime({
      providers: [
        provider('sina:global', async () => { throw new FeedError('not-covered', 'no'); }),
        provider('alt:global', async () => ({ ok: true })),
      ],
    });
    const first = await harness.runtime.read('market:global', {}, { topic: 't1' });
    expect(first).toMatchObject({ ok: true, source: 'alt:global', degraded: true });

    harness.advance(31_000);
    const second = await harness.runtime.read('market:global', {}, { topic: 't1' });
    expect(second).toMatchObject({ ok: true, source: 'alt:global', degraded: true });

    const report = harness.runtime.report('market:global');
    const a = report?.candidates.find((one) => one.source === 'sina:global');
    expect(a?.blocked).toBe(false);
    expect(a?.n).toBe(0);
    expect(a?.lastSampleAt).toBe(31_000);
    harness.reader.dispose();
    harness.stats.dispose();
  });

  it('历史里的 not-covered 不会在重启后重建熔断', async () => {
    const harness = makeRuntime({
      providers: [
        provider('sina:global', async () => ({ ok: true })),
        provider('alt:global', async () => ({ ok: true })),
      ],
    });
    harness.stats.record('market:global', 1, 'sina:global', {
      at: 0, ms: 100, outcome: 'error', code: 'not-covered',
    });
    harness.stats.record('market:global', 1, 'sina:global', {
      at: 0, ms: 100, outcome: 'error', code: 'not-covered',
    });
    const report = harness.runtime.report('market:global');
    const a = report?.candidates.find((one) => one.source === 'sina:global');
    expect(a?.blocked).toBe(false);
    harness.reader.dispose();
    harness.stats.dispose();
  });

  it('连续两次失败后硬熔断 60s；冷却结束以半开探测，失败则冷却翻倍', async () => {
    const harness = makeRuntime({
      providers: [
        provider('sina:global', async () => { throw new Error('a fails'); }),
        provider('alt:global', async () => ({ ok: true })),
      ],
    });
    const first = await harness.runtime.read('market:global', {}, { topic: 't1' });
    expect(first).toMatchObject({ ok: true, source: 'alt:global', degraded: true });

    harness.advance(31_000);
    const second = await harness.runtime.read('market:global', {}, { topic: 't1' });
    expect(second).toMatchObject({ ok: true, source: 'alt:global', degraded: true });
    const opened = harness.runtime.report('market:global');
    const aOpen = opened?.candidates.find((one) => one.source === 'sina:global');
    expect(aOpen?.blocked).toBe(true);
    expect((aOpen?.breakerUntil ?? 0) > 31_000).toBe(true);

    const third = await harness.runtime.read('market:global', {}, { topic: 't1' });
    expect(third).toMatchObject({ ok: true, source: 'alt:global' });

    harness.advance(61_000);
    const fourth = await harness.runtime.read('market:global', {}, { topic: 't1' });
    expect(fourth).toMatchObject({ ok: true, source: 'alt:global', degraded: true });
    const reopened = harness.runtime.report('market:global');
    const aReopened = reopened?.candidates.find((one) => one.source === 'sina:global');
    expect((aReopened?.breakerUntil ?? 0) > 92_000).toBe(true);
    harness.reader.dispose();
    harness.stats.dispose();
  });
});

describe('SceneRuntime 候选可用性', () => {
  it('全部候选未配置 → unconfigured，零上游调用、零样本', async () => {
    const read = vi.fn(async () => ({ ok: true }));
    const harness = makeRuntime({
      providers: [provider('sina:global', read)],
      bindings: [{ ...binding('sina:global'), available: async () => false }],
    });
    const result = await harness.runtime.read('market:global', {}, { topic: 't1' });
    expect(result).toMatchObject({ ok: false, error: { code: 'unconfigured' } });
    expect(read).not.toHaveBeenCalled();
    expect(harness.stats.window('market:global', 1, 'sina:global', 10, 0)).toEqual([]);
    harness.reader.dispose();
    harness.stats.dispose();
  });

  it('supports=false 的候选不参与这组参数；另一个照常', async () => {
    const readA = vi.fn(async () => ({ ok: true, v: 'a' }));
    const readB = vi.fn(async () => ({ ok: true, v: 'b' }));
    const harness = makeRuntime({
      providers: [provider('a:one', readA), provider('b:two', readB)],
      bindings: [
        { ...binding('a:one'), supports: () => false },
        { ...binding('b:two'), supports: () => true },
      ],
    });
    const result = await harness.runtime.read('market:global', { market: 'cn' }, { topic: 't1' });
    expect(result).toMatchObject({ ok: true, source: 'b:two' });
    expect(readA).not.toHaveBeenCalled();
    expect(readB).toHaveBeenCalledTimes(1);
    harness.reader.dispose();
    harness.stats.dispose();
  });

  it('available 卡住时按超时不可用，不把读挂死', async () => {
    const readA = vi.fn(async () => ({ ok: true, v: 'a' }));
    const harness = makeRuntime({
      providers: [provider('a:one', readA)],
      bindings: [{ ...binding('a:one'), available: () => new Promise<boolean>(() => {}) }],
      availabilityTimeoutMs: 20,
    });
    const result = await harness.runtime.read('market:global', {}, { topic: 't-hang' });
    expect(result).toMatchObject({ ok: false, error: { code: 'unconfigured' } });
    expect(readA).not.toHaveBeenCalled();
    harness.reader.dispose();
    harness.stats.dispose();
  });

  it('只选已配置的候选；未配置的候选不记样本', async () => {
    const readA = vi.fn(async () => ({ ok: true, v: 'a' }));
    const readB = vi.fn(async () => ({ ok: true, v: 'b' }));
    const harness = makeRuntime({
      providers: [provider('a:one', readA), provider('b:two', readB)],
      bindings: [
        { ...binding('a:one'), available: () => false },
        { ...binding('b:two'), available: () => true },
      ],
    });
    const result = await harness.runtime.read('market:global', {}, { topic: 't1' });
    expect(result).toMatchObject({ ok: true, source: 'b:two', data: { ok: true, v: 'b' } });
    expect(readA).not.toHaveBeenCalled();
    expect(readB).toHaveBeenCalledTimes(1);
    expect(harness.stats.window('market:global', 1, 'a:one', 10, 0)).toEqual([]);
    expect(harness.stats.window('market:global', 1, 'b:two', 10, 0)).toHaveLength(1);
    harness.reader.dispose();
    harness.stats.dispose();
  });
});

describe('SceneRuntime 配置快照', () => {
  it('configured：都未配置 false、有可用 true、未知/无候选 undefined', async () => {
    const harness = makeRuntime({
      providers: [provider('a:one', async () => ({ ok: true })), provider('b:two', async () => ({ ok: true }))],
      bindings: [
        { ...binding('a:one'), available: () => false },
        { ...binding('b:two'), available: () => false },
      ],
    });
    expect(await harness.runtime.configured?.('market:global', {})).toBe(false);
    harness.registry.provideBinding(binding('c:three'));
    expect(await harness.runtime.configured?.('nope:none', {})).toBeUndefined();
    harness.reader.dispose();
    harness.stats.dispose();
  });
});

describe('SceneRuntime 可用性诊断', () => {
  it('全未配置：report 标 configured=false、next=null、reason=unconfigured', async () => {
    const harness = makeRuntime({
      providers: [provider('sina:global', async () => ({ ok: true }))],
      bindings: [{ ...binding('sina:global'), available: () => false }],
    });
    await harness.runtime.read('market:global', {}, { topic: 't1' });
    const report = harness.runtime.report('market:global');
    expect(report).toMatchObject({ next: null, reason: 'unconfigured' });
    expect(report?.candidates[0]).toMatchObject({ source: 'sina:global', configured: false });
    harness.reader.dispose();
    harness.stats.dispose();
  });

  it('部分未配置：report 只列已配置候选，next 不指向未配置源', async () => {
    const harness = makeRuntime({
      providers: [
        provider('a:one', async () => ({ ok: true, v: 'a' })),
        provider('b:two', async () => ({ ok: true, v: 'b' })),
      ],
      bindings: [
        { ...binding('a:one'), available: () => false },
        { ...binding('b:two'), available: () => true },
      ],
    });
    await harness.runtime.read('market:global', {}, { topic: 't1' });
    const report = harness.runtime.report('market:global');
    expect(report?.next).toBe('b:two');
    expect(report?.candidates.map((one) => one.source)).toEqual(['b:two']);
    expect(report?.candidates[0]?.configured).toBe(true);
    harness.reader.dispose();
    harness.stats.dispose();
  });
});

describe('SceneRuntime 手动指定', () => {
  it('pin 的源不是综合分最高的那个也照用，且只给它记账', async () => {
    const first = vi.fn(async () => ({ ok: true, from: 'a' }));
    const second = vi.fn(async () => ({ ok: true, from: 'b' }));
    const harness = makeRuntime({
      providers: [provider('sina:global', first), provider('alt:global', second)],
      pinned: 'alt:global',
    });
    const result = await harness.runtime.read('market:global', {}, { topic: 't1' });
    expect(result).toMatchObject({ ok: true, source: 'alt:global' });
    expect(first).not.toHaveBeenCalled();
    expect(harness.stats.window('market:global', 1, 'alt:global', 10, 0)).toHaveLength(1);
    harness.reader.dispose();
    harness.stats.dispose();
  });

  it('pin 的源失败时不换源', async () => {
    const fallback = vi.fn(async () => ({ ok: true, from: 'a' }));
    const harness = makeRuntime({
      providers: [provider('sina:global', fallback), provider('alt:global', async () => { throw new Error('boom'); })],
      pinned: 'alt:global',
    });
    const result = await harness.runtime.read('market:global', {}, { topic: 't1' });
    expect(result.ok).toBe(false);
    expect(fallback).not.toHaveBeenCalled();
    harness.reader.dispose();
    harness.stats.dispose();
  });

  it('pin 的源硬熔断后冷却期内不试、直接报错', async () => {
    const read = vi.fn(async () => { throw new Error('boom'); });
    const harness = makeRuntime({ providers: [provider('sina:global', read)], pinned: 'sina:global' });
    await harness.runtime.read('market:global', {}, { topic: 't1' });
    harness.advance(6_000);
    await harness.runtime.read('market:global', {}, { topic: 't1' });
    const third = await harness.runtime.read('market:global', {}, { topic: 't1' });
    expect(third.ok).toBe(false);
    expect(read).toHaveBeenCalledTimes(2);
    expect(third.ok ? '' : third.error.message).toContain('暂停尝试');
    harness.reader.dispose();
    harness.stats.dispose();
  });

  it('pin 的源没有配置时不自动切到别人', async () => {
    const other = vi.fn(async () => ({ ok: true, from: 'a' }));
    const harness = makeRuntime({
      providers: [provider('sina:global', other), provider('alt:global', async () => ({ ok: true, from: 'b' }))],
      bindings: [
        { scene: 'market:global', sceneVersion: 1, source: 'sina:global' },
        { scene: 'market:global', sceneVersion: 1, source: 'alt:global', available: () => false },
      ],
      pinned: 'alt:global',
    });
    const result = await harness.runtime.read('market:global', {}, { topic: 't1' });
    expect(result.ok).toBe(false);
    expect(result.ok ? '' : result.error.code).toBe('unconfigured');
    expect(other).not.toHaveBeenCalled();
    harness.reader.dispose();
    harness.stats.dispose();
  });
});
