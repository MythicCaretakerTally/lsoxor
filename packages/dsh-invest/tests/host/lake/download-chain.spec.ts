// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 下载链路的静态端到端测试：真运行时、真路由、真调度器、真落盘，只有驱动是假的。
 *
 * 这里钉的是「建任务 → 调度器取数 → 覆盖/尝试/结算 → 读回视图」整条链，而不是某个
 * 函数的返回值。三个场景都取自真实事故的形状：
 *
 * 1. 静态任务的 `to` 落在 bar 中间（界面用 `now()` 建任务，带毫秒）；
 * 2. session 收盘前那一根（美式 1h、A 股 5m 都会中招）；
 * 3. `latest` 的 `from` 落在 bar 中间（agent 动作可以给任意毫秒）。
 *
 * 判据是：驱动只被调一次、tail 里没有重复 bar、任务真的结算成
 * done。修之前这三种场景都会每拍重取同一根。
 *
 * 建完 Intent 路由会 fire-and-forget 踢一拍调度器，而 `tick()` 的 in-flight 守卫让
 * 重叠的调用直接返回 —— 所以这里不假设「手动那一拍就是第一次取数」，而是等任务自己
 * 结算成 done（见 {@link waitForSettled}），再空转几拍验证不重取。
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readAttempts } from '../../../src/host/lake/attempts.ts';
import type { HttpRequestLike, HttpResponseLike } from '../../../src/host/lake/http.ts';
import { createLakeRuntime, type LakeRuntime } from '../../../src/host/lake/index.ts';
import { openRanges } from '../../../src/host/lake/market.ts';
import { tailPath } from '../../../src/host/lake/paths.ts';
import { bar, type Bar, type SeriesKey, type Timeframe } from '../../../src/host/lake/types.ts';
import type { InstrumentFile } from '../../../src/shared/lake/driver.ts';
import type {
  BarPage,
  BarRequest,
  MarketCalendar,
  MarketMeta,
  VenueDriver,
} from '../../../src/host/lake/venues/types.ts';
import { ALWAYS_OPEN_CALENDAR } from '../../../src/shared/lake/driver.ts';

const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const T0 = Date.UTC(2026, 10, 5);

let root = '';
let runtime: LakeRuntime | undefined;

afterEach(async () => {
  await runtime?.stop();
  runtime = undefined;
  if (root !== '') await rm(root, { recursive: true, force: true });
  root = '';
});

interface FakeResponse extends HttpResponseLike {
  status: number;
  body: string;
}

function fakeRes(): FakeResponse {
  const res = {
    statusCode: 0,
    body: '',
    setHeader() {},
    end(body?: string) { res.body = body ?? ''; },
    get status(): number { return res.statusCode; },
  };
  return res as never;
}

/** 宿主形状的请求替身：body 在微任务里按 data → end 投递（与 routes.spec 同口径）。 */
function fakeReq(method: string, url: string, body?: unknown): HttpRequestLike {
  const listeners: Record<string, ((chunk?: unknown) => void)[]> = { data: [], end: [], error: [] };
  const value = {
    method,
    url,
    on(event: 'data' | 'end' | 'error', fn: (chunk?: unknown) => void) { (listeners[event] ??= []).push(fn); },
  };
  const text = body === undefined ? undefined : JSON.stringify(body);
  queueMicrotask(() => {
    if (text !== undefined) for (const fn of listeners.data ?? []) fn(text);
    for (const fn of listeners.end ?? []) fn();
  });
  return value as never;
}

interface FakeDriverOptions {
  readonly marketType: string;
  readonly timeframes: readonly Timeframe[];
  readonly calendar?: MarketCalendar;
  readonly symbols: readonly string[];
  readonly bars: readonly Bar[];
  readonly calls: BarRequest[];
}

