import { describe, expect, it } from 'vitest';
import { describeVenue } from 'dsh-invest/testing';
import type { VenueManifest } from 'dsh-invest';
import { apply, futuExecutionFacet } from '../src/index.ts';
import { futuManifests, futuTradingVenue } from '../src/shared/manifest.ts';

describe('Futu 原生交易切面', () => {
  it('executorId 与 adapter.executorIds / 投影保持一致（paper 仍为 futu.hk）', () => {
    const facet = futuExecutionFacet();
    expect(facet.caps.modes).toEqual(['paper', 'testnet', 'live']);
    expect(facet.caps.methods).toEqual(['createOrder', 'cancelOrder', 'fetchBalance', 'fetchPositions', 'fetchOrders']);
    expect(facet.executorId!('paper', 'stock')).toBe('paper:futu.hk:stock');
    expect(facet.executorId!('testnet', 'stock')).toBe('testnet:futu:stock');
    expect(facet.executorId!('live', 'stock')).toBe('live:futu:stock');
    expect(facet.adapter!.id).toBe('futu');
    expect(facet.adapter!.executorIds).toEqual(['paper:futu.hk:stock', 'testnet:futu:stock', 'live:futu:stock']);
  });

  it('futuManifests({execution}) 把切面只挂在 futu.hk，其余三家仍是 paper-only', () => {
    const facet = futuExecutionFacet();
    const manifests = futuManifests({ execution: facet });
    expect(manifests.map((one) => one.id)).toEqual(['futu.hk', 'futu.us', 'futu.sh', 'futu.sz']);
    expect(manifests[0]!.facets.execution).toBe(facet);
    for (const manifest of manifests.slice(1)) {
      expect(manifest.facets.execution!.caps.modes).toEqual(['paper']);
      expect(manifest.facets.execution!.adapter).toBeUndefined();
    }
    // 每个 manifest 投影出的 id 只出现一次；有 adapter 的那家必须 ⊆ adapter.executorIds。
    const ids = manifests.flatMap((manifest) => {
      const execution = manifest.facets.execution!;
      return execution.caps.modes.map((mode) => execution.executorId?.(mode, 'stock') ?? `${mode}:${manifest.id}:stock`);
    });
    expect(new Set(ids).size).toBe(ids.length);
    const hosted = manifests[0]!.facets.execution!;
    const hostedIds = hosted.caps.modes.map((mode) => hosted.executorId!(mode, 'stock'));
    expect(hostedIds.every((id) => facet.adapter!.executorIds.includes(id))).toBe(true);
  });

  it('聚合行情 venue `futu` 存在且只有数据面', () => {
    const manifest = futuTradingVenue();
    expect(manifest.id).toBe('futu');
    expect(manifest.markets.map((one) => one.family)).toEqual(['stock']);
    expect(manifest.facets.execution).toBeUndefined();
    expect(manifest.facets.history?.caps.planes).toEqual({ stock: 'stock:futu' });
    expect(manifest.facets.catalog?.caps.names).toBe(true);
  });

  it('apply 注册四个行情 venue + 一个聚合交易 venue', () => {
    const batches: VenueManifest[][] = [];
    apply({
      effect(callback: () => (() => void) | void) { callback(); },
      invest: {
        provideVenues(manifests: VenueManifest[]) { batches.push(manifests); return () => undefined; },
      },
    } as never);
    expect(batches).toHaveLength(2);
    expect(batches[0]).toHaveLength(4);
    expect(batches[1]).toHaveLength(1);
    expect(batches[0]![0]!.facets.execution?.adapter?.id).toBe('futu');
    expect(batches.flat().every((one) => one.plugin === 'dsh-invest-provider-futu')).toBe(true);
    expect(batches.flat().map((one) => one.id)).toEqual(['futu.hk', 'futu.us', 'futu.sh', 'futu.sz', 'futu']);
  });
});

for (const manifest of futuManifests({ execution: futuExecutionFacet() })) {
  for (const check of describeVenue(manifest)) it(`native ${manifest.id} · ${check.name}`, check.run);
}
for (const check of describeVenue(futuTradingVenue())) it(`aggregate futu · ${check.name}`, check.run);
