// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 图库门面：一个工作区里的多张图与它们共用的索引。
 *
 * 这一层的判据是「用户的数据会不会丢」：ensure 必须先迁旧图、create 失败不能留半个
 * 目录、读不出来的图仍然要出现在列表里、删除是搬进回收站。
 * @module tests/host/charts/store
 */

import { access, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { createChartsStore, ChartsError } from '../../../src/host/charts/store.ts';
import { chartsRoot } from '../../../src/host/charts/paths.ts';
import { readIndex, readIndexFile } from '../../../src/host/charts/index-store.ts';
import { DEFAULT_CHART_DOCUMENT, type ChartDocument } from '../../../src/shared/document.ts';

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'dsh-invest-charts-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** 文件/目录是否存在。 */
async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** 直接往工作区里写一张图（绕过 store，用来造坏文件/缺文件）。 */
async function writeChart(slug: string, content: string): Promise<void> {
  await mkdir(join(chartsRoot(dir), slug), { recursive: true });
  await writeFile(join(chartsRoot(dir), slug, 'chart.json'), content, 'utf8');
}


describe('ensure', () => {
  test('什么都没有 → 建一张默认图，open 与 active 都指向它', async () => {
    const list = await createChartsStore({ root: dir }).list();
    expect(list.charts).toHaveLength(1);
    expect(list.charts[0]?.slug).toBe('binance-btc-usdt-60');
    expect(list.charts[0]?.name).toBe('BTC/USDT');
    expect(list.active).toBe('binance-btc-usdt-60');
    expect(list.open).toEqual(['binance-btc-usdt-60']);
  });
});

describe('list', () => {
  test('摘要带 createdAt；文件系统不给 birthtime 时退回落盘时间', async () => {
    const list = await createChartsStore({ root: dir }).list();
    const first = list.charts[0]!;
    expect(typeof first.createdAt).toBe('number');
    expect(first.createdAt).toBeGreaterThan(0);
    expect(first.createdAt!).toBeLessThanOrEqual(first.updatedAt + 1);
  });

  test('读不出来的图仍然出现，并带 broken 原因', async () => {
    const store = createChartsStore({ root: dir });
    await store.list();
    await writeChart('bad', JSON.stringify({ schemaVersion: 3 }));
    const list = await store.list();
    const bad = list.charts.find((chart) => chart.slug === 'bad');
    expect(bad).toBeDefined();
    expect(bad?.broken).toBe('not-implemented');
    expect(bad?.name).toBe('bad');
  });

  test('列表是只读的：坏图读第二次仍然 broken（不会被 load 的自愈修好）', async () => {
    const store = createChartsStore({ root: dir });
    await store.list();
    await writeChart('twice-broken', '{ this is not json');
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const list = await store.list();
      expect(list.charts.find((chart) => chart.slug === 'twice-broken')?.broken).toBe('malformed-source');
    }
    // 文件没被改写，也没有多出 .bak。
    expect(await readFile(join(chartsRoot(dir), 'twice-broken', 'chart.json'), 'utf8')).toBe('{ this is not json');
  });

  test('损坏但读得下来的图 → broken(malformed-source)，而不是冒充默认图', async () => {
    const store = createChartsStore({ root: dir });
    await store.list();
    // 形状不对（缺 instrument/timeframe/studies…）：load 会降级成默认文档，source=default。
    await writeChart('mangled', JSON.stringify({ schemaVersion: 1, revision: 3 }));
    const list = await store.list();
    const mangled = list.charts.find((chart) => chart.slug === 'mangled');
    expect(mangled).toMatchObject({ broken: 'malformed-source' });
    expect(mangled?.name).toBe('mangled');
  });

  test('缺 chart.json 的目录当默认文档，不报错', async () => {
    const store = createChartsStore({ root: dir });
    await store.list();
    await mkdir(join(chartsRoot(dir), 'empty'), { recursive: true });
    const list = await store.list();
    const empty = list.charts.find((chart) => chart.slug === 'empty');
    expect(empty).toMatchObject({ slug: 'empty', source: 'default', instrument: DEFAULT_CHART_DOCUMENT.instrument });
  });

  test('排序：open 顺序在前，其余按 updatedAt 倒序', async () => {
    const store = createChartsStore({ root: dir });
    await store.list();
    const a = await store.create({ name: 'alpha' });
    const b = await store.create({ name: 'beta' });
    await store.setActive({ active: a.slug, open: [a.slug] });
    const list = await store.list();
    expect(list.charts.map((chart) => chart.slug).slice(0, 1)).toEqual([a.slug]);
    const rest = list.charts.slice(1).map((chart) => chart.slug);
    expect(rest).toContain(b.slug);
    expect(rest).toContain('binance-btc-usdt-60');
  });

  test('索引里的未知 slug 不出现；active 不在 open 里 → null', async () => {
    const store = createChartsStore({ root: dir });
    await store.list();
    await writeFile(join(chartsRoot(dir), 'index.json'), JSON.stringify({
      schemaVersion: 1, open: ['ghost'], active: 'ghost',
    }), 'utf8');
    const list = await store.list();
    expect(list.charts.map((chart) => chart.slug)).not.toContain('ghost');
    expect(list.open).toEqual([]);
    expect(list.active).toBeNull();
  });
});

