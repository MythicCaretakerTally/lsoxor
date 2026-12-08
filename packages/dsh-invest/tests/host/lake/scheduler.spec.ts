// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appendAttempt, readAttempts } from '../../../src/host/lake/attempts.ts';
import { openLakeCache } from '../../../src/host/lake/cache.ts';
import { readChecks } from '../../../src/host/lake/checks.ts';
import { readCompletions, setCompletion } from '../../../src/host/lake/completions.ts';
import type { Intent, IntentsFile } from '../../../src/host/lake/intents.ts';
import { seriesDir, seriesIdOf } from '../../../src/host/lake/paths.ts';
import { recordBars } from '../../../src/host/lake/record.ts';
import { createScheduler, type SchedulerOptions } from '../../../src/host/lake/scheduler.ts';
import { readSettlements, settleMany, settlementsPath } from '../../../src/host/lake/settlements.ts';
import { stateDbFor } from '../../../src/host/lake/state.ts';
import type { SuppressionsFile } from '../../../src/host/lake/suppressions.ts';
import { bar, lakeTimeframeMs, type Bar, type LakeCache, type SeriesKey, type Timeframe } from '../../../src/host/lake/types.ts';
import { createVenueRegistry, type VenueRegistry } from '../../../src/host/lake/venues/registry.ts';
import type {
  BarRequest,
  BarPage,
  MarketMeta,
  VenueDriver,
  VenueErrorKind,
} from '../../../src/host/lake/venues/types.ts';
import { ALWAYS_OPEN_CALENDAR } from '../../../src/shared/lake/driver.ts';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 0, 1);
/** 24x7 市场：`lastClosedBar(1d, NOW) = T0 + 9d`，断言好写。 */
const NOW = T0 + 10 * DAY;
const NO_SUPPRESSIONS: SuppressionsFile = { version: 1, items: [] };

let root = '';
let cache: LakeCache | undefined;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'lake-scheduler-'));
  await mkdir(join(root, '_cache'), { recursive: true });
  cache = openLakeCache({
    path: join(root, '_cache', 'lake.sqlite'),
    lakeRoot: root,
    now: () => NOW,
    warn: () => {},
  });
});

afterEach(async () => {
  cache?.close();
  cache = undefined;
  if (root !== '') await rm(root, { recursive: true, force: true });
  root = '';
});

function cacheNow(): LakeCache {
  if (cache === undefined) throw new Error('cache 未初始化');
  return cache;
}

/** 按请求区间铺满该 tf 的 bar（两端闭）。 */
function barsBetween(request: BarRequest): BarPage {
  const step = lakeTimeframeMs(request.tf);
  const records: Bar[] = [];
  for (let time = request.from; time <= request.to; time += step) {
    records.push(bar(time, 1, 1, 1, 1));
  }
  return { records };
}

type TestDriver = VenueDriver & Partial<MarketMeta>;

function driverOf(options: {
  readonly fetchBars: (request: BarRequest) => Promise<BarPage>;
  readonly fetchBulk?: (request: BarRequest) => Promise<BarPage | undefined>;
  readonly classifyError?: (error: unknown) => VenueErrorKind;
  readonly calendar?: MarketMeta['calendar'];
  readonly timeframes?: readonly Timeframe[];
  readonly marketTypes?: readonly string[];
  readonly weightPerMinute?: number;
  readonly cost?: (request: BarRequest) => number;
  readonly emptyIsVerified?: boolean;
  readonly startsAtFirstBar?: boolean;
}): TestDriver {
  const marketTypes = options.marketTypes ?? ['usdm'];
  return {
    id: 'binance',
    marketTypes,
    kinds: ['trade'],
    ...(options.calendar === undefined ? {} : { calendar: options.calendar }),
    ...(options.timeframes === undefined ? {} : { timeframes: options.timeframes }),
    bars: {
      id: 'binance',
      marketTypes,
      kinds: ['trade'],
      calendar: options.calendar ?? ALWAYS_OPEN_CALENDAR,
      limits: {
        weightPerMinute: options.weightPerMinute ?? 1200,
        cost: options.cost ?? (() => 1),
      },
      listInstruments: async () => [],
      fetchBars: options.fetchBars,
      ...(options.fetchBulk === undefined ? {} : { fetchBulk: options.fetchBulk }),
      classifyError: options.classifyError ?? (() => ({ kind: 'transient' })),
      ...(options.emptyIsVerified === true ? { emptyIsVerified: true } : {}),
      ...(options.startsAtFirstBar === true ? { startsAtFirstBar: true } : {}),
    },
  };
}

function intent(overrides: Partial<Intent> = {}): Intent {
  return {
    id: 'in_1',
    venue: 'binance',
    marketType: 'usdm',
    target: { kind: 'range', from: T0, to: T0 + 5 * DAY },
    selector: { kind: 'list', symbols: ['BTCUSDT'], frozen: true },
    kinds: ['trade'],
    tfs: ['1d'],
    createdAt: T0,
    ...overrides,
  };
}

function fileOf(...intents: readonly Intent[]): IntentsFile {
  return { version: 1, revision: 0, intents };
}

function schedulerOf(
  driver: TestDriver,
  intents: IntentsFile,
  overrides: Partial<SchedulerOptions> = {},
): ReturnType<typeof createScheduler> {
  const registry: VenueRegistry = createVenueRegistry();
  registry.register(driver);
  return createScheduler({
    root,
    cache: cacheNow(),
    registry,
    intents,
    suppressions: NO_SUPPRESSIONS,
    completions: () => readCompletions(root),
    attempts: () => readAttempts(root),
    now: () => NOW,
    // 测试里不真的等 slot；要验间隔的用例自己注入记录型 sleep。
    sleep: async () => {},
    ...overrides,
  });
}

/** 连跑几拍；没有这个 helper 时内联循环更啰嗦。 */
async function forTicks(scheduler: { tick(): Promise<void> }, count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) await scheduler.tick();
}

