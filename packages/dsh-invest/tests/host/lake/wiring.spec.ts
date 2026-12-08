import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { bar } from '../../../src/host/lake/types.ts';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openLakeCache } from '../../../src/host/lake/cache.ts';
import { createLakeRuntime } from '../../../src/host/lake/index.ts';
import type { FetchJson } from '../../../src/host/feed/index.ts';
import { acquireWriterLock } from '../../../src/host/lake/lock.ts';
import { createIntent, readIntents } from '../../../src/host/lake/intents.ts';
import { readAttempts } from '../../../src/host/lake/attempts.ts';
import { readCompletions } from '../../../src/host/lake/completions.ts';
import { ALWAYS_OPEN_CALENDAR } from '../../../src/shared/lake/driver.ts';

let root = '';
afterEach(async () => {
  if (root !== '') await rm(root, { recursive: true, force: true });
  root = '';
});

const http: FetchJson = async () => ({ status: 200, body: { symbols: [] } });

describe('lake runtime', () => {
  it('启动、读状态、停止后可再次抢锁', async () => {
    root = await mkdtemp(join(tmpdir(), 'lake-wire-'));
    const runtime = createLakeRuntime({ root, http, warn: () => {} });
    await runtime.start();
    expect(runtime.status().state).toBe('idle');
    const res = { statusCode: 0, body: '', setHeader() {}, end(body?: string) { res.body = body ?? ''; } };
    const handled = await runtime.handle({ method: 'GET', url: '/lake/status' }, res as never, '/lake/status');
    expect(handled).toBe(true);
    expect(JSON.parse(res.body).readOnly).toBe(false);
    await runtime.stop();
    const lock = await acquireWriterLock(root);
    expect(lock).toBeDefined();
    await lock?.release();
  });

  it('启动立即跑一拍，kick 更新 lastRun，下一拍隔 5 分钟', async () => {
    root = await mkdtemp(join(tmpdir(), 'lake-wire-'));
    const T = Date.UTC(2026, 10, 30, 12, 0, 0);
    let now = T;
    const runtime = createLakeRuntime({ root, http, warn: () => {}, now: () => now });
    await runtime.start();
    const status = runtime.schedule();
    expect(status.started).toBe(true);
    expect(status.lastRun?.at).toBe(T);
    expect(status.nextAt).toBe(T + 300_000);

    now = T + 60_000;
    await runtime.deps()?.scheduler.tick();
    expect(runtime.schedule().lastRun?.at).toBe(T + 60_000);
    await runtime.stop();
  });

  it('抢不到锁时只读且不抛', async () => {
    root = await mkdtemp(join(tmpdir(), 'lake-wire-'));
    const held = await acquireWriterLock(root);
    expect(held).toBeDefined();
    const runtime = createLakeRuntime({ root, http, warn: () => {} });
    await runtime.start();
    expect(runtime.status().readOnly).toBe(true);
    await runtime.stop();
    await held?.release();
  });
});

describe('lake runtime rebuild', () => {
  it('rebuild-cache 之后调度器用新库，不抛', async () => {
    root = await mkdtemp(join(tmpdir(), 'lake-rebuild-'));
    const T = Date.UTC(2026, 9, 26);
    await createIntent(root, {
      venue: 'fake',
      marketType: 'spot',
      target: { kind: 'follow', from: T - 86_400_000 },
      selector: { kind: 'list', symbols: ['AAA'], frozen: false },
      kinds: ['trade'],
      tfs: ['5m'],
    }, T);
    const driver = {
      id: 'fake', marketTypes: ['spot'], kinds: ['trade' as const],
      calendar: ALWAYS_OPEN_CALENDAR,
      limits: { weightPerMinute: 100, cost: () => 1 },
      listInstruments: async () => [{
        schemaVersion: 1 as const, venue: 'fake', marketType: 'spot',
        symbol: 'AAA', status: 'TRADING', listings: [{ validFrom: 0 }],
      }],
      fetchBars: async () => ({ records: [bar(T, 1, 1, 1, 1)] }),
      classifyError: () => ({ kind: 'fatal' as const }),
    };
    const runtime = createLakeRuntime({ root, http, warn: () => {}, drivers: [{ id: driver.id, marketTypes: driver.marketTypes, kinds: driver.kinds, bars: driver }], now: () => T + 3_600_000 });
    await runtime.start();
    await runtime.tick();
    const before = runtime.deps();
    expect(before).toBeDefined();
    await before!.rebuildCache();
    await expect(runtime.tick()).resolves.toBeUndefined();
    expect(runtime.deps()?.cache.seriesCount()).toBeGreaterThanOrEqual(1);
    await runtime.stop();
  });
});

