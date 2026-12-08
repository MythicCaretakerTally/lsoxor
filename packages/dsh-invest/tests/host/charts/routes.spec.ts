// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * `/dsh-invest/charts*` 的读、提交与建图。
 *
 * 与旧 `/chart` 同一套边界：访问门先于一切、请求体 1 MB 硬上限、失败码要能区分
 * 「你过期了」和「你发错了」；新增的是**多图**带来的两件事：slug 是路径（404 而不是
 * 回落到某一张），以及「导入失败不能在磁盘上留半个目录」。
 * @module tests/host/charts/routes
 */

import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { ROUTE_PREFIX, createInvestHandler } from '../../../src/index.ts';
import { createChartsStore, chartsRoot, type ChartsStore } from '../../../src/host/charts/index.ts';
import { DEFAULT_CHART_DOCUMENT } from '../../../src/shared/document.ts';
import { DEFAULT_PREFS } from '../../../src/shared/prefs.ts';
import { DEFAULT_SETTINGS } from '../../../src/shared/settings.ts';
import { invoke, type Handler } from '../helpers/http.ts';

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'dsh-invest-charts-routes-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** 带图库的处理器。 */
function handlerFor(store: ChartsStore, extras: { isCurrentEpoch?: (epoch: number) => boolean } = {}): Handler {
  return createInvestHandler(DEFAULT_PREFS, undefined, {
    charts: () => store,
    ...extras,
  }) as unknown as Handler;
}

/** 一个已经 ensure 过的图库。 */
async function readyStore(): Promise<ChartsStore> {
  const store = createChartsStore({ root: dir });
  await store.list();
  return store;
}

/** 默认那张图的 slug。 */
async function firstSlug(store: ChartsStore): Promise<string> {
  return (await store.list()).charts[0]!.slug;
}

describe('GET /charts', () => {
  test('列表带云端能力开关（v1 全关：界面据此隐藏探索/发布）', async () => {
    const res = await invoke(handlerFor(createChartsStore({ root: dir })), { url: `${ROUTE_PREFIX}/charts` });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({ capabilities: { explore: false, publish: false } });
  });

  test('列表带 open/active，首次会建默认图', async () => {
    const res = await invoke(handlerFor(createChartsStore({ root: dir })), { url: `${ROUTE_PREFIX}/charts` });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as { charts: unknown[]; open: string[]; active: string };
    expect(body.charts).toHaveLength(1);
    expect(body.open).toEqual([body.active]);
  });

  test('带前缀的全路径也命中', async () => {
    const res = await invoke(handlerFor(createChartsStore({ root: dir })), { url: '/dsh-invest/charts' });
    expect(res.statusCode).toBe(200);
  });

  test('HEAD 与 GET 同样放行', async () => {
    const res = await invoke(handlerFor(createChartsStore({ root: dir })), { method: 'HEAD', url: `${ROUTE_PREFIX}/charts` });
    expect(res.statusCode).toBe(200);
  });


  test('没有图库 → 503 not-implemented（不是 500：这不是坏掉，是没接上）', async () => {
    const res = await invoke(createInvestHandler(DEFAULT_PREFS) as unknown as Handler, { url: `${ROUTE_PREFIX}/charts` });
    expect(res.statusCode).toBe(503);
    expect(JSON.parse(res.body)).toMatchObject({ code: 'not-implemented' });
  });
});

