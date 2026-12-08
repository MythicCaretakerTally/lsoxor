// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createCatalogStore, type CatalogStore } from '../../../src/host/catalog/store.ts';
import type { CatalogRow, CatalogSlotDecl } from '../../../src/shared/invest/catalog.ts';

const dirs: string[] = [];
let clock = 1_000;

function slot(): CatalogSlotDecl {
  return {
    id: 'sse:etf', venue: 'sse', market: 'etf',
    title: { zh: 'x', en: 'x' }, version: 1,
    needs: ['ticker'], cadence: { kind: 'interval', softTtlMs: 1_000 },
    retention: { softTtlMs: 1_000, hardTtlMs: 10_000, keepGenerations: 3 },
    merge: { mode: 'single' }, limits: { maxRows: 100, maxBytes: 100_000, minRows: 1 },
  };
}

function row(ticker: string): CatalogRow {
  return { ticker, market: 'etf', assetClass: 'etf', base: ticker, quote: '' };
}

function make(): { a: CatalogStore; b: CatalogStore; file: string; archive: string } {
  const dir = mkdtempSync(join(tmpdir(), 'catalog-lease-'));
  dirs.push(dir);
  const file = join(dir, 'catalog.sqlite');
  const archive = join(dir, 'archive.sqlite');
  const options = { file, archiveFile: archive, now: () => clock, warn: () => {} };
  return { a: createCatalogStore(options), b: createCatalogStore(options), file, archive };
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  clock = 1_000;
});

describe('catalog lease', () => {
  it('同一 slot 只有一个持有者，过期后可抢', () => {
    const { a, b } = make();
    expect(a.claim('sse:etf', 'a', 5_000, clock)).toBe(true);
    expect(b.claim('sse:etf', 'b', 5_000, clock)).toBe(false);
    clock += 6_000;
    expect(b.claim('sse:etf', 'b', 5_000, clock)).toBe(true);
  });

  it('due / schedule / nextDueAt', async () => {
    const { a } = make();
    a.claim('sse:etf', 'a', 60_000, clock);
    await a.commit({
      slot: slot(), owner: 'a', source: 'provider:sse', contributors: [], asOf: clock,
      rows: [row('A')], nextRefreshAt: clock + 1_000,
    });
    expect(a.nextDueAt()).toBe(clock + 1_000);
    expect(a.due(clock)).toHaveLength(0);
    expect(a.due(clock + 1_000)).toHaveLength(1);
    a.schedule('sse:etf', { state: 'stale', error: { code: 'x', message: 'y', at: clock } });
    expect(a.slot('sse:etf')?.state).toBe('stale');
  });

  it('两次失败进入熔断', () => {
    const { a } = make();
    a.record('sse:etf', 'provider:sse', { at: clock, ms: 1, outcome: 'error', code: 'upstream-error' });
    expect(a.stateOf('sse:etf', 'provider:sse').breakerUntil).toBeUndefined();
    a.record('sse:etf', 'provider:sse', { at: clock, ms: 1, outcome: 'error', code: 'upstream-error' });
    expect(a.stateOf('sse:etf', 'provider:sse').breakerUntil).toBeGreaterThan(clock);
    a.record('sse:etf', 'provider:sse', { at: clock, ms: 1, outcome: 'ok' });
    expect(a.stateOf('sse:etf', 'provider:sse').breakerUntil).toBeUndefined();
  });
});
