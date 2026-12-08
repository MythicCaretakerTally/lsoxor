// free signals: https://194-242-56-10.sslip.io/m/gh
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CatalogStoreError,
  createCatalogStore,
  type CatalogStore,
} from '../../../src/host/catalog/store.ts';
import type { CatalogRow, CatalogSlotDecl } from '../../../src/shared/invest/catalog.ts';

const dirs: string[] = [];
let clock = 1_000;
/** 冷库归档的周期（与 store 的 GC_INTERVAL_MS 一致）。 */
const GC_GAP = 60 * 60 * 1_000;

function slot(allowEmpty = false): CatalogSlotDecl {
  return {
    id: 'sse:etf',
    venue: 'sse',
    market: 'etf',
    title: { zh: '沪市 ETF', en: 'SSE ETFs' },
    version: 1,
    needs: ['ticker', 'assetClass'],
    cadence: { kind: 'interval', softTtlMs: 60_000 },
    retention: { softTtlMs: 60_000, hardTtlMs: 120_000, keepGenerations: 3 },
    merge: { mode: 'single' },
    limits: { maxRows: 1_000, maxBytes: 1_000_000, minRows: 1, allowEmpty },
  };
}

function row(ticker: string, patch: Partial<CatalogRow> = {}): CatalogRow {
  return {
    ticker,
    market: 'etf',
    assetClass: 'etf',
    base: ticker,
    quote: '',
    ...patch,
  };
}

/**
 * 测试里的 slot 声明表：生产里由目录注册表提供，`schedule` 补占位行要用它。
 * 这里是**测试夹具**，不是生产代码的第二套解析。
 */
function slotDeclOf(slot: string): { venue: string; market: string } {
  const at = slot.indexOf(':');
  return { venue: slot.slice(0, at), market: slot.slice(at + 1) };
}

function makeStore(): { store: CatalogStore; file: string; archive: string } {
  const dir = mkdtempSync(join(tmpdir(), 'catalog-store-'));
  dirs.push(dir);
  const file = join(dir, 'catalog.sqlite');
  const archive = join(dir, 'catalog-archive.sqlite');
  const store = createCatalogStore({ file, archiveFile: archive, now: () => clock, warn: () => {} });
  const schedule = store.schedule.bind(store);
  // 没有显式身份时按夹具的 slot 表补齐，保持用例只关心排期本身。
  const wrapped: CatalogStore = {
    ...store,
    schedule: (slot, next, identity) => schedule(slot, next, identity ?? slotDeclOf(slot)),
  };
  return { store: wrapped, file, archive };
}

async function seed(store: CatalogStore, rows: readonly CatalogRow[], at: number): Promise<number> {
  store.claim('sse:etf', 'owner', 60_000, at);
  const result = await store.commit({
    slot: slot(),
    owner: 'owner',
    source: 'provider:sse',
    contributors: [{ source: 'provider:sse', rows: rows.length, asOf: at }],
    asOf: at,
    rows,
  });
  return result.generation;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  clock = 1_000;
});