/** 只回落在请求窗口里的 bar —— 和真实 provider 一样按 eventTime 过滤。 */
function fakeDriver(options: FakeDriverOptions): VenueDriver & Partial<MarketMeta> {
  const instruments: InstrumentFile[] = options.symbols.map((symbol) => ({
    schemaVersion: 1,
    venue: 'fake',
    marketType: options.marketType,
    symbol,
    status: 'TRADING',
    listings: [{ validFrom: 0 }],
  }));
  const bars = [...options.bars].sort((left, right) => left.eventTime - right.eventTime);
  return {
    id: 'fake',
    marketTypes: [options.marketType],
    kinds: ['trade'],
    ...(options.calendar === undefined ? {} : { calendar: options.calendar }),
    timeframes: options.timeframes,
    bars: {
      id: 'fake',
      marketTypes: [options.marketType],
      kinds: ['trade'],
      calendar: options.calendar ?? ALWAYS_OPEN_CALENDAR,
      limits: { weightPerMinute: 100_000, cost: () => 1 },
      listInstruments: async () => instruments,
      fetchBars: async (request: BarRequest): Promise<BarPage> => {
        options.calls.push(request);
        return {
          records: bars.filter((value) =>
            value.eventTime >= request.from && value.eventTime <= request.to),
        };
      },
      classifyError: () => ({ kind: 'transient' }),
    },
  };
}

async function boot(clock: () => number, driver: VenueDriver): Promise<LakeRuntime> {
  root = await mkdtemp(join(tmpdir(), 'lake-chain-'));
  const created = createLakeRuntime({
    root,
    http: async () => ({ status: 200, body: {} }),
    warn: () => {},
    now: clock,
    drivers: [driver],
  });
  await created.start();
  // 抢不到写锁时 tick 会静默 no-op，测试会以「驱动没被调用」的形式误报；先钉住。
  expect(created.status().readOnly).toBe(false);
  runtime = created;
  return created;
}

async function call(lake: LakeRuntime, method: string, url: string, body?: unknown): Promise<FakeResponse> {
  const res = fakeRes();
  const route = url.split('?')[0]!;
  const handled = await lake.handle(fakeReq(method, url, body), res, route);
  expect(handled).toBe(true);
  return res;
}

function jsonOf(res: FakeResponse): Record<string, unknown> {
  return JSON.parse(res.body) as Record<string, unknown>;
}

function createStatic(
  lake: LakeRuntime,
  body: {
    readonly marketType: string;
    readonly from: number;
    readonly to: number;
    readonly tf: Timeframe;
    readonly symbol: string;
  },
): Promise<FakeResponse> {
  return call(lake, 'POST', '/lake/downloads/static?view=brief', {
    venue: 'fake',
    marketType: body.marketType,
    from: body.from,
    to: body.to,
    kinds: ['trade'],
    tfs: [body.tf],
    selector: { kind: 'list', symbols: [body.symbol] },
  });
}

async function intentView(lake: LakeRuntime, id: string): Promise<Record<string, unknown>> {
  const res = await call(lake, 'GET', `/lake/intents/${id}`);
  return jsonOf(res)['intent'] as Record<string, unknown>;
}

/**
 * 等「建完 Intent 后路由踢的那一拍」跑完。
 *
 * 路由在 202 回执里 fire-and-forget 踢一拍调度器（`routes.ts` 的 `kickScheduler`），
 * 于是测试再手动 `await lake.tick()` 时多半会和它重叠 —— 而 `tick()` 的 in-flight
 * 守卫会让重叠的调用直接返回，手动那一拍什么都没做。判据改成等任务自己结算成
 * `done`：结算写在那一拍的最后，看到它就知道取数、落盘、尝试都写完了。
 */
async function waitForSettled(lake: LakeRuntime, id: string, budgetMs = 5_000): Promise<void> {
  const deadline = Date.now() + budgetMs;
  while (Date.now() < deadline) {
    if ((await intentView(lake, id))['state'] === 'done') return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`waitForSettled 超时（${budgetMs}ms）`);
}

/**
 * 空转几拍：已经追平的 Intent 不该再取数。
 *
 * 每次先让出一个宏任务 —— 路由踢的那一拍在写完结算后只剩同步收尾，宏任务一定在它
 * 之后被调度，这样后面这几拍才是真的跑了一拍，而不是又撞上 in-flight 守卫。
 */
