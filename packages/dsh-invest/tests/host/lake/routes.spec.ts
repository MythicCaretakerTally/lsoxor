// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parquetWriteFile } from 'hyparquet-writer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerDownloadActions } from '../../../src/host/lake/actions.ts';
import { createActionRegistry } from '../../../src/shared/actions/registry.ts';
import { handleLakeRoute, type LakeRouteDeps } from '../../../src/host/lake/routes.ts';
import type { HttpRequestLike as LakeRequestLike, HttpResponseLike as LakeResponseLike } from '../../../src/host/lake/http.ts';
import { appendAttempt, appendRetry, readAttempts } from '../../../src/host/lake/attempts.ts';
import { openLakeCache } from '../../../src/host/lake/cache.ts';
import { readCompletions, removeCompletion, setCompletion } from '../../../src/host/lake/completions.ts';
import { readChecks } from '../../../src/host/lake/checks.ts';
import type { InstrumentFile } from '../../../src/host/lake/instrument.ts';
import { createIntent, readIntents, removeIntent } from '../../../src/host/lake/intents.ts';
import { createMarket } from '../../../src/host/lake/market.ts';
import { partName, seriesDir, seriesIdOf, tailPath } from '../../../src/host/lake/paths.ts';
import { listSeries } from '../../../src/host/lake/reconcile.ts';
import { readSettlements, settleOnce, settlementsPath } from '../../../src/host/lake/settlements.ts';
import { recordBars } from '../../../src/host/lake/record.ts';
import { stateDbFor } from '../../../src/host/lake/state.ts';
import { sweepCompaction } from '../../../src/host/lake/sweep.ts';
import { appendTail } from '../../../src/host/lake/tail.ts';
import { seriesForIntent, symbolsOfIntent, type SeriesResolverDeps } from '../../../src/host/lake/series.ts';
import {
  readSuppressions,
  removeIntentSuppressions,
  setSuppression,
} from '../../../src/host/lake/suppressions.ts';
import { bar, dataFor, lakeTimeframeMs, DEFAULT_LAKE_TIMEFRAMES, type Bar, type LakeCache, type SeriesKey } from '../../../src/host/lake/types.ts';
import { ALWAYS_OPEN_CALENDAR } from '../../../src/shared/lake/driver.ts';

function fakeRes(): LakeResponseLike & { status: number; body: string } {
  const res = {
    statusCode: 0,
    body: '',
    setHeader() {},
    end(body?: string) { res.body = body ?? ''; },
    get status(): number { return res.statusCode; },
  };
  return res as never;
}

function req(method: string, url: string, body?: string): LakeRequestLike {
  const listeners: Record<string, ((chunk?: unknown) => void)[]> = { data: [], end: [], error: [] };
  const value = {
    method,
    url,
    on(event: 'data' | 'end' | 'error', fn: (chunk?: unknown) => void) { (listeners[event] ??= []).push(fn); },
  };
  if (body !== undefined) {
    queueMicrotask(() => {
      for (const fn of listeners.data ?? []) fn(body);
      for (const fn of listeners.end ?? []) fn();
    });
  } else {
    queueMicrotask(() => { for (const fn of listeners.end ?? []) fn(); });
  }
  return value as never;
}

const NOW = Date.UTC(2026, 10, 5, 2, 0, 0);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

let tmpRoot = '';
const openCaches: LakeCache[] = [];
afterEach(async () => {
  for (const cache of openCaches.splice(0)) cache.close();
  if (tmpRoot !== '') await rm(tmpRoot, { recursive: true, force: true });
  tmpRoot = '';
});

async function freshRoot(): Promise<string> {
  tmpRoot = await mkdtemp(join(tmpdir(), 'lake-routes-intent-'));
  return tmpRoot;
}

function openCache(root: string): LakeCache {
  const cache = openLakeCache({ path: join(root, '_cache', 'lake.sqlite'), lakeRoot: root, now: () => NOW, warn: () => {} });
  openCaches.push(cache);
  return cache;
}

function deps(): LakeRouteDeps {
  const root = '/lake';
  return {
    root,
    cache: { dbBytes: () => 10, seriesCount: () => 1 } as never,
    registry: { list: () => [{ id: 'binance', marketTypes: ['usdm'], kinds: ['trade'], bars: { limits: { weightPerMinute: 2400, cost: () => 1 } } }] } as never,
    health: async () => ({
      state: 'idle',
      readOnly: false,
      lastClosedBar: null,
      lagMs: null,
      pendingJobs: 0,
      rateLimitedUntil: null,
      lastError: null,
    }),
    rebuildCache: vi.fn(async () => undefined),
    listSeries: async () => [{
      seriesId: 'binance:usdm:BTCUSDT:trade:5m',
      venue: 'binance', marketType: 'usdm', symbol: 'BTCUSDT', kind: 'trade', tf: '5m',
      firstTs: 1, lastTs: 2, parts: 1, tailRows: 0, bytes: 10,
    }],
    // Task 12 的 Intent 控制面：旧用例不碰它们，但要满足依赖形状。
    readOnly: () => false,
    writerPid: () => 4321,
    now: () => NOW,
    market: (venue, marketType) => (venue === 'binance' && marketType === 'usdm'
      ? createMarket({ venue, marketType, kinds: ['trade'], timeframes: ['5m', '1h'],
      calendar: ALWAYS_OPEN_CALENDAR,
})
      : undefined),
    resolveSeries: async () => ['BTCUSDT', 'ETHUSDT'],
    seriesForIntent: async () => [],
    intentSymbols: async () => [],
    warn: () => {},
    intents: {
      read: async () => ({ version: 1, revision: 0, intents: [] }),
      create: async () => { throw new Error('旧用例不该建 Intent'); },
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

/** 真存储 + 假序列解析：控制面用例需要盘上的事实，但不需要真的读 parquet。 */
function storeDeps(root: string, overrides: Partial<LakeRouteDeps> = {}): LakeRouteDeps {
  return {
    ...deps(),
    root,
    intents: {
      read: () => readIntents(root),
      create: (input, now) => createIntent(root, input, now),
      remove: (id) => removeIntent(root, id),
    },
    suppressions: {
      read: () => readSuppressions(root),
      set: (scope, paused, now) => setSuppression(root, scope, paused, now),
      removeIntent: (id) => removeIntentSuppressions(root, id),
    },
    completions: {
      read: () => readCompletions(root),
      remove: (id) => removeCompletion(root, id),
    },
    attempts: {
      read: () => readAttempts(root),
      retry: (id, at) => appendRetry(root, id, at),
    },
    ...overrides,
  };
}

/**
 * 真目录 + 真缓存 + 真序列解析器：事实读接口的用例要真的读 parquet。
 *
 * 市场能力固定为 `trade` × `['5m','1h']`；驱动只用于 `/lake/markets` 的 rate。
 */
function lakeDeps(root: string, cache: LakeCache, overrides: Partial<LakeRouteDeps> = {}): LakeRouteDeps {
  const resolver: SeriesResolverDeps = {
    root,
    cache,
    warn: () => {},
    market: (venue, marketType) => (venue === 'binance' && marketType === 'usdm'
      ? createMarket({ venue, marketType, kinds: ['trade'], timeframes: ['5m', '1h'],
      calendar: ALWAYS_OPEN_CALENDAR,
})
      : undefined),
    resolveSeries: async () => [],
    completions: { read: () => readCompletions(root) },
    now: () => NOW,
  };
  return {
    ...storeDeps(root),
    cache,
    market: resolver.market,
    listSeries: (query) => listSeries(cache, query),
    seriesForIntent: (intent, options) => seriesForIntent(resolver, intent, options),
    intentSymbols: (intent) => symbolsOfIntent(resolver, intent),
    ...overrides,
  };
}

async function writePart(root: string, key: SeriesKey, bars: readonly Bar[]): Promise<void> {
  const dir = seriesDir(root, key);
  await mkdir(dir, { recursive: true });
  const file = join(dir, partName(bars[0]!.eventTime, bars[bars.length - 1]!.eventTime));
  parquetWriteFile({ filename: file, columnData: dataFor(key.kind, bars) as never });
}

/** 一条合法的建 Intent body。 */
function createBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    venue: 'binance',
    marketType: 'usdm',
    selector: { kind: 'list', symbols: ['BTCUSDT'] },
    kinds: ['trade'],
    tfs: ['5m'],
    from: NOW - 7 * DAY,
    ...overrides,
  };
}

describe('lake routes', () => {
  it('GET /lake/status', async () => {
    const res = fakeRes();
    expect(await handleLakeRoute(req('GET', '/lake/status'), res, '/lake/status', deps())).toBe(true);
    const body = JSON.parse(res.body);
    expect(body.root).toBe('/lake');
    expect(body.readOnly).toBe(false);
    expect(body.venues[0].venue).toBe('binance');
    expect(body.cache.series).toBe(1);
  });

  it('GET /lake/attempts/stats 与 POST /lake/attempts/prune', async () => {
    const root = await freshRoot();
    await appendAttempt(root, {
      intentId: 'in_old',
      seriesId: 'binance:usdm:BTCUSDT:trade:1d',
      from: NOW - 2 * DAY,
      to: NOW - DAY,
      at: NOW - HOUR,
      outcome: 'bars',
    });
    const stats = fakeRes();
    await handleLakeRoute(req('GET', '/lake/attempts/stats'), stats, '/lake/attempts/stats', storeDeps(root));
    expect(stats.status).toBe(200);
    expect(JSON.parse(stats.body).count).toBe(1);

    const readOnly = fakeRes();
    await handleLakeRoute(
      req('POST', '/lake/attempts/prune', JSON.stringify({ compact: false })),
      readOnly,
      '/lake/attempts/prune',
      storeDeps(root, { readOnly: () => true }),
    );
    expect(readOnly.status).toBe(409);

    const pruned = fakeRes();
    await handleLakeRoute(
      req('POST', '/lake/attempts/prune', JSON.stringify({ retentionDays: 0, compact: false })),
      pruned,
      '/lake/attempts/prune',
      storeDeps(root),
    );
    expect(pruned.status).toBe(200);
    expect(JSON.parse(pruned.body).removed).toBe(1);
    expect(JSON.parse(pruned.body).remaining).toBe(0);
  });

  it('GET /lake/venues 与 /lake/series', async () => {
    const res = fakeRes();
    await handleLakeRoute(req('GET', '/lake/venues'), res, '/lake/venues', deps());
    const drivers = JSON.parse(res.body).drivers;
    expect(drivers[0].id).toBe('binance');
    expect(drivers[0].weightPerMinute).toBe(2400);
    const series = fakeRes();
    await handleLakeRoute(req('GET', '/lake/series?venue=binance'), series, '/lake/series', deps());
    expect(JSON.parse(series.body).series).toHaveLength(1);
  });

  it('PUT /lake/subscriptions 已下线：410；只读实例仍是 409', async () => {
    const retired = fakeRes();
    await handleLakeRoute(req('PUT', '/lake/subscriptions', '{}'), retired, '/lake/subscriptions', deps());
    expect(retired.status).toBe(410);
    expect(JSON.parse(retired.body).code).toBe('subscriptions-retired');

    const readOnly = fakeRes();
    await handleLakeRoute(
      req('PUT', '/lake/subscriptions', '{}'),
      readOnly,
      '/lake/subscriptions',
      { ...deps(), readOnly: () => true },
    );
    expect(readOnly.status).toBe(409);
    expect(JSON.parse(readOnly.body).code).toBe('lake-read-only');
  });

  it('GET /lake/subscriptions 列出 follow Intent', async () => {
    const root = await freshRoot();
    const follow = await createIntent(root, {
      venue: 'binance',
      marketType: 'usdm',
      target: { kind: 'follow', from: NOW - 86_400_000 },
      selector: { kind: 'list', symbols: ['BTCUSDT'], frozen: false },
      kinds: ['trade'],
      tfs: ['5m'],
    }, NOW);
    await createIntent(root, {
      venue: 'binance',
      marketType: 'usdm',
      target: { kind: 'range', from: NOW - 86_400_000, to: NOW },
      selector: { kind: 'list', symbols: ['ETHUSDT'], frozen: true },
      kinds: ['trade'],
      tfs: ['5m'],
    }, NOW);
    const res = fakeRes();
    await handleLakeRoute(req('GET', '/lake/subscriptions'), res, '/lake/subscriptions', storeDeps(root));
    expect(res.status).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.intents).toHaveLength(1);
    expect(body.intents[0].id).toBe(follow.intent.id);
    expect(body.intents[0].target.kind).toBe('follow');
  });

  it('旧 /backfill 折成 latest Intent 202；cancel 410', async () => {
    const root = await freshRoot();
    const res = fakeRes();
    await handleLakeRoute(
      req('POST', '/lake/backfill', JSON.stringify({
        series: [
          { venue: 'binance', marketType: 'usdm', symbol: 'BTCUSDT', kind: 'trade', tf: '5m' },
          { venue: 'binance', marketType: 'usdm', symbol: 'BTCUSDT', kind: 'trade', tf: '1h' },
        ],
        from: NOW - 86_400_000,
        to: NOW,
      })),
      res,
      '/lake/backfill',
      storeDeps(root),
    );
    expect(res.status).toBe(202);
    const body = JSON.parse(res.body);
    expect(typeof body.intentId).toBe('string');
    const file = await readIntents(root);
    expect(file.intents).toHaveLength(1);
    expect(file.intents[0]!.target).toEqual({ kind: 'latest', from: NOW - 86_400_000 });
    expect(file.intents[0]!.selector).toMatchObject({ kind: 'list', symbols: ['BTCUSDT'], frozen: true });
    expect([...file.intents[0]!.tfs].sort()).toEqual(['1h', '5m']);

    const cancel = fakeRes();
    await handleLakeRoute(req('POST', '/lake/backfill/cancel', JSON.stringify({ id: 7 })), cancel, '/lake/backfill/cancel', storeDeps(root));
    expect(cancel.status).toBe(410);
    expect(JSON.parse(cancel.body).code).toBe('backfill-retired');
  });

  it('pause 410 / rebuild 202 / 未知路径 / 超大请求体', async () => {
    const res = fakeRes();
    await handleLakeRoute(req('POST', '/lake/pause', '{}'), res, '/lake/pause', deps());
    expect(res.status).toBe(410);

    const readOnlyPause = fakeRes();
    await handleLakeRoute(req('POST', '/lake/resume', '{}'), readOnlyPause, '/lake/resume', { ...deps(), readOnly: () => true });
    expect(readOnlyPause.status).toBe(409);

    const rebuild = fakeRes();
    await handleLakeRoute(req('POST', '/lake/rebuild-cache'), rebuild, '/lake/rebuild-cache', deps());
    expect(rebuild.status).toBe(202);

    const unknown = fakeRes();
    expect(await handleLakeRoute(req('GET', '/lake/nope'), unknown, '/lake/nope', deps())).toBe(false);

    const big = fakeRes();
    await handleLakeRoute(req('PUT', '/lake/subscriptions', 'x'.repeat(300 * 1024)), big, '/lake/subscriptions', deps());
    expect(big.status).toBe(413);
  });
});