describe('lake read-only instance', () => {
  it('只读实例也会对账，series 可见', async () => {
    root = await mkdtemp(join(tmpdir(), 'lake-ro-'));
    const key = { venue: 'binance', marketType: 'usdm', symbol: 'BTCUSDT', kind: 'trade' as const, tf: '5m' as const };
    const { mkdir: mk } = await import('node:fs/promises');
    await mk(join(root, 'binance', 'usdm', 'BTCUSDT', 'trade', '5m'), { recursive: true });
    const { appendTail } = await import('../../../src/host/lake/tail.ts');
    await appendTail(join(root, 'binance', 'usdm', 'BTCUSDT', 'trade', '5m', 'tail.jsonl'), [bar(Date.UTC(2026, 9, 26), 1, 1, 1, 1)]);

    const held = await acquireWriterLock(root);
    expect(held).toBeDefined();
    const runtime = createLakeRuntime({ root, http, warn: () => {} });
    await runtime.start();
    expect(runtime.status().readOnly).toBe(true);
    const deps = runtime.deps();
    expect(deps).toBeDefined();
    expect(deps!.cache.seriesCount()).toBe(1);
    await expect(deps!.listSeries({})).resolves.toHaveLength(1);
    await runtime.stop();
    await held?.release();
  });
});

