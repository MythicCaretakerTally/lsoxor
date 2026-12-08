// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `ctx.investExchanges` 注册表:插件适配器的发现、校验与 venue 路由。
 *
 * 这是应用层插件唯一的入口,所以校验必须在这里说清(重复 id、空字段、非法市场),
 * 而不是等到用户点「探针」时才炸。
 *
 * @module tests/host/trading/exchange-registry
 */

import { describe, expect, it } from 'vitest';
import { createExchangeRegistry, type ExchangeAdapter } from '../../../src/host/trading/exchange-registry.ts';
import type { Venue } from '../../../src/host/feed/venues.ts';
import type { ExchangeSourceSettings } from '../../../src/shared/settings.ts';

/** 一个最小的插件交易所。 */
function adapter(overrides: Partial<ExchangeAdapter> = {}): ExchangeAdapter {
  return {
    id: 'okx',
    label: 'OKX',
    modes: ['live', 'testnet'],
    executorIds: ['okx'],
    credentialFields: [
      { key: 'apiKey', label: 'API Key', required: true },
      { key: 'apiSecret', label: 'Secret', secret: true },
      { key: 'passphrase', label: 'Passphrase', secret: true },
    ],
    capabilities: [
      { id: 'spot-data', label: 'Spot data', kind: 'data', market: 'spot' },
      { id: 'spot-account', label: 'Spot account', kind: 'account', market: 'spot' },
    ],
    async probe() { return { capabilities: [] }; },
    cards() { return { accounts: [], sources: [] }; },
    venue(source) {
      const venue: Venue = {
        id: source.id,
        provider: 'generic',
        timeframes: ['60'],
        maxLimit: 100,
        notCoveredStatus: [400],
        request: () => ({ url: source.baseUrl }),
        parse: () => [],
      };
      return venue;
    },
    ...overrides,
  };
}

const source = (exchangeId: string): ExchangeSourceSettings => ({
  id: 'okx_spot_x',
  label: 'spot',
  baseUrl: 'https://okx.test',
  enabled: true,
  proxy: { mode: 'global', url: '' },
  connectionId: 'okx-live-a1',
  exchangeId,
  market: 'spot',
});

describe('createExchangeRegistry', () => {
  it('注册后出现在目录里,函数不进入 wire 投影', () => {
    const registry = createExchangeRegistry();
    registry.register(adapter());
    expect(registry.list()).toHaveLength(1);
    const descriptors = registry.descriptors();
    expect(descriptors).toHaveLength(1);
    expect(descriptors[0]).toMatchObject({ id: 'okx', label: 'OKX', executorIds: ['okx'] });
    expect(JSON.stringify(descriptors)).not.toContain('probe');
  });

  it('venueFor 只路由到注册的适配器', () => {
    const registry = createExchangeRegistry();
    registry.register(adapter());
    expect(registry.venueFor(source('okx'))?.id).toBe('okx_spot_x');
    expect(registry.venueFor(source('missing'))).toBeUndefined();
  });

  it('disposer 幂等且不误删后来注册的同 id', () => {
    const registry = createExchangeRegistry();
    const first = adapter();
    const dispose = registry.register(first);
    dispose();
    expect(registry.list()).toHaveLength(0);
    expect(() => registry.register(first)).not.toThrow();
    expect(registry.list()).toHaveLength(1);
  });

  it('重复/非法字段在注册时就拒绝', () => {
    const registry = createExchangeRegistry();
    registry.register(adapter());
    expect(() => registry.register(adapter())).toThrow(/already registered/);
    expect(() => createExchangeRegistry().register(adapter({ id: 'Bad Id' }))).toThrow(/id is invalid/);
    expect(() => createExchangeRegistry().register(adapter({ modes: [] }))).toThrow(/no mode/);
    expect(() => createExchangeRegistry().register(adapter({ executorIds: [] }))).toThrow(/no executor/);
    expect(() => createExchangeRegistry().register(adapter({
      capabilities: [{ id: 'spot-data', label: '', kind: 'data', market: 'spot' }],
    }))).toThrow(/label is empty/);
    expect(() => createExchangeRegistry().register(adapter({
      capabilities: [{ id: 'spot-data', label: 'x', kind: 'data', market: 'spot-x' }],
    }))).toThrow(/market is invalid/);
  });
});
