// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 湖驱动注册表：日历是注册期的硬要求。
 */

import { describe, expect, it } from 'vitest';
import { createVenueRegistry } from '../../../src/host/lake/venues/registry.ts';
import { fakeBars } from './helpers.ts';

describe('venue registry', () => {
  it('驱动没有交易日历时拒绝注册', () => {
    const registry = createVenueRegistry();
    const bars = fakeBars('binance', ['usdm']);
    const { calendar: _calendar, ...bare } = bars;
    expect(() => registry.register({
      id: bare.id,
      marketTypes: bare.marketTypes,
      kinds: bare.kinds,
      bars: bare as never,
    })).toThrow(/交易日历/);
  });

  it('带日历的驱动正常注册', () => {
    const registry = createVenueRegistry();
    registry.register({ id: 'binance', marketTypes: ['usdm'], kinds: ['trade'], bars: fakeBars('binance', ['usdm']) });
    expect(registry.get('binance', 'usdm')).toBeDefined();
  });
});
