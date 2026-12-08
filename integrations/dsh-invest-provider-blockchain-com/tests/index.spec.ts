// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { DatasetProvider, InvestHostCtx } from 'dsh-invest';
import { apply, inject, name } from '../src/index.ts';

describe('apply', () => {
  it('注册两个 dataset，撤销后清空', () => {
    const datasets: DatasetProvider[] = [];
    const disposers: Array<() => void> = [];
    const ctx = {
      effect(run: () => (() => void) | void) {
        const dispose = run();
        disposers.push(typeof dispose === 'function' ? dispose : () => {});
      },
      invest: {
        provideDatasets(batch: readonly DatasetProvider[]) {
          datasets.push(...batch);
          return () => { datasets.splice(0, datasets.length); };
        },
      },
    } as unknown as InvestHostCtx;

    expect(name).toBe('dsh-invest-provider-blockchain-com');
    expect(inject).toEqual(['invest']);
    apply(ctx);
    expect(datasets.map((one) => one.id).sort()).toEqual([
      'blockchain-com:chart',
      'blockchain-com:stats',
    ]);
    expect(new Set(datasets.map((one) => one.plugin))).toEqual(new Set(['dsh-invest-provider-blockchain-com']));
    for (const dispose of disposers) dispose();
    expect(datasets).toEqual([]);
  });

  it('轮询下限与缓存 TTL 按声明来：统计 5 分钟、图表 1 小时', () => {
    const datasets: DatasetProvider[] = [];
    const ctx = {
      effect: (run: () => () => void) => { run(); },
      invest: {
        provideDatasets(batch: readonly DatasetProvider[]) {
          datasets.push(...batch);
          return () => {};
        },
      },
    } as unknown as InvestHostCtx;
    apply(ctx);
    const byId = new Map(datasets.map((one) => [one.id, one]));
    expect(byId.get('blockchain-com:stats')).toMatchObject({
      minIntervalMs: 300_000,
      cacheTtlMs: 300_000,
    });
    expect(byId.get('blockchain-com:chart')).toMatchObject({
      minIntervalMs: 3_600_000,
      cacheTtlMs: 3_600_000,
    });
  });
});