async function tickIdle(lake: LakeRuntime, times = 2): Promise<void> {
  for (let index = 0; index < times; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await lake.tick();
  }
}

async function seriesSegments(
  lake: LakeRuntime,
  intentId: string,
): Promise<Array<{ from: number; to: number; status: string }>> {
  const res = await call(lake, 'GET', `/lake/series?intentId=${encodeURIComponent(intentId)}`);
  const series = jsonOf(res)['series'] as Array<{ segments: Array<{ from: number; to: number; status: string }> }>;
  expect(series).toHaveLength(1);
  return series[0]!.segments;
}

async function tailTimes(key: SeriesKey): Promise<number[]> {
  const raw = await readFile(tailPath(root, key), 'utf8');
  return raw
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => (JSON.parse(line) as { eventTime: number }).eventTime);
}

function dailyBars(from: number, to: number, step: number): Bar[] {
  const out: Bar[] = [];
  for (let time = from; time <= to; time += step) out.push(bar(time, 1, 1, 1, 1));
  return out;
}

describe('下载链路（静态端到端）', () => {
  it('静态任务的 to 带毫秒：只取一次，tail 不重复，任务结算 done', async () => {
    const calls: BarRequest[] = [];
    const bars = dailyBars(T0, T0 + 6 * MINUTE, MINUTE);
    const clock = () => T0 + 30 * MINUTE;
    const lake = await boot(clock, fakeDriver({
      marketType: 'crypto',
      timeframes: ['1m'],
      symbols: ['AAA'],
      bars,
      calls,
    }));

    // 真实形状：界面把 to 取成 now()，带毫秒；此后 to 就是过去的一个非网格点。
    const created = await createStatic(lake, {
      marketType: 'crypto',
      from: T0,
      to: T0 + 5 * MINUTE + 30_000,
      tf: '1m',
      symbol: 'AAA',
    });
    expect(created.status).toBe(202);
    const id = (jsonOf(created)['intent'] as { id: string }).id;

    // 不用手动踢：路由建完 Intent 就踢了一拍，等它自己结算完。
    await waitForSettled(lake, id);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ from: T0, to: T0 + 5 * MINUTE });

    // 再空转两拍：已追平的 Intent 不该重取。
    await tickIdle(lake);
    expect(calls).toHaveLength(1);

    const key: SeriesKey = { venue: 'fake', marketType: 'crypto', symbol: 'AAA', kind: 'trade', tf: '1m' };
    const times = await tailTimes(key);
    expect(times).toEqual([0, 1, 2, 3, 4, 5].map((minute) => T0 + minute * MINUTE));
    expect(new Set(times).size).toBe(times.length);

    const attempts = (await readAttempts(root)).filter((event) => event.type === 'attempt');
    expect(attempts).toHaveLength(1);
    expect(attempts[0]).toMatchObject({ outcome: 'bars', from: T0, to: T0 + 5 * MINUTE });

    const view = await intentView(lake, id);
    expect(view['state']).toBe('done');
    expect(view['coveragePct']).toBe(100);
    expect(view['seriesDone']).toBe(1);
    expect(view['seriesTotal']).toBe(1);
    expect(view['attemptsPerMinute']).toBe(0);
    expect(typeof view['finishedAt']).toBe('number');

    expect(await seriesSegments(lake, id)).toEqual([
      { from: T0, to: T0 + 5 * MINUTE, status: 'covered' },
    ]);
  });

  it('session 收盘前那一根：占满到收盘，下一拍不重取，任务结算 done', async () => {
    const calls: BarRequest[] = [];
    const calendar: MarketCalendar = {
      timezone: 'UTC',
      sessions: [{ open: '09:00', close: '10:00' }, { open: '10:30', close: '11:00' }],
      holidays: [],
    };
    const sessions = openRanges({ calendar }, { from: T0 + 9 * HOUR, to: T0 + 11 * HOUR });
    const bars = sessions.flatMap((session) =>
      dailyBars(session.from, Math.min(session.to, T0 + 10.5 * HOUR), 15 * MINUTE));
    const clock = () => T0 + DAY;
    const lake = await boot(clock, fakeDriver({
      marketType: 'stock',
      timeframes: ['15m'],
      calendar,
      symbols: ['AAA'],
      bars,
      calls,
    }));

    const created = await createStatic(lake, {
      marketType: 'stock',
      from: T0 + 9 * HOUR,
      to: T0 + 10.5 * HOUR,
      tf: '15m',
      symbol: 'AAA',
    });
    expect(created.status).toBe(202);
    const id = (jsonOf(created)['intent'] as { id: string }).id;

    await waitForSettled(lake, id);
    const windows = calls
      .map((request) => [request.from, request.to])
      .sort((left, right) => (left[0]! - right[0]!) || (left[1]! - right[1]!));
    expect(windows).toEqual([
      [T0 + 9 * HOUR, T0 + 10 * HOUR - 1],
      [T0 + 10.5 * HOUR, T0 + 10.5 * HOUR],
    ]);

    await tickIdle(lake);
    expect(calls).toHaveLength(2);

    const key: SeriesKey = { venue: 'fake', marketType: 'stock', symbol: 'AAA', kind: 'trade', tf: '15m' };
    const times = (await tailTimes(key)).sort((left, right) => left - right);
    // tail 按追加顺序写（newest-first 的窗口先落），所以这里排序后比较；重点是每根只出现一次。
    expect(times).toEqual([
      T0 + 9 * HOUR,
      T0 + 9 * HOUR + 15 * MINUTE,
      T0 + 9 * HOUR + 30 * MINUTE,
      T0 + 9 * HOUR + 45 * MINUTE,
      T0 + 10.5 * HOUR,
    ]);
    expect(new Set(times).size).toBe(times.length);

    const view = await intentView(lake, id);
    expect(view['state']).toBe('done');
    expect(view['coveragePct']).toBe(100);

    expect(await seriesSegments(lake, id)).toEqual([
      { from: T0 + 9 * HOUR, to: T0 + 10 * HOUR - 1, status: 'covered' },
      { from: T0 + 10 * HOUR, to: T0 + 10.5 * HOUR - 1, status: 'closed', reason: '日历休市' },
      { from: T0 + 10.5 * HOUR, to: T0 + 10.5 * HOUR, status: 'covered' },
    ]);
  });

  it('latest 的 from 带毫秒：起点回落到网格，追平后冻结终点', async () => {
    const calls: BarRequest[] = [];
    const bars = dailyBars(T0, T0 + 5 * MINUTE, MINUTE);
    const clock = () => T0 + 3 * MINUTE;
    const lake = await boot(clock, fakeDriver({
      marketType: 'crypto',
      timeframes: ['1m'],
      symbols: ['AAA'],
      bars,
      calls,
    }));

    const created = await call(lake, 'POST', '/lake/downloads/latest?view=brief', {
      venue: 'fake',
      marketType: 'crypto',
      from: T0 + 30_000,
      kinds: ['trade'],
      tfs: ['1m'],
      selector: { kind: 'list', symbols: ['AAA'] },
    });
    expect(created.status).toBe(202);
    const id = (jsonOf(created)['intent'] as { id: string }).id;

    await waitForSettled(lake, id);
    expect(calls).toHaveLength(1);
    // lastClosedBar = T0+2m；起点向下取整到 T0，而不是原样带着 30 秒。
    expect(calls[0]).toMatchObject({ from: T0, to: T0 + 2 * MINUTE });

    await tickIdle(lake);
    expect(calls).toHaveLength(1);

    const view = await intentView(lake, id);
    expect(view['state']).toBe('done');
    expect(view['resolvedTo']).toBe(T0 + 2 * MINUTE);
    expect(await seriesSegments(lake, id)).toEqual([
      { from: T0, to: T0 + 2 * MINUTE, status: 'covered' },
    ]);
  });
});