describe('lake routes body decoding', () => {
  it('多字节 UTF-8 跨 chunk 也能解析', async () => {
    const root = await freshRoot();
    const body = {
      venue: '上交所', marketType: '股票', symbols: ['600519'], kinds: ['trade'], tfs: ['1d'], from: NOW - 7 * DAY,
      selector: { kind: 'list', symbols: ['600519'] },
    };
    const raw = Buffer.from(JSON.stringify(body), 'utf8');
    // 在「上」的 UTF-8 字节中间切开。
    const split = raw.indexOf(Buffer.from('上', 'utf8')) + 1;
    const chunks = [raw.subarray(0, split), raw.subarray(split)];
    const listeners: Record<string, ((chunk?: unknown) => void)[]> = {};
    const request = {
      method: 'POST',
      url: '/lake/subscriptions',
      on(event: 'data' | 'end' | 'error', fn: (chunk?: unknown) => void) { (listeners[event] ??= []).push(fn); },
    };
    queueMicrotask(() => {
      for (const chunk of chunks) for (const fn of listeners.data ?? []) fn(chunk);
      for (const fn of listeners.end ?? []) fn();
    });
    const res = fakeRes();
    await handleLakeRoute(request as never, res, '/lake/subscriptions', storeDeps(root));
    expect(res.status).toBe(202);
    expect(JSON.parse(res.body).intent.venue).toBe('上交所');
  });
});