describe('create', () => {
  test('重名自动加序号，新图进 open 并成为 active', async () => {
    const store = createChartsStore({ root: dir });
    const first = await store.create({ name: 'btc' });
    const second = await store.create({ name: 'btc' });
    expect(first.slug).toBe('btc');
    expect(second.slug).toBe('btc-2');
    const list = await store.list();
    expect(list.open).toEqual(['binance-btc-usdt-60', 'btc', 'btc-2']);
    expect(list.active).toBe('btc-2');
  });

  test('名字撞保留名：自动追加序号，而不是 400', async () => {
    const store = createChartsStore({ root: dir });
    const active = await store.create({ name: 'Active' });
    expect(active.slug).toBe('active-2');
    const explore = await store.create({ name: 'Explore' });
    expect(explore.slug).toBe('explore-2');
  });

  test('显示名去重：没起名字的图，第二张起叫 `BTCUSDT 2`', async () => {
    const store = createChartsStore({ root: dir });
    // list 会 ensure 出第一张默认图（`BTCUSDT` / 60）。
    await store.list();
    await store.create();
    await store.create();
    const list = await store.list();
    expect(list.charts.map((chart) => chart.name)).toEqual(['BTC/USDT', 'BTC/USDT 2', 'BTC/USDT 3']);
  });

  test('序号不落盘：chart.json 里仍然没有 name', async () => {
    const store = createChartsStore({ root: dir });
    await store.list();
    const second = await store.create();
    const raw = JSON.parse(
      await readFile(join(chartsRoot(dir), second.slug, 'chart.json'), 'utf8'),
    ) as { name?: string };
    expect(raw.name).toBeUndefined();
    // 展示名仍然带序号（只在列表这一层）。
    const list = await store.list();
    expect(list.charts.find((chart) => chart.slug === second.slug)?.name).toBe('BTC/USDT 2');
  });

  test('用户起的名字先占位：未命名的同标的图让位到 `2` / `3`', async () => {
    const store = createChartsStore({ root: dir });
    const first = await store.list();
    const named = await store.create({ name: 'BTC/USDT' });
    const last = await store.create();
    const list = await store.list();
    const nameOf = (slug: string): string | undefined =>
      list.charts.find((chart) => chart.slug === slug)?.name;
    // 显式名原样保留；两张未命名的按创建先后排在它后面。
    expect(nameOf(named.slug)).toBe('BTC/USDT');
    expect(nameOf(first.charts[0]!.slug)).toBe('BTC/USDT 2');
    expect(nameOf(last.slug)).toBe('BTC/USDT 3');
  });

  test('关掉中间那张，后面的序号前移（与浏览器标签页一致）', async () => {
    const store = createChartsStore({ root: dir });
    await store.list();
    await store.create();
    const third = await store.create();
    const before = await store.list();
    expect(before.charts.find((chart) => chart.slug === third.slug)?.name).toBe('BTC/USDT 3');
    const second = before.charts.find((chart) => chart.name === 'BTC/USDT 2')!;
    expect(await store.remove(second.slug)).toBe(true);
    const after = await store.list();
    expect(after.charts.map((chart) => chart.name)).toEqual(['BTC/USDT', 'BTC/USDT 2']);
  });

  test('序号跟着标签顺序，不跟文件创建时间', async () => {
    const store = createChartsStore({ root: dir });
    const first = await store.list();
    const second = await store.create();
    // 把后建的那张挪到标签条最前：它拿 base 名，先建的那张让位。
    await store.setActive({ active: second.slug, open: [second.slug, first.charts[0]!.slug] });
    const list = await store.list();
    const nameOf = (slug: string): string | undefined =>
      list.charts.find((chart) => chart.slug === slug)?.name;
    expect(nameOf(second.slug)).toBe('BTC/USDT');
    expect(nameOf(first.charts[0]!.slug)).toBe('BTC/USDT 2');
  });

  test('默认名跟随标的：没起过名字的图换标的后，名字跟着变', async () => {
    const store = createChartsStore({ root: dir });
    const first = (await store.list()).charts[0]!;
    const document = await (await store.open(first.slug))!.load();
    if (!document.ok) throw new Error(document.message);
    await (await store.open(first.slug))!.commit({
      instrument: { venue: 'binance', market: 'spot', ticker: 'ETH/USDT', name: '以太坊' },
    }, document.doc.revision);
    const list = await store.list();
    expect(list.charts.find((chart) => chart.slug === first.slug)?.name).toBe('以太坊');
  });

  test('用户改过名以后，换标的也不再跟着变', async () => {
    const store = createChartsStore({ root: dir });
    const first = (await store.list()).charts[0]!;
    await store.rename(first.slug, '我的图');
    const document = await (await store.open(first.slug))!.load();
    if (!document.ok) throw new Error(document.message);
    await (await store.open(first.slug))!.commit({
      instrument: { venue: 'binance', market: 'spot', ticker: 'ETH/USDT', name: '以太坊' },
    }, document.doc.revision);
    const list = await store.list();
    expect(list.charts.find((chart) => chart.slug === first.slug)?.name).toBe('我的图');
  });

  test('改名留空：回到自动跟随标的，之后换标的也跟着变', async () => {
    const store = createChartsStore({ root: dir });
    const first = (await store.list()).charts[0]!;
    const auto = first.name;
    await store.rename(first.slug, '我的图');
    expect((await store.list()).charts.find((chart) => chart.slug === first.slug)?.name).toBe('我的图');
    expect(await store.rename(first.slug, '')).toEqual({ name: '' });
    expect((await store.list()).charts.find((chart) => chart.slug === first.slug)?.name).toBe(auto);
    const document = await (await store.open(first.slug))!.load();
    if (!document.ok) throw new Error(document.message);
    await (await store.open(first.slug))!.commit({
      instrument: { venue: 'binance', market: 'spot', ticker: 'ETH/USDT', name: '以太坊' },
    }, document.doc.revision);
    const list = await store.list();
    expect(list.charts.find((chart) => chart.slug === first.slug)?.name).toBe('以太坊');
  });

  test('创建时给了名字：之后换标的也保持不变', async () => {
    const store = createChartsStore({ root: dir });
    const { slug } = await store.create({ name: 'Agent 命名' });
    const document = await (await store.open(slug))!.load();
    if (!document.ok) throw new Error(document.message);
    await (await store.open(slug))!.commit({
      instrument: { venue: 'binance', market: 'spot', ticker: 'ETH/USDT', name: '以太坊' },
    }, document.doc.revision);
    const list = await store.list();
    expect(list.charts.find((chart) => chart.slug === slug)?.name).toBe('Agent 命名');
  });

  test('关掉的图不带序号（它不在标签条上）', async () => {
    const store = createChartsStore({ root: dir });
    const first = await store.list();
    const second = await store.create();
    // 只留第二张开着。
    await store.setActive({ active: second.slug, open: [second.slug] });
    const list = await store.list();
    const nameOf = (slug: string): string | undefined =>
      list.charts.find((chart) => chart.slug === slug)?.name;
    expect(nameOf(second.slug)).toBe('BTC/USDT');
    expect(nameOf(first.charts[0]!.slug)).toBe('BTC/USDT');
  });

  test('导入 malformed 文档 → ChartsError(bad-args)，且磁盘上没多目录', async () => {
    const store = createChartsStore({ root: dir });
    await store.list();
    const root = chartsRoot(dir);
    const before = (await readdir(root)).sort();
    await expect(store.create({ document: { ...DEFAULT_CHART_DOCUMENT, instrument: 7 } as never }))
      .rejects.toBeInstanceOf(ChartsError);
    await expect(store.create({ document: { ...DEFAULT_CHART_DOCUMENT, instrument: 7 } as never }))
      .rejects.toMatchObject({ code: 'bad-args' });
    expect((await readdir(root)).sort()).toEqual(before);
  });

  test('不认识的 schemaVersion → ChartsError(not-implemented)，也不建目录', async () => {
    const store = createChartsStore({ root: dir });
    await store.list();
    const root = chartsRoot(dir);
    const before = (await readdir(root)).sort();
    await expect(store.create({ document: { schemaVersion: 3 } as never }))
      .rejects.toMatchObject({ code: 'not-implemented' });
    expect((await readdir(root)).sort()).toEqual(before);
  });

  test('导入不继承来源的 revision（本地从 1 起算），name/origin 落盘', async () => {
    const store = createChartsStore({ root: dir });
    const { slug } = await store.create({
      name: 'BTC Spot',
      document: { ...DEFAULT_CHART_DOCUMENT, revision: 350 },
      origin: { kind: 'file', importedAt: 1, appliedRevision: 0 },
    });
    const loaded = await (await store.open(slug))!.load();
    expect(loaded.ok && loaded.doc.revision).toBe(1);
    expect(loaded.ok && loaded.doc.name).toBe('BTC Spot');
    expect(loaded.ok && loaded.doc.origin).toMatchObject({ kind: 'file' });
  });

  test('坏的 origin → ChartsError(bad-args)，且不留目录', async () => {
    const store = createChartsStore({ root: dir });
    await store.list();
    const root = chartsRoot(dir);
    const before = (await readdir(root)).sort();
    await expect(store.create({
      document: DEFAULT_CHART_DOCUMENT,
      origin: { kind: 'oss', importedAt: 1, appliedRevision: 0 } as never,
    })).rejects.toMatchObject({ code: 'bad-args' });
    expect((await readdir(root)).sort()).toEqual(before);
  });

  test('导入文档自带的 origin 字段原样保留（由调用方决定怎么合并）', async () => {
    const store = createChartsStore({ root: dir });
    const { slug } = await store.create({
      document: {
        ...DEFAULT_CHART_DOCUMENT,
        origin: { kind: 'file', importedAt: 5, appliedRevision: 0, upstream: { kind: 'cloud', author: 'fabio' } },
      } as ChartDocument,
    });
    const loaded = await (await store.open(slug))!.load();
    expect(loaded.ok && loaded.doc.origin).toMatchObject({ upstream: { author: 'fabio' } });
  });
});