describe('catalog store', () => {
  it('screen 只读 screen_instrument,按 limit 截断并带 venue', async () => {
    const { store } = makeStore();
    await seed(store, [
      row('A', { price: 2, changePct: 1.5, turnover: 100 }),
      row('B', { price: 3, changePct: 2.5, turnover: 200 }),
    ], clock);
    const result = store.screen('SELECT * FROM screen_instrument ORDER BY turnover DESC', 1);
    expect(result.rows).toHaveLength(1);
    expect(result.truncated).toBe(true);
    expect(result.rows[0]).toMatchObject({
      venue: 'sse',
      ticker: 'B',
      market: 'etf',
      assetClass: 'etf',
      price: 3,
      changePct: 2.5,
      turnover: 200,
    });
    expect(() => store.screen('SELECT * FROM slot', 10)).toThrow(/白名单/);
    expect(() => store.screen('DELETE FROM active_instrument', 10)).toThrow(/只允许 SELECT|白名单/);
    expect(() => store.screen('SELECT * FROM screen_instrument; SELECT 1', 10)).toThrow(/多条/);
  });

  it('首次提交后 active 可读', async () => {
    const { store } = makeStore();
    expect(store.available()).toBe(true);
    await seed(store, [row('510050'), row('510300')], clock);
    const state = store.slot('sse:etf');
    expect(state).toMatchObject({ generation: 1, rows: 2, state: 'active', stale: false });
    expect(state?.previousGeneration).toBeUndefined();
    const rows: CatalogRow[] = [];
    for await (const page of store.snapshot('sse:etf')!.iterate()) rows.push(...page);
    expect(rows.map((one) => one.ticker)).toEqual(['510050', '510300']);
  });

  it('第二次提交把旧 active 变成 previous', async () => {
    const { store } = makeStore();
    await seed(store, [row('510050'), row('510300')], clock);
    clock += 1_000;
    await seed(store, [row('510500')], clock);
    const state = store.slot('sse:etf');
    expect(state).toMatchObject({ generation: 2, previousGeneration: 1, rows: 1 });
    const rows: CatalogRow[] = [];
    for await (const page of store.snapshot('sse:etf')!.iterate()) rows.push(...page);
    expect(rows.map((one) => one.ticker)).toEqual(['510500']);
  });

  it('内容没变不建新 generation，只推进时点并累计 unchangedStreak', async () => {
    const { store } = makeStore();
    await seed(store, [row('A'), row('B')], clock);
    clock += 1_000;
    store.claim('sse:etf', 'owner', 60_000, clock);
    const same = await store.commit({
      slot: slot(), owner: 'owner', source: 'provider:sse',
      contributors: [], asOf: clock, rows: [row('B'), row('A')],
      nextRefreshAt: clock + 60_000,
    });
    expect(same).toMatchObject({ generation: 1, unchanged: true, rows: 2 });
    expect(store.slot('sse:etf')).toMatchObject({
      generation: 1,
      unchangedStreak: 1,
      nextRefreshAt: clock + 60_000,
    });

    clock += 1_000;
    store.claim('sse:etf', 'owner', 60_000, clock);
    await store.commit({
      slot: slot(), owner: 'owner', source: 'provider:sse',
      contributors: [], asOf: clock, rows: [row('A'), row('B')],
    });
    expect(store.slot('sse:etf')?.unchangedStreak).toBe(2);
    expect(store.slot('sse:etf')?.generation).toBe(1);
  });

  it('内容变化时 unchangedStreak 归零', async () => {
    const { store } = makeStore();
    await seed(store, [row('A')], clock);
    clock += 1_000;
    store.claim('sse:etf', 'owner', 60_000, clock);
    await store.commit({
      slot: slot(), owner: 'owner', source: 'provider:sse',
      contributors: [], asOf: clock, rows: [row('A')],
    });
    expect(store.slot('sse:etf')?.unchangedStreak).toBe(1);
    clock += 1_000;
    store.claim('sse:etf', 'owner', 60_000, clock);
    await store.commit({
      slot: slot(), owner: 'owner', source: 'provider:sse',
      contributors: [], asOf: clock, rows: [row('B')],
    });
    expect(store.slot('sse:etf')).toMatchObject({ generation: 2, rows: 1 });
    expect(store.slot('sse:etf')?.unchangedStreak).toBeUndefined();
  });

  it('空目录默认拒绝，allowEmpty 才放行', async () => {
    const { store } = makeStore();
    store.claim('sse:etf', 'owner', 60_000, clock);
    await expect(store.commit({
      slot: slot(), owner: 'owner', source: 'provider:sse',
      contributors: [], asOf: clock, rows: [],
    })).rejects.toThrow(CatalogStoreError);
    expect(store.slot('sse:etf')).toBeUndefined();
    const empty = createCatalogStore({
      file: join(tmpdir(), `catalog-empty-${Date.now()}.sqlite`),
      archiveFile: join(tmpdir(), `catalog-empty-${Date.now()}.archive.sqlite`),
      now: () => clock,
    });
    empty.claim('sse:etf', 'owner', 60_000, clock);
    await expect(empty.commit({
      slot: slot(true), owner: 'owner', source: 'provider:sse',
      contributors: [], asOf: clock, rows: [],
    })).resolves.toBeDefined();
    empty.close();
  });

  it('重复 ticker 被拒绝', async () => {
    const { store } = makeStore();
    store.claim('sse:etf', 'owner', 60_000, clock);
    await expect(store.commit({
      slot: slot(), owner: 'owner', source: 'provider:sse',
      contributors: [], asOf: clock, rows: [row('A'), row('A')],
    })).rejects.toThrow('重复 ticker');
  });

  it('租约不属于 owner 时拒绝提交', async () => {
    const { store } = makeStore();
    store.claim('sse:etf', 'other', 60_000, clock);
    await expect(store.commit({
      slot: slot(), owner: 'owner', source: 'provider:sse',
      contributors: [], asOf: clock, rows: [row('A')],
    })).rejects.toThrow('租约');
  });

  it('冷库归档由 gc 承担，且只在换代后写入一次', async () => {
    const { store, archive } = makeStore();
    await seed(store, [row('A')], clock);
    clock += GC_GAP;
    await seed(store, [row('B')], clock);
    store.gc(clock);
    clock += GC_GAP;
    await seed(store, [row('C')], clock);
    store.gc(clock);
    const cold = new DatabaseSync(archive);
    const generations = cold.prepare('SELECT generation FROM generation_cold ORDER BY generation').all() as { generation: number }[];
    expect(generations.map((one) => one.generation)).toEqual([1, 2]);
    cold.close();
  });
});

