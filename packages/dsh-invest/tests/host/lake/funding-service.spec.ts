import { afterEach, describe, expect, it } from 'vitest';
import { fundingCoverage, readFunding, recordFunding } from '../../../src/host/lake/funding.ts';
import { createVenueRegistry } from '../../../src/host/lake/venues/registry.ts';
import { createLakeService, type InvestLake, type LakeReader } from '../../../src/host/lake/venues/service.ts';
import type { FundingSource } from '../../../src/host/lake/venues/types.ts';
import { cleanupTempLakes, fakeBars, fundingKey, tempLake } from './helpers.ts';

// Task 2 的 funding 记录要求 eventTime > 0；计划里的 0 会被当坏行丢掉，所以基准挪到 1e6。
const T0 = 1_000_000;
const HOUR = 3_600_000;
const T1 = T0 + 8 * HOUR;

afterEach(cleanupTempLakes);

/** 固定费率的 funding 驱动；`fail` 让它抛一个带 status 的错，交给 classifyError 折叠。 */
function fakeFundingSource(
  rates: Readonly<Record<string, number>>,
  options: { fail?: number } = {},
): FundingSource {
  return {
    id: 'binance',
    marketTypes: ['usdm'],
    async fetchFunding(request) {
      if (options.fail !== undefined) {
        throw Object.assign(new Error(`HTTP ${options.fail}`), { status: options.fail });
      }
      const records = Object.entries(rates)
        .map(([eventTime, fundingRate]) => ({ eventTime: Number(eventTime), fundingRate }))
        .filter((record) => record.eventTime >= request.from && record.eventTime <= request.to)
        .sort((left, right) => left.eventTime - right.eventTime);
      return { records };
    },
    classifyError(error) {
      const status = (error as { status?: unknown }).status;
      return status === 429 ? { kind: 'rate-limit' } : { kind: 'fatal' };
    },
  };
}

/** 直接建服务：registry 里放一个 bar-only 驱动 + 可选 funding；读面接 Task 2 的真函数。 */
function makeService(root: string, funding?: FundingSource): InvestLake {
  const registry = createVenueRegistry();
  registry.register({
    id: 'binance',
    marketTypes: ['usdm'],
    kinds: ['trade'],
    bars: fakeBars('binance', ['usdm']),
    ...(funding === undefined ? {} : { funding }),
  });
  const reader: LakeReader = {
  // 写面（record）还在；读即订阅的 touch/sweep/autoKeys 已随旧同步路径删除。
  record: async () => undefined,
  instruments: async () => undefined,
    root,
    listSeries: async () => [],
    readSeries: async () => [],
    readFunding: (key, range) => readFunding({ root }, key, range),
    readInstrument: async () => undefined,
    coverage: async () => undefined,
    fundingCoverage: (key) => fundingCoverage(root, key),
    ensure: async () => ({ complete: true, missing: [] }),
    // 服务用自己的实现覆盖它；这里只是满足读面形状。
    ensureFunding: async () => {
      throw new Error('reader 的 ensureFunding 不该被调用');
    },
  };
  return createLakeService(registry, () => undefined, () => reader, () => 1);
}

describe('investLake.ensureFunding', () => {
  it('读本地 funding；缺口大于 1.5 倍最近间隔时报告不完整', async () => {
    const root = await tempLake();
    await recordFunding({ root, now: () => 1 }, fundingKey, [
      { eventTime: T0, fundingRate: 0.1 },
      { eventTime: T1, fundingRate: 0.2 },
    ]);
    const service = makeService(root, undefined);

    expect(await service.readFunding(fundingKey, { from: T0, to: T1 })).toHaveLength(2);
    expect((await service.ensureFunding(fundingKey, { from: T0, to: T0 + 24 * HOUR })).complete).toBe(false);
  });

  it('显式 backfill 时通过 VenueDriver.funding 补齐', async () => {
    const root = await tempLake();
    const source = fakeFundingSource({ [String(T0)]: 0.1, [String(T1)]: 0.2 });
    const service = makeService(root, source);

    const result = await service.ensureFunding(fundingKey, { from: T0, to: T1 }, { backfill: true });

    expect(result.complete).toBe(true);
    expect(await readFunding({ root }, fundingKey, { from: T0, to: T1 })).toHaveLength(2);
  });

  it('驱动没有 funding 时报 funding-data-unavailable', async () => {
    const root = await tempLake();
    const service = makeService(root, undefined);

    await expect(service.ensureFunding(fundingKey, { from: T0, to: T1 }, { backfill: true }))
      .rejects.toThrow('funding-data-unavailable');
  });

  it('把 429 折成 rate-limit，且 coverage 不前进', async () => {
    const root = await tempLake();
    const source = fakeFundingSource({}, { fail: 429 });
    const service = makeService(root, source);
    const before = await service.fundingCoverage(fundingKey);

    await expect(service.ensureFunding(fundingKey, { from: T0, to: T1 }, { backfill: true }))
      .rejects.toThrow(/rate-limit|429/);
    expect(await service.fundingCoverage(fundingKey)).toEqual(before);
  });

  it('没有缺段时直接返回 complete，不触发驱动', async () => {
    const root = await tempLake();
    await recordFunding({ root, now: () => 1 }, fundingKey, [
      { eventTime: T0, fundingRate: 0.1 },
      { eventTime: T1, fundingRate: 0.2 },
    ]);
    const source = fakeFundingSource({});
    const service = makeService(root, source);

    const result = await service.ensureFunding(fundingKey, { from: T0, to: T1 });

    expect(result).toEqual({ complete: true, missing: [] });
  });
});
