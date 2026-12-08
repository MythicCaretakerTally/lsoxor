import { describe, expect, it } from 'vitest';
import type { ExecutorScope, InvestHostCtx, TradingAccount, VenueManifest } from 'dsh-invest';
import { assertVenue } from 'dsh-invest/testing';
import { kalshiManifests } from '../src/shared/manifest.ts';
import { kalshiExecutionFacet } from '../src/host/execution.ts';
import { apply, inject, name } from '../src/index.ts';

const NOW = Date.UTC(2026, 11, 22, 3, 0, 0);
const TICKER = 'KXBTCD-26NOV2817-T58999.99';

const scope = {
  root: '/tmp/dsh-invest-kalshi-wiring',
  now: () => NOW,
  egress: async () => async () => ({
    ok: true,
    status: 200,
    json: async () => ({}),
    text: async () => '',
  }),
  warn: () => { /* 静默 */ },
} as unknown as ExecutorScope;

const account: TradingAccount = {
  id: 'acct-live',
  label: 'Kalshi',
  executorId: 'live:kalshi:prediction',
  mode: 'live',
  defaultRiskRuleId: 'full-access',
  createdAt: 0,
  updatedAt: 0,
};

describe('Kalshi execution 切面与 manifest 接线', () => {
  it('paper + testnet + live 共用一份切面，每个 id 都由 createIn 构造并出现在 adapter.executorIds', () => {
    const facet = kalshiExecutionFacet();
    const manifest = kalshiManifests({ execution: facet })[0]!;
    expect(manifest.facets.execution).toBe(facet);
    expect(facet.perMarket).toBe(true);
    expect(facet.caps).toEqual({
      modes: ['paper', 'testnet', 'live'],
      markets: ['prediction'],
      methods: ['createOrder', 'cancelOrder', 'fetchBalance', 'fetchPositions'],
    });

    const adapter = facet.adapter;
    expect(adapter).toBeDefined();
    expect(adapter!.executorIds).toEqual([
      'paper:kalshi:prediction',
      'testnet:kalshi:prediction',
      'live:kalshi:prediction',
    ]);

    for (const mode of ['paper', 'testnet', 'live'] as const) {
      const id = `${mode}:kalshi:prediction`;
      const executor = facet.createIn!(mode, 'prediction', scope);
      expect(executor.id).toBe(id);
      expect(executor.mode).toBe(mode);
      expect(executor.modes).toContain(mode);
      expect(executor.venue).toBe('kalshi');
      expect(executor.marketType).toBe('prediction');
      expect(executor.market).toBe('spot');
      expect(executor.accountKind).toBe('cash');
      expect(executor.supportsLeverage).toBe(false);
      expect(typeof executor.supportsShort).toBe('boolean');
      expect(executor.settleCurrency).toBe('USD');
      expect(adapter!.executorIds).toContain(executor.id);
      expect(manifest.facets.execution!.adapter!.executorIds).toContain(id);
      if (mode !== 'paper') {
        expect(executor.supportsShort).toBe(true);
        expect(executor.supportsTpSl).toBe(false);
        expect(executor.orderTypes).toEqual(['limit', 'market']);
        expect(executor.orderEntryTypes).toEqual(['limit', 'market']);
        expect(executor.timeInForces).toEqual(['GTC', 'IOC', 'FOK']);
        expect(executor.postOnly).toBe(true);
        expect(executor.credentialFields?.map((field) => field.key)).toEqual(['keyId', 'privateKey', 'subaccount']);
      }
    }
  });

  it('缺省 manifest 也是合并切面；describeVenue 一致性套件通过', () => {
    const manifest = kalshiManifests()[0]!;
    expect(manifest.facets.execution?.caps.modes).toEqual(['paper', 'testnet', 'live']);
    expect(manifest.facets.execution?.adapter?.executorIds).toEqual([
      'paper:kalshi:prediction',
      'testnet:kalshi:prediction',
      'live:kalshi:prediction',
    ]);
    expect(() => assertVenue(manifest)).not.toThrow();
  });

  it('apply() 把宿主 credentialStore 传进切面，执行器仍可构造（无网络/无凭据）', () => {
    const venues: VenueManifest[] = [];
    const storeOptions: Array<{ fields: Array<{ key: string; env?: string }> }> = [];
    const disposers: Array<() => void> = [];
    const ctx = {
      logger: () => ({ warn: () => {}, info: () => {} }),
      effect(run: () => (() => void) | void) {
        const dispose = run();
        if (typeof dispose === 'function') disposers.push(dispose);
        return () => {};
      },
      invest: {
        credentialStore(options: { fields: Array<{ key: string; env?: string }> }) {
          storeOptions.push(options);
          return {
            async read() { return undefined; },
            async write() {},
            async remove() {},
            async describe() { return []; },
          };
        },
        provideVenues(batch: readonly VenueManifest[]) {
          venues.push(...batch);
          return () => { venues.splice(0, venues.length); };
        },
      },
    } as unknown as InvestHostCtx;

    expect(name).toBe('dsh-invest-provider-kalshi');
    expect(inject).toEqual(['invest']);
    apply(ctx);
    expect(venues).toHaveLength(1);
    expect(venues[0]!.facets.execution?.caps.modes).toEqual(['paper', 'testnet', 'live']);
    expect(storeOptions.length).toBeGreaterThanOrEqual(2);
    const envs = storeOptions.flatMap((one) => one.fields.map((field) => field.env));
    expect(envs).toContain('KALSHI_API_KEY_ID');
    expect(envs).toContain('KALSHI_DEMO_API_KEY_ID');

    const live = venues[0]!.facets.execution!.createIn!('live', 'prediction', scope);
    expect(live.id).toBe('live:kalshi:prediction');
    expect(live.credentials).toBeDefined();
    for (const dispose of disposers) dispose();
    expect(venues).toEqual([]);
  });

  it('执行器的下单表单只声明 limit / market（不声称条件单）', async () => {
    const live = kalshiExecutionFacet().createIn!('live', 'prediction', scope);
    const form = await live.orderForm!({ account, ticker: TICKER });
    expect(form?.entries.map((entry) => entry.type)).toEqual(['limit', 'market']);
    expect(form?.entries.flatMap((entry) => entry.fields)).not.toContain('triggerPrice');
    expect(form?.entries.flatMap((entry) => entry.fields)).not.toContain('trailingPercent');
    expect(form?.entries.find((entry) => entry.type === 'limit')?.timeInForces).toEqual(['GTC', 'IOC', 'FOK']);
    await expect(live.orderForm!({ account, ticker: 'bad ticker' })).rejects.toMatchObject({ code: 'not-covered' });
  });
});