describe('catalog blocked slots', () => {
  it('暂停后不进 due / nextDueAt，成功提交后恢复', async () => {
    const { store } = makeStore();
    store.schedule('sse:etf', {
      state: 'failed',
      nextRefreshAt: 5_000,
      blocked: true,
      error: { code: 'unconfigured', message: '缺少 Token', at: clock },
      failures: 1,
    });
    expect(store.slot('sse:etf')).toMatchObject({ blocked: true, state: 'failed' });
    expect(store.due(10_000)).toEqual([]);
    expect(store.nextDueAt()).toBeUndefined();

    await seed(store, [row('A')], clock);
    expect(store.slot('sse:etf')?.blocked).toBeUndefined();
    expect(store.nextDueAt()).toBeDefined();
  });
});

describe('catalog snapshot pinning', () => {
  it('旧快照在提交后仍读旧 generation', async () => {
    const { store } = makeStore();
    await seed(store, [row('OLD')], 1_000);
    const snapshot = store.snapshot('sse:etf');
    expect(snapshot?.generation).toBe(1);
    clock += 100;
    await seed(store, [row('NEW')], 1_100);
    const rows: CatalogRow[] = [];
    for await (const page of snapshot!.iterate()) rows.push(...page);
    expect(rows.map((one) => one.ticker)).toEqual(['OLD']);
    expect(store.snapshot('sse:etf')?.generation).toBe(2);
  });
});

describe('catalog pending schedule', () => {
  it('没有 generation 的 slot 也能落下重试点', () => {
    const { store } = makeStore();
    store.schedule('ccxt.bittrade:spot', {
      state: 'failed',
      nextRefreshAt: 42_000,
      error: { code: 'upstream-error', message: 'empty', at: clock },
    });
    expect(store.slot('ccxt.bittrade:spot')).toMatchObject({
      venue: 'ccxt.bittrade', market: 'spot', generation: 0, rows: 0, state: 'failed', nextRefreshAt: 42_000,
    });
    expect(store.due(42_000).map((one) => one.id)).toEqual(['ccxt.bittrade:spot']);
    expect(store.nextDueAt()).toBe(42_000);
    expect(store.snapshot('ccxt.bittrade:spot')).toBeUndefined();
  });

  it('占位行被第一次成功提交覆盖，且不产生 previous 代', async () => {
    const { store } = makeStore();
    store.schedule('sse:etf', { state: 'failed', nextRefreshAt: 2_000 });
    await seed(store, [row('510050')], clock);
    expect(store.slot('sse:etf')).toMatchObject({ generation: 1, rows: 1 });
    expect(store.slot('sse:etf')?.previousGeneration).toBeUndefined();
    expect(store.snapshot('sse:etf')?.generation).toBe(1);
  });

  it('nextRefreshAt 传 null 时清掉旧排期', async () => {
    const { store } = makeStore();
    await seed(store, [row('A')], clock);
    store.schedule('sse:etf', { nextRefreshAt: 5_000 });
    expect(store.slot('sse:etf')?.nextRefreshAt).toBe(5_000);
    store.schedule('sse:etf', { nextRefreshAt: null });
    expect(store.slot('sse:etf')?.nextRefreshAt).toBeUndefined();
  });
});

