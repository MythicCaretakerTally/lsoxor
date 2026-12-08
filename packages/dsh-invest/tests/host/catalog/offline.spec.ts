// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createCatalogService } from '../../../src/host/catalog/service.ts';
import type { VenueManifest } from '../../../src/shared/invest/manifest.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function manifest(): VenueManifest {
  return {
    id: 'sse', display: { zh: '上交所', en: 'SSE' }, assetClass: 'etf',
    markets: [{ family: 'etf', display: { zh: 'ETF', en: 'ETF' }, symbols: ['510050'] }],
    facets: {
      catalog: {
        caps: { names: true },
        list: async () => [{ ticker: '510050', description: '50ETF', type: 'etf' }],
      },
    },
  } as VenueManifest;
}

describe('catalog offline', () => {
  it('重启后无网络仍能搜索；ensureFresh 失败给出可重试错误', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'catalog-offline-'));
    dirs.push(dir);
    const file = join(dir, 'catalog.sqlite');
    const archiveFile = join(dir, 'archive.sqlite');
    const online = createCatalogService({
      file, archiveFile,
      fetchJsonFor: async () => (async () => ({ status: 200, body: {} })) as never,
      warn: () => {},
    });
    online.registerVenue({ manifest: manifest(), marketKeys: ['etf'] });
    online.start();
    online.refresh(['sse:etf']);
    for (let i = 0; i < 40 && (online.report().slots[0]?.rows ?? 0) === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(online.report().slots[0]?.rows).toBe(1);
    online.close();
    await new Promise((resolve) => setTimeout(resolve, 20));

    const offline = createCatalogService({
      file, archiveFile,
      fetchJsonFor: async () => { throw new Error('offline'); },
      warn: () => {},
    });
    offline.registerVenue({ manifest: manifest(), marketKeys: ['etf'] });
    expect(offline.search({ q: '50ETF' }).rows[0]?.ticker).toBe('510050');
    await expect(offline.ensureFresh('sse:etf', { maxAgeMs: 0 })).rejects.toThrow();
    offline.close();
  });
});