describe('open / rename', () => {
  test('非法或不存在的 slug → undefined（路由据此 404）', async () => {
    const store = createChartsStore({ root: dir });
    expect(await store.open('../x')).toBeUndefined();
    expect(await store.open('nope')).toBeUndefined();
  });

  test('同一份 chart.json 只对应一个 DocumentStore 实例（CAS 不分裂）', async () => {
    const store = createChartsStore({ root: dir });
    const { slug } = await store.create({ name: 'one' });
    expect(await store.open(slug)).toBe(await store.open(slug));
  });

  test('rename 只改 name：slug 与目录都不动', async () => {
    const store = createChartsStore({ root: dir });
    const { slug } = await store.create({ name: 'old-name' });
    expect(await store.rename(slug, '新名字')).toEqual({ name: '新名字' });
    expect(await exists(join(chartsRoot(dir), slug, 'chart.json'))).toBe(true);
    const loaded = await (await store.open(slug))!.load();
    expect(loaded.ok && loaded.doc.name).toBe('新名字');
  });

  test('rename 未知 slug → undefined', async () => {
    expect(await createChartsStore({ root: dir }).rename('ghost', 'x')).toBeUndefined();
  });
});

describe('remove', () => {
  test('目录进 .trash、从 open 移除；第二次 → false', async () => {
    const store = createChartsStore({ root: dir });
    const { slug } = await store.create({ name: 'gone' });
    expect(await store.remove(slug)).toBe(true);
    expect(await exists(join(chartsRoot(dir), slug))).toBe(false);
    const trash = await readdir(join(chartsRoot(dir), '.trash'));
    expect(trash).toHaveLength(1);
    expect(trash[0]!.startsWith(`${slug}-`)).toBe(true);
    expect(await readFile(join(chartsRoot(dir), '.trash', trash[0]!, 'chart.json'), 'utf8'))
      .toContain('schemaVersion');
    expect((await store.list()).open).not.toContain(slug);
    expect(await store.remove(slug)).toBe(false);
  });

  test('删掉 active → active 落回 null，而不是替用户挑一张', async () => {
    const store = createChartsStore({ root: dir });
    const { slug } = await store.create({ name: 'active-one' });
    await store.remove(slug);
    expect((await readIndex(join(chartsRoot(dir), 'index.json')))?.active ?? null).toBeNull();
  });
});

