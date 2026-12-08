// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createCatalogStore } from '../../../src/host/catalog/store.ts';
import type { CatalogRow, CatalogSlotDecl } from '../../../src/shared/invest/catalog.ts';

const N = process.env.CATALOG_PERF === '1' ? 100_000 : 10_000;
const dir = mkdtempSync(join(tmpdir(), 'catalog-perf-'));

function slot(): CatalogSlotDecl {
  return {
    id: 'perf:etf', venue: 'perf', market: 'etf',
    title: { zh: 'x', en: 'x' }, version: 1, needs: ['ticker', 'assetClass'],
    cadence: { kind: 'interval', softTtlMs: 1 },
    retention: { softTtlMs: 1, hardTtlMs: 10_000, keepGenerations: 3 },
    merge: { mode: 'single' },
    limits: { maxRows: 1_000_000, maxBytes: 256 * 1024 * 1024, minRows: 1 },
  };
}

function row(index: number): CatalogRow {
  const ticker = `T${String(index).padStart(6, '0')}`;
  return { ticker, market: 'etf', assetClass: 'etf', base: ticker.slice(0, 4), quote: '' };
}

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('catalog performance', () => {
  it(`${N} 行提交、搜索与翻页`, async () => {
    const store = createCatalogStore({
      file: join(dir, 'catalog.sqlite'),
      archiveFile: join(dir, 'archive.sqlite'),
      now: () => 1_000,
      warn: () => {},
    });
    const started = performance.now();
    store.claim('perf:etf', 'owner', 60_000, 1_000);
    await store.commit({
      slot: slot(), owner: 'owner', source: 'provider:perf',
      contributors: [], asOf: 1_000,
      rows: Array.from({ length: N }, (_, index) => row(index)),
    });
    expect(performance.now() - started).toBeLessThan(30_000);

    const samples: number[] = [];
    for (let i = 0; i < 20; i += 1) {
      const at = performance.now();
      const page = store.search({ q: 'T0001', limit: 2000 });
      samples.push(performance.now() - at);
      expect(page.rows.length).toBeGreaterThan(0);
    }
    samples.sort((left, right) => left - right);
    expect(samples[Math.floor(samples.length * 0.95)]).toBeLessThan(100);

    const first = store.search({ q: '', limit: 1000 });
    const second = store.search({ q: '', limit: 1000, cursor: first.nextCursor });
    const firstKeys = new Set(first.rows.map((one) => one.ticker));
    expect(second.rows.some((one) => firstKeys.has(one.ticker))).toBe(false);
    store.close();
  }, 60_000);
});
