import { mkdtempSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createCatalogStore, type CatalogStore } from '../../../src/host/catalog/store.ts';
import type { CatalogRow, CatalogSlotDecl } from '../../../src/shared/invest/catalog.ts';

const dirs: string[] = [];
const clock = 1_000;

function slot(id = 'sse:etf', venue = 'sse', market = 'etf'): CatalogSlotDecl {
  return {
    id, venue, market,
    title: { zh: id, en: id }, version: 1,
    needs: ['ticker', 'assetClass'],
    cadence: { kind: 'interval', softTtlMs: 1 },
    retention: { softTtlMs: 1, hardTtlMs: 1_000_000, keepGenerations: 3 },
    merge: { mode: 'single' },
    limits: { maxRows: 1_000, maxBytes: 1_000_000, minRows: 1 },
  };
}

function row(ticker: string, patch: Partial<CatalogRow> = {}): CatalogRow {
  return { ticker, market: 'etf', assetClass: 'etf', base: ticker, quote: '', ...patch };
}

function makeStore(): CatalogStore {
  const dir = mkdtempSync(join(tmpdir(), 'catalog-search-'));
  dirs.push(dir);
  return createCatalogStore({
    file: join(dir, 'catalog.sqlite'),
    archiveFile: join(dir, 'catalog-archive.sqlite'),
    now: () => clock,
    warn: () => {},
  });
}