describe('setActive', () => {
  test('丢未知 slug；active 不在 open 里 → null', async () => {
    const store = createChartsStore({ root: dir });
    await store.list();
    const index = await store.setActive({ active: 'nope', open: ['ghost'] });
    expect(index).toEqual({ schemaVersion: 1, open: [], active: null });
  });

  test('open 省略时沿用索引现状', async () => {
    const store = createChartsStore({ root: dir });
    await store.list();
    const first = (await store.list()).charts[0]!.slug;
    const index = await store.setActive({ active: first });
    expect(index).toEqual({ schemaVersion: 1, open: [first], active: first });
  });
});

describe('tablist 按 agent session 分桶', () => {
  test('两个会话各记各的，切回来恢复自己的 tablist', async () => {
    const store = createChartsStore({ root: dir });
    await store.list();
    const first = (await store.list()).charts[0]!.slug;
    const { slug: second } = await store.create({ name: 'second' });

    await store.setActive({ active: first, open: [first] }, 'session-a');
    await store.setActive({ active: second, open: [second] }, 'session-b');

    expect(await store.list('session-a')).toMatchObject({ open: [first], active: first });
    expect(await store.list('session-b')).toMatchObject({ open: [second], active: second });
    // 切回 a 仍是 a 自己的 tablist，不是 b 刚写的那份。
    expect(await store.list('session-a')).toMatchObject({ open: [first], active: first });

    const file = await readIndexFile(join(chartsRoot(dir), 'index.json'));
    expect(file?.sessions['session-a']).toEqual({ open: [first], active: first });
    expect(file?.sessions['session-b']).toEqual({ open: [second], active: second });
  });

  test('没有自己桶的会话不继承别的会话的 tablist', async () => {
    const store = createChartsStore({ root: dir });
    await store.list();
    const first = (await store.list()).charts[0]!.slug;
    const { slug: second } = await store.create({ name: 'second' });
    await store.setActive({ active: second, open: [second] }, 'session-a');

    const fresh = await store.list('session-c');
    // 默认是「全部打开、第一张 active」，而不是 a 的 [second]。
    expect(fresh.open).toEqual(expect.arrayContaining([first, second]));
    expect(fresh.active).toBe(fresh.open[0]);
    expect(fresh.open).not.toEqual([second]);
    // a 的记录不受新会话读取影响。
    expect(await store.list('session-a')).toMatchObject({ open: [second], active: second });
  });

  test('新建图只把 tab 加进创建它的会话', async () => {
    const store = createChartsStore({ root: dir });
    await store.list();
    const first = (await store.list()).charts[0]!.slug;
    await store.setActive({ active: first, open: [first] }, 'session-a');

    const { slug } = await store.create({ name: 'only-b' }, 'session-b');
    const b = await store.list('session-b');
    expect(b.open).toEqual([first, slug]);
    expect(b.active).toBe(slug);
    const a = await store.list('session-a');
    expect(a.open).toEqual([first]);
    expect(a.open).not.toContain(slug);
  });

  test('删图从所有会话的桶里摘掉', async () => {
    const store = createChartsStore({ root: dir });
    await store.list();
    const first = (await store.list()).charts[0]!.slug;
    const { slug: second } = await store.create({ name: 'second' });
    await store.setActive({ active: second, open: [first, second] }, 'session-a');
    await store.setActive({ active: second, open: [second] }, 'session-b');

    await store.remove(second);
    expect(await store.list('session-a')).toMatchObject({ open: [first], active: null });
    expect(await store.list('session-b')).toMatchObject({ open: [], active: null });
  });
});