describe('lake scheduler', () => {
  it('一次 tick 执行 missing 窗口，落 attempt，下一 tick 不重复', async () => {
    const fetchBars = vi.fn(async (request: BarRequest) => barsBetween(request));
    const record = vi.fn(recordBars);
    const scheduler = schedulerOf(driverOf({ fetchBars }), fileOf(intent()), { record });

    await scheduler.tick();
    expect(fetchBars).toHaveBeenCalledTimes(1);
    expect(fetchBars.mock.calls[0]![0]).toMatchObject({
      venue: 'binance',
      marketType: 'usdm',
      symbol: 'BTCUSDT',
      kind: 'trade',
      tf: '1d',
      from: T0,
      to: T0 + 5 * DAY,
    });
    expect(record).toHaveBeenCalledTimes(1);

    const attempts = await readAttempts(root);
    expect(attempts).toHaveLength(1);
    expect(attempts[0]).toMatchObject({
      type: 'attempt',
      intentId: 'in_1',
      outcome: 'bars',
      from: T0,
      to: T0 + 5 * DAY,
    });

    await scheduler.tick();
    expect(fetchBars).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledTimes(1);
  });

  it('startsAtFirstBar：首根前缀写 verified-empty，下一拍不再排 work', async () => {
    const listed = T0 + 2 * DAY;
    const fetchBars = vi.fn(async (request: BarRequest) => {
      const step = lakeTimeframeMs(request.tf);
      const records: Bar[] = [];
      for (let time = Math.max(request.from, listed); time <= request.to; time += step) {
        records.push(bar(time, 1, 1, 1, 1));
      }
      return { records };
    });
    const scheduler = schedulerOf(
      driverOf({ fetchBars, startsAtFirstBar: true }),
      fileOf(intent({ target: { kind: 'range', from: T0, to: T0 + 5 * DAY } })),
      { perTick: 5 },
    );

    await scheduler.tick();
    expect(fetchBars).toHaveBeenCalledTimes(1);
    const checks = await readChecks(root, { venue: 'binance', marketType: 'usdm' });
    expect(checks).toHaveLength(1);
    expect(checks[0]).toMatchObject({
      symbol: 'BTCUSDT', kind: 'trade', timeframe: '1d',
      from: T0, to: listed - 1, verified: true,
    });

    // 覆盖解析把前缀读成 verified-empty，下一拍没有新请求。
    await scheduler.tick();
    expect(fetchBars).toHaveBeenCalledTimes(1);
    // 剩余段已经覆盖 → 结算 done。
    expect((await readSettlements(root))?.items['in_1']?.status).toBe('done');
  });

  it('reader 窗口不写前缀台账', async () => {
    const fetchBars = vi.fn(async (request: BarRequest) => {
      const step = lakeTimeframeMs(request.tf);
      const records: Bar[] = [];
      for (let time = request.from + 2 * DAY; time <= request.to; time += step) records.push(bar(time, 1, 1, 1, 1));
      return { records };
    });
    const scheduler = schedulerOf(
      driverOf({ fetchBars, startsAtFirstBar: true }),
      fileOf(intent({ requestId: 'lake-reader:binance:usdm:BTCUSDT:trade:1d' })),
      { perTick: 5 },
    );
    await scheduler.tick();
    expect(fetchBars).toHaveBeenCalledTimes(1);
    expect(await readChecks(root, { venue: 'binance', marketType: 'usdm' })).toEqual([]);
  });

  it('静态任务的 to 落在 bar 中间时只取那一根，之后不再每拍重取', async () => {
    const fetchBars = vi.fn(async (request: BarRequest) => barsBetween(request));
    const end = T0 + 3 * 3_600_000 + 20 * 60_000;
    const scheduler = schedulerOf(
      driverOf({ fetchBars, timeframes: ['1h'] }),
      fileOf(intent({ target: { kind: 'range', from: T0, to: end }, tfs: ['1h'] })),
    );

    await scheduler.tick();
    expect(fetchBars).toHaveBeenCalledTimes(1);
    // 终点落在 1h 网格外时必须向下取整；否则覆盖永远补不上最后 20 分钟。
    expect(fetchBars.mock.calls[0]![0]).toMatchObject({ from: T0, to: T0 + 3 * 3_600_000 });

    await scheduler.tick();
    expect(fetchBars).toHaveBeenCalledTimes(1);

    await scheduler.tick();
    expect(fetchBars).toHaveBeenCalledTimes(1);
    expect((await readSettlements(root))?.items['in_1']?.status).toBe('done');
  });

  it('起点落在 bar 中间时从这一刻所在的那根开始，不留补不上的前缀', async () => {
    const fetchBars = vi.fn(async (request: BarRequest) => barsBetween(request));
    const scheduler = schedulerOf(
      driverOf({ fetchBars, timeframes: ['1h'] }),
      fileOf(intent({ target: { kind: 'range', from: T0 + 30 * 60_000, to: T0 + 3 * 3_600_000 }, tfs: ['1h'] })),
    );

    await scheduler.tick();
    expect(fetchBars).toHaveBeenCalledTimes(1);
    expect(fetchBars.mock.calls[0]![0]).toMatchObject({ from: T0, to: T0 + 3 * 3_600_000 });

    await scheduler.tick();
    expect(fetchBars).toHaveBeenCalledTimes(1);
  });

  it('session 收盘前那一根先占满到收盘，下一拍不再重取', async () => {
    const fetchBars = vi.fn(async (request: BarRequest) => barsBetween(request));
    const calendar = {
      timezone: 'UTC',
      sessions: [{ open: '09:00', close: '10:00' }, { open: '10:30', close: '11:00' }],
      holidays: [],
    };
    const scheduler = schedulerOf(
      driverOf({ fetchBars, calendar, timeframes: ['15m'] }),
      fileOf(intent({
        target: { kind: 'range', from: T0 + 9 * 3_600_000, to: T0 + 10.5 * 3_600_000 },
        tfs: ['15m'],
      })),
    );

    await scheduler.tick();
    const windows = fetchBars.mock.calls
      .map(([request]) => [request.from, request.to])
      .sort((left, right) => (left[0]! - right[0]!) || (left[1]! - right[1]!));
    // 上午那段一直管到 10:00 收盘前一毫秒；10:30 重开的第一根单独一个窗口。
    expect(windows).toEqual([
      [T0 + 9 * 3_600_000, T0 + 10 * 3_600_000 - 1],
      [T0 + 10.5 * 3_600_000, T0 + 10.5 * 3_600_000],
    ]);

    await scheduler.tick();
    expect(fetchBars).toHaveBeenCalledTimes(2);
  });

  it('结束日落在周末时，数据到齐就结算，不等下一个交易日', async () => {
    /*
     * 2026-01-01 周四，01-03/01-04 是周末。用户在「补齐到」里选到周六时，
     * target.to 落在休市里；结算若拿原始 to 与最后一根已收盘 bar 的右边界比，
     * 就永远等不到 done（周末不会再有 bar 到达）。
     */
    const saturdayNoon = Date.UTC(2026, 0, 3, 12);
    const thursday = Date.UTC(2026, 0, 1);
    const bars = [bar(thursday, 1, 1, 1, 1), bar(thursday + lakeTimeframeMs('1d'), 1, 1, 1, 1)];
    const fetchBars = vi.fn(async (request: BarRequest) => ({
      records: bars.filter((value) => value.eventTime >= request.from && value.eventTime <= request.to),
    }));
    const calendar = {
      timezone: 'UTC',
      sessions: [{ open: '00:00', close: '24:00' }],
      holidays: ['2026-01-03', '2026-01-04'],
    };
    const scheduler = schedulerOf(
      driverOf({ fetchBars, calendar }),
      fileOf(intent({
        target: { kind: 'range', from: thursday, to: saturdayNoon },
        tfs: ['1d'],
      })),
      { now: () => saturdayNoon },
    );

    await scheduler.tick();
    expect(fetchBars).toHaveBeenCalledTimes(1);
    expect(fetchBars.mock.calls[0]![0]).toMatchObject({
      from: thursday,
      to: thursday + lakeTimeframeMs('1d'),
    });

    await scheduler.tick();
    expect((await readSettlements(root))?.items['in_1']?.status).toBe('done');
  });

  it('已结算 done 的 Intent 不再占用规划预算', async () => {
    const fetchBars = vi.fn(async (request: BarRequest) => barsBetween(request));
    const scheduler = schedulerOf(
      driverOf({ fetchBars }),
      fileOf(
        intent({ id: 'in_done' }),
        intent({ id: 'in_new', createdAt: T0 + 1 }),
      ),
    );
    await settleMany(root, [{ intentId: 'in_done', finishedAt: NOW }]);

    await scheduler.tick();
    const attempts = (await readAttempts(root)).filter((event) => event.type === 'attempt');
    expect(attempts.length).toBeGreaterThan(0);
    expect(attempts.every((event) => event.intentId === 'in_new')).toBe(true);
  });

  it('最新的 Intent 拿到一半 perTick，不再和一堆历史任务均分', async () => {
    const fetchBars = vi.fn(async (request: BarRequest) => barsBetween(request));
    const scheduler = schedulerOf(
      driverOf({ fetchBars }),
      fileOf(
        intent({ id: 'in_old', createdAt: T0 }),
        intent({ id: 'in_mid', createdAt: T0 + 1 }),
        intent({ id: 'in_new', createdAt: T0 + 2 }),
      ),
      { perTick: 10, maxPlanIntents: 3, maxWindowMs: DAY },
    );

    await scheduler.tick();
    const counts = new Map<string, number>();
    for (const event of (await readAttempts(root)).filter((one) => one.type === 'attempt')) {
      counts.set(event.intentId, (counts.get(event.intentId) ?? 0) + 1);
    }
    // 三条都有活；最新（in_new）拿 headCap=5，其余按 perIntentCap=4 分剩下的 5 个。
    expect(counts.get('in_new')).toBe(5);
    expect([...counts.values()].reduce((sum, value) => sum + value, 0)).toBe(10);
  });

  it('每拍只规划优先级最高的前 N 个 Intent，新下载不会被几百个历史任务淹没', async () => {
    const fetchBars = vi.fn(async (request: BarRequest) => barsBetween(request));
    const intents = Array.from({ length: 6 }, (_, index) => intent({
      id: `in_${String(index)}`,
      createdAt: T0 + index,
    }));
    const scheduler = schedulerOf(
      driverOf({ fetchBars }),
      fileOf(...intents),
      { maxPlanIntents: 4 },
    );

    await scheduler.tick();
    const attempts = (await readAttempts(root)).filter((event) => event.type === 'attempt');
    const intentsWithWork = new Set(attempts.map((event) => event.intentId));
    // 只规划创建时间最新的 4 个（in_2..in_5）。
    expect([...intentsWithWork].sort()).toEqual(['in_2', 'in_3', 'in_4', 'in_5']);
  });

  it('frozen 快照里的退市标的不再发请求，也不把没下过的部分写成 done', async () => {
    const fetchBars = vi.fn(async (request: BarRequest) => barsBetween(request));
    const scheduler = schedulerOf(
      driverOf({ fetchBars }),
      fileOf(intent({
        selector: { kind: 'list', symbols: ['BTCUSDT', 'OLDUSDT'], frozen: true },
      })),
      { tradableSymbols: async () => ['BTCUSDT'] },
    );

    await forTicks(scheduler, 2);
    expect(fetchBars).toHaveBeenCalledTimes(1);
    expect(fetchBars.mock.calls[0]![0].symbol).toBe('BTCUSDT');
    expect((await readSettlements(root))?.items['in_1']).toBeUndefined();
  });

  it('驱动单页只返回一部分窗口时，后续拍继续补 tail 并最终结算', async () => {
    const fetchBars = vi.fn(async (request: BarRequest): Promise<BarPage> => {
      const step = lakeTimeframeMs(request.tf);
      const last = Math.min(request.to, request.from + 500 * step - 1);
      const records: Bar[] = [];
      for (let time = request.from; time <= last; time += step) records.push(bar(time, 1, 1, 1, 1));
      return { records };
    });
    const scheduler = schedulerOf(
      driverOf({ fetchBars, timeframes: ['1h'] }),
      fileOf(intent({ target: { kind: 'range', from: T0, to: T0 + 30 * DAY }, tfs: ['1h'], createdAt: T0 + 39 * DAY })),
      { now: () => T0 + 40 * DAY },
    );

    for (let round = 0; round < 8; round += 1) await scheduler.tick();
    expect(fetchBars.mock.calls.length).toBeGreaterThan(1);
    expect((await readSettlements(root))?.items['in_1']).toBeDefined();
  });

  it('多周期 + 单页只回一部分：1d/4h/1h 都能补完并结算', async () => {
    const fetchBars = vi.fn(async (request: BarRequest): Promise<BarPage> => {
      const step = lakeTimeframeMs(request.tf);
      const last = Math.min(request.to, request.from + 500 * step - 1);
      const records: Bar[] = [];
      for (let time = request.from; time <= last; time += step) records.push(bar(time, 1, 1, 1, 1));
      return { records };
    });
    const scheduler = schedulerOf(
      driverOf({ fetchBars, timeframes: ['1d', '4h', '1h'] }),
      fileOf(intent({
        target: { kind: 'range', from: T0, to: T0 + 90 * DAY },
        tfs: ['1d', '4h', '1h'],
        createdAt: T0 + 99 * DAY,
      })),
      { now: () => T0 + 100 * DAY },
    );

    for (let round = 0; round < 20; round += 1) await scheduler.tick();
    expect((await readSettlements(root))?.items['in_1']).toBeDefined();
  });

  it('head 配额给本轮优先级最高的 Intent，不被更老的排队任务均分', async () => {
    const fetchBars = vi.fn(async (request: BarRequest): Promise<BarPage> => barsBetween(request));
    const many = Array.from({ length: 100 }, (_, index) => `S${String(index)}USDT`);
    const oldest = Array.from({ length: 9 }, (_, index) => intent({
      id: `in_old_${String(index)}`,
      selector: { kind: 'list', symbols: [`OLD${String(index)}USDT`], frozen: true },
      target: { kind: 'range', from: T0, to: T0 + DAY },
      createdAt: T0 + 10 * DAY + index,
    }));
    const scheduler = schedulerOf(
      driverOf({ fetchBars }),
      fileOf(
        ...oldest,
        intent({
          id: 'in_new',
          selector: { kind: 'list', symbols: many, frozen: true },
          target: { kind: 'range', from: T0, to: T0 + DAY },
          createdAt: T0 + 90 * DAY,
        }),
      ),
      { now: () => T0 + 100 * DAY, perTick: 50 },
    );

    await scheduler.tick();
    const count = (symbol: string): number => fetchBars.mock.calls.filter((call) => call[0].symbol === symbol).length;
    const newest = many.reduce((sum, symbol) => sum + count(symbol), 0);
    expect(newest).toBeGreaterThanOrEqual(25);
    expect(count('OLD0USDT')).toBeLessThanOrEqual(5);
  });

  it('reader 自建的 Intent 遇到致命错误后被删掉', async () => {
    /*
     * 读派生出来的回填 Intent 一旦撞上致命错误（例如被记成 spot 的永续 400），
     * 留着只会每拍重发一次注定失败的请求。下一读若还需要会自己重建。
     */
    const fetchBars = vi.fn(async () => { throw new Error('binance: HTTP 400'); });
    const dropped: string[] = [];
    const scheduler = schedulerOf(
      driverOf({ fetchBars, classifyError: () => ({ kind: 'fatal' }) }),
      fileOf(intent({
        id: 'in_reader',
        requestId: 'lake-reader:binance:spot:NVDAUSDT:trade:1d',
        createdAt: T0 + 9 * DAY,
      })),
      { dropReaderIntent: (one) => { dropped.push(one.id); } },
    );
    await scheduler.tick();
    expect(dropped).toEqual(['in_reader']);
  });

  it('非 reader 的 Intent 致命错误后保留（用户数据不能被清理）', async () => {
    const fetchBars = vi.fn(async () => { throw new Error('binance: HTTP 400'); });
    const dropped: string[] = [];
    const scheduler = schedulerOf(
      driverOf({ fetchBars, classifyError: () => ({ kind: 'fatal' }) }),
      fileOf(intent({ id: 'in_user', requestId: 'dl-1', createdAt: T0 + 9 * DAY })),
      { dropReaderIntent: (one) => { dropped.push(one.id); } },
    );
    await scheduler.tick();
    expect(dropped).toEqual([]);
  });

  it('宽历史非 reader 优先批量源，reader 只用 fetchBars', async () => {
    const fetchBars = vi.fn(async (request: BarRequest) => barsBetween(request));
    const fetchBulk = vi.fn(async (request: BarRequest) => barsBetween(request));
    const bulk = schedulerOf(
      driverOf({ fetchBars, fetchBulk }),
      fileOf(intent({ id: 'in_bulk', requestId: 'dl-1', target: { kind: 'range', from: T0, to: T0 + 30 * DAY }, createdAt: T0 + 5 * DAY })),
      { now: () => T0 + 10 * DAY },
    );
    await bulk.tick();
    expect(fetchBulk).toHaveBeenCalledTimes(1);
    expect(fetchBars).not.toHaveBeenCalled();

    const readerBars = vi.fn(async (request: BarRequest) => barsBetween(request));
    const readerBulk = vi.fn(async (request: BarRequest) => barsBetween(request));
    const reader = schedulerOf(
      driverOf({ fetchBars: readerBars, fetchBulk: readerBulk }),
      fileOf(intent({ id: 'in_reader', requestId: 'lake-reader:binance:usdm:BTCUSDT:trade:1d', target: { kind: 'range', from: T0, to: T0 + 30 * DAY }, createdAt: T0 + 5 * DAY })),
      { now: () => T0 + 10 * DAY },
    );
    await reader.tick();
    expect(readerBulk).not.toHaveBeenCalled();
  });

  it('声明 emptyIsVerified 的稀疏市场：空窗口写 verified-empty 并结算', async () => {
    const fetchBars = vi.fn(async () => ({ records: [] }));
    const scheduler = schedulerOf(
      driverOf({ fetchBars, emptyIsVerified: true }),
      fileOf(intent({ target: { kind: 'range', from: T0, to: T0 + 2 * DAY } })),
    );

    await scheduler.tick();
    expect(fetchBars).toHaveBeenCalledTimes(1);
    const checks = await readChecks(root, { venue: 'binance', marketType: 'usdm' });
    expect(checks).toHaveLength(1);
    expect(checks[0]).toMatchObject({
      symbol: 'BTCUSDT',
      timeframe: '1d',
      from: T0,
      to: T0 + 2 * DAY,
      verified: true,
    });
    const attempts = await readAttempts(root);
    expect(attempts[0]).toMatchObject({ outcome: 'verified-empty' });

    await scheduler.tick();
    expect((await readSettlements(root))?.items['in_1']?.status).toBe('done');
  });

  it('窗口整段休市时按日历判 closed，不向驱动取空页，Intent 仍能结算', async () => {
    const calendar = {
      timezone: 'UTC',
      sessions: [{ open: '09:00', close: '17:00' }],
      holidays: ['2026-01-01', '2026-01-02', '2026-01-03'],
    };
    const fetchBars = vi.fn(async () => ({ records: [] }));
    const scheduler = schedulerOf(
      driverOf({ fetchBars, calendar }),
      fileOf(intent({ target: { kind: 'range', from: T0, to: T0 + 2 * DAY } })),
    );

    await scheduler.tick();
    expect(fetchBars).not.toHaveBeenCalled();
    expect(await readChecks(root, { venue: 'binance', marketType: 'usdm' })).toEqual([]);
    expect(await readAttempts(root)).toEqual([]);

    await scheduler.tick();
    expect((await readSettlements(root))?.items['in_1']?.status).toBe('done');
  });

  it('暂停在 tick 开始后才落盘：当前请求不中断，后面的窗口不再取', async () => {
    let paused = false;
    const fetchBars = vi.fn(async (request: BarRequest) => {
      paused = true;
      return barsBetween(request);
    });
    const scheduler = schedulerOf(
      driverOf({ fetchBars }),
      fileOf(intent({
        selector: { kind: 'list', symbols: ['BTCUSDT', 'ETHUSDT'], frozen: true },
      })),
      {
        suppressions: () => ({
          version: 1,
          items: paused
            ? [{ scope: { kind: 'intent', intentId: 'in_1' }, pausedAt: NOW }]
            : [],
        }),
      },
    );

    await scheduler.tick();
    expect(fetchBars).toHaveBeenCalledTimes(1);
    expect(fetchBars.mock.calls[0]![0].symbol).toBe('BTCUSDT');
  });

  it('按权重把请求摊平：相邻请求之间等一个 slot，而不是开头一起打出去', async () => {
    const sleeps: number[] = [];
    const fetchBars = vi.fn(async (request: BarRequest) => barsBetween(request));
    const scheduler = schedulerOf(
      driverOf({ fetchBars, weightPerMinute: 20 }),
      fileOf(intent({ selector: { kind: 'list', symbols: ['BTCUSDT', 'ETHUSDT', 'BNBUSDT'], frozen: true } })),
      { sleep: async (ms) => { sleeps.push(ms); } },
    );

    await scheduler.tick();
    expect(fetchBars).toHaveBeenCalledTimes(3);
    // 20/min ⇒ 3 秒一个 slot；第 2、3 个请求各等一次。
    expect(sleeps).toEqual([3000, 3000]);
  });

  it('权重配额耗尽的市场本轮跳过，另一个市场照常执行且不占 perTick', async () => {
    const warn = vi.fn();
    const fetchBars = vi.fn(async (request: BarRequest) => barsBetween(request));
    const scheduler = schedulerOf(
      driverOf({ fetchBars, marketTypes: ['usdm', 'spot'], weightPerMinute: 1, cost: () => 1 }),
      fileOf(
        intent({
          id: 'in_usdm',
          target: { kind: 'range', from: T0, to: T0 + 2 * DAY },
          selector: { kind: 'list', symbols: ['BTCUSDT', 'ETHUSDT'], frozen: true },
        }),
        intent({
          id: 'in_spot',
          marketType: 'spot',
          target: { kind: 'range', from: T0, to: T0 + DAY },
        }),
      ),
      { warn },
    );

    await scheduler.tick();

    // usdm 的桶只够一次：BTC 用掉，ETH 跳过；spot 有自己的桶，照常执行。
    expect(fetchBars).toHaveBeenCalledTimes(2);
    expect(fetchBars.mock.calls.map(([request]) => `${request.marketType}:${request.symbol}`))
      .toEqual(['usdm:BTCUSDT', 'spot:BTCUSDT']);
    expect(await readAttempts(root)).toHaveLength(2);
    expect(warn.mock.calls.some(([message]) => String(message).includes('配额'))).toBe(true);
  });

  it('429 只停该市场本轮并设置退避，退避到期后恢复', async () => {
    let clock = NOW;
    let limited = true;
    const fetchBars = vi.fn(async (request: BarRequest) => {
      if (limited) throw Object.assign(new Error('too many requests'), { code: '429' });
      return barsBetween(request);
    });
    const classifyError = (error: unknown): VenueErrorKind =>
      (error as { code?: string }).code === '429'
        ? { kind: 'rate-limit', retryAfterMs: 60_000 }
        : { kind: 'transient' };
    const scheduler = schedulerOf(
      driverOf({ fetchBars, classifyError }),
      fileOf(intent({
        target: { kind: 'range', from: T0, to: T0 + 2 * DAY },
        selector: { kind: 'list', symbols: ['BTCUSDT', 'ETHUSDT'], frozen: true },
      })),
      { now: () => clock },
    );

    await scheduler.tick();
    // 第一个标的中了 429，同市场的第二个标的这一轮不再取。
    expect(fetchBars).toHaveBeenCalledTimes(1);
    // 429 不是致命错误：不写 attempt，下一轮还会重排。
    expect(await readAttempts(root)).toHaveLength(0);

    await scheduler.tick();
    expect(fetchBars).toHaveBeenCalledTimes(1);

    clock = NOW + 61_000;
    limited = false;
    await scheduler.tick();
    expect(fetchBars).toHaveBeenCalledTimes(3);
    const attempts = await readAttempts(root);
    expect(attempts).toHaveLength(2);
    expect(attempts.every((event) => event.type === 'attempt' && event.outcome === 'bars')).toBe(true);
  });

  it('核心出站的 rate-limited 错误不被驱动的 fatal 分类改写：只退避，不写 attempt', async () => {
    let clock = NOW;
    let limited = true;
    const fetchBars = vi.fn(async (request: BarRequest) => {
      if (limited) {
        // 出站守卫在端点冷却期内的真实形状：FeedError('rate-limited')。
        throw Object.assign(new Error('上游请求正在退避，下一轮自动重试。'), { code: 'rate-limited' });
      }
      return barsBetween(request);
    });
    // Tencent / ccxt 的真实分类器：认不出的错误一律 fatal。
    const classifyError = (): VenueErrorKind => ({ kind: 'fatal' });
    const scheduler = schedulerOf(
      driverOf({ fetchBars, classifyError }),
      fileOf(intent()),
      { now: () => clock },
    );

    await scheduler.tick();
    // 一次端点冷却只能让市场退避，绝不能写成「这个窗口永远取不到」。
    expect(fetchBars).toHaveBeenCalledTimes(1);
    expect(await readAttempts(root)).toHaveLength(0);

    await scheduler.tick();
    expect(fetchBars).toHaveBeenCalledTimes(1);

    clock = NOW + 61_000;
    limited = false;
    await scheduler.tick();
    expect(fetchBars).toHaveBeenCalledTimes(2);
    expect((await readAttempts(root)).at(-1)).toMatchObject({ outcome: 'bars' });
  });

  it('驱动把 FeedError 包进 cause 时仍按核心的分类，不写 fatal', async () => {
    const fetchBars = vi.fn(async () => {
      // ccxt 这类 SDK 会把出站错误包成自己的异常；核心的码只剩在 cause 上。
      throw Object.assign(new Error('ccxt request failed'), {
        cause: Object.assign(new Error('上游请求正在退避，下一轮自动重试。'), { code: 'rate-limited' }),
      });
    });
    const scheduler = schedulerOf(
      driverOf({ fetchBars, classifyError: () => ({ kind: 'fatal' }) }),
      fileOf(intent()),
    );

    await scheduler.tick();

    expect(fetchBars).toHaveBeenCalledTimes(1);
    expect(await readAttempts(root)).toHaveLength(0);
  });

  it('历史里被误写成 fatal 的 rate-limited attempt 不再挡住下载', async () => {
    const key: SeriesKey = {
      venue: 'binance',
      marketType: 'usdm',
      symbol: 'BTCUSDT',
      kind: 'trade',
      tf: '1d',
    };
    // 直接写库模拟旧版本落下的 error 行（新代码不再写 error）。
    stateDbFor(root).appendEvent({
      type: 'attempt',
      intentId: 'in_1',
      seriesId: seriesIdOf(key),
      from: T0,
      to: T0 + 5 * DAY,
      at: NOW,
      outcome: 'error',
      code: 'rate-limited',
      message: '上游请求正在退避，下一轮自动重试。',
    });
    const fetchBars = vi.fn(async (request: BarRequest) => barsBetween(request));
    const scheduler = schedulerOf(
      driverOf({ fetchBars }),
      fileOf(intent({ target: { kind: 'range', from: T0, to: T0 + 5 * DAY } })),
    );

    await scheduler.tick();

    // 修复前 blockedWindows 会返回 [T0, MAX]，这一拍直接没有 work。
    expect(fetchBars).toHaveBeenCalledTimes(1);
    expect((await readAttempts(root)).at(-1)).toMatchObject({ outcome: 'bars' });
  });

  it('429 只停命中的市场，另一个市场照常取', async () => {
    const fetchBars = vi.fn(async (request: BarRequest) => {
      if (request.marketType === 'usdm') throw Object.assign(new Error('429'), { code: '429' });
      return barsBetween(request);
    });
    const classifyError = (error: unknown): VenueErrorKind =>
      (error as { code?: string }).code === '429'
        ? { kind: 'rate-limit', retryAfterMs: 60_000 }
        : { kind: 'transient' };
    const scheduler = schedulerOf(
      driverOf({ fetchBars, marketTypes: ['usdm', 'spot'], classifyError }),
      fileOf(
        intent({
          id: 'in_usdm',
          target: { kind: 'range', from: T0, to: T0 + 2 * DAY },
        }),
        intent({
          id: 'in_spot',
          marketType: 'spot',
          target: { kind: 'range', from: T0, to: T0 + DAY },
        }),
      ),
    );

    await scheduler.tick();

    expect(fetchBars).toHaveBeenCalledTimes(2);
    expect(fetchBars.mock.calls[1]![0]).toMatchObject({ marketType: 'spot', symbol: 'BTCUSDT' });
    const attempts = await readAttempts(root);
    expect(attempts).toHaveLength(1);
    expect(attempts[0]).toMatchObject({ intentId: 'in_spot', outcome: 'bars' });
  });

  it('瞬时错误不写 attempt，退避到期后才重试', async () => {
    let clock = NOW;
    const fetchBars = vi.fn(async (request: BarRequest) => {
      if (clock === NOW) throw new Error('boom');
      return barsBetween(request);
    });
    const scheduler = schedulerOf(
      driverOf({ fetchBars, classifyError: () => ({ kind: 'transient' }) }),
      fileOf(intent()),
      { now: () => clock },
    );

    await scheduler.tick();
    expect(fetchBars).toHaveBeenCalledTimes(1);
    expect(await readAttempts(root)).toHaveLength(0);

    await scheduler.tick();
    expect(fetchBars).toHaveBeenCalledTimes(1);

    clock = NOW + 31_000;
    await scheduler.tick();
    expect(fetchBars).toHaveBeenCalledTimes(2);
    expect(await readAttempts(root)).toHaveLength(1);
  });

  it('本地写入失败不交给 classifyError：不写 error attempt，退避后重试', async () => {
    let clock = NOW;
    const fetchBars = vi.fn(async (request: BarRequest) => barsBetween(request));
    // FMP / CCXT 会把 ENOSPC 归成 fatal；调度器不能把本地磁盘错误交给它们。
    const classifyError = (error: unknown): VenueErrorKind =>
      (error as { code?: string }).code === 'ENOSPC' ? { kind: 'fatal' } : { kind: 'transient' };
    const record = vi.fn<typeof recordBars>(async () => {
      throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
    });
    const warn = vi.fn();
    const scheduler = schedulerOf(
      driverOf({ fetchBars, classifyError }),
      fileOf(intent()),
      { record, now: () => clock, warn },
    );

    await scheduler.tick();
    expect(fetchBars).toHaveBeenCalledTimes(1);
    expect(await readAttempts(root)).toHaveLength(0);
    expect(warn.mock.calls.some(([message]) => String(message).includes('本地写入失败'))).toBe(true);

    // 瞬时退避，窗口下一 tick 还会重试（不会被 permanent error 挡住）。
    await scheduler.tick();
    expect(fetchBars).toHaveBeenCalledTimes(1);
    clock = NOW + 31_000;
    await scheduler.tick();
    expect(fetchBars).toHaveBeenCalledTimes(2);
    expect(await readAttempts(root)).toHaveLength(0);
  });

  it('同窗口 empty 三次之后不再取', async () => {
    const fetchBars = vi.fn(async () => ({ records: [] }));
    const scheduler = schedulerOf(
      driverOf({ fetchBars }),
      fileOf(intent({ target: { kind: 'range', from: T0, to: T0 + 2 * DAY } })),
    );

    for (let round = 0; round < 4; round += 1) await scheduler.tick();

    expect(fetchBars).toHaveBeenCalledTimes(3);
    const attempts = await readAttempts(root);
    expect(attempts).toHaveLength(3);
    expect(attempts.every((event) => event.type === 'attempt' && event.outcome === 'empty')).toBe(true);
  });

  it('fatal 错误不写 error attempt，记成带 code 的 empty；三次后挡住', async () => {
    const fetchBars = vi.fn(async () => {
      throw Object.assign(new Error('invalid symbol'), { code: '-1121' });
    });
    const scheduler = schedulerOf(
      driverOf({ fetchBars, classifyError: () => ({ kind: 'fatal' }) }),
      fileOf(intent()),
    );

    for (let round = 0; round < 3; round += 1) await scheduler.tick();

    // 一次 fatal 不是数据事实，只是一次「没取到」；三次连续才挡住。
    expect(fetchBars).toHaveBeenCalledTimes(3);
    const attempts = (await readAttempts(root)).filter((event) => event.type === 'attempt');
    expect(attempts).toHaveLength(3);
    expect(attempts.every((event) =>
      event.type === 'attempt' && event.outcome === 'empty' && event.code === '-1121')).toBe(true);

    await scheduler.tick();
    expect(fetchBars).toHaveBeenCalledTimes(3);
  });

  it('fatal 的 empty 用该序列最早的 missing 起点，三次后挡住更旧的窗口', async () => {
    const fetchBars = vi.fn(async () => {
      throw Object.assign(new Error('invalid symbol'), { code: '-1121' });
    });
    const scheduler = schedulerOf(
      driverOf({ fetchBars, classifyError: () => ({ kind: 'fatal' }) }),
      fileOf(intent({ target: { kind: 'range', from: T0, to: T0 + 6 * DAY } })),
      { maxWindowMs: 2 * DAY },
    );

    for (let round = 0; round < 3; round += 1) await scheduler.tick();
    // 每一拍只试最新窗口，记的是这条序列最早的 missing 起点。
    expect(fetchBars).toHaveBeenCalledTimes(3);
    const attempts = (await readAttempts(root)).filter((event) => event.type === 'attempt');
    expect(attempts).toHaveLength(3);
    expect(attempts.every((event) =>
      event.type === 'attempt' && event.from === T0 && event.outcome === 'empty')).toBe(true);

    // 三次之后整段被挡住，三个窗口下一拍全部消失。
    await scheduler.tick();
    expect(fetchBars).toHaveBeenCalledTimes(3);
  });

  it('latest 追平后写一次 completion，resolvedTo 取各 tf 的最小终点', async () => {
    const fetchBars = vi.fn(async (request: BarRequest) => barsBetween(request));
    const scheduler = schedulerOf(
      driverOf({ fetchBars }),
      fileOf(intent({ target: { kind: 'latest', from: T0 }, tfs: ['1h', '1d'] })),
    );

    await scheduler.tick();
    const first = await readCompletions(root);
    expect(first.items['in_1']).toEqual({ resolvedTo: T0 + 9 * DAY, at: NOW });
    const fetched = fetchBars.mock.calls.length;

    await scheduler.tick();
    expect(fetchBars).toHaveBeenCalledTimes(fetched);

    // 已有 completion 不会被覆盖（即使被手工改成更早的终点）。
    await setCompletion(root, 'in_1', T0 + DAY, T0);
    await scheduler.tick();
    expect((await readCompletions(root)).items['in_1']).toEqual({ resolvedTo: T0 + DAY, at: T0 });
    expect(fetchBars).toHaveBeenCalledTimes(fetched);
  });

  it('覆盖仍有 missing 时不写 completion', async () => {
    const fetchBars = vi.fn(async () => ({ records: [] }));
    const scheduler = schedulerOf(
      driverOf({ fetchBars }),
      fileOf(intent({ target: { kind: 'latest', from: T0 }, tfs: ['1d'] })),
    );

    await scheduler.tick();

    expect(fetchBars).toHaveBeenCalledTimes(1);
    expect((await readCompletions(root)).items['in_1']).toBeUndefined();
  });

  it('窗口被 blockedWindows 挡住时不写 completion', async () => {
    const key: SeriesKey = {
      venue: 'binance',
      marketType: 'usdm',
      symbol: 'BTCUSDT',
      kind: 'trade',
      tf: '1d',
    };
    const seriesId = seriesIdOf(key);
    // 数据已追平，但同一窗口有 3 次 empty：不能把「数据不可用」冻结成完成。
    await recordBars(
      { root, cache: cacheNow(), warn: () => {}, now: () => NOW },
      key,
      [bar(T0 + 9 * DAY, 1, 1, 1, 1)],
    );
    for (let round = 0; round < 3; round += 1) {
      await appendAttempt(root, {
        intentId: 'in_1',
        seriesId,
        from: T0 + 9 * DAY,
        to: T0 + 9 * DAY,
        at: NOW,
        outcome: 'empty',
      });
    }
    const fetchBars = vi.fn(async (request: BarRequest) => barsBetween(request));
    const scheduler = schedulerOf(
      driverOf({ fetchBars }),
      fileOf(intent({ target: { kind: 'latest', from: T0 + 9 * DAY }, tfs: ['1d'] })),
    );

    await scheduler.tick();

    expect(fetchBars).not.toHaveBeenCalled();
    expect((await readCompletions(root)).items['in_1']).toBeUndefined();
  });

  it('覆盖是 unknown 时不写 completion', async () => {
    const key: SeriesKey = {
      venue: 'binance',
      marketType: 'usdm',
      symbol: 'BTCUSDT',
      kind: 'trade',
      tf: '1d',
    };
    // 序列目录读不出来（不是目录）→ 覆盖记 unknown；unknown 不是「已经覆盖」。
    await mkdir(dirname(seriesDir(root, key)), { recursive: true });
    await writeFile(seriesDir(root, key), 'not a directory');
    const warn = vi.fn();
    const fetchBars = vi.fn(async (request: BarRequest) => barsBetween(request));
    const scheduler = schedulerOf(
      driverOf({ fetchBars }),
      fileOf(intent({ target: { kind: 'latest', from: T0 }, tfs: ['1d'] })),
      { warn },
    );

    await scheduler.tick();

    expect(fetchBars).not.toHaveBeenCalled();
    expect((await readCompletions(root)).items['in_1']).toBeUndefined();
    expect(warn).toHaveBeenCalled();
  });

  it('被裁剪过的 latest Intent 不写 completion', async () => {
    const fetchBars = vi.fn(async (request: BarRequest) => barsBetween(request));
    const scheduler = schedulerOf(
      // 市场只支持 5m：1d 会被裁掉，不能只凭 5m 追平就写完成。
      driverOf({ fetchBars, timeframes: ['5m'] }),
      fileOf(intent({
        target: { kind: 'latest', from: T0 + 10 * DAY - 3_600_000 },
        tfs: ['5m', '1d'],
      })),
    );

    await scheduler.tick();

    expect(fetchBars).toHaveBeenCalledTimes(1);
    expect(fetchBars.mock.calls[0]![0].tf).toBe('5m');
    expect((await readCompletions(root)).items['in_1']).toBeUndefined();
  });

  /*
   * 结算（settlement）：一次性 Intent 到达终态的唯一事实。first-wins 由存储层保证，
   * 这里钉调度器**什么时候**写它 —— 少写会让任务永远显示进行中，多写会把没下完的
   * 窗口冻结成「已完成」。
   */
  it('settles a complete range Intent once', async () => {
    const scheduler = schedulerOf(driverOf({ fetchBars: async (request) => barsBetween(request) }), fileOf(intent()));
    await scheduler.tick();
    await scheduler.tick();
    const first = (await readSettlements(root)).items['in_1'];
    expect(first).toMatchObject({ status: 'done', finishedAt: NOW });
    await scheduler.tick();
    expect((await readSettlements(root)).items['in_1']?.finishedAt).toBe(NOW);
  });

  it('does not settle a range Intent with missing coverage', async () => {
    const scheduler = schedulerOf(driverOf({ fetchBars: async () => ({ records: [] }) }), fileOf(intent()));
    await scheduler.tick();
    await scheduler.tick();
    expect((await readSettlements(root)).items['in_1']).toBeUndefined();
  });

  it('does not settle a pruned range Intent', async () => {
    const scheduler = schedulerOf(
      driverOf({ fetchBars: async (request) => barsBetween(request) }),
      fileOf(intent({ kinds: ['trade', 'markPrice'] })),
    );
    await scheduler.tick();
    await scheduler.tick();
    expect((await readSettlements(root)).items['in_1']).toBeUndefined();
  });

  it('does not settle a follow Intent', async () => {
    const scheduler = schedulerOf(
      driverOf({ fetchBars: async (request) => barsBetween(request) }),
      fileOf(intent({ target: { kind: 'follow', from: T0 } })),
    );
    await scheduler.tick();
    await scheduler.tick();
    expect((await readSettlements(root)).items['in_1']).toBeUndefined();
  });

  it('settles a range whose to is off the bar grid', async () => {
    const fetchBars = vi.fn(async (request: BarRequest) => barsBetween(request));
    const scheduler = schedulerOf(
      driverOf({ fetchBars }),
      // UI 提交的 `to` 是本地日界 / 提交那一刻，通常不落在 UTC 00:00 的日线上。
      fileOf(intent({ target: { kind: 'range', from: T0, to: T0 + 5 * DAY + 12 * 3_600_000 } })),
    );

    await scheduler.tick();
    await scheduler.tick();

    expect((await readSettlements(root)).items['in_1']).toMatchObject({ status: 'done', finishedAt: NOW });
  });

  it('does not settle a range whose window has not closed yet', async () => {
    const fetchBars = vi.fn(async (request: BarRequest) => barsBetween(request));
    const scheduler = schedulerOf(
      driverOf({ fetchBars }),
      fileOf(intent({ target: { kind: 'range', from: T0 + 20 * DAY, to: T0 + 25 * DAY } })),
    );

    await scheduler.tick();
    await scheduler.tick();

    expect(fetchBars).not.toHaveBeenCalled();
    expect((await readSettlements(root)).items['in_1']).toBeUndefined();
  });

  it('settles a latest Intent that already has a completion at its own at', async () => {
    const key: SeriesKey = {
      venue: 'binance',
      marketType: 'usdm',
      symbol: 'BTCUSDT',
      kind: 'trade',
      tf: '1d',
    };
    const records: Bar[] = [];
    for (let time = T0; time <= T0 + 9 * DAY; time += DAY) records.push(bar(time, 1, 1, 1, 1));
    await recordBars(
      { root, cache: cacheNow(), warn: () => {}, now: () => NOW },
      key,
      records,
    );
    // 升级前就追平的 latest：completion 已冻结，结算补在这一刻（不是本 tick 的 NOW）。
    await setCompletion(root, 'in_1', T0 + 9 * DAY, T0 + DAY);
    const scheduler = schedulerOf(
      driverOf({ fetchBars: async (request) => barsBetween(request) }),
      fileOf(intent({ target: { kind: 'latest', from: T0 } })),
    );

    await scheduler.tick();

    expect((await readSettlements(root)).items['in_1']).toMatchObject({
      status: 'done',
      finishedAt: T0 + DAY,
    });
  });

  it('settles a fresh latest Intent at the tick that freezes it', async () => {
    const fetchBars = vi.fn(async (request: BarRequest) => barsBetween(request));
    const scheduler = schedulerOf(
      driverOf({ fetchBars }),
      fileOf(intent({ target: { kind: 'latest', from: T0 } })),
    );

    await scheduler.tick();
    expect((await readSettlements(root)).items['in_1']).toMatchObject({
      status: 'done',
      finishedAt: NOW,
    });

    // first-wins：后续 tick 不再挪完成时刻。
    await scheduler.tick();
    await scheduler.tick();
    expect((await readSettlements(root)).items['in_1']?.finishedAt).toBe(NOW);
  });

  it('settles a pruned latest Intent that already has a completion', async () => {
    // 1d 被市场裁掉，但已完成的事实不因裁剪退回未完成。
    await setCompletion(root, 'in_1', T0 + 9 * DAY, T0 + DAY);
    const scheduler = schedulerOf(
      driverOf({ fetchBars: async (request) => barsBetween(request), timeframes: ['5m'] }),
      fileOf(intent({ target: { kind: 'latest', from: T0 }, tfs: ['5m', '1d'] })),
    );

    await scheduler.tick();

    expect((await readSettlements(root)).items['in_1']).toMatchObject({
      status: 'done',
      finishedAt: T0 + DAY,
    });
  });

  it('does not settle a range while a requested bar is still open', async () => {
    // 真实驱动只回网格上的 bar：把请求起点取整，避免半格数据混进覆盖。
    const fetchBars = async (request: BarRequest): Promise<BarPage> => {
      const step = lakeTimeframeMs(request.tf);
      return barsBetween({ ...request, from: Math.ceil(request.from / step) * step });
    };
    const target = { kind: 'range' as const, from: T0, to: NOW + 12 * 3_600_000 };

    const early = schedulerOf(driverOf({ fetchBars }), fileOf(intent({ target })));
    await early.tick();
    await early.tick();
    // `to` 落在还没收盘的那根日线里：现在写 done 就是把还会再来的数据说成已完成。
    expect((await readSettlements(root)).items['in_1']).toBeUndefined();

    // 推进一天：下一根日线收盘、缺口补上之后才结算。
    const later = schedulerOf(driverOf({ fetchBars }), fileOf(intent({ target })), {
      now: () => NOW + DAY,
    });
    await later.tick();
    expect((await readSettlements(root)).items['in_1']).toMatchObject({
      status: 'done',
      finishedAt: NOW + DAY,
    });
  });

  it('结算文件损坏：告警、跳过结算，但下载照常进行且不覆盖坏文件', async () => {
    const raw = '{not json';
    stateDbFor(root).write('settlements', raw);
    const warn = vi.fn();
    const fetchBars = vi.fn(async (request: BarRequest) => barsBetween(request));
    const scheduler = schedulerOf(driverOf({ fetchBars }), fileOf(intent()), { warn });

    // 第一拍把窗口下完，第二拍没有活：两拍都不该因为读不出结算而抛。
    await expect(scheduler.tick()).resolves.toBeUndefined();
    expect(fetchBars).toHaveBeenCalledTimes(1);
    await expect(scheduler.tick()).resolves.toBeUndefined();
    expect(fetchBars).toHaveBeenCalledTimes(1);

    // 坏文件原样留着：回落成空再写一次会抹掉已有的完成时刻。
    expect(stateDbFor(root).read('settlements')).toBe(raw);
    expect(warn.mock.calls.map(([message]) => String(message))
      .some((message) => message.includes('结算文件读不出来'))).toBe(true);
  });

  it('结算文件损坏时仍冻结 latest completion，只是不写 settlement', async () => {
    const raw = '{not json';
    stateDbFor(root).write('settlements', raw);
    const scheduler = schedulerOf(
      driverOf({ fetchBars: async (request) => barsBetween(request) }),
      fileOf(intent({ target: { kind: 'latest', from: T0 } })),
    );

    await scheduler.tick();

    expect((await readCompletions(root)).items['in_1']).toBeDefined();
    expect(stateDbFor(root).read('settlements')).toBe(raw);
  });

  it('range 结算不写 detail（改由投影/界面本地化）', async () => {
    const scheduler = schedulerOf(
      driverOf({ fetchBars: async (request) => barsBetween(request) }),
      fileOf(intent()),
    );
    await scheduler.tick();
    await scheduler.tick();
    const settlement = (await readSettlements(root)).items['in_1'];
    expect(settlement).toMatchObject({ status: 'done', finishedAt: NOW });
    expect(settlement !== undefined && 'detail' in settlement).toBe(false);
  });

  it('多个 Intent 共享 perTick 时每条都有配额，不饿死后面的 provider', async () => {
    const a = intent({ id: 'in_a', selector: { kind: 'list', symbols: ['AAA', 'AAB'], frozen: true } });
    const b = intent({ id: 'in_b', selector: { kind: 'list', symbols: ['BBB', 'BBC'], frozen: true } });
    const fetchBars = vi.fn(async (request: BarRequest) => barsBetween(request));
    const scheduler = schedulerOf(
      driverOf({ fetchBars }),
      fileOf(a, b),
      { perTick: 4 },
    );

    await scheduler.tick();

    const byIntent = new Map<string, number>();
    for (const [request] of fetchBars.mock.calls) {
      const key = (request as BarRequest).symbol;
      byIntent.set(key, (byIntent.get(key) ?? 0) + 1);
    }
    expect(byIntent.get('AAA')).toBe(1);
    expect(byIntent.get('AAB')).toBe(1);
    expect(byIntent.get('BBB')).toBe(1);
    expect(byIntent.get('BBC')).toBe(1);
  });

  it('零标的的 Intent 不结算，也不抛', async () => {
    const fetchBars = vi.fn(async (request: BarRequest) => barsBetween(request));
    const scheduler = schedulerOf(
      driverOf({ fetchBars }),
      fileOf(intent({ selector: { kind: 'list', symbols: [], frozen: true } })),
    );
    await expect(scheduler.tick()).resolves.toBeUndefined();
    expect(fetchBars).not.toHaveBeenCalled();
    expect((await readSettlements(root)).items['in_1']).toBeUndefined();
  });

  it('窗口起点没有 bar 但返回了 bar 时记 bars：分页没覆盖起点不等于空窗口', async () => {
    const fetchBars = vi.fn(async (request: BarRequest) => ({
      // 只返回窗口末尾那一根：窗口比驱动的一页更大（或起点停牌/未上市）。
      // 这一页仍然带回了新数据，不能记成 empty 再把整段挡死。
      records: [bar(request.to, 1, 1, 1, 1)],
    }));
    const scheduler = schedulerOf(
      driverOf({ fetchBars }),
      fileOf(intent({ target: { kind: 'range', from: T0, to: T0 + 5 * DAY } })),
    );

    for (let round = 0; round < 4; round += 1) await scheduler.tick();

    const attempts = (await readAttempts(root)).filter((event) => event.type === 'attempt');
    expect(attempts).toHaveLength(4);
    expect(attempts.every((event) => event.type === 'attempt' && event.outcome === 'bars')).toBe(true);
  });

  it('日线日历把周末判 closed：周五的 latest 不会因为周末缺口反复重取', async () => {
    const friday = Date.UTC(2026, 9, 30);
    const monday = friday + 3 * DAY;
    const fetchBars = vi.fn(async (request: BarRequest) => {
      const records: Bar[] = [];
      for (let time = request.from; time <= request.to; time += DAY) {
        const weekday = new Date(time).getUTCDay();
        if (weekday !== 0 && weekday !== 6) records.push(bar(time, 1, 1, 1, 1));
      }
      return { records };
    });
    const scheduler = schedulerOf(
      driverOf({
        fetchBars,
        calendar: {
          timezone: 'UTC',
          sessions: [{ open: '00:00', close: '24:00' }],
          holidays: ['2026-10-31', '2026-11-01'],
        },
      }),
      fileOf(intent({ target: { kind: 'latest', from: friday }, tfs: ['1d'], createdAt: friday })),
      { now: () => monday },
    );

    await scheduler.tick();

    expect(fetchBars).toHaveBeenCalledTimes(1);
    expect((await readCompletions(root)).items['in_1']).toBeDefined();
  });

  it('同一序列上别的 Intent 的 fatal attempt 不挡住本 Intent 结算', async () => {
    const key: SeriesKey = {
      venue: 'binance', marketType: 'usdm', symbol: 'BTCUSDT', kind: 'trade', tf: '1d',
    };
    await recordBars(
      { root, cache: cacheNow(), warn: () => {}, now: () => NOW },
      key,
      barsBetween({ ...key, from: T0, to: NOW, limit: 100 }).records,
    );
    // 旧版本留下的 error 行：别的 Intent 的 fatal 不该挡住本 Intent 的结算。
    stateDbFor(root).appendEvent({
      type: 'attempt',
      intentId: 'in_other',
      seriesId: seriesIdOf(key),
      from: T0,
      to: NOW,
      at: NOW,
      outcome: 'error',
      code: 'fatal',
      message: 'other intent died',
    });
    const scheduler = schedulerOf(
      driverOf({ fetchBars: async (request) => barsBetween(request) }),
      fileOf(intent({ target: { kind: 'range', from: T0, to: T0 + 9 * DAY } })),
    );

    await scheduler.tick();

    expect((await readSettlements(root)).items['in_1']).toMatchObject({
      status: 'done',
      finishedAt: NOW,
    });
  });

  it('一个坏序列不阻断另一个', async () => {
    const warn = vi.fn();
    const fetchBars = vi.fn(async (request: BarRequest) => barsBetween(request));
    const scheduler = schedulerOf(
      driverOf({ fetchBars }),
      fileOf(intent({
        selector: {
          kind: 'list',
          symbols: ['BTC/USDT', 'BAD:SYMBOL', 'BTCUSDT'],
          frozen: true,
        },
      })),
      { warn },
    );

    await scheduler.tick();

    expect(fetchBars).toHaveBeenCalledTimes(1);
    expect(fetchBars.mock.calls[0]![0]).toMatchObject({ symbol: 'BTCUSDT' });
    const messages = warn.mock.calls.map(([message]) => String(message));
    expect(messages.some((message) => message.includes('BTC/USDT'))).toBe(true);
    expect(messages.some((message) => message.includes('BAD:SYMBOL'))).toBe(true);
  });

  it('没有注册驱动时仍对缺失市场告警，跨 tick 只报一次', async () => {
    const warn = vi.fn();
    const scheduler = createScheduler({
      root,
      cache: cacheNow(),
      registry: createVenueRegistry(),
      intents: fileOf(intent()),
      suppressions: NO_SUPPRESSIONS,
      completions: () => readCompletions(root),
      attempts: () => readAttempts(root),
      now: () => NOW,
      warn,
    });

    await scheduler.tick();
    await scheduler.tick();

    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toContain('binance:usdm');
  });

  it('session 装不下的 tf 被跳过，其余 tf 照常执行', async () => {
    const warn = vi.fn();
    const fetchBars = vi.fn(async (request: BarRequest) => barsBetween(request));
    const scheduler = schedulerOf(
      driverOf({
        fetchBars,
        // 1 小时 session 装不下 2h（`lastClosedBar` 会抛），5m 可以。
        calendar: { timezone: 'UTC', sessions: [{ open: '00:00', close: '01:00' }], holidays: [] },
      }),
      fileOf(intent({ target: { kind: 'latest', from: T0 + 9 * DAY }, tfs: ['5m', '2h'] })),
      { warn },
    );

    await scheduler.tick();

    expect(fetchBars).toHaveBeenCalledTimes(1);
    expect(fetchBars.mock.calls[0]![0]).toMatchObject({
      tf: '5m',
      from: T0 + 9 * DAY,
      to: T0 + 9 * DAY + 55 * 60_000,
    });
    expect(warn).toHaveBeenCalled();
  });

  /*
   * 全市场 Intent：一轮只看一段标的（`scanWindow`），否则每轮都会为 3 个请求
   * 把五千多条序列的覆盖解析一遍（空湖实测 1.3s，真实湖更慢）。
   */
  it('扫描窗口按段推进：窗口还有活就留在原地，干涸后推进到下一段', async () => {
    const fetched: string[] = [];
    const fetchBars = vi.fn(async (request: BarRequest) => {
      fetched.push(request.symbol);
      return barsBetween(request);
    });
    const symbols = ['S0', 'S1', 'S2', 'S3', 'S4'];
    const scheduler = schedulerOf(
      driverOf({ fetchBars }),
      fileOf(intent({ selector: { kind: 'list', symbols, frozen: true } })),
      { scanWindow: 2, perTick: 5 },
    );

    // 第 1 拍只扫 S0/S1，两条都还有缺口，于是都取。
    await scheduler.tick();
    expect(fetched).toEqual(['S0', 'S1']);

    // 留在原窗口：这一段已经追平，本拍空转，同时游标前进到 S2/S3。
    await scheduler.tick();
    expect(fetched).toEqual(['S0', 'S1']);

    await scheduler.tick();
    expect(fetched).toEqual(['S0', 'S1', 'S2', 'S3']);

    await scheduler.tick();
    expect(fetched).toEqual(['S0', 'S1', 'S2', 'S3']);

    // S4 是最后一段短尾，仍然会被扫到。
    await scheduler.tick();
    expect(fetched).toEqual(['S0', 'S1', 'S2', 'S3', 'S4']);
  });

  it('scanWindow: 0 关掉分段：一拍扫完全部标的', async () => {
    const fetched: string[] = [];
    const fetchBars = vi.fn(async (request: BarRequest) => {
      fetched.push(request.symbol);
      return barsBetween(request);
    });
    const symbols = ['S0', 'S1', 'S2', 'S3', 'S4'];
    const scheduler = schedulerOf(
      driverOf({ fetchBars }),
      fileOf(intent({ selector: { kind: 'list', symbols, frozen: true } })),
      { scanWindow: 0, perTick: 5 },
    );

    await scheduler.tick();
    expect(fetched).toEqual(['S0', 'S1', 'S2', 'S3', 'S4']);
  });
});