describe('GET /charts/:slug', () => {
  test('200 + document/revision/source', async () => {
    const store = await readyStore();
    const res = await invoke(handlerFor(store), { url: `${ROUTE_PREFIX}/charts/${await firstSlug(store)}` });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({ document: { instrument: DEFAULT_CHART_DOCUMENT.instrument }, revision: 1 });
  });

  test('ETag 按 revision 走;If-None-Match 命中回 304', async () => {
    const store = await readyStore();
    const h = handlerFor(store);
    const slug = await firstSlug(store);
    const first = await invoke(h, { url: `${ROUTE_PREFIX}/charts/${slug}` });
    expect(first.statusCode).toBe(200);
    const etag = first.headers['etag'];
    expect(etag).toBe('"chart-1-file"');
    const second = await invoke(h, {
      url: `${ROUTE_PREFIX}/charts/${slug}`,
      headers: { 'if-none-match': etag! },
    });
    expect(second.statusCode).toBe(304);
    expect(second.body).toBe('');
  });

  test('404 unknown-chart（不回落、不新建）', async () => {
    const store = await readyStore();
    const before = (await readdir(chartsRoot(dir))).sort();
    const res = await invoke(handlerFor(store), { url: `${ROUTE_PREFIX}/charts/nope` });
    expect(res.statusCode).toBe(404);
    expect(JSON.parse(res.body)).toMatchObject({ code: 'unknown-chart' });
    expect((await readdir(chartsRoot(dir))).sort()).toEqual(before);
  });

  test('版本不认识 → 500 not-implemented', async () => {
    const store = await readyStore();
    await mkdir(join(chartsRoot(dir), 'bad'), { recursive: true });
    await writeFile(join(chartsRoot(dir), 'bad', 'chart.json'), JSON.stringify({ schemaVersion: 3 }), 'utf8');
    const res = await invoke(handlerFor(store), { url: `${ROUTE_PREFIX}/charts/bad` });
    expect(res.statusCode).toBe(500);
    expect(JSON.parse(res.body)).toMatchObject({ code: 'not-implemented' });
  });
});

describe('GET /bootstrap', () => {
  test('一次返回 charts/document/settings/sources/onboarding', async () => {
    const store = await readyStore();
    const slug = await firstSlug(store);
    const h = createInvestHandler(DEFAULT_PREFS, undefined, {
      charts: () => store,
      settings: () => ({
        read: async () => DEFAULT_SETTINGS,
        write: async () => DEFAULT_SETTINGS,
      }) as never,
      pluginSources: () => [{ id: 'demo', label: { zh: '演示', en: 'Demo' } }],
      onboarding: () => ({
        readOnboarding: async () => ({ status: 'new' as const }),
        readProfile: async () => undefined,
      }) as never,
      skillAvailable: () => true,
    }) as Handler;
    const res = await invoke(h, { url: `${ROUTE_PREFIX}/bootstrap?slug=${encodeURIComponent(slug)}` });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as Record<string, unknown>;
    expect(body['chartSlug']).toBe(slug);
    expect((body['charts'] as { charts?: unknown }).charts).toBeInstanceOf(Array);
    expect((body['charts'] as { open?: unknown }).open).toBeInstanceOf(Array);
    expect(body['document']).toMatchObject({ instrument: DEFAULT_CHART_DOCUMENT.instrument });
    expect(body['revision']).toBe(1);
    expect(body['settings']).toMatchObject({ schemaVersion: DEFAULT_SETTINGS.schemaVersion });
    expect(body['sources']).toEqual([{ id: 'demo', label: { zh: '演示', en: 'Demo' } }]);
    expect(body['onboarding']).toMatchObject({ status: 'new', skill: 'registered' });
  });

  test('缺省的块就不返回；没有 charts 时 503', async () => {
    const store = await readyStore();
    const h = createInvestHandler(DEFAULT_PREFS, undefined, { charts: () => store }) as Handler;
    const res = await invoke(h, { url: `${ROUTE_PREFIX}/bootstrap` });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as Record<string, unknown>;
    expect(body['settings']).toBeUndefined();
    expect(body['sources']).toBeUndefined();
    expect(body['onboarding']).toBeUndefined();

    const missing = await invoke(createInvestHandler(DEFAULT_PREFS) as Handler, { url: `${ROUTE_PREFIX}/bootstrap` });
    expect(missing.statusCode).toBe(503);
  });
});