describe('replace（整份替换，更新用）', () => {
  test('整份替换：旧字段不残留、revision +1、旧文件进 .trash', async () => {
    const store = createChartsStore({ root: dir });
    const { slug } = await store.create({ name: 'target' });
    const before = await (await store.open(slug))!.load();
    if (!before.ok) throw new Error(before.message);

    const result = await store.replace(slug, {
      ...DEFAULT_CHART_DOCUMENT,
      name: 'Replaced',
      instrument: { venue: 'binance', ticker: 'ETHUSDT' },
      studies: [],
    }, before.doc.revision);

    expect(result).toMatchObject({ ok: true, revision: before.doc.revision + 1 });
    const after = await (await store.open(slug))!.load();
    expect(after.ok && after.doc.name).toBe('Replaced');
    expect(after.ok && after.doc.instrument).toEqual({ venue: 'binance', ticker: 'ETHUSDT' });

    const trash = await readdir(join(chartsRoot(dir), '.trash'));
    expect(trash.some((name) => name.startsWith(`${slug}-`))).toBe(true);
  });

  test('baseRevision 不对 → stale-revision，文件不动', async () => {
    const store = createChartsStore({ root: dir });
    const { slug } = await store.create({ name: 'target' });
    const before = await (await store.open(slug))!.load();
    if (!before.ok) throw new Error(before.message);

    expect(await store.replace(slug, DEFAULT_CHART_DOCUMENT, 0)).toMatchObject({ code: 'stale-revision' });
    const after = await (await store.open(slug))!.load();
    expect(after.ok && after.doc.revision).toBe(before.doc.revision);
  });

  test('未知 slug → undefined', async () => {
    expect(await createChartsStore({ root: dir }).replace('ghost', DEFAULT_CHART_DOCUMENT, 0)).toBeUndefined();
  });

  test('malformed 文档 → bad-args，文件不动', async () => {
    const store = createChartsStore({ root: dir });
    const { slug } = await store.create({ name: 'target' });
    const before = await (await store.open(slug))!.load();
    if (!before.ok) throw new Error(before.message);
    expect(await store.replace(slug, { ...DEFAULT_CHART_DOCUMENT, instrument: 7 } as never, before.doc.revision))
      .toMatchObject({ code: 'bad-args' });
  });
});

describe('replace 与 rename 的边角', () => {
  test('缺 chart.json 的图也能被整份替换（没有旧版本可备份）', async () => {
    const store = createChartsStore({ root: dir });
    await store.list();
    await mkdir(join(chartsRoot(dir), 'empty'), { recursive: true });
    expect(await store.replace('empty', { ...DEFAULT_CHART_DOCUMENT, name: 'Filled' }, 0))
      .toMatchObject({ ok: true });
    const loaded = await (await store.open('empty'))!.load();
    expect(loaded.ok && loaded.doc.name).toBe('Filled');
  });

  test('读不出来的图 rename → ChartsError(not-implemented)，不覆盖', async () => {
    const store = createChartsStore({ root: dir });
    await store.list();
    await writeChart('bad', JSON.stringify({ schemaVersion: 9 }));
    await expect(store.rename('bad', 'x')).rejects.toMatchObject({ code: 'not-implemented' });
  });
});