describe('lake download intents', () => {
  it('static 缺 to 400；latest 带 to 400；合法 static 202 且 revision+1', async () => {
    const root = await freshRoot();

    const missingTo = fakeRes();
    await handleLakeRoute(req('POST', '/lake/downloads/static', JSON.stringify(createBody())), missingTo, '/lake/downloads/static', storeDeps(root));
    expect(missingTo.status).toBe(400);
    expect(JSON.parse(missingTo.body).code).toBe('bad-target');

    const latestWithTo = fakeRes();
    await handleLakeRoute(req('POST', '/lake/downloads/latest', JSON.stringify(createBody({ to: NOW - HOUR }))), latestWithTo, '/lake/downloads/latest', storeDeps(root));
    expect(latestWithTo.status).toBe(400);
    expect(JSON.parse(latestWithTo.body).code).toBe('bad-target');

    const future = fakeRes();
    await handleLakeRoute(req('POST', '/lake/downloads/static', JSON.stringify(createBody({ to: NOW + HOUR }))), future, '/lake/downloads/static', storeDeps(root));
    expect(future.status).toBe(400);

    const ok = fakeRes();
    const to = NOW - HOUR;
    await handleLakeRoute(req('POST', '/lake/downloads/static', JSON.stringify(createBody({ to }))), ok, '/lake/downloads/static', storeDeps(root));
    expect(ok.status).toBe(202);
    const body = JSON.parse(ok.body);
    expect(body.readOnly).toBe(false);
    expect(body.writerPid).toBe(4321);
    expect(body.revision).toBe(1);
    expect(body.generatedAt).toBe(NOW);
    expect(body.intent.id).toMatch(/^in_/);
    // 这条用例的 `deps()` 把 `seriesForIntent` 替成空行：控制面用例只关心建 Intent 的响应。
    expect(body.intent.state).toBe('queued');
    expect(body.intent.target).toEqual({ kind: 'range', from: NOW - 7 * DAY, to });

    const file = await readIntents(root);
    expect(file.revision).toBe(1);
    expect(file.intents[0]!.target).toEqual({ kind: 'range', from: NOW - 7 * DAY, to });
  });

  it('市场声明不支持的 kind/tf 在创建时 400，不落一条注定 blocked 的 Intent', async () => {
    const root = await freshRoot();
    const res = fakeRes();
    await handleLakeRoute(
      req('POST', '/lake/downloads/static', JSON.stringify(createBody({ tfs: ['1d'], to: NOW - HOUR }))),
      res,
      '/lake/downloads/static',
      storeDeps(root),
    );
    // storeDeps 的市场只声明 trade × 5m/1h；1d 必须在写 Intent 之前被拒。
    expect(res.status).toBe(400);
    expect(JSON.parse(res.body).code).toBe('bad-target');
    expect(JSON.parse(res.body).message).toContain('周期 1d');
    expect((await readIntents(root)).intents).toHaveLength(0);
  });

  it('创建回执可 opt-in brief：只回 id，不展开 5000 条序列的视图', async () => {
    const root = await freshRoot();
    const brief = fakeRes();
    await handleLakeRoute(
      req('POST', '/lake/downloads/static?view=brief', JSON.stringify(createBody({ to: NOW - HOUR }))),
      brief,
      '/lake/downloads/static',
      storeDeps(root),
    );
    expect(brief.status).toBe(202);
    const body = JSON.parse(brief.body);
    expect(body.intent.id).toMatch(/^in_/);
    // 完整视图的字段不在回执里；客户端按契约只读 id，随后轮询单条 Intent。
    expect(body.intent.state).toBeUndefined();
    expect(body.intent.target).toBeUndefined();
  });

  it('单条 Intent 的进度：按覆盖段算，返回请求序列数与状态', async () => {
    const root = await freshRoot();
    const cache = openCache(root);
    const created = fakeRes();
    await handleLakeRoute(req('POST', '/lake/downloads/static', JSON.stringify(createBody({ to: NOW - HOUR }))), created, '/lake/downloads/static', storeDeps(root));
    const id = JSON.parse(created.body).intent.id as string;

    const progress = fakeRes();
    await handleLakeRoute(req('GET', `/lake/intents/${id}/progress`), progress, `/lake/intents/${id}/progress`, lakeDeps(root, cache));
    expect(progress.status).toBe(200);
    const body = JSON.parse(progress.body);
    expect(body.progress).toMatchObject({
      id, state: 'queued', seriesTotal: 1, seriesDone: 0, coveragePct: 0, attemptsPerMinute: 0,
    });
  });

  it('POST /lake/subscriptions 建 follow Intent（禁止 to）', async () => {
    const root = await freshRoot();
    const ok = fakeRes();
    await handleLakeRoute(req('POST', '/lake/subscriptions', JSON.stringify(createBody())), ok, '/lake/subscriptions', storeDeps(root));
    expect(ok.status).toBe(202);
    const intent = (await readIntents(root)).intents[0]!;
    expect(intent.target).toEqual({ kind: 'follow', from: NOW - 7 * DAY });
    expect(intent.selector.kind).toBe('list');
    // follow 的 selector 每轮重新解析（清单固定也一样），只有一次性动作才冻结快照。
    expect(intent.selector.frozen).toBe(false);

    const withTo = fakeRes();
    await handleLakeRoute(req('POST', '/lake/subscriptions', JSON.stringify(createBody({ to: NOW - HOUR }))), withTo, '/lake/subscriptions', storeDeps(root));
    expect(withTo.status).toBe(400);
    expect((await readIntents(root)).intents).toHaveLength(1);
  });

  it('重复/重叠的 range 下载合并到同一条 Intent', async () => {
    const root = await freshRoot();
    const first = fakeRes();
    await handleLakeRoute(req('POST', '/lake/downloads/static', JSON.stringify(createBody({ to: NOW - HOUR, requestId: 'd1' }))), first, '/lake/downloads/static', storeDeps(root));
    expect(first.status).toBe(202);
    const id = JSON.parse(first.body).intent.id as string;

    // 完全相同的窗口（新的 requestId）：复用同一条。
    const same = fakeRes();
    await handleLakeRoute(req('POST', '/lake/downloads/static', JSON.stringify(createBody({ to: NOW - HOUR, requestId: 'd2' }))), same, '/lake/downloads/static', storeDeps(root));
    expect(same.status).toBe(202);
    expect(JSON.parse(same.body).intent.id).toBe(id);

    // 同标的、窗口更宽（只是重叠）：新建，不扩展运行中的窗口。
    const wider = fakeRes();
    await handleLakeRoute(req('POST', '/lake/downloads/static', JSON.stringify(createBody({ from: NOW - 20 * DAY, to: NOW - HOUR, requestId: 'd3' }))), wider, '/lake/downloads/static', storeDeps(root));
    expect(wider.status).toBe(202);
    expect(JSON.parse(wider.body).intent.id).not.toBe(id);
    expect((await readIntents(root)).intents).toHaveLength(2);

    // 多了一个标的：不合并。
    const other = fakeRes();
    await handleLakeRoute(req('POST', '/lake/downloads/static', JSON.stringify(createBody({ selector: { kind: 'list', symbols: ['ETHUSDT'] }, to: NOW - HOUR, requestId: 'd4' }))), other, '/lake/downloads/static', storeDeps(root));
    expect(other.status).toBe(202);
    expect(JSON.parse(other.body).intent.id).not.toBe(id);
    expect((await readIntents(root)).intents).toHaveLength(3);
  });

  it('all/rank 由服务端解析；标的与序列不再设 Intent 上限', async () => {
    const root = await freshRoot();
    const calls: unknown[] = [];
    const resolved = storeDeps(root, {
      resolveSeries: async (request) => { calls.push(request); return ['AAA', 'BBB']; },
    });
    const ok = fakeRes();
    await handleLakeRoute(req('POST', '/lake/downloads/latest', JSON.stringify(createBody({ selector: { kind: 'rank', rank: 2 } }))), ok, '/lake/downloads/latest', resolved);
    expect(ok.status).toBe(202);
    const intent = (await readIntents(root)).intents[0]!;
    expect(intent.selector).toMatchObject({ kind: 'rank', symbols: ['AAA', 'BBB'], rank: 2, frozen: true });
    expect(intent.selector.resolvedAt).toBe(NOW);
    expect(calls).toEqual([{ venue: 'binance', marketType: 'usdm', selector: { kind: 'rank', rank: 2, order: 'volume' } }]);

    // 5222 个标的（B 股/全市场）是合法 Intent：不按标的数拦。
    const manySymbols = fakeRes();
    const symbols = Array.from({ length: 5222 }, (_, index) => `S${index}`);
    await handleLakeRoute(req('POST', '/lake/downloads/static', JSON.stringify(createBody({ selector: { kind: 'list', symbols }, to: NOW - HOUR }))), manySymbols, '/lake/downloads/static', storeDeps(root));
    expect(manySymbols.status).toBe(202);
    const wide = (await readIntents(root)).intents.find((one) => one.selector.symbols.length === 5222);
    expect(wide).toBeDefined();

    const manySeries = fakeRes();
    const fiveThousand = Array.from({ length: 5000 }, (_, index) => `S${index}`);
    await handleLakeRoute(req('POST', '/lake/downloads/static', JSON.stringify(createBody({
      selector: { kind: 'list', symbols: fiveThousand },
      tfs: [...DEFAULT_LAKE_TIMEFRAMES],
      to: NOW - HOUR,
    }))), manySeries, '/lake/downloads/static', storeDeps(root, {
      // 这个用例要的是「序列数不设上限」，不是「能绕过市场能力」：让假市场声明支持全部周期。
      market: () => createMarket({ venue: 'binance', marketType: 'usdm', kinds: ['trade'], timeframes: [...DEFAULT_LAKE_TIMEFRAMES],
      calendar: ALWAYS_OPEN_CALENDAR,
}),
    }));
    expect(manySeries.status).toBe(202);
  });

  it('GET /lake/intents?view=brief 不展开序列覆盖', async () => {
    const root = await freshRoot();
    await createIntent(root, {
      venue: 'binance',
      marketType: 'usdm',
      target: { kind: 'range', from: NOW - 7 * DAY, to: NOW - HOUR },
      selector: { kind: 'list', symbols: ['BTCUSDT'], frozen: true },
      kinds: ['trade'],
      tfs: ['5m'],
    }, NOW);
    const res = fakeRes();
    await handleLakeRoute(req('GET', '/lake/intents?view=brief'), res, '/lake/intents', storeDeps(root));
    expect(res.status).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.intents).toHaveLength(1);
    expect(body.intents[0].selector.symbolCount).toBe(1);
    expect(body.intents[0].state).toBe('queued');
    expect(body.intents[0].coveragePct).toBeUndefined();
    expect(body.intents[0].series).toBeUndefined();
  });

  it('GET /lake/intents/:id?view=brief 只回轻量状态，不展开序列', async () => {
    const root = await freshRoot();
    const intent = (await createIntent(root, {
      venue: 'binance',
      marketType: 'usdm',
      target: { kind: 'range', from: NOW - 7 * DAY, to: NOW - HOUR },
      selector: { kind: 'list', symbols: ['BTCUSDT'], frozen: true },
      kinds: ['trade'],
      tfs: ['5m'],
    }, NOW)).intent;
    const route = `/lake/intents/${intent.id}`;
    const res = fakeRes();
    await handleLakeRoute(req('GET', `${route}?view=brief`), res, route, storeDeps(root));
    expect(res.status).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.intent).toMatchObject({
      id: intent.id, state: 'queued', attemptsPerMinute: 0, startedAt: intent.createdAt,
    });
    expect(body.intent.coveragePct).toBeUndefined();
    expect(body.intent.series).toBeUndefined();
  });

  it('pause 写 Suppression，GET /intents 显示 paused；resume 复原', async () => {
    const root = await freshRoot();
    const created = fakeRes();
    await handleLakeRoute(req('POST', '/lake/downloads/static', JSON.stringify(createBody({ to: NOW - HOUR }))), created, '/lake/downloads/static', storeDeps(root));
    const id = JSON.parse(created.body).intent.id as string;

    const pause = fakeRes();
    await handleLakeRoute(req('POST', `/lake/intents/${id}/pause`), pause, `/lake/intents/${id}/pause`, storeDeps(root));
    expect(pause.status).toBe(200);
    expect(JSON.parse(pause.body).intent.state).toBe('paused');
    expect((await readSuppressions(root)).items).toEqual([
      { scope: { kind: 'intent', intentId: id }, pausedAt: NOW },
    ]);

    const list = fakeRes();
    await handleLakeRoute(req('GET', '/lake/intents'), list, '/lake/intents', storeDeps(root));
    expect(list.status).toBe(200);
    const body = JSON.parse(list.body);
    expect(body.revision).toBe(1);
    expect(body.intents[0].id).toBe(id);
    expect(body.intents[0].state).toBe('paused');

    const resume = fakeRes();
    await handleLakeRoute(req('POST', `/lake/intents/${id}/resume`), resume, `/lake/intents/${id}/resume`, storeDeps(root));
    expect(JSON.parse(resume.body).intent.state).toBe('queued');
    expect((await readSuppressions(root)).items).toHaveLength(0);
  });

  it('未知 Intent 404；只读实例写 409、读仍 200', async () => {
    const root = await freshRoot();
    const missing = fakeRes();
    await handleLakeRoute(req('POST', '/lake/intents/in_nope/pause'), missing, '/lake/intents/in_nope/pause', storeDeps(root));
    expect(missing.status).toBe(404);
    expect(JSON.parse(missing.body).code).toBe('not-found');

    const readOnly = storeDeps(root, { readOnly: () => true, writerPid: () => undefined });
    const blocked = fakeRes();
    await handleLakeRoute(req('POST', '/lake/downloads/static', JSON.stringify(createBody({ to: NOW - HOUR }))), blocked, '/lake/downloads/static', readOnly);
    expect(blocked.status).toBe(409);
    expect(JSON.parse(blocked.body).code).toBe('lake-read-only');
    expect((await readIntents(root)).intents).toHaveLength(0);

    const list = fakeRes();
    await handleLakeRoute(req('GET', '/lake/intents'), list, '/lake/intents', readOnly);
    expect(list.status).toBe(200);
    expect(JSON.parse(list.body).readOnly).toBe(true);
    expect(JSON.parse(list.body).writerPid).toBeNull();
  });

  it('extend 建新 Intent 并暂停旧的；latest 禁止 to', async () => {
    const root = await freshRoot();
    const created = fakeRes();
    const oldFrom = NOW - 7 * DAY;
    const oldTo = NOW - 2 * HOUR;
    await handleLakeRoute(req('POST', '/lake/downloads/static', JSON.stringify(createBody({ from: oldFrom, to: oldTo }))), created, '/lake/downloads/static', storeDeps(root));
    const id = JSON.parse(created.body).intent.id as string;

    const newTo = NOW - HOUR;
    const extended = fakeRes();
    await handleLakeRoute(req('POST', `/lake/intents/${id}/extend`, JSON.stringify({ to: newTo, tfs: ['1h'] })), extended, `/lake/intents/${id}/extend`, storeDeps(root));
    expect(extended.status).toBe(202);
    const body = JSON.parse(extended.body);
    expect(body.revision).toBe(2);
    expect(body.intent.id).not.toBe(id);
    expect(body.intent.target).toEqual({ kind: 'range', from: oldFrom, to: newTo });
    expect(body.intent.tfs).toEqual(['1h']);
    expect(body.intent.selector).toMatchObject({ kind: 'list', symbols: ['BTCUSDT'] });

    const file = await readIntents(root);
    expect(file.intents).toHaveLength(2);
    expect((await readSuppressions(root)).items).toEqual([
      { scope: { kind: 'intent', intentId: id }, pausedAt: NOW },
    ]);

    // 缩小终点不算 extend。
    const shrink = fakeRes();
    await handleLakeRoute(req('POST', `/lake/intents/${id}/extend`, JSON.stringify({ to: NOW - 3 * HOUR })), shrink, `/lake/intents/${id}/extend`, storeDeps(root));
    expect(shrink.status).toBe(400);

    const latest = fakeRes();
    await handleLakeRoute(req('POST', '/lake/downloads/latest', JSON.stringify(createBody())), latest, '/lake/downloads/latest', storeDeps(root));
    const latestId = JSON.parse(latest.body).intent.id as string;
    const latestWithTo = fakeRes();
    await handleLakeRoute(req('POST', `/lake/intents/${latestId}/extend`, JSON.stringify({ to: NOW })), latestWithTo, `/lake/intents/${latestId}/extend`, storeDeps(root));
    expect(latestWithTo.status).toBe(400);
    expect(JSON.parse(latestWithTo.body).code).toBe('bad-target');

    // latest 没有可延长的终点：不改 kinds/tfs 的 extend 没有意义。
    const latestNoChange = fakeRes();
    await handleLakeRoute(req('POST', `/lake/intents/${latestId}/extend`, JSON.stringify({})), latestNoChange, `/lake/intents/${latestId}/extend`, storeDeps(root));
    expect(latestNoChange.status).toBe(400);
    expect(JSON.parse(latestNoChange.body).code).toBe('bad-target');

    const latestChanged = fakeRes();
    await handleLakeRoute(req('POST', `/lake/intents/${latestId}/extend`, JSON.stringify({ tfs: ['1h'] })), latestChanged, `/lake/intents/${latestId}/extend`, storeDeps(root));
    expect(latestChanged.status).toBe(202);
    const changedBody = JSON.parse(latestChanged.body);
    expect(changedBody.intent.target).toEqual({ kind: 'latest', from: NOW - 7 * DAY });
    expect(changedBody.intent.tfs).toEqual(['1h']);
  });

  it('DELETE 清 Intent/暂停/完成，尝试保留；再删 404', async () => {
    const root = await freshRoot();
    const created = fakeRes();
    await handleLakeRoute(req('POST', '/lake/downloads/static', JSON.stringify(createBody({ to: NOW - HOUR }))), created, '/lake/downloads/static', storeDeps(root));
    const id = JSON.parse(created.body).intent.id as string;
    await setSuppression(root, { kind: 'intent', intentId: id }, true, NOW);
    await setCompletion(root, id, NOW - HOUR, NOW);
    await appendRetry(root, id, NOW);

    const deleted = fakeRes();
    await handleLakeRoute(req('DELETE', `/lake/intents/${id}`), deleted, `/lake/intents/${id}`, storeDeps(root));
    expect(deleted.status).toBe(200);
    expect(JSON.parse(deleted.body).revision).toBe(2);
    expect((await readIntents(root)).intents).toHaveLength(0);
    expect((await readSuppressions(root)).items).toHaveLength(0);
    expect(Object.keys((await readCompletions(root)).items)).toHaveLength(0);
    const attempts = await readAttempts(root);
    expect(attempts.some((event) => event.type === 'retry' && event.intentId === id)).toBe(true);

    const again = fakeRes();
    await handleLakeRoute(req('DELETE', `/lake/intents/${id}`), again, `/lake/intents/${id}`, storeDeps(root));
    expect(again.status).toBe(404);

    // 删除与并发写之间的窄缝：给已删 id 写进来的暂停/完成是孤儿，读侧不能当事实。
    await setSuppression(root, { kind: 'intent', intentId: id }, true, NOW);
    await setCompletion(root, id, NOW - HOUR, NOW);
    expect((await readSuppressions(root)).items).toHaveLength(1);
    const orphan = fakeRes();
    await handleLakeRoute(req('GET', '/lake/suppressions'), orphan, '/lake/suppressions', storeDeps(root));
    expect(orphan.status).toBe(200);
    expect(JSON.parse(orphan.body).suppressions).toHaveLength(0);
  });

  it('deleting an Intent removes its settlement', async () => {
    const root = await freshRoot();
    const cache = openCache(root);
    const created = fakeRes();
    await handleLakeRoute(req('POST', '/lake/downloads/static', JSON.stringify(createBody({ to: NOW - HOUR }))), created, '/lake/downloads/static', lakeDeps(root, cache));
    const id = JSON.parse(created.body).intent.id as string;
    await settleOnce(root, id, NOW);
    // 别的 Intent 的结算不能被一起抹掉：删的是这一条，不是整个文件。
    await settleOnce(root, 'in_other', NOW);

    const res = fakeRes();
    await handleLakeRoute(req('DELETE', `/lake/intents/${id}`), res, `/lake/intents/${id}`, lakeDeps(root, cache));
    expect(res.status).toBe(200);
    const settlements = await readSettlements(root);
    expect(settlements.items[id]).toBeUndefined();
    expect(settlements.items['in_other']).toBeDefined();
  });

  it('corrupt settlement file: GET /lake/intents still 200, finishedAt absent', async () => {
    const root = await freshRoot();
    const created = fakeRes();
    await handleLakeRoute(req('POST', '/lake/downloads/static', JSON.stringify(createBody({ to: NOW - HOUR }))), created, '/lake/downloads/static', storeDeps(root));
    const id = JSON.parse(created.body).intent.id as string;
    const raw = '{not json';
    stateDbFor(root).write('settlements', raw);

    const warn = vi.fn();
    const list = fakeRes();
    await handleLakeRoute(req('GET', '/lake/intents'), list, '/lake/intents', storeDeps(root, { warn }));
    expect(list.status).toBe(200);
    const views = JSON.parse(list.body).intents as Record<string, unknown>[];
    const view = views.find((item) => item['id'] === id)!;
    expect(view).toBeDefined();
    // 结算读不出来 = 「还没有结算」，任务不能被整页 500 掉。
    expect('finishedAt' in view).toBe(false);
    expect(warn.mock.calls.map(([message]) => String(message))
      .some((message) => message.includes('结算文件读不出来'))).toBe(true);
    // 读侧不覆盖坏文件。
    expect(stateDbFor(root).read('settlements')).toBe(raw);
  });

  it('corrupt settlement file: DELETE removes the Intent and still returns 200', async () => {
    const root = await freshRoot();
    const created = fakeRes();
    await handleLakeRoute(req('POST', '/lake/downloads/static', JSON.stringify(createBody({ to: NOW - HOUR }))), created, '/lake/downloads/static', storeDeps(root));
    const id = JSON.parse(created.body).intent.id as string;
    const raw = '{not json';
    stateDbFor(root).write('settlements', raw);

    const warn = vi.fn();
    const res = fakeRes();
    await handleLakeRoute(req('DELETE', `/lake/intents/${id}`), res, `/lake/intents/${id}`, storeDeps(root, { warn }));
    // 清理结算是尽力而为：Intent 已经删了，不能把一次成功的删除报成失败。
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body).removed).toBe(true);
    expect((await readIntents(root)).intents).toHaveLength(0);
    expect(warn.mock.calls.map(([message]) => String(message))
      .some((message) => message.includes('清理结算失败'))).toBe(true);
    expect(stateDbFor(root).read('settlements')).toBe(raw);
  });

  it('a read-only instance deletes neither Intent nor settlement', async () => {
    const root = await freshRoot();
    const cache = openCache(root);
    const created = fakeRes();
    await handleLakeRoute(req('POST', '/lake/downloads/static', JSON.stringify(createBody({ to: NOW - HOUR }))), created, '/lake/downloads/static', lakeDeps(root, cache));
    const id = JSON.parse(created.body).intent.id as string;
    await settleOnce(root, id, NOW);

    const res = fakeRes();
    await handleLakeRoute(req('DELETE', `/lake/intents/${id}`), res, `/lake/intents/${id}`, lakeDeps(root, cache, { readOnly: () => true }));
    expect(res.status).toBe(409);
    expect(JSON.parse(res.body).code).toBe('lake-read-only');
    expect((await readIntents(root)).intents.map((intent) => intent.id)).toContain(id);
    expect((await readSettlements(root)).items[id]).toBeDefined();
  });

  it('标的级暂停/恢复、retry 事件与 GET /lake/suppressions', async () => {
    const root = await freshRoot();
    const created = fakeRes();
    await handleLakeRoute(req('POST', '/lake/downloads/static', JSON.stringify(createBody({ to: NOW - HOUR }))), created, '/lake/downloads/static', storeDeps(root));
    const id = JSON.parse(created.body).intent.id as string;

    const pause = fakeRes();
    await handleLakeRoute(req('POST', '/lake/symbols/binance/usdm/BTCUSDT/pause'), pause, '/lake/symbols/binance/usdm/BTCUSDT/pause', storeDeps(root));
    expect(pause.status).toBe(200);
    expect((await readSuppressions(root)).items[0]!.scope).toEqual({
      kind: 'symbol', venue: 'binance', marketType: 'usdm', symbol: 'BTCUSDT',
    });

    const suppressions = fakeRes();
    await handleLakeRoute(req('GET', '/lake/suppressions'), suppressions, '/lake/suppressions', storeDeps(root));
    expect(suppressions.status).toBe(200);
    expect(JSON.parse(suppressions.body).suppressions).toHaveLength(1);

    const retry = fakeRes();
    await handleLakeRoute(req('POST', `/lake/intents/${id}/retry`), retry, `/lake/intents/${id}/retry`, storeDeps(root));
    expect(retry.status).toBe(200);
    const attempts = await readAttempts(root);
    expect(attempts.some((event) => event.type === 'retry' && event.intentId === id)).toBe(true);

    const resume = fakeRes();
    await handleLakeRoute(req('POST', '/lake/symbols/binance/usdm/BTCUSDT/resume'), resume, '/lake/symbols/binance/usdm/BTCUSDT/resume', storeDeps(root));
    expect(resume.status).toBe(200);
    expect((await readSuppressions(root)).items).toHaveLength(0);
  });

  it('非法 body / selector / 区间返回带 code 的 400', async () => {
    const root = await freshRoot();
    const badJson = fakeRes();
    await handleLakeRoute(req('POST', '/lake/downloads/static', 'not json'), badJson, '/lake/downloads/static', storeDeps(root));
    expect(badJson.status).toBe(400);
    expect(JSON.parse(badJson.body).code).toBe('bad-json');

    const badSelector = fakeRes();
    await handleLakeRoute(req('POST', '/lake/downloads/static', JSON.stringify(createBody({ selector: { kind: 'weird' }, to: NOW - HOUR }))), badSelector, '/lake/downloads/static', storeDeps(root));
    expect(badSelector.status).toBe(400);
    expect(JSON.parse(badSelector.body).code).toBe('bad-selector');

    // `order` 不能静默丢掉，也不该一律 400：quoteVolume 归一成 volume，别的值才拒。
    const rankWithOrder = fakeRes();
    await handleLakeRoute(req('POST', '/lake/downloads/latest', JSON.stringify(createBody({ selector: { kind: 'rank', rank: 2, order: 'quoteVolume' } }))), rankWithOrder, '/lake/downloads/latest', storeDeps(root));
    expect(rankWithOrder.status).toBe(202);

    const badOrder = fakeRes();
    await handleLakeRoute(req('POST', '/lake/downloads/latest', JSON.stringify(createBody({ selector: { kind: 'rank', rank: 2, order: 'bogus' } }))), badOrder, '/lake/downloads/latest', storeDeps(root));
    expect(badOrder.status).toBe(400);
    expect(JSON.parse(badOrder.body).code).toBe('bad-selector');

    const badFrom = fakeRes();
    await handleLakeRoute(req('POST', '/lake/downloads/static', JSON.stringify(createBody({ from: 'yesterday', to: NOW - HOUR }))), badFrom, '/lake/downloads/static', storeDeps(root));
    expect(badFrom.status).toBe(400);

    const emptySelection = fakeRes();
    await handleLakeRoute(req('POST', '/lake/downloads/static', JSON.stringify(createBody({ selector: { kind: 'all' }, to: NOW - HOUR }))), emptySelection, '/lake/downloads/static', storeDeps(root, { resolveSeries: async () => [] }));
    expect(emptySelection.status).toBe(400);
    expect(JSON.parse(emptySelection.body).code).toBe('empty-selection');

    // 唯一合法建出来的是上面接受 order 的 rank Intent；其余 400 都没有落盘。
    expect((await readIntents(root)).intents).toHaveLength(1);
  });

  it('requestId 命中时在 selector 解析与上限之前重放', async () => {
    const root = await freshRoot();
    let calls = 0;
    const first = fakeRes();
    const creating = storeDeps(root, {
      resolveSeries: async () => { calls += 1; return ['AAA']; },
    });
    await handleLakeRoute(req('POST', '/lake/downloads/static', JSON.stringify(createBody({
      requestId: 'req-1', selector: { kind: 'all' }, to: NOW - HOUR,
    }))), first, '/lake/downloads/static', creating);
    expect(first.status).toBe(202);
    const id = JSON.parse(first.body).intent.id as string;
    expect(calls).toBe(1);

    // 重试时目录不可用（selector 解析会抛），但仍该命中幂等、返回原来那条。
    const replay = fakeRes();
    await handleLakeRoute(req('POST', '/lake/downloads/static', JSON.stringify(createBody({
      requestId: 'req-1', selector: { kind: 'all' }, to: NOW - HOUR,
    }))), replay, '/lake/downloads/static', storeDeps(root, {
      resolveSeries: async () => { throw new Error('目录不可用'); },
    }));
    expect(replay.status).toBe(202);
    const body = JSON.parse(replay.body);
    expect(body.intent.id).toBe(id);
    expect(body.revision).toBe(1);
    expect(calls).toBe(1);
  });

  it('from 晚于现在 400；follow 大 rank 不再设标的数上限', async () => {
    const root = await freshRoot();
    const futureFrom = fakeRes();
    await handleLakeRoute(req('POST', '/lake/downloads/latest', JSON.stringify(createBody({ from: NOW + HOUR }))), futureFrom, '/lake/downloads/latest', storeDeps(root));
    expect(futureFrom.status).toBe(400);

    const hugeRank = fakeRes();
    const symbols = Array.from({ length: 6000 }, (_, index) => `S${index}`);
    await handleLakeRoute(req('POST', '/lake/subscriptions', JSON.stringify(createBody({ selector: { kind: 'rank', rank: 6000 } }))), hugeRank, '/lake/subscriptions', storeDeps(root, { resolveSeries: async () => symbols }));
    expect(hugeRank.status).toBe(202);
    const follow = (await readIntents(root)).intents[0]!;
    expect(follow.selector.symbols).toHaveLength(6000);
  });
});

