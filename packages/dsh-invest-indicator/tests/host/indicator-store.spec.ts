// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 指标库 SQLite：来源导入、revision、搜索、删源。
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { createIndicatorStore } from '../../src/host/store.ts';

const ROOT = new URL('../fixtures/official/', import.meta.url);
const OFFICIAL = pathToFileURL(new URL('index.json', ROOT).pathname).toString();
const OPENMARKET = pathToFileURL(new URL('openmarket/index.json', ROOT).pathname).toString();
const dirs: string[] = [];
const stores: ReturnType<typeof createIndicatorStore>[] = [];

afterEach(async () => {
  for (const store of stores.splice(0)) store.close();
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function storeOf(): Promise<{ store: ReturnType<typeof createIndicatorStore>; env: NodeJS.ProcessEnv }> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-indicator-store-'));
  dirs.push(dir);
  const env = {
    DSH_E2E_ALLOW_LOOPBACK_SOURCES: '1',
    DSH_INVEST_INDICATOR_OFFICIAL_INDEX: new URL('index.json', ROOT).pathname,
  } as NodeJS.ProcessEnv;
  const store = createIndicatorStore({ file: join(dir, 'indicators.sqlite'), env });
  stores.push(store);
  return { store, env };
}

describe('指标库存储', () => {
  it('首次同步官方 fixture，并按分类 / 关键词 / refs 搜索', async () => {
    const { store } = await storeOf();
    await store.ensureOfficial();
    const sources = store.listSources();
    expect(sources).toHaveLength(1);
    expect(sources[0]?.kind).toBe('official');
    expect(sources[0]?.count).toBe(143);
    expect(store.search().total).toBe(143);
    expect(store.search({ categories: ['trend'] }).items.every((item) => item.family === 'trend')).toBe(true);
    const ema = store.search({ q: 'ema', limit: 10 });
    expect(ema.total).toBeGreaterThan(0);
    expect(ema.items[0]?.nameZh.length).toBeGreaterThan(0);
    const refs = store.search({ refs: ['dsh-invest-official-indicators:filters/kalman'] });
    expect(refs.total).toBe(1);
    expect(refs.items[0]?.externalKey).toBe('filters/kalman');
    const source = store.readSource(refs.items[0]!.id);
    expect(source?.source).toContain('//@version=6');
    expect(source?.sourceHash).toHaveLength(64);
  });

  it('导入第三方 fixture，按源过滤并可移除', async () => {
    const { store } = await storeOf();
    await store.ensureOfficial();
    const imported = await store.importSource({ url: OPENMARKET, trusted: true });
    expect(imported.inserted).toBe(28);
    expect(store.search({ sourceKind: 'thirdparty' }).total).toBe(28);
    expect(store.search({ sourceIds: [imported.source.id] }).total).toBe(28);
    expect(store.listSources().map((one) => one.slug)).toEqual(['dsh-invest-official-indicators', 'openmarket-indicators']);
    store.removeSource(imported.source.id);
    expect(store.search({ sourceKind: 'thirdparty' }).total).toBe(0);
  });

  it('同 revision 内容变化时拒绝，旧 revision 仍然可读', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-indicator-tamper-'));
    dirs.push(dir);
    const file = join(dir, 'index.json');
    const base = {
      format: 'dsh-invest-indicators', formatVersion: 1, slug: 'acme-indicators',
      version: '1.0.0', revision: 1, title: { zh: 'Acme', en: 'Acme' },
      description: { zh: '测试', en: 'Test' },
      indicators: [{
        key: 'trend/ema', title: { zh: '均线', en: 'EMA' },
        description: { zh: '指数均线', en: 'Exponential average' }, family: 'trend',
        overlay: true, plots: [{ id: 'ema', title: { zh: 'EMA', en: 'EMA' } }],
        version: '1.0.0', source: { type: 'inline', pine: '//@version=6\nplot(close)' },
      }],
    };
    await writeFile(file, JSON.stringify(base), 'utf8');
    const url = pathToFileURL(file).toString();
    const { store } = await storeOf();
    await store.importSource({ url, trusted: true });
    expect(store.search().total).toBe(1);
    await writeFile(file, JSON.stringify({ ...base, title: { zh: '篡改', en: 'Changed' } }), 'utf8');
    await expect(store.importSource({ url, trusted: true })).rejects.toThrow(/篡改/);
    expect(store.search().items[0]?.nameZh).toBe('均线');
  });

  it('回退到历史 revision，恢复旧标题与源码', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-indicator-rollback-'));
    dirs.push(dir);
    const file = join(dir, 'index.json');
    const base = {
      format: 'dsh-invest-indicators', formatVersion: 1, slug: 'acme-indicators',
      version: '1.0.0', revision: 1, title: { zh: 'Acme', en: 'Acme' },
      description: { zh: '测试', en: 'Test' },
      indicators: [{
        key: 'trend/ema', title: { zh: '均线', en: 'EMA' },
        description: { zh: '指数均线', en: 'Exponential average' }, family: 'trend',
        overlay: true, plots: [{ id: 'ema', title: { zh: 'EMA', en: 'EMA' } }],
        version: '1.0.0', source: { type: 'inline', pine: '//@version=6\nplot(close)' },
      }],
    };
    await writeFile(file, JSON.stringify(base), 'utf8');
    const url = pathToFileURL(file).toString();
    const { store } = await storeOf();
    const first = await store.importSource({ url, trusted: true });
    await writeFile(file, JSON.stringify({
      ...base, revision: 2, version: '1.0.1',
      indicators: [{ ...base.indicators[0], title: { zh: '新均线', en: 'New EMA' }, version: '1.0.1', source: { type: 'inline', pine: '//@version=6\nplot(high)' } }],
    }), 'utf8');
    const preview = await store.previewSource(first.source.id);
    expect(preview).toMatchObject({ currentRevision: 1, revision: 2, updated: 1, inserted: 0, removed: 0 });
    await store.importSource({ url, trusted: true });
    expect(store.search().items[0]?.nameZh).toBe('新均线');
    const restored = store.rollback(first.source.id, 1);
    expect(restored.revision).toBe(1);
    expect(store.search().items[0]?.nameZh).toBe('均线');
    expect(store.readSource(store.search().items[0]!.id)?.source).toContain('plot(close)');
    expect(store.revisions(first.source.id).map((one) => one.revision)).toEqual([2, 1]);
  });

  it('分页只作用于指标库结果', async () => {
    const { store } = await storeOf();
    await store.ensureOfficial();
    const first = store.search({ limit: 50 });
    expect(first.items).toHaveLength(50);
    expect(first.hasMore).toBe(true);
    expect(first.nextOffset).toBe(50);
    const second = store.search({ limit: 50, offset: 50 });
    expect(second.items).toHaveLength(50);
    expect(second.items[0]?.id).not.toBe(first.items[0]?.id);
  });
});
