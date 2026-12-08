// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { vi } from 'vitest';
import { createCatalogService } from '../../../src/host/catalog/service.ts';
import type { VenueManifest } from '../../../src/shared/invest/manifest.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function manifest(): VenueManifest {
  return {
    id: 'sse',
    display: { zh: '上交所', en: 'SSE' },
    assetClass: 'etf',
    markets: [{ family: 'etf', display: { zh: 'ETF', en: 'ETF' }, symbols: ['510050'] }],
    facets: {
      catalog: {
        caps: { names: true },
        list: async () => [{ ticker: '510050', description: '50ETF', type: 'etf' }],
      },
    },
  } as VenueManifest;
}

describe('catalog service', () => {
  it('超过一天才允许重新刷新，比较的是数据库写入时间', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'catalog-cooldown-clock-'));
    dirs.push(dir);
    let fetches = 0;
    const make = (at: number) => createCatalogService({
      file: join(dir, 'catalog.sqlite'),
      archiveFile: join(dir, 'archive.sqlite'),
      now: () => at,
      fetchJsonFor: async () => {
        fetches += 1;
        return (async () => ({ status: 200, body: {} })) as never;
      },
      warn: () => {},
    });
    const first = make(1_000);
    first.registerVenue({ manifest: manifest(), marketKeys: ['etf'] });
    first.start();
    first.refresh(['sse:etf']);
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(fetches).toBe(1);
    first.close();

    const withinDay = make(1_000 + 23 * 60 * 60_000);
    withinDay.registerVenue({ manifest: manifest(), marketKeys: ['etf'] });
    withinDay.start();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(fetches).toBe(1);
    withinDay.close();

    const afterDay = make(1_000 + 25 * 60 * 60_000);
    afterDay.registerVenue({ manifest: manifest(), marketKeys: ['etf'] });
    afterDay.start();
    afterDay.refresh(['sse:etf']);
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(fetches).toBe(2);
    afterDay.close();
  });

  it('一天内已更新的目录不会因为 provider 重新挂载而再次刷新', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'catalog-cooldown-'));
    dirs.push(dir);
    const make = () => createCatalogService({
      file: join(dir, 'catalog.sqlite'),
      archiveFile: join(dir, 'archive.sqlite'),
      fetchJsonFor: async () => (async () => ({ status: 200, body: {} })) as never,
      warn: () => {},
    });
    const first = make();
    first.registerVenue({ manifest: manifest(), marketKeys: ['etf'] });
    first.start();
    first.refresh(['sse:etf']);
    await new Promise((resolve) => setTimeout(resolve, 150));
    const asOf = first.report().slots[0]?.asOf;
    expect(asOf).toBeGreaterThan(0);
    first.close();

    const second = make();
    second.registerVenue({ manifest: manifest(), marketKeys: ['etf'] });
    second.start();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(second.report().slots[0]?.asOf).toBe(asOf);
    second.close();
  });

  it('注册 → 刷新 → 搜索', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'catalog-service-'));
    dirs.push(dir);
    const service = createCatalogService({
      file: join(dir, 'catalog.sqlite'),
      archiveFile: join(dir, 'archive.sqlite'),
      fetchJsonFor: async () => (async () => ({ status: 200, body: {} })) as never,
      warn: () => {},
    });
    service.registerVenue({ manifest: manifest(), marketKeys: ['etf'] });
    expect(service.slotForVenue('sse', 'etf')).toBe('sse:etf');
    service.start();
    expect(service.refresh(['sse:etf']).accepted).toEqual(['sse:etf']);
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(service.report().slots[0]?.rows).toBe(1);
    expect(service.search({ q: '50ETF' }).rows[0]?.ticker).toBe('510050');
    service.close();
  });

  it('静态种子首次注册落一次库，之后的挂载不再读上游', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'catalog-static-'));
    dirs.push(dir);
    let reads = 0;
    const staticManifest = (): VenueManifest => ({
      ...manifest(),
      facets: {
        catalog: {
          caps: { names: true, static: true },
          list: async () => {
            reads += 1;
            return [{ ticker: '510050', description: '50ETF', type: 'etf' }];
          },
        },
      },
    } as VenueManifest);
    const make = () => createCatalogService({
      file: join(dir, 'catalog.sqlite'),
      archiveFile: join(dir, 'archive.sqlite'),
      fetchJsonFor: async () => (async () => ({ status: 200, body: {} })) as never,
      warn: () => {},
    });

    const first = make();
    first.registerVenue({ manifest: staticManifest(), marketKeys: ['etf'] });
    first.start();
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(reads).toBe(1);
    expect(first.slots()[0]).toMatchObject({ state: 'active', rows: 1 });
    expect(first.search({ q: '50ETF' }).rows[0]?.ticker).toBe('510050');
    first.close();

    const second = make();
    second.registerVenue({ manifest: staticManifest(), marketKeys: ['etf'] });
    second.start();
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(reads).toBe(1);
    second.close();
  });
});