describe('lake routes backfill validation', () => {
  it('非法 seriesId 或条数超限返回 400', async () => {
    const bad = fakeRes();
    await handleLakeRoute(req('POST', '/lake/backfill', JSON.stringify({ series: [{ venue: 'binance', marketType: 'usdm', symbol: '', kind: 'trade', tf: '5m' }], from: 10, to: 10 })), bad, '/lake/backfill', deps());
    expect(bad.status).toBe(400);

    const many = fakeRes();
    const series = Array.from({ length: 101 }, (_, i) => ({
      venue: 'binance', marketType: 'usdm', symbol: `S${i}`, kind: 'trade', tf: '5m',
    }));
    await handleLakeRoute(req('POST', '/lake/backfill', JSON.stringify({ series, from: 1, to: 10 })), many, '/lake/backfill', deps());
    expect(many.status).toBe(400);
  });
});

describe('lake 事实读接口', () => {
  const FROM = NOW - 7 * DAY;
  const TO = NOW - HOUR;

  async function intentOf(
    root: string,
    symbols: readonly string[],
    tfs: readonly ('5m' | '1h')[] = ['5m', '1h'],
  ) {
    const created = await createIntent(root, {
      venue: 'binance',
      marketType: 'usdm',
      target: { kind: 'range', from: FROM, to: TO },
      selector: { kind: 'list', symbols, frozen: true },
      kinds: ['trade'],
      tfs,
    }, NOW);
    return created.intent;
  }

  it('intents 视图带生命周期字段：finishedAt 来自 settlement，lastAttempt 只认 attempt 事件', async () => {
    const root = await freshRoot();
    const cache = openCache(root);
    const settled = await intentOf(root, ['AAA'], ['5m']);
    const running = await intentOf(root, ['BBB'], ['5m']);
    const seriesId = (symbol: string): string => seriesIdOf({
      venue: 'binance', marketType: 'usdm', symbol, kind: 'trade', tf: '5m',
    });
    await appendAttempt(root, {
      intentId: settled.id,
      seriesId: seriesId('AAA'),
      from: FROM,
      to: TO,
      at: NOW - 10,
      outcome: 'empty',
      code: 'http-429',
      message: '请求过于频繁',
    });
    // retry 比 attempt 更晚，但它不是尝试，不能顶掉 lastAttempt 的结论。
    await appendRetry(root, settled.id, NOW - 5);
    // 更旧的一条 attempt 后写入，lastAttempt 仍须按 at 取最新，不能按文件顺序。
    await appendAttempt(root, {
      intentId: settled.id,
      seriesId: seriesId('AAA'),
      from: FROM,
      to: TO,
      at: NOW - 30,
      outcome: 'bars',
    });
    await settleOnce(root, settled.id, NOW + 1_000, '全部完成');
    await appendAttempt(root, {
      intentId: running.id,
      seriesId: seriesId('BBB'),
      from: FROM,
      to: TO,
      at: NOW - 20,
      outcome: 'empty',
    });

    const list = fakeRes();
    await handleLakeRoute(req('GET', '/lake/intents'), list, '/lake/intents', lakeDeps(root, cache));
    const views = JSON.parse(list.body).intents as Record<string, unknown>[];
    const settledView = views.find((view) => view['id'] === settled.id)!;
    expect(settledView['startedAt']).toBe(NOW);
    expect(settledView['finishedAt']).toBe(NOW + 1_000);
    expect(settledView['detail']).toBe('全部完成');
    expect(settledView['lastAttempt']).toEqual({
      at: NOW - 10,
      outcome: 'empty',
      code: 'http-429',
      message: '请求过于频繁',
    });

    const runningView = views.find((view) => view['id'] === running.id)!;
    expect(runningView['startedAt']).toBe(NOW);
    expect('finishedAt' in runningView).toBe(false);
    // 没有 settlement 时 detail 退回最近一次尝试的 message（这条 attempt 没有 message）。
    expect('detail' in runningView).toBe(false);
    expect(runningView['lastAttempt']).toEqual({ at: NOW - 20, outcome: 'empty' });

    // 出站守卫的「正在退避」不是一次失败的尝试：更晚写入的 rate-limited 不顶掉 lastAttempt。
    stateDbFor(root).appendEvent({
      type: 'attempt',
      intentId: running.id,
      seriesId: seriesId('BBB'),
      from: FROM,
      to: TO,
      at: NOW - 1,
      outcome: 'error',
      code: 'rate-limited',
      message: '上游请求正在退避，下一轮自动重试。',
    });
    const again = fakeRes();
    await handleLakeRoute(req('GET', '/lake/intents'), again, '/lake/intents', lakeDeps(root, cache));
    const againView = (JSON.parse(again.body).intents as Record<string, unknown>[])
      .find((view) => view['id'] === running.id)!;
    expect(againView['lastAttempt']).toEqual({ at: NOW - 20, outcome: 'empty' });
  });

  it('series 按 intent 展开并分页：每行 segments/wantedBy，limit 是 symbol 数', async () => {
    const root = await freshRoot();
    const cache = openCache(root);
    const bars: Bar[] = [];
    for (let time = FROM; time <= TO; time += lakeTimeframeMs('5m')) bars.push(bar(time, 1, 1, 1, 1));
    await writePart(root, { venue: 'binance', marketType: 'usdm', symbol: 'AAA', kind: 'trade', tf: '5m' }, bars);
    const intent = await intentOf(root, ['AAA', 'BBB', 'CCC']);
    const deps = lakeDeps(root, cache);

    const first = fakeRes();
    await handleLakeRoute(req('GET', `/lake/series?intentId=${intent.id}&limit=2`), first, '/lake/series', deps);
    expect(first.status).toBe(200);
    const page = JSON.parse(first.body);
    // 2 个 symbol × 2 个 tf = 4 行；分页单位是 symbol，不是行。
    expect(page.series).toHaveLength(4);
    expect(page.nextCursor).toBe('BBB');
    expect(page.series[0].symbol).toBe('AAA');
    expect(page.series[0].kind).toBe('trade');
    expect(page.series[0].tf).toBe('5m');
    // 真的走 resolveCoverage：AAA 的 5m 覆盖整段。
    expect(page.series[0].segments[0].status).toBe('covered');
    expect(page.series[0].wantedBy).toEqual([
      { intentId: intent.id, from: FROM, to: TO, target: 'range' },
    ]);
    // 同页的 1h 没有数据，仍然产行（segments 覆盖窗口、状态 missing）。
    expect(page.series[1].tf).toBe('1h');
    expect(page.series[1].segments.every((segment: { status: string }) => segment.status === 'missing')).toBe(true);

    const second = fakeRes();
    await handleLakeRoute(req('GET', `/lake/series?intentId=${intent.id}&limit=2&cursor=BBB`), second, '/lake/series', deps);
    const rest = JSON.parse(second.body);
    expect(rest.series.map((row: { symbol: string }) => row.symbol)).toEqual(['CCC', 'CCC']);
    expect(rest.nextCursor).toBeNull();
  });

  it('blockedBy 只在 blockedWindows 盖满该 Intent 窗口时填；空窗口不填', async () => {
    const root = await freshRoot();
    const cache = openCache(root);
    const intent = await intentOf(root, ['AAA', 'BBB'], ['5m']);
    const deps = lakeDeps(root, cache);
    const seriesId = (symbol: string): string => seriesIdOf({
      venue: 'binance', marketType: 'usdm', symbol, kind: 'trade', tf: '5m',
    });
    // AAA：整段 fatal（三次带 code 的 empty）→ 挡死；BBB：只空到 to 前 1 小时 → 还能下。
    for (const at of [NOW, NOW + 1, NOW + 2]) {
      await appendAttempt(root, {
        intentId: intent.id,
        seriesId: seriesId('AAA'),
        from: FROM,
        to: TO,
        at,
        outcome: 'empty',
        code: 'fatal',
        message: 'invalid symbol',
      });
    }
    for (const at of [NOW + 1, NOW + 2, NOW + 3]) {
      await appendAttempt(root, {
        intentId: intent.id, seriesId: seriesId('BBB'), from: FROM, to: TO - HOUR, at, outcome: 'empty',
      });
    }

    const list = fakeRes();
    await handleLakeRoute(req('GET', '/lake/intents'), list, '/lake/intents', deps);
    const view = JSON.parse(list.body).intents[0];
    const series = fakeRes();
    await handleLakeRoute(req('GET', `/lake/series?intentId=${intent.id}`), series, '/lake/series', deps);
    const rows = JSON.parse(series.body).series as { symbol: string; blockedBy?: string[] }[];
    expect(rows.find((row) => row.symbol === 'AAA')?.blockedBy).toEqual([intent.id]);
    expect(rows.find((row) => row.symbol === 'BBB')?.blockedBy).toBeUndefined();
    expect(view.degraded).toBe(1);
    // 窗口非空、被挡死的只有 AAA：不是 failed（BBB 还能下），也不是 done。
    expect(view.state).not.toBe('failed');
    expect(view.state).not.toBe('done');

    // 空窗口（latest 的 lastClosedBar < from）：即使有 fatal，也不该标 blockedBy。
    const emptyRoot = await freshRoot();
    const emptyCache = openCache(emptyRoot);
    const latest = await createIntent(emptyRoot, {
      venue: 'binance',
      marketType: 'usdm',
      target: { kind: 'latest', from: NOW },
      selector: { kind: 'list', symbols: ['AAA'], frozen: true },
      kinds: ['trade'],
      tfs: ['5m'],
    }, NOW);
    for (const at of [NOW, NOW + 1, NOW + 2]) {
      await appendAttempt(emptyRoot, {
        intentId: latest.intent.id,
        seriesId: seriesIdOf({ venue: 'binance', marketType: 'usdm', symbol: 'AAA', kind: 'trade', tf: '5m' }),
        from: NOW,
        to: NOW + DAY,
        at,
        outcome: 'empty',
        code: 'fatal',
        message: 'invalid symbol',
      });
    }
    const empty = fakeRes();
    await handleLakeRoute(req('GET', `/lake/series?intentId=${latest.intent.id}`), empty, '/lake/series', lakeDeps(emptyRoot, emptyCache));
    const emptyRow = JSON.parse(empty.body).series[0];
    expect(emptyRow.segments).toEqual([]);
    expect(emptyRow.blockedBy).toBeUndefined();
  });

  it('coverage 返回单序列 segments；只接受结构化五段', async () => {
    const root = await freshRoot();
    const cache = openCache(root);
    const bars: Bar[] = [];
    for (let time = FROM; time <= TO; time += lakeTimeframeMs('5m')) bars.push(bar(time, 1, 1, 1, 1));
    await writePart(root, { venue: 'binance', marketType: 'usdm', symbol: 'AAA', kind: 'trade', tf: '5m' }, bars);
    const deps = lakeDeps(root, cache);
    const seriesId = 'binance:usdm:AAA:trade:5m';

    const ok = fakeRes();
    await handleLakeRoute(req('GET', '/lake/coverage?venue=binance&marketType=usdm&symbol=AAA&kind=trade&tf=5m'), ok, '/lake/coverage', deps);
    expect(ok.status).toBe(200);
    const body = JSON.parse(ok.body);
    expect(body.series.seriesId).toBe(seriesId);
    expect(body.series.segments[0].status).toBe('covered');
    expect(body.readOnly).toBe(false);

    const structured = fakeRes();
    await handleLakeRoute(req('GET', '/lake/coverage?venue=binance&marketType=usdm&symbol=AAA&kind=trade&tf=5m'), structured, '/lake/coverage', deps);
    expect(structured.status).toBe(200);
    expect(JSON.parse(structured.body).series.seriesId).toBe(seriesId);

    const bad = fakeRes();
    await handleLakeRoute(req('GET', '/lake/coverage?seriesId=binance:usdm:AAA:trade:5m'), bad, '/lake/coverage', deps);
    expect(bad.status).toBe(400);
    expect(JSON.parse(bad.body).code).toBe('bad-request');

    const partial = fakeRes();
    await handleLakeRoute(req('GET', '/lake/coverage?venue=binance&marketType=usdm'), partial, '/lake/coverage', deps);
    expect(partial.status).toBe(400);
  });

  it('markets 带标的数/能力/日历/健康；symbols 支持搜索与分页', async () => {
    const root = await freshRoot();
    const cache = openCache(root);
    const instruments: InstrumentFile[] = ['BTCUSDT', 'ETHUSDT', 'AAVEUSDT'].map((symbol) => ({
      schemaVersion: 1,
      venue: 'binance',
      marketType: 'usdm',
      symbol,
      status: 'TRADING',
      listings: [{ validFrom: NOW - DAY }],
    }));
    cache.replaceInstruments(instruments, NOW);
    const deps = lakeDeps(root, cache);

    const markets = fakeRes();
    await handleLakeRoute(req('GET', '/lake/markets'), markets, '/lake/markets', deps);
    const body = JSON.parse(markets.body);
    expect(body.markets).toHaveLength(1);
    expect(body.markets[0]).toMatchObject({
      venue: 'binance',
      marketType: 'usdm',
      symbols: 3,
      kinds: ['trade'],
      timeframes: ['5m', '1h'],
      enabled: true,
    });
    expect(body.markets[0].calendar.timezone).toBe('UTC');
    expect(body.markets[0].health).toMatchObject({ state: 'idle', backoffUntil: null, lastError: null, pendingJobs: 0 });
    expect(body.markets[0].health.rate.weightPerMinute).toBe(2400);

    const search = fakeRes();
    await handleLakeRoute(req('GET', '/lake/markets/binance/usdm/symbols?q=btc'), search, '/lake/markets/binance/usdm/symbols', deps);
    const found = JSON.parse(search.body);
    expect(found.symbols).toEqual(['BTCUSDT']);
    expect(found.total).toBe(1);
    expect(found.order).toBe('symbol');

    const first = fakeRes();
    await handleLakeRoute(req('GET', '/lake/markets/binance/usdm/symbols?limit=1'), first, '/lake/markets/binance/usdm/symbols', deps);
    const one = JSON.parse(first.body);
    expect(one.symbols).toEqual(['AAVEUSDT']);
    expect(one.nextCursor).toBe('AAVEUSDT');

    const second = fakeRes();
    await handleLakeRoute(req('GET', `/lake/markets/binance/usdm/symbols?limit=1&cursor=${one.nextCursor}`), second, '/lake/markets/binance/usdm/symbols', deps);
    expect(JSON.parse(second.body).symbols).toEqual(['BTCUSDT']);

    const missing = fakeRes();
    await handleLakeRoute(req('GET', '/lake/markets/nope/spot/symbols'), missing, '/lake/markets/nope/spot/symbols', deps);
    expect(missing.status).toBe(404);
    expect(JSON.parse(missing.body).code).toBe('market-not-found');
  });

  it('symbols keyset 到底/未知 cursor 不回到第一页；volume 用 offset 翻页', async () => {
    const root = await freshRoot();
    const cache = openCache(root);
    const instruments: InstrumentFile[] = ['BTCUSDT', 'ETHUSDT', 'AAVEUSDT'].map((symbol) => ({
      schemaVersion: 1,
      venue: 'binance',
      marketType: 'usdm',
      symbol,
      status: 'TRADING',
      listings: [{ validFrom: NOW - DAY }],
    }));
    cache.replaceInstruments(instruments, NOW);
    const deps = lakeDeps(root, cache);

    // keyset：cursor 已经越过最后一个标的，必须给空页 + null，而不是从头再来。
    const end = fakeRes();
    await handleLakeRoute(req('GET', '/lake/markets/binance/usdm/symbols?limit=1&cursor=ETHUSDT'), end, '/lake/markets/binance/usdm/symbols', deps);
    expect(JSON.parse(end.body).symbols).toEqual([]);
    expect(JSON.parse(end.body).nextCursor).toBeNull();

    // 未知但位于中间的值按 keyset 落在它后面。
    const middle = fakeRes();
    await handleLakeRoute(req('GET', '/lake/markets/binance/usdm/symbols?limit=1&cursor=B'), middle, '/lake/markets/binance/usdm/symbols', deps);
    expect(JSON.parse(middle.body).symbols).toEqual(['BTCUSDT']);

    // volume：真实成交量排序 + offset cursor（不是按 symbol 文本推进）。
    const volumes: Record<string, number> = { AAVEUSDT: 1, BTCUSDT: 300, ETHUSDT: 200 };
    const volumeDeps = lakeDeps(root, cache, {
      market: (venue, marketType) => (venue === 'binance' && marketType === 'usdm'
        ? createMarket({
          venue,
          marketType,
          kinds: ['trade'],
          timeframes: ['5m', '1h'],
          volumeOf: async (symbol) => volumes[symbol],
          calendar: ALWAYS_OPEN_CALENDAR,
        })
        : undefined),
    });
    const page1 = fakeRes();
    await handleLakeRoute(req('GET', '/lake/markets/binance/usdm/symbols?order=volume&limit=1'), page1, '/lake/markets/binance/usdm/symbols', volumeDeps);
    const first = JSON.parse(page1.body);
    expect(first.order).toBe('volume');
    expect(first.symbols).toEqual(['BTCUSDT']);
    expect(first.nextCursor).toBe('1');

    const page2 = fakeRes();
    await handleLakeRoute(req('GET', '/lake/markets/binance/usdm/symbols?order=volume&limit=1&cursor=1'), page2, '/lake/markets/binance/usdm/symbols', volumeDeps);
    expect(JSON.parse(page2.body).symbols).toEqual(['ETHUSDT']);
    const page3 = fakeRes();
    await handleLakeRoute(req('GET', '/lake/markets/binance/usdm/symbols?order=volume&limit=1&cursor=2'), page3, '/lake/markets/binance/usdm/symbols', volumeDeps);
    expect(JSON.parse(page3.body).symbols).toEqual(['AAVEUSDT']);
    expect(JSON.parse(page3.body).nextCursor).toBeNull();

    const past = fakeRes();
    await handleLakeRoute(req('GET', '/lake/markets/binance/usdm/symbols?order=volume&cursor=99'), past, '/lake/markets/binance/usdm/symbols', volumeDeps);
    expect(JSON.parse(past.body).symbols).toEqual([]);
    expect(JSON.parse(past.body).nextCursor).toBeNull();

    const badCursor = fakeRes();
    await handleLakeRoute(req('GET', '/lake/markets/binance/usdm/symbols?order=volume&cursor=abc'), badCursor, '/lake/markets/binance/usdm/symbols', volumeDeps);
    expect(badCursor.status).toBe(400);
    expect(JSON.parse(badCursor.body).code).toBe('bad-cursor');
  });

  it('series 过滤路径：venue/marketType/symbol/kind/tf/from/to + 缓存水位并集 + 分页', async () => {
    const root = await freshRoot();
    const cache = openCache(root);
    const bars: Bar[] = [bar(FROM, 1, 1, 1, 1), bar(FROM + lakeTimeframeMs('5m'), 2, 2, 2, 2)];
    await writePart(root, { venue: 'binance', marketType: 'usdm', symbol: 'AAA', kind: 'trade', tf: '5m' }, bars);
    await writePart(root, { venue: 'binance', marketType: 'usdm', symbol: 'BBB', kind: 'trade', tf: '5m' }, bars);
    // 只有缓存水位、目录暂时读不出的序列也要能列出（读接口的并集口径）。
    cache.setFacts('binance:usdm:CCC:trade:5m', {
      firstTs: FROM, lastTs: TO, parts: 0, tailRows: 0, tailBytes: 0, tailMtime: 0,
    }, { venue: 'binance', marketType: 'usdm', symbol: 'CCC', kind: 'trade', tf: '5m' });
    const deps = lakeDeps(root, cache);

    const all = fakeRes();
    await handleLakeRoute(req('GET', `/lake/series?venue=binance&marketType=usdm&kind=trade&tf=5m&from=${FROM}&to=${TO}`), all, '/lake/series', deps);
    expect(all.status).toBe(200);
    const rows = JSON.parse(all.body).series;
    expect(rows.map((row: { symbol: string }) => row.symbol)).toEqual(['AAA', 'BBB', 'CCC']);
    expect(rows[0].segments[0].status).toBe('covered');
    expect(rows[0].segments.some((segment: { status: string }) => segment.status === 'missing')).toBe(true);
    expect(rows[0].firstTs).toBe(FROM);
    expect(rows[0].wantedBy).toEqual([]);

    const one = fakeRes();
    await handleLakeRoute(req('GET', `/lake/series?symbol=AAA&from=${FROM}&to=${TO}`), one, '/lake/series', deps);
    expect(JSON.parse(one.body).series.map((row: { symbol: string }) => row.symbol)).toEqual(['AAA']);

    const none = fakeRes();
    await handleLakeRoute(req('GET', '/lake/series?kind=markPrice'), none, '/lake/series', deps);
    expect(none.status).toBe(200);
    expect(JSON.parse(none.body).series).toEqual([]);
    expect(JSON.parse(none.body).nextCursor).toBeNull();

    const badKind = fakeRes();
    await handleLakeRoute(req('GET', '/lake/series?kind=nope'), badKind, '/lake/series', deps);
    expect(badKind.status).toBe(400);

    const badWindow = fakeRes();
    await handleLakeRoute(req('GET', '/lake/series?from=abc'), badWindow, '/lake/series', deps);
    expect(badWindow.status).toBe(400);

    const first = fakeRes();
    await handleLakeRoute(req('GET', '/lake/series?limit=1'), first, '/lake/series', deps);
    const page = JSON.parse(first.body);
    expect(page.series).toHaveLength(1);
    expect(page.nextCursor).toBe('AAA');
    const second = fakeRes();
    await handleLakeRoute(req('GET', '/lake/series?limit=1&cursor=AAA'), second, '/lake/series', deps);
    expect(JSON.parse(second.body).series.map((row: { symbol: string }) => row.symbol)).toEqual(['BBB']);
  });

  it('blockedBy 按 Intent 隔离：A 的 fatal 不挡 B 的同一条序列', async () => {
    const root = await freshRoot();
    const cache = openCache(root);
    const first = await intentOf(root, ['AAA'], ['5m']);
    const second = await createIntent(root, {
      venue: 'binance',
      marketType: 'usdm',
      target: { kind: 'range', from: FROM, to: TO },
      selector: { kind: 'list', symbols: ['AAA'], frozen: true },
      kinds: ['trade'],
      tfs: ['5m'],
    }, NOW);
    for (const at of [NOW, NOW + 1, NOW + 2]) {
      await appendAttempt(root, {
        intentId: first.id,
        seriesId: seriesIdOf({ venue: 'binance', marketType: 'usdm', symbol: 'AAA', kind: 'trade', tf: '5m' }),
        from: FROM,
        to: TO,
        at,
        outcome: 'empty',
        code: 'fatal',
        message: 'invalid symbol',
      });
    }
    const deps = lakeDeps(root, cache);
    const res = fakeRes();
    await handleLakeRoute(req('GET', '/lake/intents'), res, '/lake/intents', deps);
    const views = JSON.parse(res.body).intents as { id: string; degraded: number }[];
    expect(views.find((view) => view.id === first.id)?.degraded).toBe(1);
    expect(views.find((view) => view.id === second.intent.id)?.degraded).toBe(0);
  });

  it('reindex 对读不出的 part 回报 remaining；intent 模式拒绝 from/to', async () => {
    const root = await freshRoot();
    const cache = openCache(root);
    const target: SeriesKey = { venue: 'binance', marketType: 'usdm', symbol: 'AAA', kind: 'trade', tf: '5m' };
    const dir = seriesDir(root, target);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, partName(FROM, TO)), '不是 parquet');
    const deps = lakeDeps(root, cache);

    const reindex = fakeRes();
    await handleLakeRoute(
      req('POST', '/lake/reindex?venue=binance&marketType=usdm&symbol=AAA&kind=trade&tf=5m'),
      reindex,
      '/lake/reindex',
      deps,
    );
    expect(reindex.status).toBe(200);
    const body = JSON.parse(reindex.body);
    expect(body.reindexed).toBe(0);
    expect(body.done).toBe(false);
    expect(body.remaining).toBe(1);
    expect(body.unknown).toHaveLength(1);

    const intent = await intentOf(root, ['AAA'], ['5m']);
    const withWindow = fakeRes();
    await handleLakeRoute(req('GET', `/lake/series?intentId=${intent.id}&from=1`), withWindow, '/lake/series', deps);
    expect(withWindow.status).toBe(400);
    expect(JSON.parse(withWindow.body).code).toBe('bad-request');
  });

  it('compact 正在进行时回 409 compact-busy，而不是假的 200 成功', async () => {
    const root = await freshRoot();
    const cache = openCache(root);
    const key: SeriesKey = { venue: 'binance', marketType: 'usdm', symbol: 'AAA', kind: 'trade', tf: '5m' };
    await mkdir(seriesDir(root, key), { recursive: true });
    await appendTail(tailPath(root, key), [bar(FROM, 1, 1, 1, 1)]);
    let started!: () => void;
    const running = new Promise<void>((resolve) => { started = resolve; });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const slow = async (): Promise<null> => {
      started();
      await gate;
      return null;
    };
    const sweeping = sweepCompaction({
      root, cache, now: () => NOW, warn: () => {}, force: true, compact: slow,
    });
    await running;
    const res = fakeRes();
    await handleLakeRoute(req('POST', '/lake/compact'), res, '/lake/compact', lakeDeps(root, cache));
    expect(res.status).toBe(409);
    expect(JSON.parse(res.body).code).toBe('compact-busy');
    release();
    await sweeping;
  });

  it('storage 只读索引；reindex 后才有汇总；只读实例读 200 写 409', async () => {
    const root = await freshRoot();
    const cache = openCache(root);
    const bars: Bar[] = [];
    for (let time = FROM; time <= TO; time += lakeTimeframeMs('5m')) bars.push(bar(time, 1, 1, 1, 1));
    await writePart(root, { venue: 'binance', marketType: 'usdm', symbol: 'AAA', kind: 'trade', tf: '5m' }, bars);
    const deps = lakeDeps(root, cache);

    const before = fakeRes();
    await handleLakeRoute(req('GET', '/lake/storage'), before, '/lake/storage', deps);
    const storage = JSON.parse(before.body);
    expect(storage.bytes.parts).toBe(0);
    expect(storage.bytes.meta).toBe(0);
    expect(storage.series).toMatchObject({ total: 0, indexed: 0, unindexed: 0, unknown: 0 });
    expect(storage.markets).toEqual([]);
    expect(storage.freeBytes === null || Number.isFinite(storage.freeBytes)).toBe(true);

    const reindex = fakeRes();
    await handleLakeRoute(
      req('POST', '/lake/reindex?venue=binance&marketType=usdm&symbol=AAA&kind=trade&tf=5m'),
      reindex,
      '/lake/reindex',
      deps,
    );
    expect(reindex.status).toBe(200);
    expect(JSON.parse(reindex.body).unknown).toEqual([]);
    const after = fakeRes();
    await handleLakeRoute(req('GET', '/lake/storage'), after, '/lake/storage', deps);
    const indexed = JSON.parse(after.body);
    expect(indexed.bytes.parts).toBeGreaterThan(0);
    expect(indexed.series).toMatchObject({ total: 1, indexed: 1, unindexed: 0, unknown: 0 });
    expect(indexed.markets[0]).toMatchObject({ venue: 'binance', marketType: 'usdm', unknownParts: 0 });

    const readOnly = lakeDeps(root, cache, { readOnly: () => true, writerPid: () => undefined });
    const read = fakeRes();
    await handleLakeRoute(req('GET', '/lake/storage'), read, '/lake/storage', readOnly);
    expect(read.status).toBe(200);
    expect(JSON.parse(read.body).readOnly).toBe(true);
    expect(JSON.parse(read.body).writerPid).toBeNull();
    const deniedReindex = fakeRes();
    await handleLakeRoute(req('POST', '/lake/reindex'), deniedReindex, '/lake/reindex', readOnly);
    expect(deniedReindex.status).toBe(409);
    expect(JSON.parse(deniedReindex.body).code).toBe('lake-read-only');
    const deniedCompact = fakeRes();
    await handleLakeRoute(req('POST', '/lake/compact'), deniedCompact, '/lake/compact', readOnly);
    expect(deniedCompact.status).toBe(409);
  });

  it('无参 reindex 有界同步推进（不排队），并回报 done/remaining', async () => {
    const root = await freshRoot();
    const cache = openCache(root);
    await writePart(root, { venue: 'binance', marketType: 'usdm', symbol: 'AAA', kind: 'trade', tf: '5m' }, [bar(FROM, 1, 1, 1, 1)]);
    const deps = lakeDeps(root, cache);
    const res = fakeRes();
    await handleLakeRoute(req('POST', '/lake/reindex'), res, '/lake/reindex', deps);
    expect(res.status).toBe(202);
    const body = JSON.parse(res.body);
    expect(body.reindexed).toBe(1);
    expect(body.done).toBe(true);
    expect(body.remaining).toBe(0);
    expect(body.failed).toBe(0);
  });
});