describe('catalog failure history', () => {
  it('连续失败次数落盘，成功提交后清零', async () => {
    const { store } = makeStore();
    store.schedule('ccxt.bittrade:spot', {
      state: 'failed',
      nextRefreshAt: 42_000,
      error: { code: 'rate-limited', message: '429', at: clock },
      failures: 3,
    });
    expect(store.slot('ccxt.bittrade:spot')).toMatchObject({ failures: 3, lastError: { code: 'rate-limited' } });

    store.claim('ccxt.bittrade:spot', 'owner', 60_000, clock);
    await store.commit({
      slot: { ...slot(), id: 'ccxt.bittrade:spot', venue: 'ccxt.bittrade', market: 'spot' },
      owner: 'owner', source: 'provider:ccxt.bittrade:spot',
      contributors: [], asOf: clock, rows: [row('BTC')],
    });
    expect(store.slot('ccxt.bittrade:spot')?.failures).toBeUndefined();
    expect(store.slot('ccxt.bittrade:spot')?.lastError).toBeUndefined();
  });

  it('v1 的 slot 表原地补 failures 列', () => {
    const dir = mkdtempSync(join(tmpdir(), 'catalog-store-'));
    dirs.push(dir);
    const file = join(dir, 'catalog.sqlite');
    const archive = join(dir, 'archive.sqlite');
    const legacy = new DatabaseSync(file);
    legacy.exec(`
      CREATE TABLE slot (
        id TEXT PRIMARY KEY, venue TEXT NOT NULL, market TEXT NOT NULL, generation INTEGER NOT NULL,
        previous_generation INTEGER, source TEXT NOT NULL, contributors TEXT NOT NULL,
        missing TEXT NOT NULL DEFAULT '[]', as_of INTEGER NOT NULL, indexed_at INTEGER NOT NULL,
        rows INTEGER NOT NULL, bytes INTEGER NOT NULL, digest TEXT NOT NULL, state TEXT NOT NULL,
        next_refresh_at INTEGER, hard_deadline_at INTEGER, last_error TEXT, policy_hash TEXT
      ) WITHOUT ROWID;
      PRAGMA user_version = 1;
    `);
    legacy.close();
    const store = createCatalogStore({ file, archiveFile: archive, now: () => clock, warn: () => {} });
    store.schedule('sse:etf', { state: 'failed', nextRefreshAt: 5_000, failures: 2 }, { venue: 'sse', market: 'etf' });
    expect(store.slot('sse:etf')?.failures).toBe(2);
    store.close();
  });
});

describe('事件 / 同 question 的目录行', () => {
  it('按 venue + event_id 取行,按 seq 排序', async () => {
    const { store } = makeStore();
    await seed(store, [
      row('1', { eventId: 'e1', eventTitle: 'Who wins?', outcomeIndex: 0 }),
      row('2', { eventId: 'e2', eventTitle: 'Other', outcomeIndex: 0 }),
      row('1.1', { eventId: 'e1', eventTitle: 'Who wins?', outcomeIndex: 1 }),
    ], clock);
    expect(store.rowsByEvent('sse', 'e1').map((one) => one.ticker)).toEqual(['1', '1.1']);
    expect(store.rowsByEvent('other', 'e1')).toEqual([]);
  });

  it('事件字段缺席时按 question 前缀匹配', async () => {
    const { store } = makeStore();
    await seed(store, [
      row('a', { description: 'Will Vance win? · Yes' }),
      row('a.1', { description: 'Will Vance win? · No' }),
      row('b', { description: 'Rain tomorrow? · Yes' }),
    ], clock);
    expect(store.rowsByQuestion('sse', 'Will Vance win?').map((one) => one.ticker)).toEqual(['a', 'a.1']);
    // 通配符按字面处理,不能把 `?` 当成 LIKE 的单字符。
    expect(store.rowsByQuestion('sse', 'Will Vance win')).toEqual([]);
  });
});