describe('catalog service: 事件行', () => {
  /** 一个带事件字段的预测市场目录。 */
  function predictionManifest(): VenueManifest {
    return {
      id: 'poly',
      display: { zh: '预测', en: 'Poly' },
      assetClass: 'prediction',
      markets: [{ family: 'prediction', display: { zh: '预测', en: 'Prediction' }, symbols: ['1'] }],
      facets: {
        catalog: {
          caps: { names: true },
          list: async () => [
            { ticker: '1', description: 'Who wins? · Alice', type: 'prediction', eventId: 'e1', eventTitle: 'Who wins?', outcomeIndex: 0 },
            { ticker: '2', description: 'Who wins? · Bob', type: 'prediction', eventId: 'e1', eventTitle: 'Who wins?', outcomeIndex: 0 },
            { ticker: '9', description: 'Other? · Yes', type: 'prediction', eventId: 'e9', eventTitle: 'Other?', outcomeIndex: 0 },
          ],
        },
      },
    } as VenueManifest;
  }

  it('按事件把同组 outcome 一次取回；未知标的是 undefined', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'catalog-event-'));
    dirs.push(dir);
    const service = createCatalogService({
      file: join(dir, 'catalog.sqlite'),
      archiveFile: join(dir, 'archive.sqlite'),
      fetchJsonFor: async () => (async () => ({ status: 200, body: {} })) as never,
      warn: () => {},
    });
    service.registerVenue({ manifest: predictionManifest(), marketKeys: ['prediction'] });
    service.start();
    service.refresh(['poly:prediction']);
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(service.eventRows('poly', '2')?.map((row) => row.ticker)).toEqual(['1', '2']);
    expect(service.eventRows('poly', 'nope')).toBeUndefined();
    service.close();
  });
});

describe('catalog service: 配置类错误', () => {
  function flakyManifest(state: { ready: boolean; reads: number }): VenueManifest {
    return {
      id: 'sse',
      display: { zh: '上交所', en: 'SSE' },
      assetClass: 'etf',
      markets: [{ family: 'etf', display: { zh: 'ETF', en: 'ETF' }, symbols: ['510050'] }],
      facets: {
        catalog: {
          caps: { names: true },
          list: async () => {
            state.reads += 1;
            if (!state.ready) throw Object.assign(new Error('缺少 Token'), { code: 'unconfigured' });
            return [{ ticker: '510050', description: '50ETF', type: 'etf' }];
          },
        },
      },
    } as VenueManifest;
  }

  function makeService(file: string, archiveFile: string, extra: Partial<Parameters<typeof createCatalogService>[0]> = {}) {
    return createCatalogService({
      file,
      archiveFile,
      fetchJsonFor: async () => (async () => ({ status: 200, body: {} })) as never,
      warn: () => {},
      ...extra,
    });
  }

  it('缺凭据暂停自动刷新；resume 后再试', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'catalog-blocked-'));
    dirs.push(dir);
    const state = { ready: false, reads: 0 };
    const service = makeService(join(dir, 'catalog.sqlite'), join(dir, 'archive.sqlite'));
    service.registerVenue({ manifest: flakyManifest(state), marketKeys: ['etf'] });
    service.start();
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(service.slots()[0]).toMatchObject({ state: 'failed', blocked: true });
    const reads = state.reads;
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(state.reads).toBe(reads);

    state.ready = true;
    expect(service.resume('sse')).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(service.slots()[0]?.blocked).toBeUndefined();
    expect(service.slots()[0]?.rows).toBe(1);
    service.close();
  });

  it('重启后凭据就绪才恢复缺凭据的 slot', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'catalog-rearm-'));
    dirs.push(dir);
    const file = join(dir, 'catalog.sqlite');
    const archive = join(dir, 'archive.sqlite');
    const state = { ready: false, reads: 0 };

    const first = makeService(file, archive);
    first.registerVenue({ manifest: flakyManifest(state), marketKeys: ['etf'] });
    first.start();
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(first.slots()[0]?.blocked).toBe(true);
    first.close();
    const afterFirst = state.reads;

    const second = makeService(file, archive, { credentialsReady: async () => false });
    second.registerVenue({ manifest: flakyManifest(state), marketKeys: ['etf'] });
    second.start();
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(state.reads).toBe(afterFirst);
    second.close();

    state.ready = true;
    const third = makeService(file, archive, { credentialsReady: async () => true });
    third.registerVenue({ manifest: flakyManifest(state), marketKeys: ['etf'] });
    third.start();
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(third.slots()[0]?.blocked).toBeUndefined();
    expect(third.slots()[0]?.rows).toBe(1);
    third.close();
  });

  it('screen 从服务面读 screen_instrument，slot 摘要带声明与行数', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'catalog-screen-'));
    dirs.push(dir);
    const service = createCatalogService({
      file: join(dir, 'catalog.sqlite'),
      archiveFile: join(dir, 'archive.sqlite'),
      now: () => Date.now(),
      fetchJsonFor: async () => (async () => ({ status: 200, body: {} })) as never,
      warn: () => {},
    });
    service.registerVenue({ manifest: manifest(), marketKeys: ['etf'] });
    service.start();
    service.refresh(['sse:etf']);
    await vi.waitFor(() => {
      expect(service.slotSummaries()[0]?.rows ?? 0).toBeGreaterThan(0);
    }, { timeout: 3_000 });
    expect(service.slotSummaries()[0]).toMatchObject({
      id: 'sse:etf', venue: 'sse', market: 'etf', title: { zh: '上交所 · ETF' },
    });
    const result = service.screen(
      "SELECT * FROM screen_instrument WHERE venue = 'sse' AND ticker = '510050'",
      10,
    );
    expect(result.rows[0]).toMatchObject({
      venue: 'sse', ticker: '510050', market: 'etf', name: '50ETF', assetClass: 'etf',
    });
    service.close();
  });
});