describe('POST /charts', () => {
  test('新建返回 201 { slug }，并且出现在列表里', async () => {
    const store = await readyStore();
    const res = await invoke(handlerFor(store), {
      method: 'POST',
      url: `${ROUTE_PREFIX}/charts`,
      chunks: [JSON.stringify({ name: 'From test' })],
    });
    expect(res.statusCode).toBe(201);
    expect(JSON.parse(res.body)).toEqual({ slug: 'from-test' });
    expect((await store.list()).charts.map((chart) => chart.slug)).toContain('from-test');
  });

  test('导入带 document/origin：落盘后可读回 origin', async () => {
    const store = await readyStore();
    const res = await invoke(handlerFor(store), {
      method: 'POST',
      url: `${ROUTE_PREFIX}/charts`,
      chunks: [JSON.stringify({
        document: { ...DEFAULT_CHART_DOCUMENT, instrument: { venue: 'binance', ticker: 'ETHUSDT' }, timeframe: '1D' },
        origin: { kind: 'file', sourceName: 'friend.json', importedAt: 1, appliedRevision: 0 },
      })],
    });
    expect(res.statusCode).toBe(201);
    const { slug } = JSON.parse(res.body) as { slug: string };
    const read = await invoke(handlerFor(store), { url: `${ROUTE_PREFIX}/charts/${slug}` });
    expect(JSON.parse(read.body)).toMatchObject({ document: { origin: { sourceName: 'friend.json' } } });
  });

  test('malformed 文档 → 400，且没有多出目录', async () => {
    const store = await readyStore();
    const root = chartsRoot(dir);
    const before = (await readdir(root)).sort();
    const res = await invoke(handlerFor(store), {
      method: 'POST',
      url: `${ROUTE_PREFIX}/charts`,
      chunks: [JSON.stringify({ document: { ...DEFAULT_CHART_DOCUMENT, instrument: 7 } })],
    });
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body)).toMatchObject({ code: 'bad-args' });
    expect((await readdir(root)).sort()).toEqual(before);
  });

  test('不认识的 schemaVersion → 409 not-implemented，不留目录', async () => {
    const store = await readyStore();
    const root = chartsRoot(dir);
    const before = (await readdir(root)).sort();
    const res = await invoke(handlerFor(store), {
      method: 'POST',
      url: `${ROUTE_PREFIX}/charts`,
      chunks: [JSON.stringify({ document: { schemaVersion: 3 } })],
    });
    expect(res.statusCode).toBe(409);
    expect(JSON.parse(res.body)).toMatchObject({ code: 'not-implemented' });
    expect((await readdir(root)).sort()).toEqual(before);
  });

  test('name 不是非空字符串 → 400', async () => {
    const store = await readyStore();
    const res = await invoke(handlerFor(store), {
      method: 'POST', url: `${ROUTE_PREFIX}/charts`, chunks: [JSON.stringify({ name: '  ' })],
    });
    expect(res.statusCode).toBe(400);
  });

  test('请求体不是合法 JSON → 400', async () => {
    const res = await invoke(handlerFor(await readyStore()), {
      method: 'POST', url: `${ROUTE_PREFIX}/charts`, chunks: ['{'],
    });
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body)).toMatchObject({ code: 'bad-args' });
  });

  test('请求体超过 1 MB → 413 payload-too-large，不建目录', async () => {
    const store = await readyStore();
    const root = chartsRoot(dir);
    const before = (await readdir(root)).sort();
    const res = await invoke(handlerFor(store), {
      method: 'POST',
      url: `${ROUTE_PREFIX}/charts`,
      chunks: [JSON.stringify({ name: 'big', document: { ...DEFAULT_CHART_DOCUMENT, blob: 'x'.repeat(1024 * 1024) } })],
    });
    expect(res.statusCode).toBe(413);
    expect(JSON.parse(res.body)).toMatchObject({ code: 'payload-too-large' });
    expect((await readdir(root)).sort()).toEqual(before);
  });

  test('patch / baseRevision 形状不对 → 400（三种都试）', async () => {
    const store = await readyStore();
    const slug = await firstSlug(store);
    for (const body of ['[]', JSON.stringify({ patch: [], baseRevision: 1 }), JSON.stringify({ patch: {}, baseRevision: -1 })]) {
      const res = await invoke(handlerFor(store), {
        method: 'POST', url: `${ROUTE_PREFIX}/charts/${slug}`, chunks: [body],
      });
      expect(res.statusCode).toBe(400);
    }
  });

  test('没有请求体 → 400', async () => {
    const res = await invoke(handlerFor(await readyStore()), { method: 'POST', url: `${ROUTE_PREFIX}/charts` });
    expect(res.statusCode).toBe(400);
  });
});