describe('lake root', () => {
  it('缺省根在 DSH_HOME 下,不读工作区里的湖', async () => {
    const home = await mkdtemp(join(tmpdir(), 'lake-home-'));
    const saved = process.env.DSH_HOME;
    process.env.DSH_HOME = home;
    try {
      const runtime = createLakeRuntime({ http, warn: () => {} });
      expect(runtime.face().root).toBe(join(home, 'invest', 'lake'));
      await runtime.stop();
    } finally {
      if (saved === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = saved;
      await rm(home, { recursive: true, force: true });
    }
  });
});

/** 一个只够跑通控制面的驱动：目录里有一个标的，取数返回一根 bar。 */
function fakeDriver() {
  const T = Date.UTC(2026, 9, 26);
  const driver = {
    id: 'fake', marketTypes: ['spot'], kinds: ['trade' as const],
    calendar: ALWAYS_OPEN_CALENDAR,
    limits: { weightPerMinute: 100, cost: () => 1 },
    listInstruments: async () => [{
      schemaVersion: 1 as const, venue: 'fake', marketType: 'spot',
      symbol: 'AAA', status: 'TRADING', listings: [{ validFrom: 0 }],
    }],
    fetchBars: async () => ({ records: [bar(T, 1, 1, 1, 1)] }),
    classifyError: () => ({ kind: 'fatal' as const }),
  };
  return { id: driver.id, marketTypes: driver.marketTypes, kinds: driver.kinds, bars: driver };
}

function fakeRes(): { statusCode: number; body: string; setHeader(): void; end(body?: string): void } {
  const res = {
    statusCode: 0, body: '',
    setHeader() {},
    end(body?: string) { res.body = body ?? ''; },
  };
  return res;
}

function fakeReq(method: string, url: string, body?: string): never {
  const listeners: Record<string, ((chunk?: unknown) => void)[]> = { data: [], end: [], error: [] };
  const value = {
    method,
    url,
    on(event: 'data' | 'end' | 'error', fn: (chunk?: unknown) => void) { (listeners[event] ??= []).push(fn); },
  };
  queueMicrotask(() => {
    if (body !== undefined) for (const fn of listeners.data ?? []) fn(body);
    for (const fn of listeners.end ?? []) fn();
  });
  return value as never;
}

describe('lake intent wiring', () => {
  it('运行时挂上 Intent 存储：POST static 落盘，GET intents 投影，tick 不抛', async () => {
    root = await mkdtemp(join(tmpdir(), 'lake-intent-wire-'));
    const T = Date.UTC(2026, 9, 26);
    const now = T + 3_600_000;
    const runtime = createLakeRuntime({
      root, http, warn: () => {}, drivers: [fakeDriver()], now: () => now,
    });
    await runtime.start();
    expect(runtime.deps()?.intents).toBeDefined();
    expect(runtime.deps()?.scheduler).toBeDefined();

    const res = fakeRes();
    const handled = await runtime.handle(fakeReq('POST', '/lake/downloads/static', JSON.stringify({
      venue: 'fake', marketType: 'spot',
      selector: { kind: 'list', symbols: ['AAA'] },
      kinds: ['trade'], tfs: ['5m'], from: T - 86_400_000, to: T,
    })), res as never, '/lake/downloads/static');
    expect(handled).toBe(true);
    expect(res.statusCode).toBe(202);
    const body = JSON.parse(res.body);
    expect(body.writerPid).toBe(process.pid);
    expect(body.readOnly).toBe(false);
    expect(body.intent.target).toEqual({ kind: 'range', from: T - 86_400_000, to: T });

    const list = fakeRes();
    await runtime.handle(fakeReq('GET', '/lake/intents'), list as never, '/lake/intents');
    expect(list.statusCode).toBe(200);
    const listed = JSON.parse(list.body);
    expect(listed.revision).toBe(1);
    expect(listed.intents).toHaveLength(1);
    expect(listed.intents[0].id).toBe(body.intent.id);

    await expect(runtime.tick()).resolves.toBeUndefined();
    await runtime.stop();
  });

  it('只读实例的 Intent 写接口 409 lake-read-only，读接口照常', async () => {
    root = await mkdtemp(join(tmpdir(), 'lake-intent-ro-'));
    const held = await acquireWriterLock(root);
    expect(held).toBeDefined();
    const runtime = createLakeRuntime({ root, http, warn: () => {} });
    await runtime.start();
    expect(runtime.status().readOnly).toBe(true);

    const res = fakeRes();
    await runtime.handle(fakeReq('POST', '/lake/subscriptions', JSON.stringify({
      venue: 'fake', marketType: 'spot',
      selector: { kind: 'list', symbols: ['AAA'] },
      kinds: ['trade'], tfs: ['5m'], from: 1,
    })), res as never, '/lake/subscriptions');
    expect(res.statusCode).toBe(409);
    expect(JSON.parse(res.body).code).toBe('lake-read-only');

    const list = fakeRes();
    await runtime.handle(fakeReq('GET', '/lake/intents'), list as never, '/lake/intents');
    expect(list.statusCode).toBe(200);
    expect(JSON.parse(list.body).readOnly).toBe(true);
    expect(JSON.parse(list.body).writerPid).toBeNull();

    await runtime.stop();
    await held?.release();
  });
});

describe('lake intent write gating', () => {
  it('start 之前的写接口 409（不先写盘再等锁）', async () => {
    root = await mkdtemp(join(tmpdir(), 'lake-intent-prelock-'));
    const runtime = createLakeRuntime({ root, http, warn: () => {} });
    // deps 在 start 之前就能拿到（缓存会打开），但写权限只看写锁。
    expect(runtime.deps()).toBeDefined();
    const res = fakeRes();
    await runtime.handle(fakeReq('POST', '/lake/downloads/static', JSON.stringify({
      venue: 'fake', marketType: 'spot',
      selector: { kind: 'list', symbols: ['AAA'] },
      kinds: ['trade'], tfs: ['5m'], from: 1, to: 2,
    })), res as never, '/lake/downloads/static');
    expect(res.statusCode).toBe(409);
    expect(JSON.parse(res.body).code).toBe('lake-read-only');
    expect((await readIntents(root)).intents).toHaveLength(0);
    await runtime.stop();
  });

  it('只读实例 tick 不写尝试/完成/tail', async () => {
    root = await mkdtemp(join(tmpdir(), 'lake-intent-readonly-'));
    const T = Date.UTC(2026, 9, 26);
    const now = T + 3_600_000;
    // 模拟另一个实例留下的 Intent：本实例只读，绝不能替它"补跑"任何东西。
    await createIntent(root, {
      venue: 'fake', marketType: 'spot',
      target: { kind: 'range', from: T - 86_400_000, to: T },
      selector: { kind: 'list', symbols: ['AAA'], frozen: true, resolvedAt: now },
      kinds: ['trade'], tfs: ['5m'],
    }, now);

    const held = await acquireWriterLock(root);
    expect(held).toBeDefined();
    const runtime = createLakeRuntime({
      root, http, warn: () => {}, drivers: [fakeDriver()], now: () => now,
    });
    await runtime.start();
    expect(runtime.status().readOnly).toBe(true);

    await runtime.tick();
    expect(await readAttempts(root)).toHaveLength(0);
    expect(Object.keys((await readCompletions(root)).items)).toHaveLength(0);
    expect(runtime.deps()?.cache.seriesCount()).toBe(0);

    await runtime.stop();
    await held?.release();
  });
});

describe('selector 解析走名录索引', () => {
  /*
   * `driver.bars.listInstruments()` 是网络请求（exchangeInfo / load_markets），而
   * follow 的 `all` / `rank` 每拍重解 selector。名录索引是慢变量，读它就不必每拍
   * 打一次上游。
   */
  it('索引里有的市场不再问上游，清单按名字稳定排序', async () => {
    root = await mkdtemp(join(tmpdir(), 'lake-wire-'));
    const listed = vi.fn(async () => [{
      schemaVersion: 1 as const, venue: 'fake', marketType: 'spot',
      symbol: 'ZZZ', status: 'TRADING', listings: [{ validFrom: 0 }],
    }]);
    const driver = {
      id: 'fake', marketTypes: ['spot'], kinds: ['trade' as const],
      calendar: ALWAYS_OPEN_CALENDAR,
      limits: { weightPerMinute: 100, cost: () => 1 },
      listInstruments: listed,
      fetchBars: async () => ({ records: [] }),
      classifyError: () => ({ kind: 'fatal' as const }),
    };
    const instrument = (symbol: string) => ({
      schemaVersion: 1 as const, venue: 'fake', marketType: 'spot',
      symbol, status: 'TRADING', listings: [{ validFrom: 0 }],
    });
    // 名录在 `_cache/lake.sqlite`：写好后关掉，运行时自己再开同一条连接。
    const seed = openLakeCache({ path: join(root, '_cache', 'lake.sqlite'), lakeRoot: root, now: () => 1, warn: () => {} });
    seed.replaceInstruments([instrument('BBB'), instrument('AAA')], 1);
    seed.close();
    const runtime = createLakeRuntime({ root, http, warn: () => {}, drivers: [{ id: driver.id, marketTypes: driver.marketTypes, kinds: driver.kinds, bars: driver }] });

    // 不 start：启动会触发后台名录刷新（那是另一条路径，这里只看 selector 解析）。
    const deps = runtime.deps();
    expect(deps).toBeDefined();
    const symbols = await deps!.resolveSeries({ venue: 'fake', marketType: 'spot', selector: { kind: 'all' } });
    expect(symbols).toEqual(['AAA', 'BBB']);
    expect(listed).not.toHaveBeenCalled();
    await runtime.stop();
  });

  it('目录的规范 ticker 不冒充湖的标的', async () => {
    root = await mkdtemp(join(tmpdir(), 'lake-wire-'));
    const driver = {
      id: 'fake', marketTypes: ['spot'], kinds: ['trade' as const],
      calendar: ALWAYS_OPEN_CALENDAR,
      limits: { weightPerMinute: 100, cost: () => 1 },
      listInstruments: async () => [],
      fetchBars: async () => ({ records: [] }),
      classifyError: () => ({ kind: 'fatal' as const }),
    };
    const instrument = (symbol: string) => ({
      schemaVersion: 1 as const, venue: 'fake', marketType: 'spot',
      symbol, status: 'TRADING', listings: [{ validFrom: 0 }],
    });
    const seed = openLakeCache({ path: join(root, '_cache', 'lake.sqlite'), lakeRoot: root, now: () => 1, warn: () => {} });
    seed.replaceInstruments([instrument('BTCUSDT')], 1);
    seed.close();
    const snapshot = {
      slot: 'fake:spot', generation: 1, asOf: 1, stale: false, rows: 1, digest: 'x',
      async *iterate() {
        yield [{ ticker: 'spot:BTC/USDT', market: 'spot', assetClass: 'crypto' as const }];
      },
    };
    const runtime = createLakeRuntime({
      root, http, warn: () => {},
      drivers: [{ id: driver.id, marketTypes: driver.marketTypes, kinds: driver.kinds, bars: driver }],
      catalog: () => ({ snapshotFor: () => snapshot }),
    });
    const deps = runtime.deps();
    expect(deps).toBeDefined();
    const symbols = await deps!.resolveSeries({ venue: 'fake', marketType: 'spot', selector: { kind: 'all' } });
    expect(symbols).toEqual(['BTCUSDT']);
    await runtime.stop();
  });
});