async function put(store: CatalogStore, decl: CatalogSlotDecl, rows: readonly CatalogRow[]): Promise<void> {
  store.claim(decl.id, 'owner', 60_000, clock);
  await store.commit({
    slot: decl, owner: 'owner', source: `provider:${decl.venue}`,
    contributors: [], asOf: clock, rows,
  });
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('catalog search', () => {
  it('搜索 + 游标翻页不重复', async () => {
    const store = makeStore();
    await put(store, slot(), [row('BTCUSDT', { base: 'BTC' }), row('ETHUSDT', { base: 'ETH' }), row('BTCUSDC', { base: 'BTC' })]);
    const first = store.search({ q: 'BTC', limit: 1 });
    expect(first.rows).toHaveLength(1);
    expect(first.total).toBe(2);
    expect(first.nextCursor).toBeDefined();
    const second = store.search({ q: 'BTC', limit: 1, cursor: first.nextCursor });
    expect(second.rows[0]?.ticker).not.toBe(first.rows[0]?.ticker);
    expect(second.nextCursor).toBeDefined();
    const third = store.search({ q: 'BTC', limit: 1, cursor: second.nextCursor });
    expect(third.rows).toHaveLength(0);
  });

  it('空查询按市值降级链排序：市值 → 成交额 → 价格 → 代码', async () => {
    const store = makeStore();
    await put(store, slot(), [
      row('000006'),
      row('000005', { price: 100 }),
      row('000004', { turnover: 5e8 }),
      row('000003', { marketCap: 1e12 }),
      row('000002', { marketCap: 9e12 }),
    ]);
    expect(store.search({ q: '' }).rows.map((one) => one.ticker))
      .toEqual(['000002', '000003', '000004', '000005', '000006']);
    expect(store.get({ venue: 'sse', ticker: '000002' })?.row.marketCap).toBe(9e12);
  });

  it('空查询的复合游标不重不漏', async () => {
    const store = makeStore();
    await put(store, slot(), [
      row('000005'),
      row('000004', { price: 100 }),
      row('000003', { turnover: 5e8 }),
      row('000002', { marketCap: 9e12 }),
      row('000001', { marketCap: 1e12 }),
    ]);
    const first = store.search({ q: '', limit: 2 });
    expect(first.rows.map((one) => one.ticker)).toEqual(['000002', '000001']);
    const second = store.search({ q: '', limit: 2, cursor: first.nextCursor });
    expect(second.rows.map((one) => one.ticker)).toEqual(['000003', '000004']);
    const third = store.search({ q: '', limit: 2, cursor: second.nextCursor });
    expect(third.rows.map((one) => one.ticker)).toEqual(['000005']);
    expect(third.nextCursor).toBeUndefined();
  });

  it('get 按 venue/ticker 精确命中', async () => {
    const store = makeStore();
    await put(store, slot(), [row('510050', { name: '50ETF' })]);
    expect(store.get({ venue: 'sse', ticker: '510050' })?.row.name).toBe('50ETF');
    expect(store.get({ venue: 'sse', ticker: 'NOPE' })).toBeUndefined();
  });

  it('iterate 按 status 过滤', async () => {
    const store = makeStore();
    await put(store, slot(), [
      row('A', { status: 'trading' }),
      row('B', { status: 'halted' }),
    ]);
    const rows: CatalogRow[] = [];
    for await (const page of store.iterate('sse:etf', { status: 'trading' })) rows.push(...page);
    expect(rows.map((one) => one.ticker)).toEqual(['A']);
  });

  it('事件标题进搜索匹配列', async () => {
    const store = makeStore();
    await put(store, slot('polymarket:prediction', 'polymarket', 'prediction'), [
      row('1', { eventId: 'e1', eventTitle: 'Next Prime Minister of Sweden', outcomeIndex: 0 }),
      row('2', { eventTitle: 'Will it rain?' }),
    ]);
    const hit = store.search({ q: 'prime minister' });
    expect(hit.rows.map((one) => one.ticker)).toEqual(['1']);
    expect(hit.total).toBe(1);
  });

  it('market 过滤只回本市场的行，分页与计数用同一组过滤', async () => {
    const store = makeStore();
    await put(store, slot('binance:spot', 'binance', 'spot'), [row('BTC/USDT', { market: 'spot', base: 'BTC' })]);
    await put(store, slot('binance:linear-usdt', 'binance', 'linear-usdt'), [row('BTC/USDT:USDT', { market: 'linear-usdt', base: 'BTC' })]);
    const perp = store.search({ q: '', venues: ['binance'], market: 'linear-usdt' });
    expect(perp.rows.map((one) => one.ticker)).toEqual(['BTC/USDT:USDT']);
    expect(perp.total).toBe(1);
    const fts = store.search({ q: 'BTC', venues: ['binance'], market: 'linear-usdt', limit: 10 });
    expect(fts.rows.map((one) => one.ticker)).toEqual(['BTC/USDT:USDT']);
    expect(fts.total).toBe(1);
  });

  it('stale slot 出现在 staleSlots', async () => {
    const store = makeStore();
    await put(store, slot(), [row('A')]);
    store.schedule('sse:etf', { state: 'stale' });
    expect(store.search({ q: '' }).staleSlots).toEqual(['sse:etf']);
  });
});

describe('catalog search: FTS', () => {
  it('3 个字符以上是子串匹配:pepe 命中 1000PEPEUSDT', async () => {
    const store = makeStore();
    await put(store, slot(), [row('1000PEPEUSDT', { base: '1000PEPE' }), row('ETHUSDT', { base: 'ETH' })]);
    const hit = store.search({ q: 'pepe' });
    expect(hit.rows.map((one) => one.ticker)).toEqual(['1000PEPEUSDT']);
    expect(hit.total).toBe(1);
  });

  it('短语查询仍然命中整句(事件标题)', async () => {
    const store = makeStore();
    await put(store, slot('polymarket:prediction', 'polymarket', 'prediction'), [
      row('1', { eventId: 'e1', eventTitle: 'Next Prime Minister of Sweden' }),
      row('2', { eventTitle: 'Another thing' }),
    ]);
    expect(store.search({ q: 'prime minister' }).rows.map((one) => one.ticker)).toEqual(['1']);
  });

  it('短查询退回 LIKE,匹配行为不变', async () => {
    const store = makeStore();
    await put(store, slot(), [row('BTCUSDT', { base: 'BTC' })]);
    expect(store.search({ q: 'BT' }).rows.map((one) => one.ticker)).toEqual(['BTCUSDT']);
  });

  it('FTS 语法字符不会让查询报错', async () => {
    const store = makeStore();
    await put(store, slot(), [row('BTC*USDT', { base: 'BTC' })]);
    for (const q of ['btc*', 'btc-du', 'btc"x', 'btc (', 'btc]']) {
      expect(() => store.search({ q })).not.toThrow();
    }
  });

  it('v2 的库打开时回填索引(目录不丢)', async () => {
    const store = makeStore();
    await put(store, slot(), [row('1000PEPEUSDT', { base: '1000PEPE' })]);
    store.close();
    // 模拟升级前的库:索引表不存在,user_version = 2。
    const file = join(dirs[dirs.length - 1]!, 'catalog.sqlite');
    const raw = new DatabaseSync(file);
    raw.exec('DROP TABLE instrument_fts');
    raw.exec('PRAGMA user_version = 2');
    raw.close();
    const reopened = createCatalogStore({
      file,
      archiveFile: join(dirs[dirs.length - 1]!, 'catalog-archive.sqlite'),
      now: () => clock,
      warn: () => {},
    });
    expect(reopened.search({ q: 'pepe' }).rows.map((one) => one.ticker)).toEqual(['1000PEPEUSDT']);
    reopened.close();
  });
});