describe('POST /charts/:slug', () => {
  test('成功：200 + revision，再 GET 能看到新值', async () => {
    const store = await readyStore();
    const slug = await firstSlug(store);
    const read = JSON.parse((await invoke(handlerFor(store), { url: `${ROUTE_PREFIX}/charts/${slug}` })).body) as { revision: number };
    const res = await invoke(handlerFor(store), {
      method: 'POST',
      url: `${ROUTE_PREFIX}/charts/${slug}`,
      chunks: [JSON.stringify({ patch: { instrument: { venue: 'binance', ticker: 'ETHUSDT' } }, baseRevision: read.revision })],
    });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ revision: read.revision + 1 });
    const after = JSON.parse((await invoke(handlerFor(store), { url: `${ROUTE_PREFIX}/charts/${slug}` })).body) as { document: { instrument: unknown } };
    expect(after.document.instrument).toEqual({ venue: 'binance', ticker: 'ETHUSDT' });
  });

  test('过期 revision → 409 stale-revision，带当前 revision', async () => {
    const store = await readyStore();
    const slug = await firstSlug(store);
    const res = await invoke(handlerFor(store), {
      method: 'POST',
      url: `${ROUTE_PREFIX}/charts/${slug}`,
      chunks: [JSON.stringify({ patch: { instrument: { venue: 'binance', ticker: 'X' } }, baseRevision: 0 })],
    });
    expect(res.statusCode).toBe(409);
    expect(JSON.parse(res.body)).toMatchObject({ code: 'stale-revision', revision: 1 });
  });

  test('未知 slug → 404', async () => {
    const res = await invoke(handlerFor(await readyStore()), {
      method: 'POST', url: `${ROUTE_PREFIX}/charts/nope`, chunks: [JSON.stringify({ patch: {}, baseRevision: 0 })],
    });
    expect(res.statusCode).toBe(404);
  });

  test('旧 epoch 的写请求 → 409 superseded（写门照旧）', async () => {
    const store = await readyStore();
    const slug = await firstSlug(store);
    const res = await invoke(handlerFor(store, { isCurrentEpoch: () => false }), {
      method: 'POST',
      url: `${ROUTE_PREFIX}/charts/${slug}`,
      headers: { 'x-dsh-invest-epoch': '1' },
      chunks: [JSON.stringify({ patch: { instrument: { venue: 'binance', ticker: 'X' } }, baseRevision: 1 })],
    });
    expect(res.statusCode).toBe(409);
    expect(JSON.parse(res.body)).toMatchObject({ code: 'superseded' });
  });

  test('epoch header 不是整数 → 400（不是当成 0）', async () => {
    const store = await readyStore();
    const slug = await firstSlug(store);
    const res = await invoke(handlerFor(store), {
      method: 'POST',
      url: `${ROUTE_PREFIX}/charts/${slug}`,
      headers: { 'x-dsh-invest-epoch': 'abc' },
      chunks: [JSON.stringify({ patch: {}, baseRevision: 1 })],
    });
    expect(res.statusCode).toBe(400);
  });
});

describe('方法门与信封', () => {
  test('PUT/PATCH/DELETE 在 /charts 上 → 405，扁平信封', async () => {
    const store = await readyStore();
    for (const method of ['PUT', 'PATCH', 'DELETE']) {
      const res = await invoke(handlerFor(store), { method, url: `${ROUTE_PREFIX}/charts` });
      expect(res.statusCode).toBe(405);
      expect(JSON.parse(res.body)).toMatchObject({ code: 'method-not-allowed' });
    }
  });

  test('failures on /charts/:slug also use the flat envelope', async () => {
    const res = await invoke(handlerFor(await readyStore()), { url: `${ROUTE_PREFIX}/charts/nope` });
    const body = JSON.parse(res.body) as { error?: unknown; code?: string };
    expect(body.error).toBeUndefined();
    expect(body.code).toBe('unknown-chart');
  });
});