describe('download.* 动作', () => {
  function actionsFor(root: string, cache: LakeCache, overrides: Partial<LakeRouteDeps> = {}) {
    const registry = createActionRegistry();
    const dispose = registerDownloadActions(registry, () => lakeDeps(root, cache, overrides));
    return { registry, dispose };
  }

  it('注册 16 个宿主动作，写动作声明 display', async () => {
    const root = await freshRoot();
    const cache = openCache(root);
    const { registry, dispose } = actionsFor(root, cache);
    const list = registry.list();
    expect(list).toHaveLength(16);
    for (const action of list) {
      expect(action.name.startsWith('download.')).toBe(true);
      expect(action.side).toBe('host');
    }
    for (const name of ['download.create', 'download.pause', 'download.delete', 'download.compact']) {
      expect(registry.get(name)).toMatchObject({ class: 'display', displayAt: 'downloads' });
    }
    dispose();
  });

  it('create 幂等、list/status、pause/delete', async () => {
    const root = await freshRoot();
    const cache = openCache(root);
    const { registry, dispose } = actionsFor(root, cache);
    const body = {
      venue: 'binance', marketType: 'usdm', mode: 'static',
      symbols: ['AAA'], kinds: ['trade'], tfs: ['5m'],
      from: NOW - 7 * DAY, to: NOW - DAY, requestId: 'req-1',
    };
    const created = await registry.get('download.create')!.run(body) as {
      created: boolean;
      intent: { intentId: string; startedAt: number; finishedAt?: number; detail?: string };
    };
    expect(created.created).toBe(true);
    expect(created.intent.startedAt).toBeTypeOf('number');
    const replay = await registry.get('download.create')!.run(body) as { created: boolean; intent: { intentId: string } };
    expect(replay.created).toBe(false);
    expect(replay.intent.intentId).toBe(created.intent.intentId);

    const listed = await registry.get('download.list')!.run({}) as {
      intents: Array<Record<string, unknown>>; total: number; stateCounts: Record<string, number>;
    };
    expect(listed.intents).toHaveLength(1);
    expect(listed.total).toBe(1);
    expect(listed.stateCounts).toMatchObject({ queued: 1 });
    expect(listed.intents[0]).toMatchObject({ intentId: created.intent.intentId, state: 'queued' });
    expect(listed.intents[0]).not.toHaveProperty('target');
    expect(listed.intents[0]).not.toHaveProperty('selector');

    const full = await registry.get('download.list')!.run({ detail: 'full' }) as { intents: Array<Record<string, unknown>> };
    expect(full.intents[0]).toHaveProperty('target');
    expect(full.intents[0]).toHaveProperty('selector');
    const status = await registry.get('download.status')!.run({ intentId: created.intent.intentId }) as {
      intent: { state: string; finishedAt?: number; detail?: string };
      series: { items: unknown[] };
    };
    expect(status.intent.state).toBe('queued');
    expect(status.series.items).toHaveLength(1);

    await settleOnce(root, created.intent.intentId, NOW, 'all series complete');
    const settledStatus = await registry.get('download.status')!.run({ intentId: created.intent.intentId }) as {
      intent: { finishedAt?: number; detail?: string };
    };
    expect(settledStatus.intent.finishedAt).toBe(NOW);
    expect(settledStatus.intent.detail).toBe('all series complete');

    const paused = await registry.get('download.pause')!.run({ intentId: created.intent.intentId }) as { intent: { state: string } };
    expect(paused.intent.state).toBe('paused');

    /*
     * 回执要能无损 JSON 往返：宿主的工具桥不接受显式 undefined（会判成非法输出，
     * 而动作其实已经执行了）。轻量视图缺 progress/requestId 这些字段时只能省略。
     */
    for (const receipt of [created, replay, listed, status, settledStatus, paused]) {
      expect(JSON.parse(JSON.stringify(receipt))).toStrictEqual(receipt);
    }

    const removed = await registry.get('download.delete')!.run({ intentId: created.intent.intentId }) as { deleted: boolean };
    expect(removed.deleted).toBe(true);
    const removedAgain = await registry.get('download.delete')!.run({ intentId: created.intent.intentId }) as { deleted: boolean };
    expect(removedAgain.deleted).toBe(false);
    dispose();
  });

  it('download.progress 按序列水位估完成度', async () => {
    const root = await freshRoot();
    const cache = openCache(root);
    const { registry, dispose } = actionsFor(root, cache);
    const created = await registry.get('download.create')!.run({
      venue: 'binance', marketType: 'usdm', mode: 'static', symbols: ['AAA'],
      kinds: ['trade'], tfs: ['5m', '1h'], from: NOW - 7 * DAY, to: NOW - DAY,
    }) as { intent: { intentId: string } };

    // 只把 1h 序列写到终点；5m 一条都没写。
    const bars: Bar[] = [];
    for (let at = NOW - 8 * DAY; at <= NOW - DAY; at += HOUR) bars.push(bar(at, 1, 1, 1, 1));
    await recordBars(
      { root, cache, warn: () => {}, now: () => NOW },
      { venue: 'binance', marketType: 'usdm', symbol: 'AAA', kind: 'trade', tf: '1h' },
      bars,
    );

    const progress = await registry.get('download.progress')!.run({ intentId: created.intent.intentId }) as {
      state: string; seriesTotal: number; seriesDone: number; coveragePct: number; attemptsPerMinute: number;
    };
    expect(progress).toMatchObject({ state: 'queued', seriesTotal: 2, seriesDone: 1, coveragePct: 50, attemptsPerMinute: 0 });
    dispose();
  });

  it('只读写动作回 read-only，读动作仍然工作', async () => {
    const root = await freshRoot();
    const cache = openCache(root);
    const { registry, dispose } = actionsFor(root, cache, { readOnly: () => true });
    await expect(registry.get('download.create')!.run({
      venue: 'binance', marketType: 'usdm', mode: 'static', symbols: ['AAA'],
      kinds: ['trade'], tfs: ['5m'], from: NOW - 7 * DAY, to: NOW - DAY,
    })).rejects.toMatchObject({ code: 'read-only' });
    await expect(registry.get('download.list')!.run({})).resolves.toMatchObject({ intents: [] });
    dispose();
  });
});

