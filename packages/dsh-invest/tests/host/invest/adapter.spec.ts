// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 数据链的接缝：ctx.invest 是权威，`/sources` 与设置页读只读投影。
 *
 * 这里不经过 provider，也不经过 apply —— 只钉住「一次 provideVenue 之后，
 * 老的 /data/* 与设置页到底看不看得到」这条链路。
 * @module tests/host/invest/adapter
 */
import { describe, expect, it } from 'vitest';
import { createInvestRuntime, type InvestRuntime } from '../../../src/host/invest/runtime.ts';
import { createRuntimeSources } from '../../../src/host/sources/runtime.ts';
import { sampleManifest } from '../../shared/invest/helpers.ts';

/** 按 core 的接线顺序装配一遍。 */
function wire() {
  let runtime!: InvestRuntime;
  runtime = createInvestRuntime({ taken: () => runtime.ids() });
  const registry = createRuntimeSources(runtime);
  return { registry, runtime };
}

describe('source projection ← ctx.invest', () => {
  it('manifest 注册后读面立刻可见；撤销后消失，签名跟着变', () => {
    const { registry, runtime } = wire();
    const before = String(runtime.revision());
    const handle = runtime.provideVenue(sampleManifest());

    expect(registry.list().map((one) => one.id)).toEqual(['sse']);
    expect(registry.venues().map((one) => one.id)).toEqual(['sse']);
    expect(registry.venues()[0]!.timeframes).toEqual(['D', 'W', 'M']);
    expect(registry.venues()[0]!.accepts!('510050')).toBe(true);
    // 投影源没有 stream 切面，元数据不能声称能推。
    expect(registry.list()[0]!.venue?.capabilities?.stream).toBe(false);
    expect(String(runtime.revision())).not.toBe(before);

    const afterProvide = String(runtime.revision());
    handle();
    expect(registry.list()).toEqual([]);
    expect(registry.venues()).toEqual([]);
    expect(String(runtime.revision())).not.toBe(afterProvide);
  });

  it('manifest 的 stream 切面让元数据报 capabilities.stream=true', () => {
    const { registry, runtime } = wire();
    const base = sampleManifest();
    runtime.provideVenue(sampleManifest({
      facets: {
        ...base.facets,
        stream: {
          caps: { channels: ['bars'], unwatch: true, connKey: () => 'sse#public' },
          connect: async () => ({
            ready: Promise.resolve(),
            subscribe: () => {},
            frames: (async function* () {})(),
            close: async () => {},
          }),
        },
      },
    }));
    expect(registry.list()[0]!.venue?.capabilities?.stream).toBe(true);
  });

  it('replace 与 dispose 都推进签名，dispose 后读面清空', () => {
    const { registry, runtime } = wire();
    const handle = runtime.provideVenue(sampleManifest());
    const afterProvide = String(runtime.revision());
    handle.replace(sampleManifest({ display: { zh: '新', en: 'new' } }));
    const afterReplace = String(runtime.revision());
    expect(afterReplace).not.toBe(afterProvide);
    runtime.dispose();
    expect(String(runtime.revision())).not.toBe(afterReplace);
    expect(registry.list()).toEqual([]);
  });

  it('replace 只换一条投影：读面看到新 label，不出现第二行', () => {
    const { registry, runtime } = wire();
    const handle = runtime.provideVenue(sampleManifest());
    handle.replace(sampleManifest({ display: { zh: '新', en: 'new' } }));
    expect(registry.list()).toHaveLength(1);
    expect(registry.list()[0]!.label).toEqual({ zh: '新', en: 'new' });
  });
});