describe('PATCH /charts/:slug（改名）', () => {
  test('200 { name }，目录不变', async () => {
    const store = await readyStore();
    const slug = await firstSlug(store);
    const res = await invoke(handlerFor(store), {
      method: 'PATCH',
      url: `${ROUTE_PREFIX}/charts/${slug}`,
      chunks: [JSON.stringify({ name: 'BTC Spot' })],
    });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ name: 'BTC Spot' });
    const list = await store.list();
    expect(list.charts.map((chart) => chart.slug)).toContain(slug);
    expect(list.charts.find((chart) => chart.slug === slug)?.name).toBe('BTC Spot');
  });

  test('空名字 → 200，列表回到自动跟随标的', async () => {
    const store = await readyStore();
    const slug = await firstSlug(store);
    const auto = (await store.list()).charts.find((chart) => chart.slug === slug)?.name;
    await invoke(handlerFor(store), {
      method: 'PATCH', url: `${ROUTE_PREFIX}/charts/${slug}`, chunks: [JSON.stringify({ name: 'BTC Spot' })],
    });
    const res = await invoke(handlerFor(store), {
      method: 'PATCH', url: `${ROUTE_PREFIX}/charts/${slug}`, chunks: [JSON.stringify({ name: '   ' })],
    });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ name: '' });
    const list = await store.list();
    expect(list.charts.find((chart) => chart.slug === slug)?.name).toBe(auto);
  });

  test('非字符串 → 400', async () => {
    const store = await readyStore();
    const slug = await firstSlug(store);
    for (const name of [7, null]) {
      const res = await invoke(handlerFor(store), {
        method: 'PATCH', url: `${ROUTE_PREFIX}/charts/${slug}`, chunks: [JSON.stringify({ name })],
      });
      expect(res.statusCode).toBe(400);
    }
  });

  test('未知 slug → 404', async () => {
    const res = await invoke(handlerFor(await readyStore()), {
      method: 'PATCH', url: `${ROUTE_PREFIX}/charts/nope`, chunks: [JSON.stringify({ name: 'x' })],
    });
    expect(res.statusCode).toBe(404);
  });
});

describe('DELETE /charts/:slug', () => {
  test('200：目录进 .trash，列表里消失', async () => {
    const store = await readyStore();
    const slug = await firstSlug(store);
    const res = await invoke(handlerFor(store), { method: 'DELETE', url: `${ROUTE_PREFIX}/charts/${slug}` });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ slug });
    expect((await store.list()).charts.map((chart) => chart.slug)).not.toContain(slug);
    const trash = await readdir(join(chartsRoot(dir), '.trash'));
    expect(trash.some((name) => name.startsWith(`${slug}-`))).toBe(true);
  });

  test('未知 slug → 404', async () => {
    const res = await invoke(handlerFor(await readyStore()), { method: 'DELETE', url: `${ROUTE_PREFIX}/charts/nope` });
    expect(res.statusCode).toBe(404);
  });

  test('同名前缀不算：删 btc 不动 btc-2', async () => {
    const store = await readyStore();
    await store.create({ name: 'btc' });
    await store.create({ name: 'btc-2' });
    const res = await invoke(handlerFor(store), { method: 'DELETE', url: `${ROUTE_PREFIX}/charts/btc` });
    expect(res.statusCode).toBe(200);
    expect((await store.list()).charts.map((chart) => chart.slug)).toContain('btc-2');
  });
});

describe('PUT /charts/active', () => {
  test('写 open/active 并回读一致', async () => {
    const store = await readyStore();
    const first = await firstSlug(store);
    const res = await invoke(handlerFor(store), {
      method: 'PUT',
      url: `${ROUTE_PREFIX}/charts/active`,
      chunks: [JSON.stringify({ active: first, open: [first] })],
    });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ schemaVersion: 1, open: [first], active: first });
    expect((await store.list()).active).toBe(first);
  });

  test('active 不在 open 里 → 400 bad-args', async () => {
    const store = await readyStore();
    const first = await firstSlug(store);
    const res = await invoke(handlerFor(store), {
      method: 'PUT',
      url: `${ROUTE_PREFIX}/charts/active`,
      chunks: [JSON.stringify({ active: 'ghost', open: [first] })],
    });
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body)).toMatchObject({ code: 'bad-args' });
  });

  test('open 里的未知 slug 被丢掉（不是 400）', async () => {
    const store = await readyStore();
    const first = await firstSlug(store);
    const res = await invoke(handlerFor(store), {
      method: 'PUT',
      url: `${ROUTE_PREFIX}/charts/active`,
      chunks: [JSON.stringify({ active: first, open: [first, 'ghost'] })],
    });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ schemaVersion: 1, open: [first], active: first });
  });

  test('路由顺序：/charts/active 不会被当成一张叫 active 的图', async () => {
    const res = await invoke(handlerFor(await readyStore()), { method: 'GET', url: `${ROUTE_PREFIX}/charts/active` });
    expect(res.statusCode).toBe(405);
    expect(JSON.parse(res.body)).toMatchObject({ code: 'method-not-allowed' });
  });
});

