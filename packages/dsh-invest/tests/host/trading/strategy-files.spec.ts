// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFileStore, type FileStore } from '../../../src/host/trading/file-store.ts';
import { handleTradingRoute } from '../../../src/host/trading/routes.ts';
import { createTradingRuntime, type TradingRuntime } from '../../../src/host/trading/runtime.ts';
import { createTestRuntime } from './test-runtime.ts';
import { listStrategyFiles } from '../../../src/host/trading/strategy-files.ts';
import { DEFAULT_RISK_LIMITS, parseAccount, parseStrategy, type Strategy } from '../../../src/shared/trading/index.ts';

let root = '';
let runtime: TradingRuntime;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-invest-strategy-files-'));
  runtime = createTestRuntime({ root, now: () => 1000 });
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/** 建一个策略;`ensureStrategyDocument` 会写一份默认 strategy.md。 */
async function seedStrategy(): Promise<void> {
  const account = parseAccount({
    id: 'a1', label: 'a1', executorId: 'paper', mode: 'paper', balance: 1000,
    limits: { ...DEFAULT_RISK_LIMITS, maxOrderNotional: 100000, maxDailyNotional: 100000, maxPositionNotional: 100000, symbolAllowlist: [{ venue: 'binance', ticker: 'BTC/USDT' }] },
  });
  if (!account.ok) throw new Error(account.message);
  await runtime.accounts.create(account.value, 0);
  const strategy = parseStrategy({ id: 'pf1', name: 'Main', slug: 'main' });
  if (!strategy.ok) throw new Error(strategy.message);
  await runtime.createStrategy(strategy.value, 0);
}

const strategy: Strategy = { id: 'pf1', slug: 'main', name: 'Main', createdAt: 1, updatedAt: 1 };

/** 只实现 listStrategyFiles 用到的两个方法。 */
function storeStub(overrides: Partial<FileStore>): FileStore {
  return {
    async dirs() { return []; },
    async stat() { return { size: 0, mtimeMs: 0 }; },
    ...overrides,
  } as unknown as FileStore;
}

/** 包一层计数:缓存命中时真实磁盘调用不该再涨。 */
function countingStore(inner: FileStore): { store: FileStore; calls: { dirs: number; stat: number } } {
  const calls = { dirs: 0, stat: 0 };
  return {
    calls,
    store: {
      ...inner,
      async dirs(rel: string) {
        calls.dirs += 1;
        return inner.dirs(rel);
      },
      async stat(rel: string) {
        calls.stat += 1;
        return inner.stat(rel);
      },
    } as FileStore,
  };
}

