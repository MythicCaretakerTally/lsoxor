// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * dataset 注册表的注册纪律。
 *
 * 三条判据钉在这里：id 形状、批量全有或全无、disposer 的所有权。它们各自对应一类
 * 真实事故 —— 静默覆盖（两个 provider 都以为自己注册成功）、半批提交（一次失败的
 * 校验留下半张表）、A 的清理删掉 B 的条目（HMR 与重装时序）—— 所以判据属于注册表，
 * 而不是每个调用点各写一遍。
 */
import { describe, expect, it } from 'vitest';
import { createDatasetRegistry } from '../../../../src/host/invest/datasets/registry.ts';

const provider = (id: string) => ({ id, title: { zh: id, en: id }, read: async () => ({ rows: [] }) });

describe('dataset registry', () => {
  it('rejects duplicate ids and non-namespaced ids', () => {
    const registry = createDatasetRegistry({ warn: () => {} });
    expect(() => registry.provide(provider('bad-id'))).toThrow();
    registry.provide(provider('x:y'));
    expect(() => registry.provide(provider('x:y'))).toThrow();
  });

  it('is all-or-nothing for a batch', () => {
    const registry = createDatasetRegistry({ warn: () => {} });
    expect(() => registry.provideMany([provider('x:ok'), provider('bad')])).toThrow();
    expect(registry.info()).toEqual([]);
  });

  it('is all-or-nothing when the batch itself repeats an id', () => {
    const registry = createDatasetRegistry({ warn: () => {} });
    expect(() => registry.provideMany([provider('x:same'), provider('x:same')])).toThrow();
    expect(registry.info()).toEqual([]);
    expect(registry.get('x:same')).toBeUndefined();
  });

  it('only removes the provider owned by the disposer', () => {
    const registry = createDatasetRegistry({ warn: () => {} });
    const first = registry.provide(provider('x:a'));
    const second = registry.provide(provider('x:b'));
    first();
    expect(registry.info().map((one) => one.id)).toEqual(['x:b']);
    expect(() => second()).not.toThrow();
  });

  it('projects delivery: latest by default, journal when declared', () => {
    const registry = createDatasetRegistry({ warn: () => {} });
    registry.provide(provider('x:latest'));
    registry.provide({ ...provider('x:journal'), delivery: 'journal' });
    expect(registry.info().map((one) => one.delivery)).toEqual(['latest', 'journal']);
  });

  it('normalizes control/minInterval/hasSubscribe', () => {
    const registry = createDatasetRegistry({ warn: () => {} });
    registry.provide({ ...provider('x:control'), control: true, minIntervalMs: 0, cacheTtlMs: 0, subscribe: () => ({ stop: () => {} }) });
    expect(registry.info()[0]).toMatchObject({ id: 'x:control', control: true, minIntervalMs: 0, hasSubscribe: true });
  });

  it('carries the optional plugin attribution; an empty plugin is rejected', () => {
    const registry = createDatasetRegistry({ warn: () => {} });
    registry.provide({ ...provider('x:with-plugin'), plugin: 'dsh-invest-provider-sina' });
    expect(registry.info()[0]?.plugin).toBe('dsh-invest-provider-sina');
    expect(() => registry.provide({ ...provider('x:bad-plugin'), plugin: '  ' })).toThrow();
    expect(registry.get('x:bad-plugin')).toBeUndefined();
  });

  it('rejects control: false at registration', () => {
    const registry = createDatasetRegistry({ warn: () => {} });
    // `control` 是字面量 true 的能力标记；`false` 表示插件写错了。
    // 静默按数据源处理会多出 5s 地板与读缓存，且没有任何一处日志能看出差别。
    const contradictory = { ...provider('x:not-control'), control: false } as unknown as Parameters<
      typeof registry.provide
    >[0];
    expect(() => registry.provide(contradictory)).toThrow();
    expect(registry.info()).toEqual([]);
  });

  it('floors a data provider at 5s and keeps a larger declared interval', () => {
    const registry = createDatasetRegistry({ warn: () => {} });
    registry.provide({ ...provider('x:fast'), minIntervalMs: 1_000 });
    registry.provide({ ...provider('x:slow'), minIntervalMs: 20_000 });
    expect(registry.info().map((one) => one.minIntervalMs)).toEqual([5_000, 20_000]);
    expect(registry.info().map((one) => one.hasSubscribe)).toEqual([false, false]);
  });

  it('rejects a dataset without a bilingual title or with an unknown delivery', () => {
    const registry = createDatasetRegistry({ warn: () => {} });
    const brokenTitle = { id: 'x:no-title', title: { zh: '标题', en: ' ' }, read: async () => ({ rows: [] }) } as unknown as Parameters<
      typeof registry.provide
    >[0];
    expect(() => registry.provide(brokenTitle)).toThrow(/title\.en/);
    const brokenDelivery = { ...provider('x:delivery'), delivery: 'later' } as unknown as Parameters<
      typeof registry.provide
    >[0];
    expect(() => registry.provide(brokenDelivery)).toThrow(/delivery/);
    expect(registry.info()).toEqual([]);
  });

  it('rejects a provider without a read function', () => {
    const registry = createDatasetRegistry({ warn: () => {} });
    // 绕过类型：provider 可能来自未经 tsconfig 检查的子插件（运行期值才是真相）。
    const broken = { id: 'x:broken', title: { zh: 'x', en: 'x' } } as unknown as Parameters<
      typeof registry.provide
    >[0];
    expect(() => registry.provide(broken)).toThrow();
    expect(registry.info()).toEqual([]);
  });

  it('notifies subscribers on provide and dispose, isolating a throwing listener', () => {
    const warnings: string[] = [];
    const registry = createDatasetRegistry({ warn: (message) => warnings.push(message) });
    const seen: number[] = [];
    registry.subscribe(() => {
      throw new Error('subscriber boom');
    });
    registry.subscribe(() => seen.push(registry.list().length));
    registry.provide(provider('x:a'));
    registry.dispose();
    expect(seen).toEqual([1, 0]);
    expect(warnings).toHaveLength(2);
    expect(registry.info()).toEqual([]);
  });

  it('dispose is idempotent and a late disposer is harmless', () => {
    const registry = createDatasetRegistry({ warn: () => {} });
    const dispose = registry.provide(provider('x:a'));
    registry.dispose();
    expect(() => dispose()).not.toThrow();
    expect(() => registry.dispose()).not.toThrow();
    expect(registry.info()).toEqual([]);
  });
});