describe('图表 tablist 按 agent session 分桶', () => {
  const SESSION_HEADER = 'x-dsh-invest-session';

  test('PUT /charts/active 写进请求头会话的桶；另一个会话读到的是自己那份', async () => {
    const store = await readyStore();
    const first = await firstSlug(store);
    const second = (await store.create({ name: 'second' })).slug;
    const put = async (session: string, active: string, open: string[]) => invoke(handlerFor(store), {
      method: 'PUT',
      url: `${ROUTE_PREFIX}/charts/active`,
      headers: { [SESSION_HEADER]: session },
      chunks: [JSON.stringify({ active, open })],
    });
    const read = async (session: string): Promise<{ open: string[]; active: string | null }> => {
      const res = await invoke(handlerFor(store), {
        url: `${ROUTE_PREFIX}/charts`,
        headers: { [SESSION_HEADER]: session },
      });
      return JSON.parse(res.body) as { open: string[]; active: string | null };
    };

    expect((await put('session-a', first, [first])).statusCode).toBe(200);
    expect((await put('session-b', second, [second])).statusCode).toBe(200);

    expect(await read('session-a')).toMatchObject({ open: [first], active: first });
    expect(await read('session-b')).toMatchObject({ open: [second], active: second });
  });

  test('POST /charts 只把新图的 tab 加进请求头会话', async () => {
    const store = await readyStore();
    const first = await firstSlug(store);
    await store.setActive({ active: first, open: [first] }, 'session-a');

    const res = await invoke(handlerFor(store), {
      method: 'POST',
      url: `${ROUTE_PREFIX}/charts`,
      headers: { [SESSION_HEADER]: 'session-b' },
      chunks: [JSON.stringify({ name: 'from-b' })],
    });
    expect(res.statusCode).toBe(201);
    const created = (JSON.parse(res.body) as { slug: string }).slug;

    const read = async (session: string): Promise<{ open: string[]; active: string | null }> => {
      const list = await invoke(handlerFor(store), {
        url: `${ROUTE_PREFIX}/charts`,
        headers: { [SESSION_HEADER]: session },
      });
      return JSON.parse(list.body) as { open: string[]; active: string | null };
    };
    expect(await read('session-a')).toMatchObject({ open: [first], active: first });
    expect(await read('session-b')).toMatchObject({ open: [first, created], active: created });
  });
});

describe('PUT /charts/:slug（整份替换）', () => {
  test('200 { revision }，之后 GET 看到新内容', async () => {
    const store = await readyStore();
    const slug = await firstSlug(store);
    const read = JSON.parse((await invoke(handlerFor(store), { url: `${ROUTE_PREFIX}/charts/${slug}` })).body) as { revision: number };
    const res = await invoke(handlerFor(store), {
      method: 'PUT',
      url: `${ROUTE_PREFIX}/charts/${slug}`,
      chunks: [JSON.stringify({
        document: { ...DEFAULT_CHART_DOCUMENT, name: 'Updated', instrument: { venue: 'binance', ticker: 'ETHUSDT' } },
        baseRevision: read.revision,
      })],
    });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ revision: read.revision + 1 });
  });

  test('409 stale-revision / 404 unknown-chart / 400 malformed', async () => {
    const store = await readyStore();
    const slug = await firstSlug(store);
    const stale = await invoke(handlerFor(store), {
      method: 'PUT', url: `${ROUTE_PREFIX}/charts/${slug}`,
      chunks: [JSON.stringify({ document: DEFAULT_CHART_DOCUMENT, baseRevision: 0 })],
    });
    expect(stale.statusCode).toBe(409);

    const missing = await invoke(handlerFor(store), {
      method: 'PUT', url: `${ROUTE_PREFIX}/charts/nope`,
      chunks: [JSON.stringify({ document: DEFAULT_CHART_DOCUMENT, baseRevision: 0 })],
    });
    expect(missing.statusCode).toBe(404);

    const bad = await invoke(handlerFor(store), {
      method: 'PUT', url: `${ROUTE_PREFIX}/charts/${slug}`,
      chunks: [JSON.stringify({ document: { ...DEFAULT_CHART_DOCUMENT, instrument: 7 }, baseRevision: 1 })],
    });
    expect(bad.statusCode).toBe(400);
  });
});

