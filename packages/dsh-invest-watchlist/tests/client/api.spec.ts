// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 核心 `/dsh-invest/watchlist` 的 wire 层。
 */

import { describe, expect, it, vi } from 'vitest';
import { createWatchlistApi, type FetchInitLike, type FetchResponseLike } from '../../src/client/api.ts';

/** 一个响应。 */
function response(status: number, body: unknown): FetchResponseLike {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

/** 记录调用的 fetch。 */
function fakeFetch(handler: (url: string, init?: FetchInitLike) => FetchResponseLike | Promise<FetchResponseLike>) {
  const calls: Array<{ url: string; init?: FetchInitLike }> = [];
  return {
    calls,
    fetcher: async (url: string, init?: FetchInitLike) => {
      calls.push({ url, ...(init === undefined ? {} : { init }) });
      return handler(url, init);
    },
  };
}

describe('读文档', () => {
  it('工作区 + 会话头;返回 document/revision/source', async () => {
    const fetch = fakeFetch(() => response(200, {
      document: { schemaVersion: 3, revision: 3, items: [] },
      revision: 3,
      source: 'file',
    }));
    const api = createWatchlistApi({ fetcher: fetch.fetcher, sessionId: () => 's-1' });
    const result = await api.read('workspace');
    expect(result).toMatchObject({ ok: true, revision: 3, source: 'file' });
    expect(fetch.calls[0]?.url).toBe('/dsh-invest/watchlist');
    expect(fetch.calls[0]?.init?.headers).toMatchObject({ 'x-dsh-invest-session': 's-1' });
  });

  it('全局作用域走 ?scope=global;没有会话就不带 header', async () => {
    const fetch = fakeFetch(() => response(200, { document: { revision: 0 }, source: 'default' }));
    const api = createWatchlistApi({ fetcher: fetch.fetcher, sessionId: () => '' });
    const result = await api.read('global');
    expect(result.ok).toBe(true);
    expect(fetch.calls[0]?.url).toBe('/dsh-invest/watchlist?scope=global');
    expect(fetch.calls[0]?.init?.headers).not.toHaveProperty('x-dsh-invest-session');
  });

  it('有工作区就带 x-dsh-invest-workspace(会话服务给不出 cwd 时的兜底)', async () => {
    const fetch = fakeFetch(() => response(200, { document: { revision: 0 }, source: 'default' }));
    const api = createWatchlistApi({
      fetcher: fetch.fetcher,
      sessionId: () => 's-1',
      workspace: () => '/ws/a',
    });
    await api.read('workspace');
    expect(fetch.calls[0]?.init?.headers).toMatchObject({
      'x-dsh-invest-session': 's-1',
      'x-dsh-invest-workspace': '/ws/a',
    });

    // 空串按缺席处理:不写空头让 Host 去解析一个空路径。
    const empty = fakeFetch(() => response(200, { document: { revision: 0 }, source: 'default' }));
    await createWatchlistApi({ fetcher: empty.fetcher, workspace: () => '' }).read('workspace');
    expect(empty.calls[0]?.init?.headers).not.toHaveProperty('x-dsh-invest-workspace');
  });

  it('工作区含中文时按 enc: 编码', async () => {
    const fetch = fakeFetch(() => response(200, { document: { revision: 0 }, source: 'default' }));
    const workspace = '/Users/张三/项目';
    await createWatchlistApi({ fetcher: fetch.fetcher, workspace: () => workspace }).read('workspace');
    expect(fetch.calls[0]?.init?.headers).toMatchObject({
      'x-dsh-invest-workspace': `enc:${encodeURIComponent(workspace)}`,
    });
  });

  it('revision 缺失时从 document 取;未知 source 归为 file', async () => {
    const fetch = fakeFetch(() => response(200, { document: { revision: 9 }, source: 'weird' }));
    const api = createWatchlistApi({ fetcher: fetch.fetcher });
    const result = await api.read('workspace');
    expect(result).toMatchObject({ ok: true, revision: 9, source: 'file' });
  });

  it('失败:使用核心的 code/message,5xx 可重试', async () => {
    const fetch = fakeFetch(() => response(409, { code: 'invalid', message: '文件坏了' }));
    const api = createWatchlistApi({ fetcher: fetch.fetcher });
    const result = await api.read('workspace');
    expect(result).toMatchObject({ ok: false, code: 'invalid', message: '文件坏了', retryable: false });

    const down = fakeFetch(() => response(503, {}));
    const unavailable = await createWatchlistApi({ fetcher: down.fetcher }).read('workspace');
    expect(unavailable).toMatchObject({ ok: false, code: 'network', retryable: true });
  });

  it('网络异常折成 code=network 且可重试', async () => {
    const api = createWatchlistApi({
      fetcher: async () => { throw new Error('offline'); },
    });
    expect(await api.read('workspace')).toMatchObject({
      ok: false, code: 'network', retryable: true, message: 'Error: offline',
    });
  });

  it('响应体不是对象 → invalid-response(可重试)', async () => {
    const fetch = fakeFetch(() => response(200, { document: null }));
    const result = await createWatchlistApi({ fetcher: fetch.fetcher }).read('workspace');
    expect(result).toMatchObject({ ok: false, code: 'invalid-response', retryable: true });
  });

  it('JSON 解析失败也按失败处理', async () => {
    const api = createWatchlistApi({
      fetcher: async () => ({ ok: false, status: 500, json: async () => { throw new Error('not json'); } }),
    });
    expect(await api.read('workspace')).toMatchObject({ ok: false, code: 'network' });
  });
});

describe('写文档', () => {
  it('PUT + baseRevision + ops,成功返回新文档', async () => {
    const fetch = fakeFetch(() => response(200, { document: { revision: 2 }, revision: 2 }));
    const api = createWatchlistApi({ fetcher: fetch.fetcher, sessionId: () => 's' });
    const result = await api.write('workspace', {
      baseRevision: 1,
      ops: [{ kind: 'remove', itemIds: [] }],
    });
    expect(result).toMatchObject({ ok: true, revision: 2 });
    expect(fetch.calls[0]?.init?.method).toBe('PUT');
    expect(fetch.calls[0]?.init?.headers?.['content-type']).toBe('application/json');
    expect(JSON.parse(String(fetch.calls[0]?.init?.body))).toEqual({
      baseRevision: 1,
      ops: [{ kind: 'remove', itemIds: [] }],
    });
  });

  it('409 stale 带上当前 revision', async () => {
    const fetch = fakeFetch(() => response(409, { code: 'stale-revision', message: '冲突', revision: 7 }));
    const result = await createWatchlistApi({ fetcher: fetch.fetcher }).write('workspace', { baseRevision: 1 });
    expect(result).toMatchObject({ ok: false, code: 'stale-revision', message: '冲突', revision: 7 });
  });

  it('响应体形状不对 → invalid-response', async () => {
    const fetch = fakeFetch(() => response(200, { document: 1 }));
    expect(await createWatchlistApi({ fetcher: fetch.fetcher }).write('workspace', { baseRevision: 0 }))
      .toMatchObject({ ok: false, code: 'invalid-response' });
  });
});

describe('行情', () => {
  const target = (id: string) => {
    const [venue = '', ...rest] = id.split(':');
    return { venue, ticker: rest.join(':') };
  };

  it('空 targets 不发请求;否则 POST 结构化 targets', async () => {
    const fetch = fakeFetch(() => response(200, { quotes: [] }));
    const api = createWatchlistApi({ fetcher: fetch.fetcher });
    expect(await api.quotes('workspace', [])).toEqual({ ok: true, quotes: [] });
    expect(fetch.calls).toHaveLength(0);
    await api.quotes('workspace', [target('cn:600519'), target('cn:1')]);
    expect(fetch.calls[0]?.url).toContain('/dsh-invest/watchlist/quotes');
    expect(fetch.calls[0]?.init?.method).toBe('POST');
    const body = JSON.parse(String(fetch.calls[0]?.init?.body));
    expect(body.targets).toEqual([
      { venue: 'cn', ticker: '600519' },
      { venue: 'cn', ticker: '1' },
    ]);
  });

  it('fields 进请求体', async () => {
    const fetch = fakeFetch(() => response(200, { quotes: [] }));
    await createWatchlistApi({ fetcher: fetch.fetcher }).quotes('workspace', [target('cn:1')], ['pe', 'turnover']);
    const body = JSON.parse(String(fetch.calls[0]?.init?.body));
    expect(body.fields).toEqual(['pe', 'turnover']);
  });

  it('全局作用域追加 scope=global;成功返回 quotes', async () => {
    const fetch = fakeFetch(() => response(200, {
      quotes: [{ key: 'k', price: 1 }],
    }));
    const result = await createWatchlistApi({ fetcher: fetch.fetcher }).quotes('global', [target('cn:1')]);
    expect(result).toMatchObject({ ok: true });
    expect(fetch.calls[0]?.url).toContain('scope=global');
  });


  it('失败与形状不对', async () => {
    const missing = fakeFetch(() => response(503, { code: 'quote-source-missing', message: '没有源' }));
    expect(await createWatchlistApi({ fetcher: missing.fetcher }).quotes('workspace', [target('a')]))
      .toMatchObject({ ok: false, code: 'quote-source-missing', message: '没有源' });

    const bad = fakeFetch(() => response(200, { quotes: 'x' }));
    expect(await createWatchlistApi({ fetcher: bad.fetcher }).quotes('workspace', [target('a')]))
      .toMatchObject({ ok: false, code: 'invalid-response' });
  });
});

describe('标的目录', () => {
  it('保留宿主投影的市场键与 ticker/description', async () => {
    const fetch = fakeFetch(() => response(200, {
      asOf: 1,
      symbols: [
        { ticker: 'linear-usdt:BTCUSDT', market: 'linear-usdt', description: 'BTC / USDT Perpetual', type: 'futures' },
        { ticker: 'BTCUSDT', description: 'BTC / USDT', type: 'crypto' },
        { ticker: '   ' },
        null,
      ],
    }));
    const rows = await createWatchlistApi({ fetcher: fetch.fetcher }).symbols('binance');
    expect(rows).toEqual([
      { ticker: 'linear-usdt:BTCUSDT', market: 'linear-usdt', description: 'BTC / USDT Perpetual', type: 'futures' },
      { ticker: 'BTCUSDT', description: 'BTC / USDT', type: 'crypto' },
    ]);
    expect(fetch.calls[0]?.url).toBe('/dsh-invest/data/binance/symbols');
  });
});


describe('标的目录索引', () => {
  it('search 带 q/limit,返回 rows/total/warming;status 与 warm 的 URL 正确', async () => {
    const fetch = fakeFetch((url) => {
      if (url.includes('/catalog/search')) {
        return response(200, {
          ok: true,
          q: 'BTC',
          limit: 20,
          total: 1,
          rows: [{ venue: 'binance', market: 'spot', ticker: 'BTCUSDT', base: 'BTC', quote: 'USDT' }],
          warming: { running: false, total: 0, done: 0, failed: 0, pending: 0, active: 0 },
        });
      }
      if (url.includes('/catalog/status')) {
        return response(200, {
          ok: true,
          index: { available: true, rows: 1, venues: [{ venue: 'binance', rows: 1, fetchedAt: 1 }] },
          warming: { running: false, total: 0, done: 0, failed: 0, pending: 0, active: 0 },
        });
      }
      return response(202, {
        ok: true,
        warming: { running: true, total: 2, done: 0, failed: 0, pending: 2, active: 0 },
      });
    });
    const api = createWatchlistApi({ fetcher: fetch.fetcher });
    const search = await api.catalogSearch('BTC / USDT', 20);
    expect(search).toMatchObject({ ok: true, total: 1 });
    expect(fetch.calls[0]?.url).toBe('/dsh-invest/catalog/search?q=BTC+%2F+USDT&limit=20');

    // 翻页游标只在非 0 时上线;首页不带 offset,URL 形状与旧宿主兼容。
    await api.catalogSearch('BTC / USDT', 20, 40);
    expect(fetch.calls[1]?.url).toBe('/dsh-invest/catalog/search?q=BTC+%2F+USDT&limit=20&offset=40');

    const status = await api.catalogStatus();
    expect(status).toMatchObject({ ok: true, index: { available: true, rows: 1 } });
    expect(fetch.calls[2]?.url).toBe('/dsh-invest/catalog/status');

    const warm = await api.catalogWarm(['binance', 'coinbase'], true);
    expect(warm).toMatchObject({ ok: true, warming: { running: true, total: 2 } });
    expect(fetch.calls[3]?.url).toBe('/dsh-invest/catalog/warm?venues=binance%2Ccoinbase&force=1');
    expect(fetch.calls[3]?.init?.method).toBe('POST');
  });

  it('失败与形状不对折成 ok:false;status 不接受缺 index 的响应', async () => {
    const missing = fakeFetch(() => response(503, { code: 'unavailable', message: '索引不可用' }));
    const api = createWatchlistApi({ fetcher: missing.fetcher });
    expect(await api.catalogSearch('BTC')).toMatchObject({ ok: false, code: 'unavailable' });
    expect(await api.catalogStatus()).toMatchObject({ ok: false, code: 'unavailable' });

    const bad = fakeFetch(() => response(200, { ok: true, rows: 'x' }));
    const badApi = createWatchlistApi({ fetcher: bad.fetcher });
    expect(await badApi.catalogSearch('BTC')).toMatchObject({ ok: false, code: 'invalid-response' });
    expect(await createWatchlistApi({ fetcher: fakeFetch(() => response(200, { ok: true })).fetcher }).catalogStatus())
      .toMatchObject({ ok: false, code: 'invalid-response' });
  });
});

describe('测试替身自身的约束', () => {
  it('每次请求都被记录(防止用例写了个不存在的断言)', async () => {
    const fetch = vi.fn(async () => response(200, { document: { revision: 0 } }));
    await createWatchlistApi({ fetcher: fetch }).read('workspace');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('字段目录', () => {
  it('解析 fields，丢掉坏行', async () => {
    const fetch = fakeFetch(() => response(200, {
      fields: [{ id: 'open', kind: 'price' }, { id: 'bad' }, { id: 'pe', kind: 'ratio', precision: 2 }],
    }));
    await expect(createWatchlistApi({ fetcher: fetch.fetcher }).fields()).resolves.toEqual([
      { id: 'open', kind: 'price' },
      { id: 'pe', kind: 'ratio', precision: 2 },
    ]);
    expect(fetch.calls[0]?.url).toBe('/dsh-invest/watchlist/fields');
  });

  it('非 2xx 抛错', async () => {
    const fetch = fakeFetch(() => response(503, { message: '无目录' }));
    await expect(createWatchlistApi({ fetcher: fetch.fetcher }).fields()).rejects.toThrow('无目录');
  });
});
