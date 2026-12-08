import { describe, expect, it, vi } from 'vitest';
import type { FetchJson } from '../../../src/host/feed/index.ts';
import { createVenueRegistry } from '../../../src/host/lake/venues/registry.ts';
import { createLakeVenueService } from '../../../src/host/lake/venues/service.ts';
import type { BarRequest, BarSource, VenueDriver } from '../../../src/host/lake/venues/types.ts';
import { fakeBars } from './helpers.ts';

const request: BarRequest = {
  venue: 'binance',
  marketType: 'usdm',
  symbol: 'BTCUSDT',
  kind: 'trade',
  tf: '5m',
  from: 0,
  to: 60_000,
  limit: 1,
};

/** 一个 1:1 包住 BarSource 的 VenueDriver（`registerMany` 收的是这个形状）。 */
function driverOf(id: string, marketTypes: readonly string[]): VenueDriver {
  return { id, marketTypes, kinds: ['trade'], bars: fakeBars(id, marketTypes) };
}

/** 工厂返回的驱动真正用到工厂拿到的出站面,才能验证晚绑定。 */
function httpDriver(id: string, marketTypes: readonly string[]): (http: FetchJson) => BarSource {
  return (http) => ({
    ...fakeBars(id, marketTypes),
    fetchBars: async () => {
      await http('https://example.test/bars');
      return { records: [] };
    },
  });
}

describe('investLakeVenues 临时兼容层', () => {
  it('每次注册只调用一次工厂，注册表拿到的是带 bars 的 VenueDriver 外壳', () => {
    const registry = createVenueRegistry();
    const service = createLakeVenueService(registry, () => undefined);
    const bars = fakeBars('binance', ['usdm']);
    const factory = vi.fn(() => bars);
    service.register(factory);

    expect(factory).toHaveBeenCalledTimes(1);
    const driver = registry.get('binance', 'usdm');
    expect(driver).toMatchObject({ id: 'binance', marketTypes: ['usdm'], kinds: ['trade'] });
    expect(driver?.bars).toBe(bars);
  });

  it('注册时保留驱动级元数据：volumeOf / calendar / timeframes / label', () => {
    const registry = createVenueRegistry();
    const service = createLakeVenueService(registry, () => undefined);
    const bars = fakeBars('binance', ['spot']);
    const volumeOf = vi.fn(async () => 1);
    const calendar = { timezone: 'UTC', sessions: [{ open: '00:00', close: '24:00' }], holidays: [] };
    service.registerMany?.(() => [{
      id: 'binance',
      marketTypes: ['spot'],
      kinds: ['trade'],
      bars,
      volumeOf,
      calendar,
      timeframes: ['1d'],
      label: 'Binance Spot',
    } as unknown as VenueDriver]);

    const driver = registry.get('binance', 'spot');
    expect(driver).toMatchObject({ volumeOf, calendar, timeframes: ['1d'], label: 'Binance Spot' });
  });

  it('list() 映射回 BarSource[]', () => {
    const registry = createVenueRegistry();
    const service = createLakeVenueService(registry, () => undefined);
    const bars = fakeBars('binance', ['usdm']);
    service.register(() => bars);

    expect(service.list()).toEqual([bars]);
  });

  it('disposer 撤销注册，重复调用安全', () => {
    const registry = createVenueRegistry();
    const service = createLakeVenueService(registry, () => undefined);
    service.register(() => fakeBars('binance', ['usdm']));
    const dispose = service.register(() => fakeBars('gate', ['spot']));

    dispose();
    expect(registry.get('gate', 'spot')).toBeUndefined();
    expect(service.list().map((driver) => driver.id)).toEqual(['binance']);
    expect(() => dispose()).not.toThrow();
  });

  it('registerMany 第二个驱动重复 id → 已注册的第一个被撤销，注册表为空', () => {
    const registry = createVenueRegistry();
    const service = createLakeVenueService(registry, () => undefined);
    const first = driverOf('dup', ['spot']);
    const second = driverOf('dup', ['spot']);
    expect(() => service.registerMany!(() => [first, second])).toThrow(/重复注册/);
    expect(registry.list()).toEqual([]);
    expect(service.list()).toEqual([]);
    // 残留检测：同一个键现在可以重新注册（说明旧驱动真的从 byKey 里撤掉了）。
    expect(() => service.registerMany!(() => [driverOf('dup', ['spot'])])).not.toThrow();
  });

  it('registerMany 正常路径仍返回可撤销的句柄', () => {
    const registry = createVenueRegistry();
    const service = createLakeVenueService(registry, () => undefined);
    const dispose = service.registerMany!(() => [driverOf('binance', ['usdm']), driverOf('gate', ['spot'])]);
    expect(service.list().map((driver) => driver.id)).toEqual(['binance', 'gate']);
    dispose();
    expect(registry.list()).toEqual([]);
  });

  it('出站面尚未就绪时，驱动取数 reject 并带上原因', async () => {
    const registry = createVenueRegistry();
    const service = createLakeVenueService(registry, () => undefined);
    service.register(httpDriver('binance', ['usdm']));

    const driver = registry.get('binance', 'usdm');
    expect(driver).toBeDefined();
    await expect(driver!.bars.fetchBars(request)).rejects.toThrow('lake: 出站面尚未就绪');
  });
});