describe('GET /charts/explore（云端缝）', () => {
  test('没有云端：503，且 message 明说未接入', async () => {
    const res = await invoke(handlerFor(await readyStore()), { url: `${ROUTE_PREFIX}/charts/explore` });
    expect(res.statusCode).toBe(503);
    expect(JSON.parse(res.body)).toMatchObject({ code: 'not-implemented' });
    expect(JSON.parse(res.body).message).toContain('云端服务');
  });

  test('接上云端：只投影 id/version/updatedAt', async () => {
    const store = await readyStore();
    const handler = createInvestHandler(DEFAULT_PREFS, undefined, {
      charts: () => store,
      cloud: () => ({
        versions: async () => [{ id: 'x', version: '3', updatedAt: 1, secret: 'nope' } as never],
        fetch: async () => { throw new Error('not used'); },
      }),
    }) as unknown as Handler;
    const res = await invoke(handler, { url: `${ROUTE_PREFIX}/charts/explore` });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ layouts: [{ id: 'x', version: '3', updatedAt: 1 }] });
  });

  test('云端报错 → 502 upstream-error', async () => {
    const store = await readyStore();
    const handler = createInvestHandler(DEFAULT_PREFS, undefined, {
      charts: () => store,
      cloud: () => ({ versions: async () => { throw new Error('down'); }, fetch: async () => ({}) }),
    }) as unknown as Handler;
    const res = await invoke(handler, { url: `${ROUTE_PREFIX}/charts/explore` });
    expect(res.statusCode).toBe(502);
    expect(JSON.parse(res.body)).toMatchObject({ code: 'upstream-error' });
  });
});

