import { describe, expect, it } from 'vitest';
import type { ExecutorScope } from 'dsh-invest';
import { alpacaExecutionFacet } from '../src/index.ts';
import { alpacaManifests } from '../src/shared/manifest.ts';

const auth = { headers: () => ({ 'APCA-API-KEY-ID': 'id', 'APCA-API-SECRET-KEY': 'secret' }) };

const scope = {
  root: '/tmp/dsh-invest-alpaca-test',
  now: () => 1_700_000_000_000,
  egress: async () => async () => ({ ok: true, status: 200, text: async () => '{}', json: async () => ({}) }),
  credentialStore: () => ({
    read: async () => undefined,
    write: async () => {},
    remove: async () => {},
  }),
} as unknown as ExecutorScope;

describe('Alpaca execution facet', () => {
  it('caps 覆盖 paper/testnet/live 与 stock，方法与执行器实现一致', () => {
    const facet = alpacaExecutionFacet();
    expect(facet.perMarket).toBe(true);
    expect(facet.caps.modes).toEqual(['paper', 'testnet', 'live']);
    expect(facet.caps.markets).toEqual(['stock']);
    expect(facet.caps.methods).toEqual([
      'createOrder', 'cancelOrder', 'fetchBalance', 'fetchPositions', 'fetchOrders',
    ]);
    expect(facet.credential.map((field) => field.key)).toEqual(['apiKey', 'apiSecret']);
    expect(facet.adapter?.executorIds).toEqual([
      'paper:alpaca:stock', 'testnet:alpaca:stock', 'live:alpaca:stock',
    ]);
  });

  it('三个模式都能通过工厂构造，身份与 manifest 一致', () => {
    const facet = alpacaExecutionFacet();
    for (const mode of ['paper', 'testnet', 'live'] as const) {
      const executor = facet.createIn!(mode, 'stock', scope);
      expect(executor.id).toBe(`${mode}:alpaca:stock`);
      expect(executor.venue).toBe('alpaca');
      expect(executor.marketType).toBe('stock');
      expect(executor.mode).toBe(mode);
      expect(executor.modes).toEqual([mode]);
      expect(facet.adapter!.executorIds).toContain(executor.id);
    }
  });

  it('testnet 与 live 的凭据环境变量互不混用', () => {
    const facet = alpacaExecutionFacet();
    const testnet = facet.createIn!('testnet', 'stock', scope);
    const live = facet.createIn!('live', 'stock', scope);
    expect(testnet.credentialFields?.map((field) => field.env)).toEqual([
      'APCA_PAPER_API_KEY_ID', 'APCA_PAPER_API_SECRET_KEY',
    ]);
    expect(live.credentialFields?.map((field) => field.env)).toEqual([
      'APCA_API_KEY_ID', 'APCA_API_SECRET_KEY',
    ]);
    expect(testnet.orderTypes).toEqual(['limit', 'market']);
    expect(testnet.orderEntryTypes).toContain('trailing-stop');
    expect(testnet.postOnly).toBe(false);
    expect(testnet.supportsTpSl).toBe(false);
  });

  it('不认识的 market 明确抛错，而不是默默返回别的市场', () => {
    const facet = alpacaExecutionFacet();
    expect(() => facet.createIn!('live', 'prediction', scope)).toThrow(/不认识的市场/);
  });

  it('manifest 传 execution 时使用该切面；不传时仍只注册 paper', () => {
    const withLive = alpacaManifests({ auth, execution: alpacaExecutionFacet() })[0]!;
    expect(withLive.facets.execution?.caps.modes).toEqual(['paper', 'testnet', 'live']);
    const paperOnly = alpacaManifests({ auth })[0]!;
    expect(paperOnly.facets.execution?.caps.modes).toEqual(['paper']);
    expect(paperOnly.facets.execution?.adapter).toBeUndefined();
  });
});
