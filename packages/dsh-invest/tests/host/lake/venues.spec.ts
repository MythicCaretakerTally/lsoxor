// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { createVenueRegistry } from '../../../src/host/lake/venues/registry.ts';
import type { VenueDriver } from '../../../src/host/lake/venues/types.ts';
import { fakeBars, fakeFunding } from './helpers.ts';

describe('lake venue registry', () => {
  it('注册后可查可列', () => {
    const registry = createVenueRegistry();
    registry.register({ id: 'binance', marketTypes: ['usdm'], kinds: ['trade'], bars: fakeBars('binance', ['usdm']) });
    expect(registry.get('binance', 'usdm')?.id).toBe('binance');
    expect(registry.get('binance', 'spot')).toBeUndefined();
    expect(registry.list()).toHaveLength(1);
  });

  it('registers a VenueDriver and reads it back by (venue, marketType)', () => {
    const registry = createVenueRegistry();
    const bars = fakeBars('binance', ['usdm']);
    const funding = fakeFunding('binance', ['usdm']);
    const dispose = registry.register({ id: 'binance', marketTypes: ['usdm'], kinds: ['trade'], bars, funding });
    expect(registry.get('binance', 'usdm')?.bars).toBe(bars);
    expect(registry.get('binance', 'usdm')?.funding).toBe(funding);
    dispose();
    expect(registry.get('binance', 'usdm')).toBeUndefined();
  });

  it('rejects a duplicate (venue, marketType) but allows a spot driver with no funding', () => {
    const registry = createVenueRegistry();
    registry.register({ id: 'binance', marketTypes: ['usdm'], kinds: ['trade'], bars: fakeBars('binance', ['usdm']) });
    expect(() => registry.register({ id: 'binance', marketTypes: ['usdm'], kinds: ['trade'], bars: fakeBars('binance', ['usdm']) }))
      .toThrow(/重复注册/);
    expect(() => registry.register({ id: 'binance', marketTypes: ['spot'], kinds: ['trade'], bars: fakeBars('binance', ['spot']) }))
      .not.toThrow();
  });

  it('requires bars and at least one kind', () => {
    const registry = createVenueRegistry();
    expect(() => registry.register({ id: 'x', marketTypes: ['spot'], kinds: [], bars: fakeBars('x', ['spot']) }))
      .toThrow(/没有 kinds/);
    expect(() => registry.register({ id: 'x', marketTypes: [], kinds: ['trade'], bars: fakeBars('x', ['spot']) }))
      .toThrow(/没有 marketTypes/);
    expect(() => registry.register({ id: 'x', marketTypes: ['spot'], kinds: ['trade'] } as unknown as VenueDriver))
      .toThrow(/没有 bars/);
  });
});