describe('symbol wire：HTTP 收原始写法，湖内存编码写法', () => {
  it('/markets/:venue/:marketType/symbols 返回原始写法，q 按原始写法过滤', async () => {
    const root = await freshRoot();
    const cache = openCache(root);
    const instrument = (symbol: string) => ({
      schemaVersion: 1 as const, venue: 'ccxt.okx', marketType: 'spot',
      symbol, status: 'TRADING', listings: [{ validFrom: 0 }],
    });
    cache.replaceInstruments([instrument('BTC%2FUSDT'), instrument('ETH%2FUSDT')], NOW);
    const market = createMarket({ venue: 'ccxt.okx', marketType: 'spot', kinds: ['trade'], timeframes: ['5m'], calendar: ALWAYS_OPEN_CALENDAR });
    const deps = lakeDeps(root, cache, { market: (venue, marketType) => (venue === 'ccxt.okx' ? market : undefined) });

    const all = fakeRes();
    await handleLakeRoute(req('GET', '/lake/markets/ccxt.okx/spot/symbols'), all, '/lake/markets/ccxt.okx/spot/symbols', deps);
    expect(JSON.parse(all.body).symbols).toEqual(['BTC/USDT', 'ETH/USDT']);

    const search = fakeRes();
    await handleLakeRoute(req('GET', '/lake/markets/ccxt.okx/spot/symbols?q=BTC%2FUSDT'), search, '/lake/markets/ccxt.okx/spot/symbols', deps);
    const body = JSON.parse(search.body);
    expect(body.symbols).toEqual(['BTC/USDT']);
    expect(body.total).toBe(1);
  });

  it('建 Intent 收原始写法，存编码写法，回执再解回原始写法', async () => {
    const root = await freshRoot();
    const created = fakeRes();
    await handleLakeRoute(
      req('POST', '/lake/downloads/static', JSON.stringify(createBody({
        selector: { kind: 'list', symbols: ['BTC/USDT'] },
        to: NOW - HOUR,
      }))),
      created,
      '/lake/downloads/static',
      storeDeps(root),
    );
    expect(created.status).toBe(202);
    const intent = (await readIntents(root)).intents[0]!;
    expect(intent.selector.symbols).toEqual(['BTC%2FUSDT']);
    expect(JSON.parse(created.body).intent.selector.symbols).toEqual(['BTC/USDT']);
  });

  it('/series 按原始写法过滤，行上返回原始写法', async () => {
    const root = await freshRoot();
    const cache = openCache(root);
    const created = fakeRes();
    await handleLakeRoute(
      req('POST', '/lake/downloads/static', JSON.stringify(createBody({
        selector: { kind: 'list', symbols: ['BTC/USDT'] },
        to: NOW - HOUR,
      }))),
      created,
      '/lake/downloads/static',
      storeDeps(root),
    );
    const id = JSON.parse(created.body).intent.id as string;
    await writePart(root, { venue: 'binance', marketType: 'usdm', symbol: 'BTC%2FUSDT', kind: 'trade', tf: '5m' }, [
      bar(NOW - 2 * DAY, 1, 2, 0.5, 1.5),
      bar(NOW - DAY, 1.5, 3, 1, 2),
    ]);
    const res = fakeRes();
    await handleLakeRoute(req('GET', `/lake/series?intentId=${id}&symbol=${encodeURIComponent('BTC/USDT')}`), res, '/lake/series', lakeDeps(root, cache));
    expect(res.status).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.series).toHaveLength(1);
    expect(body.series[0].symbol).toBe('BTC/USDT');
    expect(body.series[0].seriesId).toContain('BTC%2FUSDT');
  });

  it('缺口台账收/回原始写法，落盘仍是编码写法', async () => {
    const root = await freshRoot();
    const post = fakeRes();
    await handleLakeRoute(
      req('POST', '/lake/missing-checks', JSON.stringify({
        venue: 'binance', marketType: 'usdm', symbol: 'BTC/USDT', kind: 'trade', timeframe: '5m',
        from: NOW - DAY, to: NOW, verified: true, reasonType: 'no-data', reason: '窗口按交易日历休市',
      })),
      post,
      '/lake/missing-checks',
      storeDeps(root),
    );
    expect(post.status).toBe(200);
    const check = JSON.parse(post.body).check as { symbol: string; seriesPath: string };
    expect(check.symbol).toBe('BTC/USDT');
    expect(check.seriesPath).toContain('BTC%2FUSDT');
    expect((await readChecks(root, { venue: 'binance', marketType: 'usdm' }))[0]?.symbol).toBe('BTC%2FUSDT');

    const get = fakeRes();
    await handleLakeRoute(
      req('GET', '/lake/missing-checks?venue=binance&marketType=usdm&symbol=BTC%2FUSDT'),
      get,
      '/lake/missing-checks',
      storeDeps(root),
    );
    const rows = JSON.parse(get.body).checks as readonly { symbol: string }[];
    expect(rows).toHaveLength(1);
    expect(rows[0]?.symbol).toBe('BTC/USDT');
  });
});
