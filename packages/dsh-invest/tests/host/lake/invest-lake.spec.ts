import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LakeRouteDeps } from '../../../src/host/lake/routes.ts';
import type { LakeCache, SeriesKey } from '../../../src/host/lake/types.ts';
import { readSettlements, settleOnce, settlementsPath } from '../../../src/host/lake/settlements.ts';
import { stateDbFor } from '../../../src/host/lake/state.ts';
import { createLakeReader } from '../../../src/host/lake/venues/reader.ts';
import { createVenueRegistry } from '../../../src/host/lake/venues/registry.ts';
import { createLakeService, type LakeReader } from '../../../src/host/lake/venues/service.ts';
import { createMarket, type Market } from '../../../src/host/lake/market.ts';
import { cleanupTempLakes, fakeBars, fundingKey, tempLake } from './helpers.ts';
import { ALWAYS_OPEN_CALENDAR } from '../../../src/shared/lake/driver.ts';

afterEach(cleanupTempLakes);

const key: SeriesKey = {
  venue: 'binance',
  marketType: 'usdm',
  symbol: 'BTCUSDT',
  kind: 'trade',
  tf: '5m',
};

/** 读面替身：每个方法都是 vi.fn，返回空/undefined；service 只该委托、不该自己读盘。 */
function fakeReader(): LakeReader {
  return {
    root: '/tmp/lake',
    listSeries: vi.fn(async () => []),
    readSeries: vi.fn(async () => []),
    readFunding: vi.fn(async () => []),
    readInstrument: vi.fn(async () => undefined),
    coverage: vi.fn(async () => undefined),
    fundingCoverage: vi.fn(async () => undefined),
    ensure: vi.fn(async () => ({ complete: true, missing: [] })),
    ensureFunding: vi.fn(async () => ({ complete: true, missing: [] })),
    record: vi.fn(async () => undefined),
    instruments: async () => undefined,
  };
}

describe('investLake 服务', () => {
  it('一个服务同时做驱动注册与读取', async () => {
    const registry = createVenueRegistry();
    const reader = fakeReader();
    const service = createLakeService(registry, () => undefined, () => reader, () => 1);
    const bars = fakeBars('binance', ['usdm']);
    const dispose = service.registerVenue(() => ({ id: 'binance', marketTypes: ['usdm'], kinds: ['trade'], bars }));

    expect(service.listVenues()).toHaveLength(1);
    await service.readSeries(key, { last: 1 });
    expect(reader.readSeries).toHaveBeenCalledWith(key, { last: 1 });

    dispose();
    expect(service.listVenues()).toEqual([]);
  });

  it('湖运行时未就绪时抛 lake-unavailable，而不是返回空数据', async () => {
    const service = createLakeService(createVenueRegistry(), () => undefined, () => undefined, () => 1);
    await expect(service.readSeries(key, { last: 1 })).rejects.toThrow('lake-unavailable');
    await expect(service.fundingCoverage({ venue: key.venue, marketType: key.marketType, symbol: key.symbol }))
      .rejects.toThrow('lake-unavailable');
  });

  it('root 也走同一个读取面', () => {
    const reader = fakeReader();
    const service = createLakeService(createVenueRegistry(), () => undefined, () => reader, () => 1);
    expect(service.root).toBe(reader.root);
  });
});

/** 只实现 ensure 会碰到的字段：读面其余方法要么没被调用，要么自己 catch 掉 ENOENT。 */
function fakeDeps(root: string, create: LakeRouteDeps['intents']['create'], market?: Market): LakeRouteDeps {
  return {
    root,
    cache: { readBars: () => [], seriesState: () => undefined } as unknown as LakeCache,
    registry: createVenueRegistry(),
    health: async () => ({
      state: 'idle',
      readOnly: false,
      lastClosedBar: null,
      lagMs: null,
      pendingJobs: 0,
      rateLimitedUntil: null,
      lastError: null,
    }),
    rebuildCache: async () => undefined,
    listSeries: async () => [],
    // Intent 控制面(Task 12);这个替身只关心 ensure 的入队。
    readOnly: () => false,
    writerPid: () => undefined,
    now: () => 0,
    market: () => market,
    resolveSeries: async () => [],
    seriesForIntent: async () => [],
    intentSymbols: async () => [],
    warn: () => {},
    intents: {
      read: async () => ({ version: 1, revision: 0, intents: [] }),
      create,
      remove: async () => ({ removed: false, revision: 0 }),
    },
    suppressions: {
      read: async () => ({ version: 1, items: [] }),
      set: async () => ({ version: 1, items: [] }),
      removeIntent: async () => ({ version: 1, items: [] }),
    },
    completions: {
      read: async () => ({ version: 1, items: {} }),
      remove: async () => ({ version: 1, items: {} }),
    },
    attempts: {
      read: async () => [],
      retry: async () => undefined,
    },
    scheduler: { tick: async () => undefined },
  };
}

