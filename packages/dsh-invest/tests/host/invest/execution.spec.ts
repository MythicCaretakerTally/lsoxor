// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import { projectExecution } from '../../../src/host/invest/execution.ts';
import type { ExecutionFacet } from '../../../src/shared/invest/manifest.ts';
import { sampleManifest } from '../../shared/invest/helpers.ts';

const facet = (): ExecutionFacet => ({
  caps: { modes: ['testnet', 'live'], markets: ['etf'], methods: ['createOrder'] },
  credential: [],
  create: vi.fn((mode) => ({ id: `${mode}:sse:etf`, modes: [mode], mode }) as never),
});

describe('projectExecution', () => {
  it('每个 mode 一个工厂，id 用规范 marketKey，create 转发 scope', () => {
    const f = facet();
    const factories = projectExecution(sampleManifest(), f);
    expect(factories.map((one) => one.id)).toEqual(['testnet:sse:etf', 'live:sse:etf']);
    const scope = { root: '/tmp', now: () => 1, egress: async () => async () => ({ ok: true }) } as never;
    factories[1]!.create(scope);
    expect(f.create).toHaveBeenCalledWith('live', scope);
  });

  it('非 perMarket 挂在 execution.caps.markets[0]，不是 manifest.markets[0]', () => {
    const base = sampleManifest();
    const spot = { ...base.markets[0]!, family: 'spot' as const };
    const etf = base.markets[0]!;
    const manifest = sampleManifest({
      markets: [spot, etf],
      facets: {
        ...base.facets,
        execution: {
          caps: { modes: ['live'], markets: ['etf'], methods: ['createOrder'] },
          credential: [],
          adapter: { executorIds: ['live:sse:etf'] } as never,
          create: vi.fn((mode) => ({ id: `${mode}:sse:etf`, modes: [mode] }) as never),
        },
      },
    });
    const factories = projectExecution(manifest, manifest.facets.execution!);
    expect(factories.map((one) => one.id)).toEqual(['live:sse:etf']);
  });

  it('perMarket 生成 mode × market 的工厂，id 可用 executorId 覆盖', () => {
    const createIn = vi.fn((mode, market) => ({ id: `${mode}:sse:${market}`, modes: [mode] }) as never);
    const factories = projectExecution(sampleManifest(), {
      caps: { modes: ['testnet', 'live'], markets: ['spot', 'linear-usdt'], methods: ['createOrder'] },
      credential: [],
      perMarket: true,
      executorId: (mode, market) => `${mode}:custom:${market}`,
      createIn,
    });
    expect(factories.map((factory) => factory.id)).toEqual([
      'testnet:custom:spot', 'live:custom:spot',
      'testnet:custom:linear-usdt', 'live:custom:linear-usdt',
    ]);
    factories[0]!.create({} as never);
    expect(createIn).toHaveBeenCalledWith('testnet', 'spot', {});
  });
});