describe('listStrategyFiles', () => {
  it('lists sessions/ (with a executorSession count and real mtime) and strategy.md bytes', async () => {
    await seedStrategy();
    const executorSessions = join(root, 'strategies', 'main', 'sessions');
    await mkdir(join(executorSessions, 'r1'), { recursive: true });
    await mkdir(join(executorSessions, 'r2'), { recursive: true });
    const when = new Date('2026-10-19T08:02:11Z');
    await utimes(join(executorSessions, 'r1'), when, when);
    await utimes(join(executorSessions, 'r2'), when, when);

    const files = await runtime.listStrategyFiles('pf1');
    expect(files.path).toBe('strategies/main');
    const directory = files.files.find((entry) => entry.name === 'sessions/');
    expect(directory).toMatchObject({ kind: 'directory', size: 0, entries: 2 });
    // mtime 是真实 stat 出来的:不是 0,也不是创建时的时间。
    expect(directory?.updatedAt).toBe(when.getTime());

    const document = files.files.find((entry) => entry.name === 'strategy.md');
    expect(document?.kind).toBe('file');
    expect(document?.size).toBeGreaterThan(0);
    expect(document?.updatedAt).toBeGreaterThan(0);
  });

  it('shows an empty sessions/ directory and omits a missing strategy.md', async () => {
    await seedStrategy();
    // 删掉 ensure 写下的正文:目录里就只剩一个空的 sessions/。
    await rm(join(root, 'strategies', 'main', 'strategy.md'));

    const files = await runtime.listStrategyFiles('pf1');
    expect(files.files).toHaveLength(1);
    expect(files.files[0]).toMatchObject({ name: 'sessions/', kind: 'directory', entries: 0, updatedAt: 0 });
  });

  it('drops a single executorSession whose stat fails but keeps the rest of the listing', async () => {
    const gone = Object.assign(new Error('gone'), { code: 'ENOENT' });
    const files = await listStrategyFiles(storeStub({
      async dirs() { return ['gone', 'kept']; },
      async stat(rel) {
        if (rel.endsWith('/gone')) throw gone;
        return { size: 0, mtimeMs: 123 };
      },
    }), strategy);
    // 计数仍是磁盘上的两个目录(清单没变),Updated 取存活那一项的 mtime。
    expect(files.files[0]).toMatchObject({ name: 'sessions/', entries: 2, updatedAt: 123 });
  });

  it('does not disguise a program error as an empty directory', async () => {
    await expect(listStrategyFiles(storeStub({
      async dirs() { throw new TypeError('bug'); },
    }), strategy)).rejects.toThrow('bug');
    await expect(listStrategyFiles(storeStub({
      async stat() { throw new TypeError('bug'); },
    }), strategy)).rejects.toThrow('bug');
    // 目录本身列得出来、某一项 stat 抛的是程序错误(不是 ENOENT):照抛。
    await expect(listStrategyFiles(storeStub({
      async dirs(rel) { return rel.endsWith('/sessions') ? ['r1'] : []; },
      async stat() { throw new TypeError('bug'); },
    }), strategy)).rejects.toThrow('bug');
  });

  it('reuses the listing within the TTL instead of re-reading the directory', async () => {
    const { store, calls } = countingStore(createFileStore({ root }));
    await mkdir(join(root, 'strategies', 'main', 'sessions', 'r1'), { recursive: true });

    const first = await listStrategyFiles(store, strategy);
    const afterFirst = { ...calls };
    expect(afterFirst.dirs).toBeGreaterThan(0);
    expect(afterFirst.stat).toBeGreaterThan(0);

    const second = await listStrategyFiles(store, strategy);
    expect(second).toEqual(first);
    // 命中缓存后没有再碰 readdir/stat。
    expect(calls).toEqual(afterFirst);
  });

  it('refreshes the listing after the TTL so a new executorSession directory appears', async () => {
    const store = createFileStore({ root });
    const sessions = join(root, 'strategies', 'main', 'sessions');
    await mkdir(join(sessions, 'r1'), { recursive: true });

    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
      expect((await listStrategyFiles(store, strategy)).files[0]?.entries).toBe(1);

      await mkdir(join(sessions, 'r2'), { recursive: true });
      // TTL 内仍命中旧清单。
      expect((await listStrategyFiles(store, strategy)).files[0]?.entries).toBe(1);

      vi.setSystemTime(new Date('2026-01-01T00:00:05.001Z'));
      expect((await listStrategyFiles(store, strategy)).files[0]?.entries).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('refreshes after the TTL when a strategy file disappears', async () => {
    const store = createFileStore({ root });
    const document = join(root, 'strategies', 'main', 'strategy.md');
    await mkdir(join(root, 'strategies', 'main'), { recursive: true });
    await writeFile(document, '# doc\n');

    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
      expect((await listStrategyFiles(store, strategy)).files.map((entry) => entry.name)).toContain('strategy.md');

      await rm(document);
      // TTL 内是最后一次成功清单的副本。
      expect((await listStrategyFiles(store, strategy)).files.map((entry) => entry.name)).toContain('strategy.md');

      vi.setSystemTime(new Date('2026-01-01T00:00:05.001Z'));
      expect((await listStrategyFiles(store, strategy)).files.map((entry) => entry.name)).not.toContain('strategy.md');
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not keep a failed listing in the cache', async () => {
    const inner = createFileStore({ root });
    let broken = true;
    const flaky = {
      ...inner,
      async dirs(rel: string) {
        if (broken) throw new TypeError('bug');
        return inner.dirs(rel);
      },
    } as FileStore;

    await expect(listStrategyFiles(flaky, strategy)).rejects.toThrow('bug');
    broken = false;
    await expect(listStrategyFiles(flaky, strategy)).resolves.toMatchObject({ path: 'strategies/main' });
  });

  it('rejects an unknown strategy instead of inventing an empty listing', async () => {
    await expect(runtime.listStrategyFiles('missing')).rejects.toThrow('strategy-not-found');
  });
});

interface CallResult {
  readonly status: number;
  readonly body: any;
}

/** 直接调路由器,省掉真 HTTP 服务器。 */
async function call(route: string, method = 'GET'): Promise<CallResult> {
  const req = { method, url: route };
  let text = '';
  const res = {
    statusCode: 0,
    setHeader() { /* no headers under test */ },
    end(body?: string) { text = body ?? ''; },
  };
  await handleTradingRoute(req as never, res as never, route, runtime, {});
  return { status: res.statusCode, body: text === '' ? undefined : JSON.parse(text) };
}

describe('strategies/:id/files route', () => {
  it('serves the real listing and refuses non-GET methods', async () => {
    await seedStrategy();
    const result = await call('/trading/strategies/pf1/files');
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ path: 'strategies/main' });
    expect(result.body.files.map((entry: { name: string }) => entry.name)).toEqual(['sessions/', 'strategy.md']);
    const write = await call('/trading/strategies/pf1/files', 'POST');
    expect(write.status).toBe(405);
  });

  it('serves signal.pine and says configured:false when there is none', async () => {
    await seedStrategy();
    const empty = await call('/trading/strategies/pf1/signal');
    expect(empty.status).toBe(200);
    expect(empty.body).toEqual({ configured: false });

    await runtime.writeSignalScript('pf1', {
      script: 'plot(close > open ? 1 : 0, title="signal")',
      timeframe: '5m',
    });
    const ready = await call('/trading/strategies/pf1/signal');
    expect(ready.status).toBe(200);
    expect(ready.body.configured).toBe(true);
    expect(ready.body.path).toBe('strategies/main/signal.pine');
    expect(ready.body.script).toContain('plot(close > open');
    expect(ready.body.config).toEqual({ timeframe: '5m', plot: 'signal' });

    const write = await call('/trading/strategies/pf1/signal', 'POST');
    expect(write.status).toBe(405);
  });

  it('still degrades a broken signal.json to defaults', async () => {
    await seedStrategy();
    await runtime.writeSignalScript('pf1', { script: 'plot(close, title="signal")\n', timeframe: '5m' });
    await writeFile(join(root, 'strategies', 'main', 'signal.json'), '{not json');

    const result = await call('/trading/strategies/pf1/signal');
    expect(result.status).toBe(200);
    expect(result.body.config).toEqual({ timeframe: '1m', plot: 'signal' });
    expect(result.body.script).toContain('plot(close');
  });
});
