/**
 * `ChartsStore.list()` 的摘要缓存：什么时候复用、什么时候作废。
 *
 * 列表是每次挂载都要跑的读路径，一张摘要原本要 stat + 读一遍原始 `chart.json`
 * 判坏 + 走一次 `DocumentStore.load()`。这里钉住三件事：命中时不重读、文件变了
 * 一定重算、坏状态跟着身份走（既不丢失也不错误保留）。
 *
 * 身份（mtime + size）的行为用真实临时目录断言；`readFile` 的调用次数由一个
 * 只在本文件生效的 fs 包装数出来 —— 那是「没有重读」的直接证据，不依赖对
 * mtime 精度做假设。
 * @module tests/host/charts/store-cache
 */

import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createChartsStore } from '../../../src/host/charts/store.ts';
import { chartsRoot } from '../../../src/host/charts/paths.ts';
import { DEFAULT_CHART_DOCUMENT } from '../../../src/shared/document.ts';

/** 读过的 `chart.json` 路径（只记读，不记写）。 */
const chartReads = vi.hoisted(() => [] as string[]);

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...actual,
    async readFile(path: unknown, ...rest: unknown[]) {
      if (typeof path === 'string' && path.endsWith('chart.json')) chartReads.push(path);
      const read = actual.readFile as unknown as (target: unknown, ...args: unknown[]) => Promise<unknown>;
      return read(path, ...rest);
    },
  };
});

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'dsh-invest-charts-cache-'));
  chartReads.length = 0;
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** 直接往工作区里写一张图（绕过 store，模拟外部编辑器/另一个进程）。 */
async function writeChart(slug: string, document: unknown, when: Date): Promise<string> {
  const file = join(chartsRoot(dir), slug, 'chart.json');
  await mkdir(join(chartsRoot(dir), slug), { recursive: true });
  await writeFile(file, typeof document === 'string' ? document : JSON.stringify(document), 'utf8');
  await utimes(file, when, when);
  return file;
}

/** 一份形状合法、字段可按需覆盖的文档。 */
function doc(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { ...DEFAULT_CHART_DOCUMENT, ...overrides };
}

describe('摘要缓存', () => {
  test('连续两次 list 摘要一致，且第二次不再读 chart.json', async () => {
    const store = createChartsStore({ root: dir });
    const { slug } = await store.create({ name: 'cached' });
    const first = await store.list();
    const file = join(chartsRoot(dir), slug, 'chart.json');
    expect(chartReads.filter((path) => path === file).length).toBeGreaterThan(0);

    const before = chartReads.length;
    const second = await store.list();

    expect(chartReads.length).toBe(before);
    expect(second).toEqual(first);
  });

  test('修改 chart.json 的名称与标的后 list 反映新值', async () => {
    const store = createChartsStore({ root: dir });
    const { slug } = await store.create({ name: 'before-name' });
    const current = (await store.list()).charts.find((chart) => chart.slug === slug);
    expect(current).toMatchObject({ name: 'before-name', instrument: DEFAULT_CHART_DOCUMENT.instrument });

    const file = join(chartsRoot(dir), slug, 'chart.json');
    const raw = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
    await writeChart(slug, {
      ...raw,
      name: 'after-name',
      instrument: { venue: 'binance', ticker: 'ETHUSDT' },
      timeframe: '240',
    }, new Date('2020-01-01T00:00:00Z'));

    const after = (await store.list()).charts.find((chart) => chart.slug === slug);
    expect(after).toMatchObject({
      name: 'after-name',
      instrument: { venue: 'binance', ticker: 'ETHUSDT' },
      timeframe: '240',
      source: 'file',
    });
    expect(after?.broken).toBeUndefined();
  });

  test('新增图出现在列表，删除后消失', async () => {
    const store = createChartsStore({ root: dir });
    await store.list();

    await writeChart('added', doc({ name: 'Added', instrument: { venue: 'binance', ticker: 'ETHUSDT' } }), new Date('2021-01-01T00:00:00Z'));
    const added = (await store.list()).charts.find((chart) => chart.slug === 'added');
    expect(added).toMatchObject({ name: 'Added', instrument: { venue: 'binance', ticker: 'ETHUSDT' }, source: 'file' });

    await rm(join(chartsRoot(dir), 'added'), { recursive: true, force: true });
    expect((await store.list()).charts.map((chart) => chart.slug)).not.toContain('added');
  });

  test('坏 JSON 仍标 broken（缓存命中也不丢），修好后恢复', async () => {
    const store = createChartsStore({ root: dir });
    await store.list();
    await writeChart('flaky', '{ this is not json', new Date('2021-01-01T00:00:00Z'));

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const before = chartReads.length;
      const broken = (await store.list()).charts.find((chart) => chart.slug === 'flaky');
      expect(broken).toMatchObject({ broken: 'malformed-source', source: 'default' });
      if (attempt === 1) expect(chartReads.length).toBe(before);
    }

    await writeChart('flaky', doc({ name: 'Fixed', instrument: { venue: 'binance', ticker: 'ETHUSDT' } }), new Date('2021-01-02T00:00:00Z'));
    const fixed = (await store.list()).charts.find((chart) => chart.slug === 'flaky');
    expect(fixed?.broken).toBeUndefined();
    expect(fixed).toMatchObject({ name: 'Fixed', instrument: { venue: 'binance', ticker: 'ETHUSDT' }, source: 'file' });
  });

  test('版本不认识的图标 broken，文件修好后恢复', async () => {
    const store = createChartsStore({ root: dir });
    await store.list();
    await writeChart('newer', { schemaVersion: 3 }, new Date('2021-02-01T00:00:00Z'));
    expect((await store.list()).charts.find((chart) => chart.slug === 'newer'))
      .toMatchObject({ broken: 'not-implemented' });

    await writeChart('newer', doc({ name: 'Older Now' }), new Date('2021-02-02T00:00:00Z'));
    const fixed = (await store.list()).charts.find((chart) => chart.slug === 'newer');
    expect(fixed?.broken).toBeUndefined();
    expect(fixed).toMatchObject({ name: 'Older Now', source: 'file' });
  });

  test('缺 chart.json 的目录先按默认文档出现，补上文件后反映文件内容', async () => {
    const store = createChartsStore({ root: dir });
    await store.list();
    await mkdir(join(chartsRoot(dir), 'late'), { recursive: true });

    const before = (await store.list()).charts.find((chart) => chart.slug === 'late');
    expect(before).toMatchObject({ source: 'default', instrument: DEFAULT_CHART_DOCUMENT.instrument });

    await writeChart('late', doc({ name: 'Late', instrument: { venue: 'binance', ticker: 'ETHUSDT' } }), new Date('2021-03-01T00:00:00Z'));
    const after = (await store.list()).charts.find((chart) => chart.slug === 'late');
    expect(after).toMatchObject({ name: 'Late', instrument: { venue: 'binance', ticker: 'ETHUSDT' }, source: 'file' });
  });
});