describe('createLakeReader', () => {
  it('deps 未就绪时抛 lake-unavailable；就绪后把读取交给运行时', async () => {
    expect(() => createLakeReader(() => undefined).root).toThrow('lake-unavailable');
    await expect(createLakeReader(() => undefined).readFunding(fundingKey, { from: 0, to: 1 }))
      .rejects.toThrow('lake-unavailable');

    const root = await tempLake();
    const create = vi.fn(async () => ({ intent: { id: 'in_test' } as never, revision: 1 }));
    const reader = createLakeReader(() => fakeDeps(root, create));

    expect(reader.root).toBe(root);
    expect(await reader.readSeries(key, { last: 1 })).toEqual([]);
    expect(await reader.readFunding(fundingKey, { from: 0, to: 1 })).toEqual([]);
    expect(await reader.coverage(key)).toBeUndefined();

    const result = await reader.ensure(key, { from: 0, to: 60_000 }, { backfill: true });
    expect(result).toEqual({ complete: false, missing: [{ from: 0, to: 60_000 }], jobId: 'in_test' });
    expect(create).toHaveBeenCalledWith({
      requestId: 'lake-reader:binance:usdm:BTCUSDT:trade:5m',
      venue: 'binance',
      marketType: 'usdm',
      target: { kind: 'range', from: 0, to: 60_000 },
      selector: { kind: 'list', symbols: ['BTCUSDT'], frozen: true, resolvedAt: 0 },
      kinds: ['trade'],
      tfs: ['5m'],
    }, 0);
  });

  it('touch 走同一条 ensure + backfill：窗口交给湖排回填，湖没起来时同样抛错', async () => {
    await expect(createLakeReader(() => undefined).touch(key, 0)).rejects.toThrow('lake-unavailable');

    const root = await tempLake();
    const create = vi.fn(async () => ({ intent: { id: 'in_touch' } as never, revision: 1 }));
    const deps: LakeRouteDeps = { ...fakeDeps(root, create), now: () => 120_000 };
    const reader = createLakeReader(() => deps);
    await reader.touch(key, 60_000);
    // 第二参是绝对起点：回填窗口 = [sinceMs, now]，且与 ensure 同一条建单路径。
    expect(create).toHaveBeenCalledWith({
      requestId: 'lake-reader:binance:usdm:BTCUSDT:trade:5m',
      venue: 'binance',
      marketType: 'usdm',
      target: { kind: 'range', from: 60_000, to: 120_000 },
      selector: { kind: 'list', symbols: ['BTCUSDT'], frozen: true, resolvedAt: 120_000 },
      kinds: ['trade'],
      tfs: ['5m'],
    }, 120_000);
  });

  /** 一条旧 reader Intent + 可注入的暂停事实。 */
  function readerIntent(overrides: Record<string, unknown> = {}) {
    return {
      id: 'in_old',
      requestId: 'lake-reader:binance:usdm:BTCUSDT:trade:5m',
      venue: 'binance',
      marketType: 'usdm',
      target: { kind: 'range' as const, from: 0, to: 30_000 },
      selector: { kind: 'list' as const, symbols: ['BTCUSDT'], frozen: true },
      kinds: ['trade' as const],
      tfs: ['5m' as const],
      createdAt: 0,
      ...overrides,
    };
  }

  function readerWith(
    root: string,
    intents: readonly unknown[],
    paused: readonly string[] = [],
    warn: (message: string) => void = () => {},
  ) {
    const create = vi.fn(async () => ({ intent: { id: 'in_new' } as never, revision: 2 }));
    const remove = vi.fn(async () => ({ removed: true, revision: 2 }));
    const removeIntent = vi.fn(async () => ({ version: 1 as const, items: [] }));
    const removeCompletion = vi.fn(async () => ({ version: 1 as const, items: {} }));
    const deps: LakeRouteDeps = {
      ...fakeDeps(root, create),
      warn,
      intents: {
        read: async () => ({ version: 1 as const, revision: 1, intents: intents as never }),
        create,
        remove,
      },
      suppressions: {
        read: async () => ({
          version: 1 as const,
          items: paused.map((intentId) => ({ scope: { kind: 'intent' as const, intentId }, pausedAt: 0 })),
        }),
        set: async () => ({ version: 1 as const, items: [] }),
        removeIntent,
      },
      completions: {
        read: async () => ({ version: 1 as const, items: {} }),
        remove: removeCompletion,
      },
    };
    return { reader: createLakeReader(() => deps), create, remove, removeIntent, removeCompletion };
  }

  it('旧的还没做完 + 窗口往后滚 → 合并窗口，丢掉旧窗口的缺口', async () => {
    const root = await tempLake();
    const { reader, create, remove, removeIntent, removeCompletion } = readerWith(root, [readerIntent()]);
    // 换掉一条已结算的回填任务时，那条结算事实要一起走；否则 settlements.json 里会留下
    // 一条指向已删 Intent 的孤儿（与 DELETE 路由同口径）。
    await settleOnce(root, 'in_old', 1_000, 'done');
    await settleOnce(root, 'in_other', 2_000);
    expect(await reader.ensure(key, { from: 30_000, to: 60_000 }, { backfill: true }))
      .toMatchObject({ jobId: 'in_new' });
    expect(remove).toHaveBeenCalledWith('in_old');
    // 与 DELETE /lake/intents/:id 同一套清理：暂停/完成/结算一起清，尝试日志保留。
    expect(removeIntent).toHaveBeenCalledWith('in_old');
    expect(removeCompletion).toHaveBeenCalledWith('in_old');
    // 只清这一条：别的 Intent 的结算还在。
    expect((await readSettlements(root)).items).toEqual({
      in_other: { status: 'done', finishedAt: 2_000 },
    });
    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      requestId: 'lake-reader:binance:usdm:BTCUSDT:trade:5m',
      target: { kind: 'range', from: 0, to: 60_000 },
    }), 0);
  });

  it('结算文件损坏时，替换回填 Intent 只告警、不抛错', async () => {
    const root = await tempLake();
    const raw = '{not json';
    stateDbFor(root).write('settlements', raw);
    const warn = vi.fn();
    const { reader, remove, create } = readerWith(root, [readerIntent()], [], warn);

    // 结算清理失败不能挡住这次读面回填：旧 Intent 已删，新 Intent 照建。
    expect(await reader.ensure(key, { from: 30_000, to: 60_000 }, { backfill: true }))
      .toMatchObject({ jobId: 'in_new' });
    expect(remove).toHaveBeenCalledWith('in_old');
    expect(create).toHaveBeenCalled();
    expect(warn.mock.calls.map(([message]) => String(message))
      .some((message) => message.includes('结算失败'))).toBe(true);
    // 坏文件不被覆盖。
    expect(stateDbFor(root).read('settlements')).toBe(raw);
  });

  it('旧的还没做完、这次只要其中一段 → 复用旧的，不删不建', async () => {
    const root = await tempLake();
    const { reader, create, remove } = readerWith(root, [
      readerIntent({ target: { kind: 'range', from: 0, to: 60_000 } }),
    ]);
    expect(await reader.ensure(key, { from: 0, to: 30_000 }, { backfill: true }))
      .toMatchObject({ jobId: 'in_old' });
    expect(remove).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('暂停中的 reader Intent 不删也不建（尊重暂停）', async () => {
    const root = await tempLake();
    const { reader, create, remove } = readerWith(root, [readerIntent()], ['in_old']);
    const result = await reader.ensure(key, { from: 30_000, to: 60_000 }, { backfill: true });
    expect(result.jobId).toBeUndefined();
    expect(remove).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('不要求 backfill 时只报缺段，不建 Intent', async () => {
    const root = await tempLake();
    const create = vi.fn(async () => ({ intent: { id: 'in_test' } as never, revision: 1 }));
    const reader = createLakeReader(() => fakeDeps(root, create));

    expect(await reader.ensure(key, { from: 0, to: 60_000 })).toEqual({
      complete: false,
      missing: [{ from: 0, to: 60_000 }],
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('supportsSeries 用湖市场声明的 kind/tf 回答，读面据此决定要不要进湖', async () => {
    const root = await tempLake();
    const market = createMarket({ venue: 'binance', marketType: 'usdm', kinds: ['trade'], timeframes: ['1d'],
    calendar: ALWAYS_OPEN_CALENDAR,
});
    const reader = createLakeReader(() => fakeDeps(root, vi.fn(), market));
    expect(reader.supportsSeries?.(key)).toBe(false);
    expect(reader.supportsSeries?.({ ...key, tf: '1d' })).toBe(true);
    expect(reader.supportsSeries?.({ ...key, kind: 'markPrice', tf: '1d' })).toBe(false);
  });

  it('市场不支持该 kind/tf 时不建注定 blocked 的 Intent', async () => {
    const root = await tempLake();
    const create = vi.fn(async () => ({ intent: { id: 'in_test' } as never, revision: 1 }));
    // key 是 trade × 5m；这个市场只有日线，读面不该把一条永远 blocked 的任务塞进队里。
    const market = createMarket({ venue: 'binance', marketType: 'usdm', kinds: ['trade'], timeframes: ['1d'],
    calendar: ALWAYS_OPEN_CALENDAR,
});
    const reader = createLakeReader(() => fakeDeps(root, create, market));

    expect(await reader.ensure(key, { from: 0, to: 60_000 }, { backfill: true })).toEqual({
      complete: false,
      missing: [{ from: 0, to: 60_000 }],
    });
    expect(create).not.toHaveBeenCalled();
  });
});
