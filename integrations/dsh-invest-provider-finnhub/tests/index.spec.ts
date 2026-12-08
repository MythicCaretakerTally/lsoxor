// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { DatasetProvider, ProviderConfigBackend, VenueManifest } from 'dsh-invest';
import { apply, inject, name } from '../src/index.ts';

interface Harness {
  readonly venues: VenueManifest[][];
  readonly datasets: DatasetProvider[][];
  readonly configs: ProviderConfigBackend[];
  readonly effects: string[];
  readonly actions: { name: string }[];
}

function harness(withDatasets = true): Harness {
  const venues: VenueManifest[][] = [];
  const datasets: DatasetProvider[][] = [];
  const configs: ProviderConfigBackend[] = [];
  const effects: string[] = [];
  const actions: { name: string }[] = [];
  const ctx = {
    inject(deps: readonly string[], callback: (injected: { get(name: string): unknown }) => unknown) {
      if (!deps.includes('investActions')) return undefined;
      return callback({ get: () => ({ register: (action: { name: string }) => { actions.push(action); return () => undefined; } }) });
    },
    effect(callback: () => (() => void) | void, label?: string) {
      if (label !== undefined) effects.push(label);
      const dispose = callback();
      return () => dispose?.();
    },
    invest: {
      provideVenues(manifests: VenueManifest[]) {
        venues.push(manifests);
        return () => undefined;
      },
      ...(withDatasets
        ? {
          provideDatasets(providers: DatasetProvider[]) {
            datasets.push(providers);
            return () => undefined;
          },
        }
        : {}),
      provideProviderConfig(backend: ProviderConfigBackend) {
        configs.push(backend);
        return () => undefined;
      },
      credentials: {
        async resolve() { return undefined; },
        async set() { /* 测试不落盘 */ },
        async describe() { return { configured: false, writable: true }; },
      },
    },
  };
  apply(ctx as never);
  return { venues, datasets, configs, effects, actions };
}

describe('插件入口', () => {
  it('注册一份 venue、四个 dataset 与一份配置后端，归属都是本包', () => {
    const h = harness();
    expect(name).toBe('dsh-invest-provider-finnhub');
    expect(inject).toEqual(['invest']);
    expect(h.venues).toHaveLength(1);
    expect(h.venues[0]!.map((one) => one.id)).toEqual(['finnhub', 'finnhub.forex', 'finnhub.crypto']);
    expect(h.venues[0]!.every((one) => one.plugin === name)).toBe(true);
    expect(h.datasets[0]!.map((one) => one.id)).toEqual(expect.arrayContaining([
      'finnhub:company-metrics',
      'finnhub:earnings-surprises',
      'finnhub:recommendation',
      'finnhub:insider-transactions',
    ]));
    expect(h.datasets[0]!.every((one) => one.plugin === name)).toBe(true);
    expect(h.configs.map((one) => one.id)).toEqual(['finnhub']);
    expect(h.effects).toEqual([
      'finnhub:venues',
      'finnhub:datasets',
      'dsh-invest-provider-finnhub:provider-config',
      'finnhub:actions',
    ]);
    expect(h.actions.map((one) => one.name)).toEqual(['finnhub.download_filing']);
  });

  it('宿主没有 provideDatasets 时不拖垮行情注册', () => {
    const h = harness(false);
    expect(h.venues).toHaveLength(1);
    expect(h.datasets).toEqual([]);
    expect(h.configs).toHaveLength(1);
  });
});