describe('错误路径（每一条都要有话说，不能落进 500 空转）', () => {
  test('GET /charts：store.list 抛错 → 500 并写日志', async () => {
    const store = await readyStore();
    const broken = { ...store, list: async () => { throw new Error('disk gone'); } } as ChartsStore;
    const res = await invoke(handlerFor(broken), { url: `${ROUTE_PREFIX}/charts` });
    expect(res.statusCode).toBe(500);
    expect(JSON.parse(res.body)).toMatchObject({ code: 'not-implemented' });
  });

  test('POST /charts：请求体是数组 / document 不是对象 / origin 不是对象 → 400', async () => {
    const store = await readyStore();
    for (const body of ['[]', JSON.stringify({ document: 7 }), JSON.stringify({ origin: 7 })]) {
      const res = await invoke(handlerFor(store), {
        method: 'POST', url: `${ROUTE_PREFIX}/charts`, chunks: [body],
      });
      expect(res.statusCode).toBe(400);
    }
  });

  test('POST /charts：store.create 抛非 ChartsError → 500', async () => {
    const store = await readyStore();
    const broken = { ...store, create: async () => { throw new Error('boom'); } } as ChartsStore;
    const res = await invoke(handlerFor(broken), {
      method: 'POST', url: `${ROUTE_PREFIX}/charts`, chunks: [JSON.stringify({ name: 'x' })],
    });
    expect(res.statusCode).toBe(500);
  });

  test('PATCH /charts/:slug：请求体是数组 → 400；旧 epoch → 409', async () => {
    const store = await readyStore();
    const slug = await firstSlug(store);
    const array = await invoke(handlerFor(store), {
      method: 'PATCH', url: `${ROUTE_PREFIX}/charts/${slug}`, chunks: ['[]'],
    });
    expect(array.statusCode).toBe(400);
    const stale = await invoke(handlerFor(store, { isCurrentEpoch: () => false }), {
      method: 'PATCH', url: `${ROUTE_PREFIX}/charts/${slug}`,
      headers: { 'x-dsh-invest-epoch': '1' }, chunks: [JSON.stringify({ name: 'x' })],
    });
    expect(stale.statusCode).toBe(409);
  });

  test('DELETE /charts/:slug：旧 epoch → 409', async () => {
    const store = await readyStore();
    const slug = await firstSlug(store);
    const res = await invoke(handlerFor(store, { isCurrentEpoch: () => false }), {
      method: 'DELETE', url: `${ROUTE_PREFIX}/charts/${slug}`, headers: { 'x-dsh-invest-epoch': '1' },
    });
    expect(res.statusCode).toBe(409);
  });

  test('PUT /charts/:slug：payload 不是对象 / document 缺失 / baseRevision 坏 → 400', async () => {
    const store = await readyStore();
    const slug = await firstSlug(store);
    for (const body of ['[]', JSON.stringify({ baseRevision: 1 }), JSON.stringify({ document: {}, baseRevision: -1 })]) {
      const res = await invoke(handlerFor(store), {
        method: 'PUT', url: `${ROUTE_PREFIX}/charts/${slug}`, chunks: [body],
      });
      expect(res.statusCode).toBe(400);
    }
  });

  test('PUT /charts/:slug：旧 epoch → 409；store.replace 抛错 → 500', async () => {
    const store = await readyStore();
    const slug = await firstSlug(store);
    const stale = await invoke(handlerFor(store, { isCurrentEpoch: () => false }), {
      method: 'PUT', url: `${ROUTE_PREFIX}/charts/${slug}`,
      headers: { 'x-dsh-invest-epoch': '1' },
      chunks: [JSON.stringify({ document: DEFAULT_CHART_DOCUMENT, baseRevision: 1 })],
    });
    expect(stale.statusCode).toBe(409);

    const broken = { ...store, replace: async () => { throw new Error('io'); } } as ChartsStore;
    const boom = await invoke(handlerFor(broken), {
      method: 'PUT', url: `${ROUTE_PREFIX}/charts/${slug}`,
      chunks: [JSON.stringify({ document: DEFAULT_CHART_DOCUMENT, baseRevision: 1 })],
    });
    expect(boom.statusCode).toBe(500);
  });

  test('PUT /charts/active：空 body / 类型不对 / 旧 epoch → 400/400/409', async () => {
    const store = await readyStore();
    const first = await firstSlug(store);
    for (const body of ['[]', JSON.stringify({ active: 7 }), JSON.stringify({ active: null, open: [1] })]) {
      const res = await invoke(handlerFor(store), {
        method: 'PUT', url: `${ROUTE_PREFIX}/charts/active`, chunks: [body],
      });
      expect(res.statusCode).toBe(400);
    }
    const stale = await invoke(handlerFor(store, { isCurrentEpoch: () => false }), {
      method: 'PUT', url: `${ROUTE_PREFIX}/charts/active`,
      headers: { 'x-dsh-invest-epoch': '1' }, chunks: [JSON.stringify({ active: first })],
    });
    expect(stale.statusCode).toBe(409);
  });

  test('payload 是 null：POST/PATCH/PUT 都回 400（不是崩）', async () => {
    const store = await readyStore();
    const slug = await firstSlug(store);
    for (const [method, url] of [['POST', '/charts'], ['PATCH', `/charts/${slug}`], ['PUT', `/charts/${slug}`]] as const) {
      const res = await invoke(handlerFor(store), { method, url: `${ROUTE_PREFIX}${url}`, chunks: ['null'] });
      expect(res.statusCode).toBe(400);
    }
  });

  test('带 JSON 主体的写请求拒绝 text/plain（415）', async () => {
    const store = await readyStore();
    const res = await invoke(handlerFor(store), {
      method: 'POST', url: `${ROUTE_PREFIX}/charts`,
      headers: { 'content-type': 'text/plain' }, chunks: ['{}'],
    });
    expect(res.statusCode).toBe(415);
  });

  test('POST /charts/explore → 405；POST /charts/:slug 的未知方法 → 405', async () => {
    const store = await readyStore();
    const explore = await invoke(handlerFor(store), { method: 'POST', url: `${ROUTE_PREFIX}/charts/explore` });
    expect(explore.statusCode).toBe(405);
    const options = await invoke(handlerFor(store), { method: 'OPTIONS', url: `${ROUTE_PREFIX}/charts/btc` });
    expect(options.statusCode).toBe(405);
  });
});
