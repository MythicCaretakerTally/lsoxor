// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
import { afterEach, describe, expect, it } from 'vitest';
import { createCatalogStore } from '../../../src/host/catalog/store.ts';
import type { CatalogRow, CatalogSlotDecl } from '../../../src/shared/invest/catalog.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function slot(): CatalogSlotDecl {
  return {
    id: 'sse:etf', venue: 'sse', market: 'etf',
    title: { zh: 'x', en: 'x' }, version: 1, needs: ['ticker'],
    cadence: { kind: 'interval', softTtlMs: 1_000 },
    retention: { softTtlMs: 1_000, hardTtlMs: 10_000, keepGenerations: 3 },
    merge: { mode: 'single' }, limits: { maxRows: 100, maxBytes: 100_000, minRows: 1 },
  };
}

function row(ticker: string): CatalogRow {
  return { ticker, market: 'etf', assetClass: 'etf', base: ticker, quote: '' };
}

describe('catalog crash recovery', () => {
  it('staging 后 SIGKILL：旧 active 完整，新代不出现', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'catalog-crash-'));
    dirs.push(dir);
    const file = join(dir, 'catalog.sqlite');
    const archive = join(dir, 'archive.sqlite');
    const store = createCatalogStore({ file, archiveFile: archive, now: () => 1_000 });
    store.claim('sse:etf', 'parent', 60_000, 1_000);
    await store.commit({
      slot: slot(), owner: 'parent', source: 'provider:sse', contributors: [],
      asOf: 1_000, rows: [row('OLD')],
    });
    store.close();

    const entry = join(dir, 'crash-entry.ts');
    const outfile = join(dir, 'crash-entry.mjs');
    const source = `
      import { createCatalogStore } from ${JSON.stringify(join(process.cwd(), 'src/host/catalog/store.ts'))};
      const store = createCatalogStore({
        file: process.argv[2], archiveFile: process.argv[3], now: () => 2000,
        onStaging: () => process.kill(process.pid, 'SIGKILL'),
      });
      store.claim('sse:etf', 'child', 60000, 2000);
      await store.commit({
        slot: { id: 'sse:etf', venue: 'sse', market: 'etf', title: { zh: 'x', en: 'x' }, version: 1,
          needs: ['ticker'], cadence: { kind: 'interval', softTtlMs: 1000 },
          retention: { softTtlMs: 1000, hardTtlMs: 10000, keepGenerations: 3 },
          merge: { mode: 'single' }, limits: { maxRows: 100, maxBytes: 100000, minRows: 1 } },
        owner: 'child', source: 'provider:sse', contributors: [], asOf: 2000, rows: [{ ticker: 'NEW', market: 'etf', assetClass: 'etf', base: 'NEW', quote: '' }],
      });
    `;
    await build({
      stdin: { contents: source, resolveDir: process.cwd(), loader: 'ts' },
      bundle: true, platform: 'node', format: 'esm', outfile, logLevel: 'silent',
    });
    const code = await new Promise<number | null>((resolve) => {
      const child = spawn(process.execPath, [outfile, file, archive], { stdio: 'ignore' });
      child.on('exit', (value) => resolve(value));
    });
    expect(code).not.toBe(0);

    const reopened = createCatalogStore({ file, archiveFile: archive, now: () => 3_000 });
    expect(reopened.slot('sse:etf')).toMatchObject({ generation: 1, rows: 1 });
    const rows: CatalogRow[] = [];
    for await (const page of reopened.snapshot('sse:etf')!.iterate()) rows.push(...page);
    expect(rows.map((one) => one.ticker)).toEqual(['OLD']);
    reopened.close();
  }, 30_000);
});
